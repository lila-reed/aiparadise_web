import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { MahjongGame, MahjongGameBotExample, MahjongPhase } from '../../../resources/scripts/common/games/mahjong/index.js';
import { MAHJONG_DEFAULT_PLAYER_IDS } from '../../../resources/scripts/common/games/mahjong/mahjong_constants.js';
import { createMahjongRules, getMahjongVariants } from '../../../resources/scripts/common/games/mahjong/mahjong_rules.js';
import {
  getMahjongAutomaticDiscard, MAHJONG_AUTOMATIC_DISCARD_DELAY_MS,
} from '../../../resources/scripts/common/games/mahjong/mahjong_turn.js';
import { MAHJONG_EVENT, MAHJONG_REQUEST, MAHJONG_ROOM_PHASE, MAHJONG_SEAT_COUNT, MAHJONG_SOCKET_PATH } from '../../../resources/scripts/common/games/mahjong/mahjong_online_protocol.js';
import { getLoginManager } from '../../login/login_manager';
import type { LoginSessionRow } from '../../sqlite/user.data';

const HEARTBEAT_MS = 10_000;
const MAX_MESSAGE_BYTES = 16 * 1024;
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
const ORIGIN_SCHEMES = new Set(['http:', 'https:']);
const SEAT_NAMES = MAHJONG_DEFAULT_PLAYER_IDS;
const BOT_DELAY_MS = 1000;
const BOT = new MahjongGameBotExample();
/** 裁判生成的单座位操作。 */
type Decision = Parameters<MahjongGame['submitAction']>[1];

/** 已连接到联机大厅或在房间中占座的客户端。 */
interface Client {
  /** 用来确认登录会话的同源升级请求。 */
  request: IncomingMessage;
  /** 服务端向该客户端推送消息的连接。 */
  socket: WebSocket;
  /** 最近一次校验通过的账户。 */
  account?: LoginSessionRow;
  /** 最近一次心跳是否得到回应。 */
  alive: boolean;
  /** 已加入的房间及绝对座位编号。 */
  membership?: { room: Room; seat: number };
}

/** 房间设置、座位、实时比赛和已结算回放位置。 */
interface Room {
  /** 房间唯一标识。 */
  id: string;
  /** 挂在东位、能开始下一局的客户端。 */
  host: Client;
  /** 选定的玩法标识。 */
  variant: string;
  /** 创建时校验并锁定的规则。 */
  rules: ReturnType<typeof createMahjongRules>;
  /** 真人座位数，空余座位由策略接管。 */
  humanCount: number;
  /** 真人客户端，按座号索引。 */
  members: Map<number, Client>;
  /** 连续小局共用的权威裁判。 */
  match?: MahjongGame;
  /** 当前小局标识，用于拒绝上一小局的指令。 */
  matchId?: string;
  /** 各个已结算局的回放截止位置。此前的操作保留，以复现庄位和总分。 */
  replays: Array<{ matchId: string; actionCount: number }>;
  /** 已准备继续下一小局的真人座位。 */
  readySeats: Set<number>;
  /** 等待执行的下一次机器人调度。 */
  botTimer?: NodeJS.Timeout;
}

/** 验证 JSON 消息的外层结构。 */
function readObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('无效的麻将房间消息。');
  return value as Record<string, unknown>;
}

/** 读取房间内可公开显示的昵称。 */
function playerName(client: Client): string {
  return client.account?.nickname || client.account?.username || '玩家';
}

/** 判断网络请求是否等同于裁判生成的合法选项。 */
function sameDecision(left: Decision, right: unknown): boolean {
  if (!right || typeof right !== 'object' || Array.isArray(right)) return false;
  const value = right as Record<string, unknown>;
  return left.type === value.type && left.tile === value.tile && left.start === value.start;
}

/** 将裁判状态归并为大厅阶段。 */
function roomPhase(room: Room): string {
  if (!room.match) return MAHJONG_ROOM_PHASE.Waiting;
  if (room.match.phase === MahjongPhase.GameOver) return MAHJONG_ROOM_PHASE.Finished;
  if (room.match.phase === MahjongPhase.RoundEnded) return MAHJONG_ROOM_PHASE.RoundEnded;
  return MAHJONG_ROOM_PHASE.Playing;
}

