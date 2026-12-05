import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import toolFeedback from '../../../config/agents/tool_feedback.json' with { type: 'json' };
import { createAnthropic } from '@ai-sdk/anthropic';
import type { Agent } from '@mastra/core/agent';
import type { OpenAICompatibleConfig } from '@mastra/core/llm';
import { Mastra } from '@mastra/core/mastra';
import { createSkill } from '@mastra/core/skills';
import { createTool, type ToolExecutionContext } from '@mastra/core/tools';
import { LibSQLStore } from '@mastra/libsql';
import type { AIGroupLLMConfig } from '../../ai_user/ai_user.config.js';
import { LLMConfig } from '../../llm_apis/config.js';
import { LLM_CONSTANTS } from '../../llm_apis/constants.js';
import { getLogManager } from '../../utility/log_manager.js';
import { loadAgentCatalog, loadGameCatalog, selectGameConfiguration, type AgentCatalog, type AgentDefinition, type GameCatalog } from './agent_configuration.js';
import { AGENT_TOOL, UNLIMITED_AGENT_LIMIT } from './agent_constants.js';
import type { AgentCountdown } from './agent_countdown.js';
import { renderAgentText } from './agent_text.js';
import { AgentsConfig } from './wrappers/agents.config.js';
import { createMastraAgent } from './wrappers/agents.js';

const MASTRA_CHAT_API = 'chat';
const ANTHROPIC_MESSAGES_PATH_SUFFIX = '/messages';
const LOG_SOURCE_FILE = 'agent_manager.ts';
/** 独立运行 Agent 管理器时使用的数据库目录。 */
const DEFAULT_STORAGE_DIRECTORY = fileURLToPath(new URL('../../../../.bin/', import.meta.url));
/** Mastra 内部数据使用的独立数据库文件和存储 ID。 */
const MASTRA_STORAGE_FILE = 'mastra.sqlite';
const MASTRA_STORAGE_ID = 'aiparadise-mastra';

/** 服务端注册的工具实现，输入和返回值由配置中的 Schema 校验。 */
type AgentToolHandler = (input: unknown, context: ToolExecutionContext) => unknown;

/** 游戏使用的模型连接标识。 */
interface GameModelSelection {
  /** 实际选中的 llms.json 服务商 ID。 */
  provider: string;
  /** 该服务商接收的模型 ID。 */
  model: string;
}

/** 数据库 AI 用户在本次游戏任务中的身份。 */
interface GameAgentIdentity extends GameModelSelection {
  /** 仅在宿主指定的本次任务中使用的 Agent ID。 */
  id: string;
  /** 数据库昵称。 */
  name: string;
}

/** 初始化单例时可传入的服务端依赖。 */
interface AgentManagerOptions {
  /** 可选的独立 Agent 配置，供旧调用者和测试使用。 */
  configUrl?: URL;
  /** 游戏 Agent 主配置的地址，默认读取 server/config/agents/runtime.json。 */
  gameConfigUrl?: URL;
  /** LLM 服务商目录，默认读取 server/config/llms.json。 */
  llmConfig?: LLMConfig;
  /** Mastra 数据库的存放目录，独立运行时默认为仓库的 .bin。 */
  storageDirectory?: string;
  /** JSON 工具定义可以引用的函数，名称必须显式注册。 */
  toolHandlers?: Readonly<Record<string, AgentToolHandler>>;
}

/** 按配置装配并缓存原生 Mastra Agent。 */
class AgentManager {
  /** 保存进行中和已完成的构建，避免并发调用重复注册 Agent。 */
  private readonly agents = new Map<string, Promise<Agent>>();

  /** 保存已经校验的配置及宿主工具注册表，由初始化函数调用。 */
  private constructor(
    private readonly mastra: Mastra,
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
    const storagePath = resolve(options.storageDirectory ?? DEFAULT_STORAGE_DIRECTORY, MASTRA_STORAGE_FILE);
    await mkdir(dirname(storagePath), { recursive: true });
    const storage = new LibSQLStore({ id: MASTRA_STORAGE_ID, url: pathToFileURL(storagePath).href });
    let mastra: Mastra;
    try {
      await storage.init();
      mastra = new Mastra({ storage });
    } catch (error) {
      await storage.close();
      throw error;
    }
    const manager = new AgentManager(mastra, catalog, llmConfig, { ...options.toolHandlers }, games);
    getLogManager().info(LOG_SOURCE_FILE, 'Agent 管理器已就绪', {
      agentCount: Object.keys(catalog.agents).length, gameCount: games?.games.size ?? 0, storagePath,
    });
    return manager;
  }

  /** 完成 Mastra 停机并关闭它持有的数据库连接。 */
  public stop(): Promise<void> {
    return this.mastra.shutdown();
  }

  /** 提供游戏列表和运行设置，以供工作区管理器使用。 */
  public getGameCatalog(): GameCatalog {
    if (!this.gameCatalog) throw new Error('未加载游戏 Agent 配置');
    return this.gameCatalog;
  }

