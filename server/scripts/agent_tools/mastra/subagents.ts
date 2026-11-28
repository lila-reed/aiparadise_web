import { chatCompletion } from './common.js';
import type { SubagentsConfig } from './subagents.config.js';
import type { ModelConnectionConfig } from './common.js';

type SubagentsRunConfig = ModelConnectionConfig & Pick<SubagentsConfig, 'agents' | 'synthesisInstructions'>;

/** 专家 Agent 的执行结果及最终汇总文本。 */
interface SubagentResult {
  /** 每个专家 Agent 按配置顺序返回的结果。 */
  results: string[];

  /** 将专家结果整合后的最终文本。 */
  summary: string;
}

/** 将任务并行交给配置的专家模型，并额外生成汇总结果。 */
async function delegateToSubagents(
  config: SubagentsRunConfig,
  task: string,
): Promise<SubagentResult> {
  const agents = config.agents.length
    ? config.agents
    : [{ id: 'generalist', instructions: 'Analyze the task and provide a useful finding.' }];

  const results = await Promise.all(agents.map(agent => chatCompletion(config, [
    { role: 'system', content: agent.instructions },
    { role: 'user', content: task },
  ])));

  const summary = await chatCompletion(config, [
    { role: 'system', content: config.synthesisInstructions },
    { role: 'user', content: results.join('\n---\n') },
  ]);

  return { results, summary };
}

/** 创建注册了专家 Agent 的原生 Mastra supervisor。 */
async function createMastraSupervisor(config: SubagentsConfig) {
  const { Agent } = await import('@mastra/core/agent');
  const agents = Object.fromEntries(config.agents.map(agent => [
    agent.id,
    new Agent({
      id: agent.id,
      name: agent.id,
      instructions: agent.instructions,
      model: config.mastraModel,
    }),
  ]));
  return new Agent({
    id: config.supervisorId,
    name: config.supervisorName,
    instructions: config.supervisorInstructions,
    model: config.mastraModel,
    agents,
  });
}

export { createMastraSupervisor, delegateToSubagents };
export type { SubagentResult };
