import { z } from 'zod';
import { createAnthropic } from '@ai-sdk/anthropic';
import type { Agent } from '@mastra/core/agent';
import type { OpenAICompatibleConfig } from '@mastra/core/llm';
import { Mastra } from '@mastra/core/mastra';
import { createSkill } from '@mastra/core/skills';
import { createTool, type ToolExecutionContext } from '@mastra/core/tools';
import { LLMConfig } from '../../llm_apis/config.js';
import { LLM_CONSTANTS } from '../../llm_apis/constants.js';
import { getLogManager } from '../../utility/log_manager.js';
import { loadAgentCatalog, loadGameCatalog, type AgentCatalog, type AgentDefinition, type GameCatalog } from './agent_configuration.js';
import { AGENT_TOOL, UNLIMITED_AGENT_LIMIT } from './agent_constants.js';
import { AgentsConfig } from './wrappers/agents.config.js';
import { createMastraAgent } from './wrappers/agents.js';

const MASTRA_CHAT_API = 'chat';
const ANTHROPIC_MESSAGES_PATH_SUFFIX = '/messages';
const LOG_SOURCE_FILE = 'agent_manager.ts';

/** 服务端注册的工具实现，输入和返回值由配置中的 Schema 校验。 */
type AgentToolHandler = (input: unknown, context: ToolExecutionContext) => unknown;

/** 数据库 AI 用户对应的模型选择。 */
interface GameAgentIdentity {
  /** 仅在宿主指定的本次任务中使用的 Agent ID。 */
  id: string;
  /** 数据库昵称。 */
  name: string;
  /** AI 基础组关联的 llms.json 服务商 ID。 */
  provider: string;
  /** AI 基础资料允许的模型。 */
  model?: string;
}

/** 初始化单例时可传入的服务端依赖。 */
interface AgentManagerOptions {
  /** 可选的独立 Agent 配置，供旧调用者和测试使用。 */
  configUrl?: URL;
  /** 游戏 Agent 主配置的地址，默认读取 server/config/mastra_agents.json。 */
  gameConfigUrl?: URL;
  /** LLM 服务商目录，默认读取 server/config/llms.json。 */
  llmConfig?: LLMConfig;
  /** JSON 工具定义可以引用的函数，名称必须显式注册。 */
  toolHandlers?: Readonly<Record<string, AgentToolHandler>>;
}

/** 按配置装配并缓存原生 Mastra Agent。 */
class AgentManager {
  /** 同一目录下的 Agent 共用一个 Mastra 实例。 */
  private readonly mastra = new Mastra();
  /** 保存进行中和已完成的构建，避免并发调用重复注册 Agent。 */
  private readonly agents = new Map<string, Promise<Agent>>();

  /** 保存已经校验的配置及宿主工具注册表，由初始化函数调用。 */
  private constructor(
    private readonly catalog: AgentCatalog,
    private readonly llmConfig: LLMConfig,
    private readonly toolHandlers: Readonly<Record<string, AgentToolHandler>>,
    private readonly gameCatalog?: GameCatalog,
  ) {}

  /** 加载配置以及宿主传入的依赖。 */
  public static async load(options: AgentManagerOptions): Promise<AgentManager> {
    const [catalog, llmConfig, games] = await Promise.all([
      options.configUrl ? loadAgentCatalog(options.configUrl) : { instructions: {}, skills: {}, tools: {}, agents: {} },
      options.llmConfig ?? LLMConfig.load(),
      options.configUrl && !options.gameConfigUrl ? undefined : loadGameCatalog(options.gameConfigUrl),
    ]);
    const manager = new AgentManager(catalog, llmConfig, { ...options.toolHandlers }, games);
    getLogManager().info(LOG_SOURCE_FILE, 'Agent 管理器已就绪', {
      agentCount: Object.keys(catalog.agents).length, gameCount: games?.games.size ?? 0,
    });
    return manager;
  }

