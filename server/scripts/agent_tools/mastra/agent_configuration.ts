import { readFile } from 'node:fs/promises';
import { z } from 'zod';

/** Agent 目录的默认配置文件。 */
const AGENT_CONFIG_URL = new URL('../../../config/mastra_agents.json', import.meta.url);
/** 配置引用的名称规则，同时适用于 Mastra 的工具名称。 */
const ID_PATTERN = /^[a-z][a-z0-9_-]*$/;
const id = z.string().regex(ID_PATTERN);
const text = z.string().trim().min(1);
const references = z.array(id).refine((ids) => new Set(ids).size === ids.length, '引用不能重复');
const instructionReferences = references.refine((ids) => ids.length > 0, '至少指定一段指令');

/** 供工具和请求上下文使用的对象型 JSON Schema。 */
const objectSchema = z.looseObject({ type: z.literal('object') });
/** Agent 配置中的模型选择，连接信息由 llms.json 提供。 */
const modelSchema = z.strictObject({
  /** llms.json 中的服务商 ID。 */
  provider: id,
  /** 可选的模型 ID，省略时使用服务商的默认模型。 */
  name: text.optional(),
});
/** 单个 Agent 的声明。 */
const agentSchema = z.strictObject({
  /** 展示名称。 */
  name: text,
  /** Agent 用途，也用于父 Agent 的委派说明。 */
  description: text.optional(),
  /** 模型的服务商和可选模型 ID。 */
  model: modelSchema,
  /** 按顺序合并的指令段落 ID。 */
  instructions: instructionReferences,
  /** Agent 可以加载的技能 ID。 */
  skills: references.optional(),
  /** Agent 可以直接调用的工具 ID。 */
  tools: references.optional(),
  /** Agent 可以委派任务的其他 Agent ID。 */
  subagents: references.optional(),
  /** 约束宿主传入的 RequestContext。 */
  requestContextSchema: objectSchema.optional(),
  /** 模型请求失败后最多重试的次数。 */
  maxRetries: z.int().nonnegative().optional(),
  /** Agent 的逐次运行默认值，可由宿主在调用时覆盖。 */
  defaultOptions: z.strictObject({
    /** 一次 Agent 调用的模型步骤上限。 */
    maxSteps: z.int().positive().optional(),
    /** 覆盖 llms.json 中的通用采样和输出长度设置。 */
    modelSettings: z.strictObject({
      temperature: z.number().nonnegative().optional(),
      maxOutputTokens: z.int().positive().optional(),
      topP: z.number().min(0).max(1).optional(),
    }).optional(),
    /** 以服务商 ID 为键的模型专用参数。 */
    providerOptions: z.record(id, z.record(z.string(), z.json())).optional(),
  }).optional(),
});

/** Agent 配置文件格式，工具函数由已注册的处理器实现。 */
const catalogSchema = z.strictObject({
  /** 可由不同 Agent 和技能复用的指令段落。 */
  instructions: z.record(id, text),
  /** 以内联内容提供给 Agent 的技能。 */
  skills: z.record(id, z.strictObject({
    description: text,
    instructions: instructionReferences,
  })).default({}),
  /** 工具说明、宿主处理器 ID 及调用契约。 */
  tools: z.record(id, z.strictObject({
    description: text,
    handler: id,
    inputSchema: objectSchema,
    outputSchema: objectSchema,
  })).default({}),
  /** 以稳定 ID 为键的 Agent 定义。 */
  agents: z.record(id, agentSchema),
});

/** 已解析的 Agent 配置目录。 */
type AgentCatalog = z.infer<typeof catalogSchema>;
/** 单个 Agent 的已解析配置。 */
type AgentDefinition = z.infer<typeof agentSchema>;

/** 读取配置并检查引用完整性与子 Agent 循环。 */
async function loadAgentCatalog(url: URL): Promise<AgentCatalog> {
  const raw: unknown = JSON.parse(await readFile(url, 'utf8'));
  const catalog = catalogSchema.parse(raw);
  const checkedAgents = new Set<string>();
  for (const [skillId, skill] of Object.entries(catalog.skills)) {
    checkReferences(skill.instructions, catalog.instructions, `技能 ${skillId} 的指令`);
  }
  for (const [agentId, agent] of Object.entries(catalog.agents)) {
    checkReferences(agent.instructions, catalog.instructions, `Agent ${agentId} 的指令`);
    checkReferences(agent.skills ?? [], catalog.skills, `Agent ${agentId} 的技能`);
    checkReferences(agent.tools ?? [], catalog.tools, `Agent ${agentId} 的工具`);
    checkReferences(agent.subagents ?? [], catalog.agents, `Agent ${agentId} 的子 Agent`);
  }
  for (const agentId of Object.keys(catalog.agents)) {
    checkSubagentGraph(agentId, catalog.agents, checkedAgents, []);
  }
  return catalog;
}

