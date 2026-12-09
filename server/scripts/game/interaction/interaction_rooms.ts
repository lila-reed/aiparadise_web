import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  INTERACTION_EVENT,
  INTERACTION_REQUEST,
  INTERACTION_SEAT_TYPE,
  INTERACTION_SOCKET_PATH,
} from '../../../resources/scripts/common/games/interaction/interaction_online_protocol.js';
import { createInteractionPlayerIds } from '../../../resources/scripts/common/games/interaction/interaction_rules.js';
import { getLoginManager } from '../../login/login_manager';
import type { LoginSessionRow } from '../../sqlite/user.data';
import { getLogManager } from '../../utility/log_manager';
import {
  InteractionMatch,
  parseRoomSettings,
  readObject,
  type InteractionRoomSettings,
} from './interaction_match';

const HOST_SEAT = 'player-1';
const HEARTBEAT_MS = 10_000;
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
const ORIGIN_SCHEMES = new Set(['http:', 'https:']);
const LOG_SOURCE = 'interaction_rooms.ts';

/** 等待大厅或已分配到互动社交游戏座位的一条连接。 */
interface Client {
  /** 同源登录 Cookie 所属的升级请求。 */
  request: IncomingMessage;
  /** 向该玩家推送私有状态的 WebSocket。 */
  socket: WebSocket;
  /** 已校验的登录账户，未登录游客只能浏览房间列表。 */
  account?: LoginSessionRow;
  /** 最近一次心跳是否得到回应。 */
  alive: boolean;
  /** 当前加入的房间和分配到的座位。 */
  membership?: { room: Room; seat: string };
}

/** 房间的规则、成员、累计积分与运行中的对局。 */
interface Room {
  /** 房间唯一标识。 */
  id: string;
  /** 持有 1 号座并管理房间的连接。 */
  host: Client;
  /** 当前等待/生效中的规则配置。 */
  settings: InteractionRoomSettings;
  /** 真人成员按座位 ID 索引。 */
  members: Map<string, Client>;
  /** 房间内各座位累计积分。 */
  scores: Record<string, number>;
  /** 最近一次完赛本局得分。 */
  lastMatchScores: Record<string, number>;
  /** 已完赛局数。 */
  matchCount: number;
  /** 正在异步加载词库开局的标记，防止并发重复开局。 */
  starting: boolean;
  /** 正在运行或刚结束的权威对局。 */
  match?: InteractionMatch;
  /** 本局是否已进入终局。 */
  finished: boolean;
  /** 本局是否已将积分计入房间累计分数。 */
  matchSettled: boolean;
}

/** 读取玩家展示昵称。 */
function playerName(client: Client): string {
  return client.account?.nickname || client.account?.username || '玩家';
}

/** 初始化或同步各座位累计积分映射。 */
function syncRoomScores(previous: Record<string, number>, playerCount: number): Record<string, number> {
  const seatIds = createInteractionPlayerIds(playerCount);
  return Object.fromEntries(seatIds.map((seatId) => [seatId, previous[seatId] ?? 0]));
}

/** 提供互动社交游戏房间大厅、登录鉴权、座位分配和私有快照推送。 */
export class InteractionRooms {
  /** 所有已连接的大厅及房间客户端。 */
  private readonly clients = new Set<Client>();
  /** 当前开放中的房间集合。 */
  private readonly rooms = new Map<string, Room>();
  /** 不直接监听端口的 WebSocket 服务端。 */
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  /** 定时清理断线和失效会话的连接。 */
  private readonly heartbeat: NodeJS.Timeout;
  /** 停机与 close 回调互斥标记。 */
  private closed = false;

  constructor(server: Server, options: { attachUpgrade?: boolean } = {}) {
    if (options.attachUpgrade !== false) {
      server.on('upgrade', this.upgrade);
    }
    this.heartbeat = setInterval(() => this.checkConnections(), HEARTBEAT_MS);
    this.heartbeat.unref();
    server.once('close', () => {
      server.off('upgrade', this.upgrade);
      this.close();
    });
  }