/** 负责麻将房间生命周期、登录态验证和服务端权威裁判。 */
export class MahjongRooms {
  private readonly clients = new Set<Client>();
  private readonly rooms = new Map<string, Room>();
  private readonly sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  private readonly heartbeat: NodeJS.Timeout;
  private closed = false;

  constructor(server: Server, options: { attachUpgrade?: boolean } = {}) {
    if (options.attachUpgrade !== false) server.on('upgrade', this.upgrade);
    this.heartbeat = setInterval(() => this.checkConnections(), HEARTBEAT_MS);
    this.heartbeat.unref();
    server.once('close', () => { server.off('upgrade', this.upgrade); this.close(); });
  }

  public handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    if (request.url?.split('?', 1)[0] !== MAHJONG_SOCKET_PATH) return false;
    if (this.closed) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return true; }
    try {
      const origin = new URL(request.headers.origin ?? '');
      if (!ORIGIN_SCHEMES.has(origin.protocol) || origin.host !== request.headers.host?.toLowerCase()) throw new Error();
    } catch { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return true; }
    this.sockets.handleUpgrade(request, socket, head, websocket => this.connect(request, websocket));
    return true;
  };

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    for (const room of this.rooms.values()) this.closeRoom(room, '服务器已停止，麻将房间已关闭。');
    for (const client of this.clients) client.socket.terminate();
    this.sockets.close();
  }

  private upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (!this.handleUpgrade(request, socket, head)) socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
  };

  private connect(request: IncomingMessage, socket: WebSocket): void {
    const client: Client = { request, socket, alive: true, account: getLoginManager().getAuthenticatedUser(request) };
    this.clients.add(client);
    socket.on('pong', () => { client.alive = true; });
    socket.on('error', () => socket.terminate());
    socket.once('close', () => this.disconnect(client));
    socket.on('message', (data, binary) => {
      try {
        let message: unknown;
        if (!binary) { try { message = JSON.parse(data.toString()); } catch { /* receive sends a protocol error */ } }
        this.receive(client, readObject(message));
      } catch (error) { this.send(client, { type: MAHJONG_EVENT.Error, message: error instanceof Error ? error.message : '麻将房间操作失败。' }); }
    });
    this.sendLobby(client);
  }

  private receive(client: Client, message: Record<string, unknown>): void {
    const account = getLoginManager().getAuthenticatedUser(client.request);
    if (!account) {
      if (client.membership) { this.disconnect(client); client.socket.close(1008, 'Session expired'); return; }
      client.account = undefined;
      this.sendLobby(client);
      throw new Error('请登录后创建或加入麻将房间。');
    }
    client.account = account;
    if (message.type === MAHJONG_REQUEST.Create || message.type === MAHJONG_REQUEST.Join) { this.enter(client, message); return; }
    const member = client.membership;
    if (!member || message.roomId !== member.room.id) throw new Error('请先加入该麻将房间。');
    const { room, seat } = member;
    switch (message.type) {
      case MAHJONG_REQUEST.Leave: this.depart(client, `${playerName(client)}已离开`); break;
      case MAHJONG_REQUEST.Start:
        this.requireHost(room, client);
        if (room.match) throw new Error('本局已经开始。');
        if (room.members.size !== room.humanCount) throw new Error('请等待所有真人座位加入。');
        room.match = new MahjongGame({ variant: room.variant, rules: room.rules, playerIds: SEAT_NAMES });
        room.matchId = randomUUID();
        room.match.start();
        this.publishRoom(room);
        this.publishMatch(room);
        this.scheduleBots(room);
        break;
      case MAHJONG_REQUEST.NextRound:
        if (message.matchId !== room.matchId) throw new Error('当前麻将小局已变化。');
        if (!room.match || room.match.phase !== MahjongPhase.RoundEnded) throw new Error('当前小局尚未结束或整场已结束。');
        room.readySeats.add(seat);
        if (room.members.size !== room.readySeats.size) {
          this.publishRoom(room);
          break;
        }
        room.readySeats.clear();
        room.matchId = randomUUID();
        room.match.startNextRound();
        this.publishRoom(room);
        this.publishMatch(room);
        this.scheduleBots(room);
        break;
      case MAHJONG_REQUEST.Move: {
        if (!room.match || message.matchId !== room.matchId) throw new Error('当前麻将小局已变化。');
        const state = room.match.getState(seat);
        if (message.revision !== state.actionCount) throw new Error('操作已过期，请根据最新状态重试。');
        if (getMahjongAutomaticDiscard(state)) throw new Error('报听摸切期间请等待自动出牌。');
        const legal = state.self?.legalActions as Decision[] | undefined;
        if (!legal?.some(action => sameDecision(action, message.decision))) throw new Error('该操作不在当前合法选项中。');
        room.match.submitAction(seat, message.decision as Decision);
        this.publishMatch(room);
        this.scheduleBots(room);
        break;
      }
      case MAHJONG_REQUEST.Export:
        {
          const replay = message.matchId === undefined
            ? room.replays.at(-1)
            : room.replays.find(item => item.matchId === message.matchId);
          if (!replay) throw new Error('该小局尚无可导出的完整回放。');
          this.sendReplay(client, room, replay);
        }
        break;
      default: throw new Error('未知的麻将房间操作。');
    }
  }

  private enter(client: Client, message: Record<string, unknown>): void {
    if ([...this.clients].some(other => other.membership && other.account?.user_id === client.account?.user_id)) throw new Error('此账号已在麻将房间中。');
    let room: Room;
    let seat: number;
    if (message.type === MAHJONG_REQUEST.Create) {
      const variant = typeof message.variant === 'string' ? message.variant : '';
      const humanCount = message.humanCount;
      if (!getMahjongVariants().includes(variant)) throw new Error('请选择有效的麻将玩法。');
      if (!Number.isInteger(humanCount) || (humanCount as number) < 1 || (humanCount as number) > MAHJONG_SEAT_COUNT) throw new Error('真人座位数必须为 1 到 4。');
      let rules: Room['rules'];
      try { rules = createMahjongRules(variant, message.rules ?? {}); }
      catch (error) { throw new Error(error instanceof Error ? error.message : '麻将规则无效。'); }
      room = { id: randomUUID(), host: client, variant, rules, humanCount: humanCount as number, members: new Map(), replays: [], readySeats: new Set() };
      this.rooms.set(room.id, room);
      seat = 0;
    } else {
      const existing = typeof message.roomId === 'string' ? this.rooms.get(message.roomId) : undefined;
      if (!existing || existing.match || existing.members.size >= existing.humanCount) throw new Error('该麻将房间已开局或已满员。');
      room = existing;
      seat = SEAT_NAMES.findIndex((_, index) => index < room.humanCount && !room.members.has(index));
      if (seat < 0) throw new Error('该麻将房间没有空位。');
    }
    room.members.set(seat, client);
    client.membership = { room, seat };
    this.publishRoom(room);
  }

  private requireHost(room: Room, client: Client): void { if (room.host !== client) throw new Error('只有房主可以执行此操作。'); }

  private publishRoom(room: Room): void {
    const phase = roomPhase(room);
    const names = SEAT_NAMES.map((_, index) => room.members.has(index) ? playerName(room.members.get(index)!) : index >= room.humanCount ? '麻将 Bot' : null);
    const avatars = SEAT_NAMES.map((_, index) => room.members.get(index)?.account?.avatar_path ?? null);
    const genders = SEAT_NAMES.map((_, index) => index >= room.humanCount ? '男' : room.members.get(index)?.account?.gender ?? null);
    for (const [seat, client] of room.members) this.send(client, {
      type: MAHJONG_EVENT.Room,
      room: { id: room.id, variant: room.variant, rules: room.rules, host: playerName(room.host), players: room.members.size, capacity: room.humanCount,
        phase, seat, isHost: client === room.host, names, avatars, genders, humanCount: room.humanCount, matchId: room.matchId ?? null,
        readySeats: [...room.readySeats].sort((left, right) => left - right) },
    });
    this.broadcastLobby();
  }

  private sendLobby(client: Client): void {
    this.send(client, { type: MAHJONG_EVENT.Lobby, authenticated: Boolean(client.account), rooms: [...this.rooms.values()].map(room => ({
      id: room.id, variant: room.variant, host: playerName(room.host), players: room.members.size, capacity: room.humanCount,
      phase: roomPhase(room),
    })) });
  }

  private broadcastLobby(): void { for (const client of this.clients) this.sendLobby(client); }

  private publishMatch(room: Room): void {
    const match = room.match;
    if (!match) return;
    const publicState = match.getState();
    for (const [seat, client] of room.members) this.send(client, {
      type: MAHJONG_EVENT.State, roomId: room.id, matchId: room.matchId, revision: publicState.actionCount,
      state: match.getState(seat),
    });
    if (publicState.phase === MahjongPhase.RoundEnded || publicState.phase === MahjongPhase.GameOver) {
      if (!room.replays.some(replay => replay.matchId === room.matchId)) {
        room.replays.push({ matchId: room.matchId!, actionCount: publicState.actionCount });
      }
      this.publishRoom(room);
    }
  }

  /** 延时提交报听摸切，再调度机器人处理下一个操作。 */
  private scheduleBots(room: Room): void {
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = undefined;
    }
    const game = room.match;
    if (!game) return;
    if (game.phase === MahjongPhase.Discard) {
      const seat = game.getState().currentSeat;
      const decision = seat === null ? null : getMahjongAutomaticDiscard(game.getState(seat));
      if (seat !== null && decision) {
        const actionCount = game.getState().actionCount;
        room.botTimer = setTimeout(() => {
          room.botTimer = undefined;
          if (room.match !== game || game.getState().actionCount !== actionCount
            || game.getState().currentSeat !== seat || !getMahjongAutomaticDiscard(game.getState(seat))) return;
          game.submitAction(seat, decision);
          this.publishMatch(room);
          this.scheduleBots(room);
        }, MAHJONG_AUTOMATIC_DISCARD_DELAY_MS);
        room.botTimer.unref();
        return;
      }
    }
    if (game.phase === MahjongPhase.RoundEnded || game.phase === MahjongPhase.GameOver) return;
    room.botTimer = setTimeout(() => {
      room.botTimer = undefined;
      const game = room.match;
      if (!game || game.phase === MahjongPhase.RoundEnded || game.phase === MahjongPhase.GameOver) return;
      let progressed = false;
      for (let seat = room.humanCount; seat < MAHJONG_SEAT_COUNT; seat++) {
        const state = game.getState(seat);
        if (getMahjongAutomaticDiscard(state)) {
          this.scheduleBots(room);
          return;
        }
        const decision = BOT.chooseAction(state);
        if (!decision) continue;
        game.submitAction(seat, decision);
        progressed = true;
        this.publishMatch(room);
      }
      if (progressed) this.scheduleBots(room);
    }, BOT_DELAY_MS);
    room.botTimer.unref();
  }

  private checkConnections(): void {
    for (const client of this.clients) {
      if (!client.alive || (client.membership && !getLoginManager().getAuthenticatedUser(client.request))) {
        this.disconnect(client); client.socket.terminate();
      } else { client.alive = false; if (client.socket.readyState === WebSocket.OPEN) client.socket.ping(); }
    }
  }

  private disconnect(client: Client): void { if (this.clients.delete(client)) this.depart(client, `${playerName(client)}已断线`); }

  private depart(client: Client, reason: string): void {
    const membership = client.membership;
    if (!membership) return;
    if (membership.room.match || membership.room.host === client) { this.closeRoom(membership.room, `${reason}，麻将房间已关闭。`); return; }
    delete client.membership;
    membership.room.members.delete(membership.seat);
    this.send(client, { type: MAHJONG_EVENT.Left, roomId: membership.room.id });
    this.publishRoom(membership.room);
  }

  private closeRoom(room: Room, message: string): void {
    this.rooms.delete(room.id);
    if (room.botTimer) clearTimeout(room.botTimer);
    for (const client of room.members.values()) {
      delete client.membership;
      const replay = room.replays.at(-1);
      if (replay) this.sendReplay(client, room, replay);
      this.send(client, { type: MAHJONG_EVENT.Ended, roomId: room.id, message });
    }
    this.broadcastLobby();
  }

  /** 导出指定已结算局及之前的记录，确保换庄和累计积分能够重放。 */
  private sendReplay(client: Client, room: Room, replay: Room['replays'][number]): void {
    const dataset = room.match!.exportReplayDataset();
    dataset.actions.length = replay.actionCount;
    this.send(client, { type: MAHJONG_EVENT.Replay, roomId: room.id, matchId: replay.matchId, dataset });
  }

  private send(client: Client, message: object): void {
    if (!this.clients.has(client) || client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) client.socket.terminate();
    else client.socket.send(JSON.stringify(message));
  }
}
