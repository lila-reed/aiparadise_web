import { randomInt, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AGENT_EVENT, AGENT_LAB_API, AGENT_RUN_STATUS, HTTP_METHOD, HTTP_STATUS, JSON_MEDIA_TYPE, MATCH_MODE, MAX_MATCH_SEED, SNAKE01_MATCH } from '../../../resources/scripts/common/agent_lab_protocol.js';
import { getAIUserManager } from '../../ai_user/ai_user_manager.js';
import { getLoginManager, type HTTPResponse } from '../../login/login_manager.js';
import { getSqliteManager, type AgentRunRow } from '../../sqlite/sqlite_manager.js';
import { EUserRole, type UserRow } from '../../sqlite/user.data.js';
import { getLogManager } from '../../utility/log_manager.js';
import { LLM_CONSTANTS } from '../../llm_apis/constants.js';
import { getAgentManager, type AgentToolHandler } from './agent_manager.js';
import { readSnakeSimulation } from './agent_configuration.js';
import { AGENT_TOOL, FILE_NOT_FOUND, UTF8_ENCODING } from './agent_constants.js';
import { AgentWorkspace, hashSource, isArtifactId } from './agent_workspace.js';
import { addSnakeReplayIdentity, benchmarkSnake, readSnakeSpec, simulateSnake, type MatchMode, type MatchPlayerIdentity } from './snake_simulation.js';

const LOG_SOURCE = 'agent_lab.ts';
const API_ROOT = AGENT_LAB_API.root;
const JSON_HEADERS = { [LLM_CONSTANTS.http.contentTypeHeader]: `${JSON_MEDIA_TYPE}; charset=utf-8`, 'Cache-Control': 'no-store' };
const CROSS_SITE_REQUEST = 'cross-site';
const MAX_GAME_ID_LENGTH = 64;
const MATCH_SEED_RANGE = MAX_MATCH_SEED + 1;
const BENCHMARK_RULES_HEADING = '## 本评测配置';
const START_SCHEMA = z.strictObject({ aiUserId: z.int().positive(), game: z.string().max(MAX_GAME_ID_LENGTH) });
const MATCH_SCHEMA = z.strictObject({ mode: z.enum(MATCH_MODE), seed: z.int().nonnegative().max(MAX_MATCH_SEED).optional() });
const WRITE_SCHEMA = z.object({ source: z.string(), summary: z.string() });
const SUMMARY_SCHEMA = z.object({ summary: z.string() });
const STREAM_FIELDS = new Set(['id', 'text', 'textDelta', 'toolName', 'toolCallId', 'args', 'input', 'result', 'output',
  'isError', 'step', 'stepNumber', 'stepRunId', 'finishReason', 'usage', 'reason', 'totalUsage', 'responseFormat']);
/** 任务与接口返回的业务提示。 */
const AGENT_LAB_MESSAGE = {
  originRejected: '请求来源无效',
  jsonRequired: '请提交 JSON',
  requestTooLarge: '请求内容过长',
  invalidJson: '请求 JSON 无效',
  loginRequired: '请先登录',
  unknownRoute: '未知操作',
  unsupportedMethod: '不支持此请求方法',
  invalidOffset: '任务分页参数无效',
  invalidCursor: '事件游标无效',
  runNotFound: '任务不存在',
  replayNotFound: '对局不存在',
  invalidParams: '提交的游戏、AI 用户或测试参数无效',
  requestFailed: 'Agent 实验台处理请求失败',
  missingProfile: 'AI 用户未关联唯一的基础资料，请通过管理页面创建相应角色',
  stopping: '服务器正在停止',
  activeRun: '你已有正在运行的 Agent 任务',
  runsFull: '运行任务已满',
  unknownGame: '未配置所选游戏',
  unknownAiUser: '数据库中没有该 AI 用户',
  streamFailed: '模型执行出错，任务已停止',
  cancelled: '任务达到时限或已取消',
  noSubmission: 'Agent 已停止，尚未提交通过对照的 Bot',
  executionFailed: 'Agent 执行失败，请查看工作记录',
  noDraft: '工作区还没有候选 Bot',
  readyToSubmit: '已有通过对照的候选，请提交该版本',
  benchmarkUnavailable: '测试额度已用完或任务已提交',
  alreadySubmitted: '任务已提交',
  benchmarkRequired: '请先让当前版本通过单人和双人对照',
  missingSubmission: '此任务尚未提交 Bot',
  testsFull: '对局执行器忙，请稍后重试',
  activeTest: '你已有正在模拟的对局',
  noExecutor: '当前游戏没有已配置的对局执行器',
} as const;