/** 任务平台的全局限制和按游戏拆分的配置目录。 */
const runtimeSchema = z.strictObject({
  games: references,
  workspaceDirectory: id,
  runTimeoutMs: z.int().positive(),
  maxConcurrentRuns: z.int().positive(),
  maxConcurrentTests: z.int().positive(),
  maxSourceBytes: z.int().positive(),
});

/** Snake01 的固定测试环境。 */
const snakeSimulationSchema = z.strictObject({
  width: z.int().min(7).max(50),
  height: z.int().min(7).max(50),
  minimumBeansPerGeneration: z.int().nonnegative(),
  maximumBeansPerGeneration: z.int().nonnegative(),
  beanGenerationIntervalTurns: z.int().nonnegative(),
  beanGenerationMaxLimit: z.int().positive(),
  maximumHealth: z.int().positive(),
  beanHealthRestore: z.int().nonnegative(),
  healthCostPerTurn: z.int().positive(),
  maxTurns: z.int().positive().max(1000),
  turnTimeoutMs: z.int().positive(),
  loadTimeoutMs: z.int().positive(),
  workerTimeoutMs: z.int().positive(),
  benchmarkSeeds: z.array(z.int().nonnegative().max(0xffffffff)).min(2).max(10),
});
const gameSchema = z.strictObject({
  name: text,
  instructions: z.array(text).min(1),
  skills: references,
  tools: references,
  maxSteps: z.int().positive(),
  maxOutputTokens: z.int().positive(),
  maxTestBatches: z.int().positive(),
  simulation: z.unknown(),
});
const gameSkillsSchema = z.record(id, z.strictObject({ description: text, instructions: z.array(text).min(1) }));

/** 一种游戏对 Agent 能力与测试预算的配置。 */
type GameDefinition = z.infer<typeof gameSchema>;
/** 服务端读取和校验过的游戏 Agent 配置。 */
type GameCatalog = Awaited<ReturnType<typeof loadGameCatalog>>;
/** 已校验的 Snake01 测试设置。 */
type SnakeSimulation = z.infer<typeof snakeSimulationSchema>;

/** 读取游戏清单、独立能力配置和各个游戏的 Agent 定义。 */
async function loadGameCatalog(url: URL = AGENT_CONFIG_URL) {
  const readJson = async (target: URL): Promise<unknown> => JSON.parse(await readFile(target, 'utf8'));
  const [runtimeJSON, skillsJSON, toolsJSON] = await Promise.all([
    readJson(url), readJson(new URL('./agents/skills.json', url)), readJson(new URL('./agents/tools.json', url)),
  ]);
  const settings = runtimeSchema.parse(runtimeJSON);
  const skills = gameSkillsSchema.parse(skillsJSON);
  const tools = catalogSchema.shape.tools.parse(toolsJSON);
  const games = new Map<string, GameDefinition>();
  for (const gameId of settings.games) {
    const game = gameSchema.parse(await readJson(new URL(`./agents/games/${gameId}.json`, url)));
    checkReferences(game.skills, skills, `${gameId} 的技能`);
    checkReferences(game.tools, tools, `${gameId} 的工具`);
    games.set(gameId, game);
  }
  return { settings, skills, tools, games };
}

/** 校验传给 Snake01 执行器的游戏专属配置。 */
function readSnakeSimulation(input: unknown): SnakeSimulation {
  return snakeSimulationSchema.parse(input);
}

/** 检查每个引用是否由相应目录显式定义。 */
function checkReferences(ids: string[], definitions: object, label: string): void {
  for (const id of ids) {
    if (!Object.hasOwn(definitions, id)) throw new Error(`${label}引用了未定义项 ${id}`);
  }
}

/** 深度优先检查一条子 Agent 路径，允许多个 Agent 共享同一个下游 Agent。 */
function checkSubagentGraph(
  agentId: string,
  agents: AgentCatalog['agents'],
  checkedAgents: Set<string>,
  path: string[],
): void {
  if (checkedAgents.has(agentId)) return;
  if (path.includes(agentId)) throw new Error(`子 Agent 存在循环引用：${[...path, agentId].join(' -> ')}`);
  path.push(agentId);
  for (const subagentId of agents[agentId].subagents ?? []) {
    checkSubagentGraph(subagentId, agents, checkedAgents, path);
  }
  path.pop();
  checkedAgents.add(agentId);
}

export { loadAgentCatalog, loadGameCatalog, readSnakeSimulation };
export type { AgentCatalog, AgentDefinition, GameCatalog, SnakeSimulation };
