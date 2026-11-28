import { chatCompletion } from './common.js';
import type { AgentsConfig } from './agents.config.js';
import type { ModelConnectionConfig } from './common.js';

type AgentRunConfig = ModelConnectionConfig & Pick<AgentsConfig, 'instructions'>;

/** 使用兼容 OpenAI Completions 的模型，根据 Agent 配置生成回复。 */
async function runAgent(config: AgentRunConfig, prompt: string): Promise<string> {
  return chatCompletion(config, [
    { role: 'system', content: config.instructions },
    { role: 'user', content: prompt },
  ]);
}

/**
 * 创建原生 Mastra Agent，可将返回值注册到 Mastra 实例。
 * 示例：`const agent = await createMastraAgent(config)`。
 */
async function createMastraAgent(config: AgentsConfig) {
  const { Agent } = await import('@mastra/core/agent');
  return new Agent({
    id: config.id,
    name: config.name,
    instructions: config.instructions,
    model: config.mastraModel,
  });
}

export { createMastraAgent, runAgent };