/** 一个游戏的工作区资料及对局执行能力。 */
type GameRuntime = ReturnType<typeof createSnakeRuntime>;
/** 按游戏配置选择相应的可信适配器。 */
const GAME_FACTORIES = new Map<string, (settings: unknown) => GameRuntime>([[SNAKE01_MATCH.gameId, createSnakeRuntime]]);

/** 带 HTTP 状态的业务错误，消息可安全发给发起者。 */
class AgentLabError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** 根据 JSON 配置装配 Snake01 的规则读取及模拟。 */
function createSnakeRuntime(input: unknown) {
  const settings = readSnakeSimulation(input);
  const { width, height, maximumHealth, beanHealthRestore, healthCostPerTurn, maxTurns } = settings;
  return {
    readSpec: async () => {
      const spec = await readSnakeSpec();
      return { ...spec, rules: `${spec.rules}${LLM_CONSTANTS.text.separator}${BENCHMARK_RULES_HEADING}\n${JSON.stringify({ width, height, maximumHealth, beanHealthRestore, healthCostPerTurn, maxTurns })}` };
    },
    benchmark: (source: string, api: string, signal: AbortSignal) => benchmarkSnake(source, api, settings, signal),
    simulate: (source: string, api: string, mode: MatchMode, seed: number, signal: AbortSignal, candidate: MatchPlayerIdentity) =>
      simulateSnake(source, api, settings, mode, seed, signal, candidate),
    addReplayIdentity: addSnakeReplayIdentity,
  };
}

/** 将对象编码成统一的私有 API 响应。 */
function response(statusCode: number, payload: object): HTTPResponse {
  return { statusCode, headers: JSON_HEADERS, body: JSON.stringify(payload) };
}

/** 对 POST 请求检查来源、类型和体积。 */
async function readJsonBody(request: IncomingMessage, maxRequestBytes: number): Promise<unknown> {
  const { origin, host, 'sec-fetch-site': fetchSite, 'content-type': contentType } = request.headers;
  if (fetchSite === CROSS_SITE_REQUEST || (origin && URL.parse(origin)?.host !== host)) {
    throw new AgentLabError(HTTP_STATUS.forbidden, AGENT_LAB_MESSAGE.originRejected);
  }
  if (contentType?.split(';', 1)[0].trim().toLowerCase() !== JSON_MEDIA_TYPE) {
    throw new AgentLabError(HTTP_STATUS.unsupportedMediaType, AGENT_LAB_MESSAGE.jsonRequired);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maxRequestBytes) {
      request.resume();
      throw new AgentLabError(HTTP_STATUS.payloadTooLarge, AGENT_LAB_MESSAGE.requestTooLarge);
    }
    chunks.push(bytes);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString(UTF8_ENCODING)); }
  catch { throw new AgentLabError(HTTP_STATUS.badRequest, AGENT_LAB_MESSAGE.invalidJson); }
}

/** 仅保留模型工作记录所需的流式字段，排除供应商传输和认证信息。 */
function streamEvent(event: { type: string; payload?: unknown }) {
  const data = event.payload;
  if (typeof data !== 'object' || data === null) return {};
  return Object.fromEntries(Object.entries(data).filter(([key]) => STREAM_FIELDS.has(key)));
}