  /** 提供游戏列表和运行设置，以供工作区管理器使用。 */
  public getGameCatalog(): GameCatalog {
    if (!this.gameCatalog) throw new Error('未加载游戏 Agent 配置');
    return this.gameCatalog;
  }

  /** 选择该 AI 资料允许的服务商模型，并检查部署配置。 */
  public selectGameModel(providerId: string, allowedModels?: string[]): string {
    const provider = this.llmConfig.getProvider(providerId).definition;
    const model = allowedModels?.length
      ? allowedModels.find((name) => provider.models.includes(name))
      : provider.default_model;
    if (!model) throw new Error('AI 资料未配置可用模型');
    this.resolveModel(providerId, model);
    return model;
  }

  /** 生成可持久化的构建参数，模型连接与工具执行函数由宿主在运行时绑定。 */
  public getGameAgentInput(gameId: string, identity: GameAgentIdentity) {
    const catalog = this.getGameCatalog();
    const game = catalog.games.get(gameId);
    if (!game) throw new Error(`不支持的游戏：${gameId}`);
    const { modelId, modelSettings } = this.resolveModelSelection(identity.provider, identity.model);
    const { providerOptions, modelMaxRetries, taskPrompt, runTimeoutMs } = catalog.settings;
    const { maxTestBatches, matchesPerTest } = game;
    const testsEnabled = matchesPerTest >= 1;
    const testInstructions = testsEnabled
      ? `保存草稿后调用 test_bot，每批测试 ${matchesPerTest} 局。第一次通过后立即调用 submit_bot。remainingBatches 为 null 表示批次不限，为 0 表示额度已用完。`
      : '本任务已关闭测试。用 save_bot 保存草稿后直接调用 submit_bot 提交。';
    return {
      /** 当前任务对应的 Agent ID。 */
      id: identity.id,
      /** Agent 的展示名称。 */
      name: identity.name,
      /** 任务使用的游戏配置 ID。 */
      game: gameId,
      /** 模型服务商和实际选择的模型 ID。 */
      model: { provider: identity.provider, name: modelId },
      /** 完整的系统指令。 */
      instructions: [...game.instructions, testInstructions].join(LLM_CONSTANTS.text.separator),
      /** 按配置顺序提供的技能。 */
      skills: game.skills.map((name) => {
        const { description, instructions } = catalog.skills[name];
        return { name, description, instructions: instructions.join(LLM_CONSTANTS.text.separator) };
      }),
      /** 以工具 ID 为键的工具定义及 JSON Schema。 */
      tools: Object.fromEntries(game.tools
        .filter((id) => testsEnabled || catalog.tools[id].handler !== AGENT_TOOL.testBot)
        .map((id) => [id, catalog.tools[id]])),
      /** 传给 Mastra 的默认运行参数。 */
      defaultOptions: {
        maxSteps: game.maxSteps,
        modelSettings: { ...modelSettings, maxOutputTokens: game.maxOutputTokens },
        providerOptions: Object.hasOwn(providerOptions, identity.provider)
          ? { [identity.provider]: providerOptions[identity.provider] }
          : undefined,
      },
      /** 模型请求的重试上限。 */
      maxRetries: modelMaxRetries,
      /** 实验台传入的任务提示和运行预算。 */
      runOptions: { taskPrompt, runTimeoutMs, maxTestBatches, matchesPerTest },
    };
  }