  /** 在 AI 资料组允许的服务商和模型组中选择模型，并检查部署配置。 */
  public selectGameModel(llmId: AIGroupLLMConfig | null, allowedModels?: readonly string[]): GameModelSelection {
    if (!llmId) throw new Error('AI 资料组尚未配置模型连接');
    const { providers, default: defaultSelection } = llmId;
    const { provider: defaultProvider, group: defaultGroup, model: defaultModel } = defaultSelection;
    if (!Object.hasOwn(providers, defaultProvider) || !providers[defaultProvider].includes(defaultGroup)) {
      throw new Error(`默认模型组 ${defaultProvider}/${defaultGroup} 不在 AI 资料组的允许范围内`);
    }
    if (!this.llmConfig.getProvider(defaultProvider).getModelGroup(defaultGroup).models.includes(defaultModel)) {
      throw new Error(`默认模型 ${defaultModel} 不属于模型组 ${defaultProvider}/${defaultGroup}`);
    }

    if (!allowedModels?.length) {
      this.resolveModel(defaultProvider, defaultModel);
      return { provider: defaultProvider, model: defaultModel };
    }

    const providerIds = [defaultProvider, ...Object.keys(providers).filter((id) => id !== defaultProvider)];
    const candidates = providerIds.map((id) => {
      const provider = this.llmConfig.getProvider(id);
      const models = providers[id].flatMap((groupId) => provider.getModelGroup(groupId).models);
      return { id, models };
    });
    for (const model of allowedModels) {
      const candidate = candidates.find(({ models }) => models.includes(model));
      if (candidate) {
        this.resolveModel(candidate.id, model);
        return { provider: candidate.id, model };
      }
    }
    throw new Error('AI 资料未配置可用模型');
  }

  /** 生成可持久化的构建参数，模型连接与工具执行函数由宿主在运行时绑定。 */
  public getGameAgentInput(gameId: string, identity: GameAgentIdentity, configId?: string) {
    const catalog = this.getGameCatalog();
    const game = selectGameConfiguration(catalog.games.get(gameId), configId);
    if (!game) throw new Error(`不支持的游戏 Agent 配置：${[gameId, configId].filter(Boolean).join('/')}`);
    const { modelId, modelSettings } = this.resolveModelSelection(identity.provider, identity.model);
    const { providerOptions, modelMaxRetries, prompts } = catalog.settings;
    const { maxTestBatches, matchesPerTest, timeLimitSeconds } = game;
    const testsEnabled = matchesPerTest >= 1;
    const testInstructions = testsEnabled
      ? renderAgentText(prompts.testingEnabled, { matchesPerTest })
      : prompts.testingDisabled;
    const toolEntries = game.tools
      .filter((id) => testsEnabled || catalog.tools[id].handler !== AGENT_TOOL.testBot)
      .map((id) => [id, catalog.tools[id]] as const);
    const instructions = [...game.instructions, testInstructions];
    if (timeLimitSeconds !== UNLIMITED_AGENT_LIMIT) {
      const allowedTools = toolEntries.filter(([, tool]) => tool.allowAfterTimeout).map(([id]) => id);
      instructions.push(renderAgentText(prompts.countdown, {
        timeLimitSeconds,
        allowedTools: allowedTools.length ? allowedTools.join('、') : prompts.noToolsAfterTimeout,
      }));
    }
    return {
      /** 当前任务对应的 Agent ID。 */
      id: identity.id,
      /** Agent 的展示名称。 */
      name: identity.name,
      /** 任务使用的游戏 ID。 */
      game: gameId,
      /** 该游戏内实际采用的规则与 Agent 配置 ID。 */
      configId: game.id,
      /** 模型服务商和实际选择的模型 ID。 */
      model: { provider: identity.provider, name: modelId },
      /** 完整的系统指令。 */
      instructions: instructions.join(LLM_CONSTANTS.text.separator),
      /** 按配置顺序提供的技能。 */
      skills: game.skills.map((name) => {
        const { description, instructions } = catalog.skills[name];
        return { name, description, instructions: instructions.join(LLM_CONSTANTS.text.separator) };
      }),
      /** 以工具 ID 为键的工具定义及 JSON Schema。 */
      tools: Object.fromEntries(toolEntries),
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
      runOptions: { taskPrompt: prompts.task, timeLimitSeconds, maxTestBatches, matchesPerTest },
    };
  }

  /** 使用已保存的构建参数，并绑定本次任务的模型连接和工具实现。 */
  public async createGameAgent(input: GameAgentInput, handlers: Record<string, AgentToolHandler>, countdown?: AgentCountdown): Promise<Agent> {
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
        // Mastra 的 Agent 钩子也会覆盖内置的技能工具。
        hooks: countdown && {
          beforeToolCall: ({ toolName }) => {
            const allowedAfterTimeout = Object.hasOwn(tools, toolName) && tools[toolName].allowAfterTimeout;
            if (!countdown.beginTool(allowedAfterTimeout)) {
              return { proceed: false, output: { error: toolFeedback.lab.timeLimitReached } };
            }
          },
          afterToolCall: () => countdown.finishTool(),
        },
        tools: Object.fromEntries(Object.entries(tools).map(([toolId, tool]) =>
          [toolId, this.createConfiguredTool(toolId, tool, handlers)])),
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
  private resolveModelSelection(providerId: string, modelId: string) {
    const config = this.llmConfig.getProvider(providerId);
    const provider = config.definition;
    if (!config.hasModel(modelId)) throw new Error(`未配置模型 ${providerId}/${modelId}`);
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
  private resolveModel(providerId: string, name: string) {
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