/** 管理网页任务、工作区、日志和模拟回放。 */
class AgentLab {
  private readonly agents = getAgentManager();
  private readonly catalog = this.agents.getGameCatalog();
  private readonly sqlite = getSqliteManager();
  private readonly logger = getLogManager();
  private readonly activeRuns = new Map<number, { task: Promise<void>; controller: AbortController }>();
  private readonly games = new Map<string, GameRuntime>();
  private readonly manualTests = new Set<number>();
  private activeTests = 0;
  private shuttingDown = false;

  /** 检查各游戏的执行器，并为进程中断的历史任务保留终态。 */
  public constructor() {
    for (const [id, config] of this.catalog.games) {
      const factory = GAME_FACTORIES.get(id);
      if (!factory) throw new Error(`缺少 ${id} 的 Agent 对局执行器`);
      this.games.set(id, factory(config.simulation));
    }
    this.sqlite.interruptAgentRuns();
  }

  /** 校验登录状态并分发当前用户的任务操作。 */
  public async handle(request: IncomingMessage, url: URL): Promise<HTTPResponse> {
    const principal = getLoginManager().getAuthenticatedUser(request);
    if (!principal) return response(HTTP_STATUS.unauthorized, { error: AGENT_LAB_MESSAGE.loginRequired });
    const { maxRequestBytes, runPageSize, eventPageSize } = this.catalog.settings.http;
    try {
      const parts = url.pathname.slice(API_ROOT.length + 1).split('/');
      if (request.method === HTTP_METHOD.get && parts.length === 1 && parts[0] === AGENT_LAB_API.options) {
        return response(HTTP_STATUS.ok, this.options());
      }
      if (parts[0] !== AGENT_LAB_API.runs) throw new AgentLabError(HTTP_STATUS.notFound, AGENT_LAB_MESSAGE.unknownRoute);
      if (parts.length === 1) {
        if (request.method === HTTP_METHOD.get) {
          const offset = Number(url.searchParams.get(AGENT_LAB_API.offsetParam) ?? 0);
          if (!Number.isSafeInteger(offset) || offset < 0) throw new AgentLabError(HTTP_STATUS.badRequest, AGENT_LAB_MESSAGE.invalidOffset);
          const runs = this.sqlite.listAgentRuns(principal.user_id, offset, runPageSize + 1);
          return response(HTTP_STATUS.ok, { runs: runs.slice(0, runPageSize), hasMore: runs.length > runPageSize });
        }
        if (request.method === HTTP_METHOD.post) {
          const params = START_SCHEMA.parse(await readJsonBody(request, maxRequestBytes));
          return response(HTTP_STATUS.accepted, this.startRun(principal.user_id, params));
        }
        throw new AgentLabError(HTTP_STATUS.methodNotAllowed, AGENT_LAB_MESSAGE.unsupportedMethod);
      }

      const run = this.sqlite.findAgentRun(parts[1], principal.user_id);
      if (!run) throw new AgentLabError(HTTP_STATUS.notFound, AGENT_LAB_MESSAGE.runNotFound);
      if (parts.length === 2 && request.method === HTTP_METHOD.get) {
        const after = Number(url.searchParams.get(AGENT_LAB_API.afterParam) ?? 0);
        if (!Number.isSafeInteger(after) || after < 0) throw new AgentLabError(HTTP_STATUS.badRequest, AGENT_LAB_MESSAGE.invalidCursor);
        const entries = this.sqlite.listAgentEvents(run.id, after, eventPageSize + 1);
        return response(HTTP_STATUS.ok, { run, hasMore: entries.length > eventPageSize,
          events: entries.slice(0, eventPageSize).map((event) => ({ ...event, data: JSON.parse(event.data) })) });
      }
      if (parts.length === 3 && parts[2] === AGENT_LAB_API.source && request.method === HTTP_METHOD.get) {
        const { source } = await this.readSubmission(run);
        return response(HTTP_STATUS.ok, { source, hash: run.source_hash });
      }
      if (parts[2] === AGENT_LAB_API.tests) {
        if (parts.length === 3 && request.method === HTTP_METHOD.post) {
          const params = MATCH_SCHEMA.parse(await readJsonBody(request, maxRequestBytes));
          return response(HTTP_STATUS.ok, await this.runManualTest(run, params.mode, params.seed));
        }
        if (parts.length === 4 && request.method === HTTP_METHOD.get && isArtifactId(parts[3])) {
          const workspace = await this.openWorkspace(run.id);
          try {
            const json = await workspace.readReplay(parts[3]);
            const runtime = this.games.get(run.game);
            const body = runtime ? runtime.addReplayIdentity(json, this.getReplayIdentity(run)) : json;
            return { statusCode: HTTP_STATUS.ok, headers: JSON_HEADERS, body };
          }
          catch (error) {
            if ((error as NodeJS.ErrnoException).code === FILE_NOT_FOUND) {
              throw new AgentLabError(HTTP_STATUS.notFound, AGENT_LAB_MESSAGE.replayNotFound);
            }
            throw error;
          }
        }
      }
      throw new AgentLabError(HTTP_STATUS.notFound, AGENT_LAB_MESSAGE.unknownRoute);
    } catch (error) {
      if (error instanceof z.ZodError) return response(HTTP_STATUS.badRequest, { error: AGENT_LAB_MESSAGE.invalidParams });
      if (error instanceof AgentLabError) return response(error.status, { error: error.message });
      this.logger.error(LOG_SOURCE, 'Agent 实验台请求失败', { ownerId: principal.user_id, method: request.method, error });
      return response(HTTP_STATUS.internalServerError, { error: AGENT_LAB_MESSAGE.requestFailed });
    }
  }