  /** 使用已保存的构建参数，并绑定本次任务的模型连接和工具实现。 */
  public async createGameAgent(input: GameAgentInput, handlers: Record<string, AgentToolHandler>): Promise<Agent> {
    const { id, name, instructions, model: selection, skills, tools, defaultOptions, maxRetries } = input;
    const logDetails = { runId: id, game: input.game, provider: selection.provider, model: selection.name };
    try {
      const { model } = this.resolveModel(selection.provider, selection.name);
      const { maxSteps, modelSettings: { maxOutputTokens, ...sampling }, providerOptions } = defaultOptions;
      const agent = await createMastraAgent(new AgentsConfig({
        id, name, instructions, model, maxRetries,
        defaultOptions: {
          // 显式传入停止条件，避免 Mastra 在省略 maxSteps 时使用默认步数。
          ...(maxSteps === UNLIMITED_AGENT_LIMIT ? { stopWhen: () => false } : { maxSteps }),
          modelSettings: maxOutputTokens === UNLIMITED_AGENT_LIMIT ? sampling : { ...sampling, maxOutputTokens },
          providerOptions,
        },
        mastra: this.mastra,
        skills: skills.map((skill) => createSkill(skill)),
        tools: Object.fromEntries(Object.entries(tools).map(([toolId, tool]) => [toolId, this.createConfiguredTool(toolId, tool, handlers)])),
      }));
      getLogManager().info(LOG_SOURCE_FILE, '游戏 Agent 已构建', logDetails);
      return agent;
    } catch (error) {
      getLogManager().error(LOG_SOURCE_FILE, '构建游戏 Agent 失败', {
        ...logDetails, errorType: error instanceof Error ? error.name : typeof error,
      });
      throw error;
    }
  }

  /** 按 ID 获取或构建 Agent，构建失败后允许重试。 */
  public async getAgent(agentId: string): Promise<Agent> {
    if (!Object.hasOwn(this.catalog.agents, agentId)) throw new Error(`未配置 Mastra Agent：${agentId}`);
    const cached = this.agents.get(agentId);
    if (cached) return cached;

    const definition = this.catalog.agents[agentId];
    const pending = this.buildAgent(agentId, definition).catch((error: unknown) => {
      this.agents.delete(agentId);
      getLogManager().error(LOG_SOURCE_FILE, '构建 Mastra Agent 失败', {
        agentId, provider: definition.model.provider, model: definition.model.name,
        errorType: error instanceof Error ? error.name : typeof error,
      });
      throw error;
    });
    this.agents.set(agentId, pending);
    return pending;
  }

  /** 按声明顺序拼装指令段落。 */
  private composeInstructions(parts: string[]): string {
    return parts.map((part) => this.catalog.instructions[part]).join(LLM_CONSTANTS.text.separator);
  }

  /** 将 JSON 工具声明和对应的服务端实现绑定成原生 Mastra Tool。 */
  private createConfiguredTool(toolId: string, tool = this.catalog.tools[toolId], handlers = this.toolHandlers) {
    const handler = Object.hasOwn(handlers, tool.handler) ? handlers[tool.handler] : undefined;
    if (typeof handler !== 'function') throw new Error(`工具 ${toolId} 未注册处理器 ${tool.handler}`);
    return createTool({
      id: toolId,
      description: tool.description,
      inputSchema: z.fromJSONSchema(tool.inputSchema),
      outputSchema: z.fromJSONSchema(tool.outputSchema),
      execute: async (input, context) => handler(input, context),
    });
  }

  /** 创建原生 Agent 并向共享 Mastra 实例注册。 */
  private async buildAgent(agentId: string, definition: AgentDefinition): Promise<Agent> {
    const { model, modelSettings } = this.resolveModel(definition.model.provider, definition.model.name);

    const skills = definition.skills?.map((name) => {
      const skill = this.catalog.skills[name];
      return createSkill({ name, description: skill.description, instructions: this.composeInstructions(skill.instructions) });
    });
    const tools = definition.tools?.map((toolId) => [toolId, this.createConfiguredTool(toolId)] as const);
    const agents = await Promise.all((definition.subagents ?? []).map(async (id) => [id, await this.getAgent(id)] as const));
    const defaults = definition.defaultOptions;
    const agent = await createMastraAgent(new AgentsConfig({
      id: agentId,
      name: definition.name,
      description: definition.description,
      instructions: this.composeInstructions(definition.instructions),
      model,
      skills,
      tools: tools && Object.fromEntries(tools),
      agents: Object.fromEntries(agents),
      requestContextSchema: definition.requestContextSchema && z.fromJSONSchema(definition.requestContextSchema),
      maxRetries: definition.maxRetries,
      defaultOptions: {
        ...defaults,
        modelSettings: {
          ...modelSettings,
          ...defaults?.modelSettings,
        },
      },
    }));
    this.mastra.addAgent(agent);
    getLogManager().info(LOG_SOURCE_FILE, 'Mastra Agent 已注册', {
      agentId, provider: definition.model.provider, model: definition.model.name, subagentCount: agents.length,
    });
    return agent;
  }

