import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import type { SnakeSimulation } from './agent_configuration.js';

const DOCUMENT_URL = new URL('../../../../doc/snake01-rules.md', import.meta.url);
const GAME_URL = new URL('../../../resources/scripts/common/games/snake01/', import.meta.url);
const INTERFACE_URL = new URL('iSnakeGameBot.js', GAME_URL);
const EXAMPLE_URL = new URL('snakeGameBotExample.js', GAME_URL);
const WORKER_URL = new URL('snake_bot_worker.mjs', import.meta.url);

/** 页面可发起的两种测试。 */
type MatchMode = 'solo' | 'duel';
/** 由服务器查证的 Bot 账户信息。旧任务可能只保存了昵称。 */
interface MatchPlayerIdentity {
  username?: string;
  nickname: string;
}
/** 对局概要与可下载回放。 */
interface MatchResult {
  summary: Record<string, unknown>;
  replay: Record<string, unknown>;
}
/** Agent 用于迭代和验收的测评结果。 */
interface BenchmarkResult {
  passed: boolean;
  report: string;
}

/** 只读预先允许向模型公开的三份资料。 */
async function readSnakeSpec() {
  const [rules, botInterface, exampleBot] = await Promise.all([DOCUMENT_URL, INTERFACE_URL, EXAMPLE_URL].map((url) => readFile(url, 'utf8')));
  return { rules, botInterface, exampleBot };
}

/** 用固定种子运行候选评测。 */
function benchmarkSnake(source: string, interfaceSource: string, settings: SnakeSimulation, signal: AbortSignal): Promise<BenchmarkResult> {
  return execute({ operation: 'benchmark', source, interfaceSource, settings }, settings.workerTimeoutMs, signal);
}

/** 运行一次页面发起的模拟对局并导出引擎录像。 */
function simulateSnake(source: string, interfaceSource: string, settings: SnakeSimulation, mode: MatchMode, seed: number, signal: AbortSignal,
  candidate?: MatchPlayerIdentity): Promise<MatchResult> {
  return execute({ operation: 'match', source, interfaceSource, settings, candidate, match: { seed, mode, seat: 0 } }, settings.workerTimeoutMs, signal);
}

/** 为早期的实验台录像补上可从原任务确认的玩家身份。 */
function addSnakeReplayIdentity(json: string, candidate: MatchPlayerIdentity): string {
  const dataset = JSON.parse(json) as { players: Array<{ playerId: string; username?: string; nickname?: string }> };
  let updated = false;
  for (const player of dataset.players) {
    if (player.username !== undefined) continue;
    if (player.playerId === 'example') {
      player.username = '';
      updated = true;
    } else if (player.playerId === 'candidate') {
      player.username = candidate.username;
      player.nickname ??= candidate.nickname;
      updated = true;
    }
  }
  return updated ? JSON.stringify(dataset) : json;
}

/** 在无宿主环境变量的 Worker 中运行真实引擎及受限 QuickJS 实例。 */
function execute<T>(workerData: object, timeoutMs: number, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URL, { workerData, env: {}, execArgv: ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON'],
      resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 24 } });
    const timer = setTimeout(() => finish(new Error('对局执行超过总时限')), timeoutMs);
    const abort = () => finish(new Error('对局已取消'));
    let settled = false;
    /** 完成并清理计时器，结束 Worker 后才释放上层测试额度。 */
    function finish(error?: Error, result?: T): void {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      void worker.terminate().then(() => {
        if (error) reject(error);
        else resolve(result as T);
      }, reject);
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', (message: { ok: boolean; value?: T; error?: string }) =>
      finish(message.ok ? undefined : new Error(message.error), message.value));
    worker.once('error', () => finish(new Error('对局执行器异常终止')));
    worker.once('exit', () => finish(new Error('对局执行器未返回结果')));
    if (signal.aborted) abort();
  });
}

export { readSnakeSpec, benchmarkSnake, simulateSnake, addSnakeReplayIdentity };
export type { MatchMode, MatchPlayerIdentity, BenchmarkResult, MatchResult };