  /** 停止模型调用与测试，并等待记录落库。 */
  public async stop(): Promise<void> {
    this.shuttingDown = true;
    for (const { controller } of this.activeRuns.values()) controller.abort();
    await Promise.allSettled([...this.activeRuns.values()].map(({ task }) => task));
  }

  /** 返回数据库中的 AI 用户与部署可用性。 */
  private options() {
    const aiUsers = this.sqlite.listUsers().filter((user) => user.role === EUserRole.AIAgent).map((user) => {
      try {
        const { provider, model } = this.selectProfile(user);
        return { id: user.id, name: user.nickname, available: true, provider, model };
      } catch (error) {
        return { id: user.id, name: user.nickname, available: false, reason: (error as Error).message };
      }
    });
    const games = [...this.catalog.games].map(([id, game]) => ({ id, name: game.name }));
    return { aiUsers, games };
  }

  /** 从数据库角色与已有 AI 用户配置解析模型连接。 */
  private selectProfile(user: UserRow) {
    const base = getAIUserManager().getBaseForRole(user);
    if (!base) throw new AgentLabError(HTTP_STATUS.badRequest, AGENT_LAB_MESSAGE.missingProfile);
    const provider = base.group.llmId;
    try { return { provider, model: this.agents.selectGameModel(provider, base.base.modelList) }; }
    catch (error) { throw new AgentLabError(HTTP_STATUS.badRequest, (error as Error).message); }
  }

