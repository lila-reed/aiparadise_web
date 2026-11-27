import { chatCompletion } from './common.js';
import type { HarnessConfig } from './harness.config.js';

/** 以一次模型调用推进配置中的目标；适合验证任务提示和模型连接。 */
async function runHarness(config: HarnessConfig, task = config.goal): Promise<string> {
  if (!task.trim()) {
    throw new Error('A harness goal is required');
  }

  return chatCompletion(config, [
    { role: 'system', content: config.instructions },
    { role: 'user', content: `Goal: ${task}\nAvailable turns: ${Math.max(1, config.maxTurns)}` },
  ]);
}

/** 根据宿主提供的 AgentController 选项创建 Mastra Harness。 */
async function createMastraHarness(controllerOptions: Record<string, unknown>) {
  const { Harness } = await import('@mastra/core/harness');
  return new Harness(controllerOptions as never);
}

export { createMastraHarness, runHarness };
