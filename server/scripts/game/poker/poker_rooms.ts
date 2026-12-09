import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  POKER_EVENT, POKER_POSITIONS, POKER_REQUEST, POKER_SOCKET_PATH, SEAT_TYPE,
} from '../../../resources/scripts/common/games/poker/poker_online_protocol.js';
import { getLoginManager } from '../../login/login_manager';
import type { LoginSessionRow } from '../../sqlite/user.data';
import { getLogManager } from '../../utility/log_manager';
import { parseRoomSettings, PokerMatch, readObject, type Position, type RoomSettings } from './poker_match';

const HOST_SEAT = 'south';
const HEARTBEAT_MS = 10_000;
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
const ORIGIN_SCHEMES = new Set(['http:', 'https:']);
const LOG_SOURCE = 'poker_rooms.ts';

/** 等待大厅或已经分配座位的一条连接。 */
interface Client {
  /** 同源登录 Cookie 所属的升级请求。 */
  request: IncomingMessage;
  /** 向此人发送私有状态的 WebSocket。 */
  socket: WebSocket;
  /** 已验证的登录账号，访客仅浏览房间列表。 */
  account?: LoginSessionRow;
  /** 最近一次心跳是否收到回应。 */
  alive: boolean;
  /** 已加入的房间与座位。 */
  membership?: { room: Room; seat: Position };
}

/** 房间的设置、成员和运行中的对局。 */
interface Room {
  /** 加入房间使用的标识。 */
  id: string;
  /** 持有南位并管理房间的连接。 */
  host: Client;
  /** 等待阶段由房主修改的规则。 */
  settings: RoomSettings;
  /** 各个人类座位的连接。 */
  members: Map<Position, Client>;
  /** 开局后由服务端运行的权威对局。 */
  match?: PokerMatch;
  /** 整场结算已公布给大厅。 */
  finished?: boolean;
}

/** 使用昵称显示玩家，兼容未设置昵称的账户。 */
function playerName(client: Client): string {
  return client.account?.nickname || client.account?.username || '玩家';
}

/** 提供房间列表、登录校验、座位分配和单人快照分发。 */
export class PokerRooms {
  /** 空闲大厅和各房间中的连接。 */
  private readonly clients = new Set<Client>();
  /** 对局大厅所有仍开放的房间。 */
  private readonly rooms = new Map<string, Room>();
  /** 只匹配扑克入口的 WebSocket 服务。 */
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  /** 探测异常断网，并使已撤销的会话及时离房。 */
  private readonly heartbeat: NodeJS.Timeout;
  /** 停机与 HTTP close 回调可能先后到达。 */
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