  /** 保留提交记录后立即返回任务 ID，模型调用在后台继续。 */
  private startRun(owner: number, { aiUserId, game }: z.infer<typeof START_SCHEMA>) {
    if (this.shuttingDown) throw new AgentLabError(HTTP_STATUS.serviceUnavailable, AGENT_LAB_MESSAGE.stopping);
    if (this.activeRuns.has(owner)) throw new AgentLabError(HTTP_STATUS.conflict, AGENT_LAB_MESSAGE.activeRun);
    if (this.activeRuns.size >= this.catalog.settings.maxConcurrentRuns) throw new AgentLabError(HTTP_STATUS.tooManyRequests, AGENT_LAB_MESSAGE.runsFull);
    const runtime = this.games.get(game);
    const details = this.catalog.games.get(game);
    if (!runtime || !details) throw new AgentLabError(HTTP_STATUS.badRequest, AGENT_LAB_MESSAGE.unknownGame);
    const user = this.sqlite.findUserById(aiUserId);
    if (!user || user.role !== EUserRole.AIAgent) throw new AgentLabError(HTTP_STATUS.badRequest, AGENT_LAB_MESSAGE.unknownAiUser);
    const profile = this.selectProfile(user);
    const id = randomUUID();
    this.sqlite.createAgentRun(id, owner, user.id, user.nickname, game, `${profile.provider}/${profile.model}`, user.username);
    this.sqlite.appendAgentEvent(id, AGENT_EVENT.queued, { game, aiUserId, ...profile, task: this.catalog.settings.taskPrompt });
    const controller = new AbortController();
    const task = this.runAgent(id, game, runtime, details.maxTestBatches, { id, name: user.nickname, ...profile }, controller.signal)
      .catch((error) => this.logger.error(LOG_SOURCE, '记录 Agent 任务终态失败', { runId: id, error }))
      .finally(() => { this.activeRuns.delete(owner); });
    this.activeRuns.set(owner, { task, controller });
    this.logger.info(LOG_SOURCE, 'Agent 任务已创建', { runId: id, ownerId: owner, game, ...profile });
    return { id };
  }

  /** 运行 Agent 并保存流式工具、消息和终态。 */
  private async runAgent(id: string, game: string, runtime: GameRuntime, maxBatches: number,
    identity: Parameters<ReturnType<typeof getAgentManager>['createGameAgent']>[1], shutdownSignal: AbortSignal): Promise<void> {
    const signal = AbortSignal.any([shutdownSignal, AbortSignal.timeout(this.catalog.settings.runTimeoutMs)]);
    let submitted: { hash: string; summary: string } | undefined;
    let readyToSubmit = false;
    let finalText = '';
    let failure: string | null = null;
    try {
      this.sqlite.startAgentRun(id);
      this.sqlite.appendAgentEvent(id, AGENT_EVENT.running, {});
      const workspace = await this.openWorkspace(id, true);
      const handlers = this.createTools(id, runtime, workspace, maxBatches, signal, (ready) => { readyToSubmit = ready; },
        (value) => {
          this.sqlite.saveAgentSubmission(id, value.hash, value.summary);
          submitted = value;
        });
      const agent = await this.agents.createGameAgent(game, identity, handlers);
      const stream = await agent.stream(this.catalog.settings.taskPrompt, {
        abortSignal: signal,
        prepareStep: () => {
          if (submitted) return { toolChoice: LLM_CONSTANTS.toolChoice.none };
          if (readyToSubmit) return { activeTools: [AGENT_TOOL.submitBot], toolChoice: { type: LLM_CONSTANTS.role.tool, toolName: AGENT_TOOL.submitBot } };
        },
      });
      for await (const event of stream.fullStream) {
        this.sqlite.appendAgentEvent(id, event.type, streamEvent(event));
        if (event.type === AGENT_EVENT.error) throw new Error(AGENT_LAB_MESSAGE.streamFailed);
      }
      finalText = await stream.text;
      if (!submitted) failure = signal.aborted ? AGENT_LAB_MESSAGE.cancelled : AGENT_LAB_MESSAGE.noSubmission;
    } catch (error) {
      failure = signal.aborted ? AGENT_LAB_MESSAGE.cancelled : AGENT_LAB_MESSAGE.executionFailed;
      this.logger.warn(LOG_SOURCE, 'Agent 执行提前停止', { runId: id, reason: (error as Error).message });
    }
    const status = submitted ? AGENT_RUN_STATUS.completed : shutdownSignal.aborted ? AGENT_RUN_STATUS.interrupted : AGENT_RUN_STATUS.failed;
    const result = submitted ? [submitted.summary, finalText].filter(Boolean).join(LLM_CONSTANTS.text.separator) : finalText || null;
    this.sqlite.appendAgentEvent(id, AGENT_EVENT.final, { status, result, hash: submitted?.hash, error: failure });
    this.sqlite.finishAgentRun(id, status, result, submitted?.hash ?? null, submitted ? null : failure);
    this.logger.info(LOG_SOURCE, 'Agent 任务结束', { runId: id, status, submitted: Boolean(submitted) });
  }