  /** 服务停机时通知成员并断开长连接。 */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const room of this.rooms.values()) {
      this.closeRoom(room, '服务器已停止，联机对局结束。');
    }
    for (const { socket } of this.clients) {
      socket.terminate();
    }
    this.sockets.close();
  }

  /** 按路径接管同源 WebSocket 升级请求；非本服务路径返回 false。 */
  public handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    const requestPath = request.url?.split('?', 1)[0];
    if (requestPath !== INTERACTION_SOCKET_PATH) {
      return false;
    }
    if (this.closed) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return true;
    }
    try {
      const origin = new URL(request.headers.origin ?? '');
      if (!ORIGIN_SCHEMES.has(origin.protocol) || origin.host !== request.headers.host?.toLowerCase()) {
        throw new Error();
      }
    } catch {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return true;
    }
    this.sockets.handleUpgrade(request, socket, head, (websocket) => this.connect(request, websocket));
    return true;
  };

  /** 独立挂载时对未知路径返回 404。 */
  private upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (!this.handleUpgrade(request, socket, head)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    }
  };

  /** 初始化连接监听并推送大厅状态。 */
  private connect(request: IncomingMessage, socket: WebSocket): void {
    const client: Client = { request, socket, alive: true, account: getLoginManager().getAuthenticatedUser(request) };
    this.clients.add(client);
    socket.on('pong', () => { client.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.once('close', () => this.disconnect(client));
    socket.on('message', (data, binary) => {
      void this.handleMessage(client, data, binary);
    });
    this.sendLobby(client);
  }

  /** 解析客户端 JSON 指令并捕获所有异常返回可读错误。 */
  private async handleMessage(client: Client, data: unknown, binary: boolean): Promise<void> {
    try {
      let message: unknown;
      if (!binary && (typeof data === 'string' || Buffer.isBuffer(data))) {
        try {
          message = JSON.parse(data.toString());
        } catch {
          // 交由 readObject 统一报错。
        }
      }
      await this.receive(client, readObject(message));
    } catch (error) {
      this.send(client, {
        type: INTERACTION_EVENT.Error,
        message: error instanceof Error ? error.message : '互动游戏房间操作失败。',
      });
    }
  }

  /** 心跳保活并清理登录已失效的成员。 */
  private checkConnections(): void {
    for (const client of this.clients) {
      if (!client.alive || (client.membership && !getLoginManager().getAuthenticatedUser(client.request))) {
        this.disconnect(client);
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      client.socket.ping();
    }
  }

  /** 鉴权并分发房间指令。 */
  private async receive(client: Client, message: Record<string, unknown>): Promise<void> {
    const account = getLoginManager().getAuthenticatedUser(client.request);
    if (!account) {
      if (client.membership) {
        this.clients.delete(client);
        this.depart(client, `${playerName(client)}的登录已失效`);
        client.socket.close(1008, 'Session expired');
        return;
      }
      client.account = undefined;
      this.sendLobby(client);
      throw new Error('请登录后使用联机房间。');
    }
    client.account = account;

    if (message.type === INTERACTION_REQUEST.Create || message.type === INTERACTION_REQUEST.Join) {
      this.enter(client, message);
      return;
    }

    const membership = client.membership;
    if (!membership || message.roomId !== membership.room.id) {
      throw new Error('请先加入房间。');
    }
    const { room, seat } = membership;

    switch (message.type) {
      case INTERACTION_REQUEST.Leave:
        this.depart(client, `${playerName(client)}已离开`);
        break;
      case INTERACTION_REQUEST.Configure:
        this.configure(room, client, message.settings);
        break;
      case INTERACTION_REQUEST.Start:
        await this.start(room, client);
        break;
      case INTERACTION_REQUEST.Restart:
        await this.restart(room, client);
        break;
      case INTERACTION_REQUEST.ReturnSetup:
        this.returnSetup(room, client);
        break;
      case INTERACTION_REQUEST.Move:
      case INTERACTION_REQUEST.Export: {
        const { match } = room;
        if (!match || message.matchId !== match.id) {
          throw new Error('当前联机对局已变更。');
        }
        if (message.type === INTERACTION_REQUEST.Move) {
          match.move(seat, message);
        } else {
          this.send(client, {
            type: INTERACTION_EVENT.Replay,
            roomId: room.id,
            matchId: match.id,
            dataset: match.exportDataset(),
          });
        }
        break;
      }
      default:
        throw new Error('未知的互动房间操作。');
    }
  }

  /** 创建房间或加入指定空余真人座位。 */
  private enter(client: Client, message: Record<string, unknown>): void {
    if ([...this.clients].some((other) => other.membership && other.account?.user_id === client.account?.user_id)) {
      throw new Error('此账号已在联机房间中。');
    }
    let room: Room;
    let seat: string;
    if (message.type === INTERACTION_REQUEST.Create) {
      const settings = parseRoomSettings(message.settings);
      room = {
        id: randomUUID(),
        host: client,
        settings,
        members: new Map(),
        scores: syncRoomScores({}, settings.playerCount),
        lastMatchScores: {},
        matchCount: 0,
        starting: false,
        finished: false,
        matchSettled: false,
      };
      this.rooms.set(room.id, room);
      seat = HOST_SEAT;
    } else {
      const existing = typeof message.roomId === 'string' ? this.rooms.get(message.roomId) : undefined;
      if (!existing || existing.match || existing.starting) {
        throw new Error('该房间已开局或已关闭。');
      }
      const open = this.openSeats(existing);
      const requested = typeof message.seat === 'string' ? open.find((id) => id === message.seat) : open[0];
      if (!requested) {
        throw new Error('此座位已不可加入。');
      }
      room = existing;
      seat = requested;
    }
    room.members.set(seat, client);
    client.membership = { room, seat };
    this.publishRoom(room);
  }

  /** 房主在等待期间修改玩法、规则与座位类型，保留已入座玩家。 */
  private configure(room: Room, client: Client, input: unknown): void {
    if (room.host !== client || room.match || room.starting) {
      throw new Error('仅房主可在开局前配置房间。');
    }
    const settings = parseRoomSettings(input);
    const seatIds = createInteractionPlayerIds(settings.playerCount);
    for (const seat of room.members.keys()) {
      const index = seatIds.indexOf(seat);
      if (index === -1 || settings.types[index] !== INTERACTION_SEAT_TYPE.Human) {
        throw new Error('请保留已有人加入的座位。');
      }
    }
    room.settings = settings;
    room.scores = syncRoomScores(room.scores, settings.playerCount);
    this.publishRoom(room);
  }

  /** 检查成员就座状态并启动新的一局。 */
  private async start(room: Room, client: Client): Promise<void> {
    if (room.host !== client || room.match || room.starting) {
      throw new Error('仅房主可为等待中的房间开局。');
    }
    await this.launchMatch(room);
  }

  /** 完赛后在同一房间内再来一局，并累计积分记录。 */
  private async restart(room: Room, client: Client): Promise<void> {
    if (room.host !== client || !room.match || !room.finished || room.starting) {
      throw new Error('当前局结束后才可由房主重新开始。');
    }
    room.match.stop();
    room.match = undefined;
    room.finished = false;
    room.matchSettled = false;
    await this.launchMatch(room);
  }

  /** 完赛后返回等待配置阶段以便修改人数或玩法。 */
  private returnSetup(room: Room, client: Client): void {
    if (room.host !== client || !room.match || !room.finished || room.starting) {
      throw new Error('当前局结束后才可返回房间设置。');
    }
    room.match.stop();
    room.match = undefined;
    room.finished = false;
    room.matchSettled = false;
    this.publishRoom(room);
  }

  /** 校验在座真人的实时连接，加载词库并开启服务端权威引擎。 */
  private async launchMatch(room: Room): Promise<void> {
    if (this.openSeats(room).length > 0) {
      throw new Error('请等待真人座位坐满，或将空位设为 AI Bot。');
    }
    for (const member of room.members.values()) {
      if (member.socket.readyState !== WebSocket.OPEN || !getLoginManager().getAuthenticatedUser(member.request)) {
        this.disconnect(member);
        member.socket.terminate();
        throw new Error('有玩家已断线或登录失效，请确认房间座位。');
      }
    }
    room.starting = true;
    try {
      const match = await InteractionMatch.create(
        room.settings,
        () => this.publishMatch(room),
        (error) => {
          getLogManager().error(LOG_SOURCE, '联机互动对局运行失败', { roomId: room.id, error });
          this.closeRoom(room, '服务器无法继续运行这场对局，对局已结束。');
        },
      );
      if (this.closed || !this.rooms.has(room.id) || !room.starting) {
        match.stop();
        return;
      }
      if (this.openSeats(room).length > 0 || [...room.members.values()].some((member) => member.socket.readyState !== WebSocket.OPEN)) {
        match.stop();
        this.publishRoom(room);
        return;
      }
      room.match = match;
      room.finished = false;
      room.matchSettled = false;
      room.lastMatchScores = {};
      this.publishRoom(room);
      this.publishMatch(room);
      match.schedule();
    } finally {
      room.starting = false;
    }
  }

  /** 为每位真人发送经过视角隔离的私有状态帧。 */
  private publishMatch(room: Room): void {
    const match = room.match;
    if (!match) return;
    if (match.finished && !room.matchSettled) {
      room.matchSettled = true;
      room.finished = true;
      const matchScores = match.getMatchScores();
      room.lastMatchScores = matchScores;
      room.matchCount += 1;
      for (const [seatId, delta] of Object.entries(matchScores)) {
        room.scores[seatId] = (room.scores[seatId] ?? 0) + delta;
      }
      this.publishRoom(room);
    }
    for (const [seat, client] of room.members) {
      this.send(client, {
        type: INTERACTION_EVENT.State,
        roomId: room.id,
        matchId: match.id,
        ...match.snapshot(seat),
      });
    }
  }

  /** 列出尚可加入的真人席位。 */
  private openSeats(room: Room): string[] {
    return createInteractionPlayerIds(room.settings.playerCount).filter(
      (seat, index) => room.settings.types[index] === INTERACTION_SEAT_TYPE.Human && !room.members.has(seat),
    );
  }

  /** 同步当前房间成员、配置和累计积分，并广播大厅更新。 */
  private publishRoom(room: Room): void {
    const seatIds = createInteractionPlayerIds(room.settings.playerCount);
    const seats = seatIds.map((id, index) => {
      const member = room.members.get(id);
      return {
        id,
        index,
        label: `${index + 1} 号座`,
        type: room.settings.types[index],
        occupied: Boolean(member),
        name: member ? playerName(member) : null,
        avatarPath: member?.account?.avatar_path ?? null,
      };
    });
    for (const [seat, client] of room.members) {
      this.send(client, {
        type: INTERACTION_EVENT.Room,
        id: room.id,
        seat,
        host: client === room.host,
        hostName: playerName(room.host),
        settings: room.settings,
        seats,
        scores: room.scores,
        lastMatchScores: room.lastMatchScores,
        matchCount: room.matchCount,
        matchId: room.match?.id ?? null,
        finished: room.finished,
      });
    }
    this.broadcastLobby();
  }

  /** 向单个客户端推送大厅公开房间列表。 */
  private sendLobby(client: Client): void {
    this.send(client, {
      type: INTERACTION_EVENT.Lobby,
      authenticated: Boolean(client.account),
      rooms: Array.from(this.rooms.values(), (room) => ({
        id: room.id,
        hostName: playerName(room.host),
        mode: room.settings.mode,
        playerCount: room.settings.playerCount,
        playing: Boolean(room.match),
        finished: room.finished,
        openSeats: room.match || room.starting ? [] : this.openSeats(room),
        players: room.members.size,
        humanSeats: room.settings.types.filter((type) => type === INTERACTION_SEAT_TYPE.Human).length,
      })),
    });
  }

  /** 广播大厅房间列表更新。 */
  private broadcastLobby(): void {
    for (const client of this.clients) {
      this.sendLobby(client);
    }
  }

  /** 处理断线离开。 */
  private disconnect(client: Client): void {
    if (this.clients.delete(client)) {
      this.depart(client, `${playerName(client)}已断线`);
    }
  }

  /** 开局前成员退出释放空位，开局后或房主离开则关闭房间。 */
  private depart(client: Client, reason: string): void {
    const membership = client.membership;
    if (!membership) return;
    const { room, seat } = membership;
    if (room.match || room.starting || room.host === client) {
      this.closeRoom(room, `${reason}，${room.match ? '联机对局已结束' : '房间已关闭'}。`);
      return;
    }
    delete client.membership;
    room.members.delete(seat);
    this.send(client, { type: INTERACTION_EVENT.Left, roomId: room.id });
    this.publishRoom(room);
  }

  /** 停止房间内对局并通知成员房间已结束。 */
  private closeRoom(room: Room, message: string): void {
    this.rooms.delete(room.id);
    room.starting = false;
    room.match?.stop();
    const dataset = room.match?.canExport ? room.match.exportDataset() : undefined;
    for (const client of room.members.values()) {
      delete client.membership;
      this.send(client, {
        type: INTERACTION_EVENT.Ended,
        roomId: room.id,
        matchId: room.match?.id,
        message,
        dataset,
      });
    }
    this.broadcastLobby();
  }

  /** 发送单条 JSON 帧并防止慢消费者堆积缓冲。 */
  private send(client: Client, message: object): void {
    if (!this.clients.has(client) || client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
      client.socket.terminate();
    } else {
      client.socket.send(JSON.stringify(message));
    }
  }
}