  /** 服务停机时停止对局与长连接。 */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const room of this.rooms.values()) this.closeRoom(room, '服务器已停止，联机对局结束。');
    for (const { socket } of this.clients) socket.terminate();
    this.sockets.close();
  }

  /** 拒绝跨站请求，防止其他网站借用浏览器的登录 Cookie。 */
  public handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    const requestPath = request.url?.split('?', 1)[0];
    if (requestPath !== POKER_SOCKET_PATH) {
      return false;
    }
    if (this.closed) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return true;
    }
    try {
      const origin = new URL(request.headers.origin ?? '');
      if (!ORIGIN_SCHEMES.has(origin.protocol) || origin.host !== request.headers.host?.toLowerCase()) throw new Error();
    } catch {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return true;
    }
    this.sockets.handleUpgrade(request, socket, head, websocket => this.connect(request, websocket));
    return true;
  };

  /** 独立挂载时对未知路径返回 404。 */
  private upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (!this.handleUpgrade(request, socket, head)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    }
  };

  /** 初始化客户端角色与消息监听，并立即发送大厅列表。 */
  private connect(request: IncomingMessage, socket: WebSocket): void {
    const client: Client = { request, socket, alive: true, account: getLoginManager().getAuthenticatedUser(request) };
    this.clients.add(client);
    socket.on('pong', () => { client.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.once('close', () => this.disconnect(client));
    socket.on('message', (data, binary) => {
      try {
        let message: unknown;
        if (!binary) {
          try { message = JSON.parse(data.toString()); } catch { /* 统一报告无效消息。 */ }
        }
        this.receive(client, readObject(message));
      } catch (error) {
        this.send(client, { type: POKER_EVENT.Error, message: error instanceof Error ? error.message : '扑克房间操作失败。' });
      }
    });
    this.sendLobby(client);
  }

  /** 检测连接或登录失效，按断线处理活跃对局。 */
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

  /** 分发登录后的房间指令，玩家座位始终取自服务端的成员记录。 */
  private receive(client: Client, message: Record<string, unknown>): void {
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
    if (message.type === POKER_REQUEST.Create || message.type === POKER_REQUEST.Join) {
      this.enter(client, message);
      return;
    }
    const membership = client.membership;
    if (!membership || message.roomId !== membership.room.id) throw new Error('请先加入房间。');
    const { room, seat } = membership;
    switch (message.type) {
      case POKER_REQUEST.Leave:
        this.depart(client, `${playerName(client)}已离开`);
        break;
      case POKER_REQUEST.Configure:
        this.configure(room, client, message.settings);
        break;
      case POKER_REQUEST.Start:
        this.start(room, client);
        break;
      case POKER_REQUEST.Move:
      case POKER_REQUEST.Autoplay:
      case POKER_REQUEST.Export: {
        const { match } = room;
        if (!match || message.matchId !== match.id) throw new Error('当前联机对局已变更。');
        if (message.type === POKER_REQUEST.Move) match.move(seat, message);
        else if (message.type === POKER_REQUEST.Autoplay) {
          if (typeof message.enabled !== 'boolean') throw new Error('托管状态无效。');
          match.setAutoplay(seat, message.enabled);
        } else this.send(client, { type: POKER_EVENT.Replay, roomId: room.id, matchId: match.id, dataset: match.exportDataset() });
        break;
      }
      default: throw new Error('未知的扑克房间操作。');
    }
  }

  /** 允许每个账户同时占据一个联机座位。 */
  private enter(client: Client, message: Record<string, unknown>): void {
    if ([...this.clients].some(other => other.membership && other.account?.user_id === client.account?.user_id)) {
      throw new Error('此账号已在联机房间中。');
    }
    let room: Room;
    let seat: Position;
    if (message.type === POKER_REQUEST.Create) {
      const settings = parseRoomSettings(message.settings);
      room = { id: randomUUID(), host: client, settings, members: new Map() };
      this.rooms.set(room.id, room);
      seat = HOST_SEAT;
    } else {
      const existing = typeof message.roomId === 'string' ? this.rooms.get(message.roomId) : undefined;
      if (!existing || existing.match) throw new Error('该房间已开局或关闭。');
      const requested = this.openSeats(existing).find(position => position === message.seat);
      if (!requested) throw new Error('此座位已不可加入。');
      room = existing;
      seat = requested;
    }
    room.members.set(seat, client);
    client.membership = { room, seat };
    this.publishRoom(room);
  }

  /** 房主在开局前可修改规则，同时保留已入座的成员。 */
  private configure(room: Room, client: Client, input: unknown): void {
    if (room.host !== client || room.match) throw new Error('仅房主可在开局前配置房间。');
    const settings = parseRoomSettings(input);
    const positions: readonly Position[] = POKER_POSITIONS[settings.mode];
    for (const seat of room.members.keys()) {
      if (settings.types[positions.indexOf(seat)] !== SEAT_TYPE.Human) throw new Error('请保留已有人加入的座位。');
    }
    room.settings = settings;
    this.publishRoom(room);
  }

  /** 所有真人席就座后，由房主创建服务端对局。 */
  private start(room: Room, client: Client): void {
    if (room.host !== client || room.match) throw new Error('仅房主可为等待中的房间开局。');
    if (this.openSeats(room).length) throw new Error('请等待真人座位坐满，或将空位设为 Bot。');
    for (const member of room.members.values()) {
      if (member.socket.readyState !== WebSocket.OPEN
        || !getLoginManager().getAuthenticatedUser(member.request)) {
        this.disconnect(member);
        member.socket.terminate();
        throw new Error('有玩家已断线或登录失效，请确认房间座位。');
      }
    }
    room.match = new PokerMatch(room.settings, () => this.publishMatch(room), error => {
      getLogManager().error(LOG_SOURCE, '联机扑克对局运行失败', { roomId: room.id, error });
      this.closeRoom(room, '服务器无法继续运行这场对局，对局已结束。');
    });
    this.publishRoom(room);
    this.publishMatch(room);
    room.match.schedule();
  }

  /** 构造每个座位的独立数据帧，服务端洗牌与他人手牌不会进入活跃对局消息。 */
  private publishMatch(room: Room): void {
    const match = room.match;
    if (!match) return;
    if (match.finished && !room.finished) {
      room.finished = true;
      this.publishRoom(room);
    }
    for (const [seat, client] of room.members) {
      this.send(client, { type: POKER_EVENT.State, roomId: room.id, matchId: match.id, ...match.snapshot(seat) });
    }
  }

  /** 找出目前可以加入的真人座位。 */
  private openSeats(room: Room): Position[] {
    return POKER_POSITIONS[room.settings.mode].filter((seat, index) =>
      room.settings.types[index] === SEAT_TYPE.Human && !room.members.has(seat));
  }

  /** 同步座位与房主信息，然后更新大厅的公开索引。 */
  private publishRoom(room: Room): void {
    const seats = POKER_POSITIONS[room.settings.mode].map((id, index) => {
      const member = room.members.get(id);
      return {
        id, position: id, type: room.settings.types[index], occupied: Boolean(member),
        name: member ? playerName(member) : null, avatarPath: member?.account?.avatar_path ?? null,
      };
    });
    for (const [seat, client] of room.members) {
      this.send(client, {
        type: POKER_EVENT.Room, id: room.id, seat, host: client === room.host, hostName: playerName(room.host),
        settings: room.settings, seats, matchId: room.match?.id ?? null, finished: Boolean(room.finished),
      });
    }
    this.broadcastLobby();
  }

  /** 向大厅发布公开玩法和空座信息。 */
  private sendLobby(client: Client): void {
    this.send(client, {
      type: POKER_EVENT.Lobby, authenticated: Boolean(client.account),
      rooms: Array.from(this.rooms.values(), room => ({
        id: room.id, hostName: playerName(room.host), mode: room.settings.mode,
        playing: Boolean(room.match), finished: Boolean(room.finished), openSeats: room.match ? [] : this.openSeats(room),
        players: room.members.size, humanSeats: room.settings.types.filter(type => type === SEAT_TYPE.Human).length,
      })),
    });
  }

  /** 把等待房间的加入与退出同步给其他页面。 */
  private broadcastLobby(): void {
    for (const client of this.clients) this.sendLobby(client);
  }

  /** 掉线即解除成员关系，之后到达的关闭事件无需再次处理。 */
  private disconnect(client: Client): void {
    if (this.clients.delete(client)) this.depart(client, `${playerName(client)}已断线`);
  }

  /** 开局前释放空座，开局后任何成员离开都会结束整场对局。 */
  private depart(client: Client, reason: string): void {
    const membership = client.membership;
    if (!membership) return;
    const { room, seat } = membership;
    if (room.match || room.host === client) {
      this.closeRoom(room, `${reason}，${room.match ? '联机对局已结束' : '房间已关闭'}。`);
      return;
    }
    delete client.membership;
    room.members.delete(seat);
    this.send(client, { type: POKER_EVENT.Left, roomId: room.id });
    this.publishRoom(room);
  }

  /** 先停止引擎，再把结束原因和可回放记录发给仍在线的成员。 */
  private closeRoom(room: Room, message: string): void {
    this.rooms.delete(room.id);
    room.match?.stop();
    const dataset = room.match?.exportDataset();
    for (const client of room.members.values()) {
      delete client.membership;
      this.send(client, { type: POKER_EVENT.Ended, roomId: room.id, matchId: room.match?.id, message, dataset });
    }
    this.broadcastLobby();
  }

  /** 单独发送每个数据帧，停读的连接交给断线清理。 */
  private send(client: Client, message: object): void {
    if (!this.clients.has(client) || client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) client.socket.terminate();
    else client.socket.send(JSON.stringify(message));
  }
}