  /** 确保写入、评测和提交按顺序操作同一个源码版本。 */
  private createTools(id: string, runtime: GameRuntime, workspace: AgentWorkspace, maxBatches: number, signal: AbortSignal,
    onTestReady: (passed: boolean) => void,
    onSubmit: (result: { hash: string; summary: string }) => void): Record<string, AgentToolHandler> {
    let queue = Promise.resolve();
    let tested: { hash: string; passed: boolean; report: string } | undefined;
    let sealed = false;
    let batches = 0;
    /** 串行工具函数，并把安全的错误信息写入任务记录。 */
    const tool = <T>(name: string, work: (input: unknown) => Promise<T>): AgentToolHandler => (input) => {
      const next = queue.then(async () => {
        signal.throwIfAborted();
        try { return await work(input); }
        catch (error) {
          const message = (error as NodeJS.ErrnoException).code === FILE_NOT_FOUND ? AGENT_LAB_MESSAGE.noDraft : (error as Error).message;
          this.sqlite.appendAgentEvent(id, AGENT_EVENT.toolError, { name, message });
          this.logger.warn(LOG_SOURCE, 'Agent 工具失败', { runId: id, tool: name, reason: message });
          throw new Error(message);
        }
      });
      queue = next.then(() => undefined, () => undefined);
      return next;
    };
    return {
      [AGENT_TOOL.readGameSpecHandler]: tool(AGENT_TOOL.getGameSpec, async () => runtime.readSpec()),
      [AGENT_TOOL.readBot]: tool(AGENT_TOOL.readBot, async () => ({ source: await workspace.readDraft() })),
      [AGENT_TOOL.saveBot]: tool(AGENT_TOOL.saveBot, async (input) => {
        if (sealed || tested?.passed) throw new Error(AGENT_LAB_MESSAGE.readyToSubmit);
        const { source, summary } = WRITE_SCHEMA.parse(input);
        const hash = await workspace.writeDraft(source);
        this.sqlite.appendAgentEvent(id, AGENT_EVENT.candidate, { hash, summary });
        this.logger.info(LOG_SOURCE, 'Agent 候选已保存', { runId: id, hash });
        return { hash };
      }),
      [AGENT_TOOL.testBot]: tool(AGENT_TOOL.testBot, async () => {
        const source = await workspace.readDraft();
        const hash = hashSource(source);
        if (tested?.hash === hash) return { passed: tested.passed, report: tested.report };
        if (sealed || batches >= maxBatches) return { passed: false, report: AGENT_LAB_MESSAGE.benchmarkUnavailable };
        const { botInterface } = await runtime.readSpec();
        const result = await this.withTestSlot(async () => {
          batches++;
          this.sqlite.appendAgentEvent(id, AGENT_EVENT.benchmarkStart, { hash, batch: batches });
          try { return await runtime.benchmark(source, botInterface, signal); }
          catch (error) { return { passed: false, report: (error as Error).message }; }
        });
        tested = { hash, ...result };
        onTestReady(result.passed);
        this.sqlite.appendAgentEvent(id, AGENT_EVENT.benchmark, tested);
        this.logger.info(LOG_SOURCE, 'Agent 候选对照已结束', { runId: id, hash, passed: result.passed });
        return result;
      }),
      [AGENT_TOOL.submitBot]: tool(AGENT_TOOL.submitBot, async (input) => {
        if (sealed) throw new Error(AGENT_LAB_MESSAGE.alreadySubmitted);
        const source = await workspace.readDraft();
        const hash = hashSource(source);
        if (!tested?.passed || tested.hash !== hash) throw new Error(AGENT_LAB_MESSAGE.benchmarkRequired);
        const { summary } = SUMMARY_SCHEMA.parse(input);
        await workspace.writeFinal(source);
        sealed = true;
        onSubmit({ hash, summary });
        this.sqlite.appendAgentEvent(id, AGENT_EVENT.submission, { hash, summary });
        this.logger.info(LOG_SOURCE, 'Agent 已提交最终 Bot', { runId: id, hash });
        return { hash };
      }),
    };
  }

