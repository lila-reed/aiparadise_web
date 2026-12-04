/** 浏览器、服务端和 SQLite 共用的实验台请求与持久化协议。 */
export const AGENT_LAB_API = Object.freeze({
  root: "/api/agent-lab",
  options: "options",
  runs: "runs",
  input: "input",
  source: "source",
  tests: "tests",
  matches: "matches",
  history: "history",
  players: "players",
  events: "events",
  replays: "replays",
  offsetParam: "offset",
  afterParam: "after",
});

/** 任务状态在 API 和 SQLite 中使用同一取值。 */
export const AGENT_RUN_STATUS = Object.freeze({
  queued: "queued",
  running: "running",
  completed: "completed",
  failed: "failed",
  interrupted: "interrupted",
});

/** 比赛整体进度，由各参赛任务的状态汇总。 */
export const COMPETITION_STATUS = Object.freeze({ running: "running", ready: "ready", cancelled: "cancelled" });

/** 实验台持久化的事件类型和页面读取的 Mastra 流事件类型。 */
export const AGENT_EVENT = Object.freeze({
  queued: "queued",
  running: "running",
  status: "status",
  candidate: "candidate",
  benchmarkStart: "benchmark-start",
  benchmark: "benchmark",
  submission: "submission",
  finalized: "finalized",
  modelRetry: "model-retry",
  final: "final",
  simulationStart: "simulation-start",
  simulation: "simulation",
  simulationError: "simulation-error",
  toolError: "tool-error",
  toolCall: "tool-call",
  toolResult: "tool-result",
  stepStart: "step-start",
  stepFinish: "step-finish",
  textDelta: "text-delta",
  reasoningDelta: "reasoning-delta",
  error: "error",
});

/** 模拟接口和对局执行器共用的对局模式、请求类型和种子范围。 */
export const MATCH_MODE = Object.freeze({ solo: "solo", duel: "duel" });
export const MATCH_OPERATION = Object.freeze({ benchmark: "benchmark", match: "match", competition: "competition" });
export const MAX_MATCH_SEED = 0xffffffff;
export const PRIMARY_MATCH_SEAT = 0;
export const MAX_REPLAY_PLAYERS = 12;
export const REPLAY_FILE_EXTENSION = ".json";

/** 实验台挂载场景和旧版 Snake01 录像使用的稳定标识。 */
export const SNAKE01_MATCH = Object.freeze({
  gameId: "snake01",
  candidatePlayerId: "candidate",
  baselinePlayerId: "example",
  systemBotUsername: "",
  systemBotNickname: "BOT",
  botFile: "bot.js",
  interfaceFile: "iSnakeGameBot.js",
});

/** 实验台请求使用的 HTTP 方法、响应码和 JSON 内容类型。 */
export const HTTP_METHOD = Object.freeze({ get: "GET", post: "POST" });
export const HTTP_STATUS = Object.freeze({
  ok: 200,
  accepted: 202,
  badRequest: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  conflict: 409,
  payloadTooLarge: 413,
  unsupportedMediaType: 415,
  unprocessableContent: 422,
  tooManyRequests: 429,
  internalServerError: 500,
  serviceUnavailable: 503,
});
export const JSON_MEDIA_TYPE = "application/json";
