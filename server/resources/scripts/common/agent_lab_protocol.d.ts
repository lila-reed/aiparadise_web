/** 共用 JavaScript 协议的 TypeScript 类型。 */
export const AGENT_LAB_API: Readonly<Record<'root' | 'options' | 'runs' | 'source' | 'tests' | 'offsetParam' | 'afterParam', string>>;
export const AGENT_RUN_STATUS: Readonly<{ [Status in 'queued' | 'running' | 'completed' | 'failed' | 'interrupted']: Status }>;
export const AGENT_EVENT: Readonly<Record<'queued' | 'running' | 'status' | 'candidate' | 'benchmarkStart' | 'benchmark' | 'submission'
  | 'final' | 'simulationStart' | 'simulation' | 'simulationError' | 'toolError' | 'toolCall' | 'toolResult' | 'stepStart' | 'stepFinish'
  | 'textDelta' | 'reasoningDelta' | 'error', string>>;
export const MATCH_MODE: Readonly<{ [Mode in 'solo' | 'duel']: Mode }>;
export const MATCH_OPERATION: Readonly<{ [Operation in 'benchmark' | 'match']: Operation }>;
export const MAX_MATCH_SEED: number;
export const PRIMARY_MATCH_SEAT: number;
export const MAX_REPLAY_PLAYERS: number;
export const REPLAY_FILE_EXTENSION: string;
export const SNAKE01_MATCH: Readonly<Record<'gameId' | 'candidatePlayerId' | 'baselinePlayerId' | 'systemBotUsername'
  | 'systemBotNickname' | 'botFile' | 'interfaceFile', string>>;
export const HTTP_METHOD: Readonly<Record<'get' | 'post', string>>;
export const HTTP_STATUS: Readonly<Record<'ok' | 'accepted' | 'badRequest' | 'unauthorized' | 'forbidden' | 'notFound'
  | 'methodNotAllowed' | 'conflict' | 'payloadTooLarge' | 'unsupportedMediaType' | 'unprocessableContent' | 'tooManyRequests'
  | 'internalServerError' | 'serviceUnavailable', number>>;
export const JSON_MEDIA_TYPE: string;