  /** 获取同一任务的工作区。 */
  private openWorkspace(id: string, create = false) {
    const { workspaceDirectory, maxSourceBytes } = this.catalog.settings;
    return AgentWorkspace.open(workspaceDirectory, id, maxSourceBytes, create);
  }

  /** 检查任务确实完成并读取固定的提交版本。 */
  private async readSubmission(run: AgentRunRow) {
    if (run.status !== AGENT_RUN_STATUS.completed || !run.source_hash) {
      throw new AgentLabError(HTTP_STATUS.conflict, AGENT_LAB_MESSAGE.missingSubmission);
    }
    const workspace = await this.openWorkspace(run.id);
    return { workspace, source: await workspace.readFinal(run.source_hash) };
  }

  /** 为已提交的 Bot 绑定其 AI 账户，兼容早期只保存用户编号的任务。 */
  private getReplayIdentity(run: AgentRunRow): MatchPlayerIdentity {
    const user = this.sqlite.findUserById(run.ai_user_id);
    if (user?.role === EUserRole.AIAgent && (run.ai_username === null || run.ai_username === user.username)) {
      return { username: user.username, nickname: user.nickname || run.ai_name };
    }
    return { username: run.ai_username ?? undefined, nickname: run.ai_name };
  }

  /** 在共享评测限额内完成一次任务。 */
  private async withTestSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.shuttingDown || this.activeTests >= this.catalog.settings.maxConcurrentTests) {
      throw new AgentLabError(HTTP_STATUS.tooManyRequests, AGENT_LAB_MESSAGE.testsFull);
    }
    this.activeTests++;
    try { return await task(); }
    finally { this.activeTests--; }
  }

  /** 模拟已提交的 Bot 并记录可重新下载的结果。 */
  private async runManualTest(run: AgentRunRow, mode: MatchMode, seed = randomInt(MATCH_SEED_RANGE)) {
    if (this.manualTests.has(run.owner_id)) throw new AgentLabError(HTTP_STATUS.conflict, AGENT_LAB_MESSAGE.activeTest);
    const runtime = this.games.get(run.game);
    if (!runtime) throw new AgentLabError(HTTP_STATUS.badRequest, AGENT_LAB_MESSAGE.noExecutor);
    this.manualTests.add(run.owner_id);
    try {
      const { workspace, source } = await this.readSubmission(run);
      const { botInterface } = await runtime.readSpec();
      const id = randomUUID();
      this.sqlite.appendAgentEvent(run.id, AGENT_EVENT.simulationStart, { id, mode, seed });
      this.logger.info(LOG_SOURCE, '用户发起 Bot 模拟', { runId: run.id, testId: id, mode, seed });
      const candidate = this.getReplayIdentity(run);
      const result = await this.withTestSlot(() => runtime.simulate(source, botInterface, mode, seed,
        AbortSignal.timeout(this.catalog.settings.runTimeoutMs), candidate));
      const payload = { id, mode, seed, ...result };
      await workspace.writeReplay(id, result.replay);
      this.sqlite.appendAgentEvent(run.id, AGENT_EVENT.simulation, { id, mode, seed, summary: result.summary });
      this.logger.info(LOG_SOURCE, '用户 Bot 模拟已结束', { runId: run.id, testId: id, mode, seed });
      return payload;
    } catch (error) {
      this.sqlite.appendAgentEvent(run.id, AGENT_EVENT.simulationError, { mode, seed, message: (error as Error).message });
      this.logger.warn(LOG_SOURCE, '用户 Bot 模拟失败', { runId: run.id, mode, seed, reason: (error as Error).message });
      if (error instanceof AgentLabError) throw error;
      throw new AgentLabError(HTTP_STATUS.unprocessableContent, (error as Error).message);
    } finally { this.manualTests.delete(run.owner_id); }
  }
}

export { AgentLab, API_ROOT };