  /** 从 llms.json 读取模型选择和请求默认值，无需读取认证凭据。 */
  private resolveModelSelection(providerId: string, name?: string) {
    const provider = this.llmConfig.getProvider(providerId).definition;
    const modelId = name ?? provider.default_model;
    if (!provider.models.includes(modelId)) throw new Error(`未配置模型 ${providerId}/${modelId}`);
    const endpoint = provider.client_urls.completions;
    const suffix = LLM_CONSTANTS.endpoint.chatCompletions;
    if (endpoint?.endsWith(suffix)) {
      const defaults = provider.client_config.completions.default_request;
      return { provider, modelId, protocol: LLM_CONSTANTS.provider.completions, url: endpoint.slice(0, -suffix.length),
        modelSettings: { temperature: defaults?.temperature, topP: defaults?.top_p,
          maxOutputTokens: defaults?.max_completion_tokens ?? defaults?.max_tokens } };
    }
    const messagesUrl = provider.client_urls.anthropic;
    const messagesSuffix = ANTHROPIC_MESSAGES_PATH_SUFFIX;
    if (!messagesUrl?.endsWith(messagesSuffix)) throw new Error(`服务商 ${providerId} 未配置可用的工具调用协议`);
    const defaults = provider.client_config.anthropic.default_request;
    return { provider, modelId, protocol: LLM_CONSTANTS.provider.anthropic, url: messagesUrl.slice(0, -messagesSuffix.length),
      modelSettings: { temperature: defaults?.temperature, topP: defaults?.top_p, maxOutputTokens: defaults?.max_tokens } };
  }

  /** 在服务端绑定模型连接及认证凭据。 */
  private resolveModel(providerId: string, name?: string) {
    const { provider, modelId, protocol, url, modelSettings } = this.resolveModelSelection(providerId, name);
    const apiKey = process.env[provider.api_key_env];
    if (!apiKey) throw new Error('该 AI 用户的模型凭据未配置');
    if (protocol === LLM_CONSTANTS.provider.completions) {
      const { headers } = provider.client_config.completions;
      const model: OpenAICompatibleConfig = { providerId, modelId, api: MASTRA_CHAT_API, url, apiKey, headers };
      return { model, modelSettings };
    }
    const { headers, anthropic_version: version } = provider.client_config.anthropic;
    const model = createAnthropic({ apiKey, baseURL: url,
      headers: { ...headers, ...(version ? { [LLM_CONSTANTS.http.anthropicVersionHeader]: version } : {}) } })(modelId);
    return { model, modelSettings };
  }
}

/** 可显示与持久化的游戏 Agent 构建参数。 */
type GameAgentInput = ReturnType<AgentManager['getGameAgentInput']>;

/** 已初始化的单例。 */
let agentManager: AgentManager | undefined;
/** 进行中的初始化，用于合并并发调用。 */
let initialization: Promise<void> | undefined;

/** 初始化唯一的 Agent Manager。 */
function initializeAgentManager(options: AgentManagerOptions = {}): Promise<void> {
  if (initialization) return initialization;
  if (agentManager) throw new Error('AgentManager has already been initialized');
  initialization = (async () => {
    try {
      agentManager = await AgentManager.load(options);
    } finally {
      initialization = undefined;
    }
  })();
  return initialization;
}

/** 获取已初始化的 Agent Manager 单例。 */
function getAgentManager(): AgentManager {
  if (!agentManager) throw new Error('AgentManager has not been initialized');
  return agentManager;
}

export { getAgentManager, initializeAgentManager };
export type { AgentManager, AgentManagerOptions, AgentToolHandler, GameAgentInput };
