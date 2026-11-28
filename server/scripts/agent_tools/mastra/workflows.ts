import { chatCompletion } from './common.js';
import type { WorkflowsConfig } from './workflows.config.js';
import type { ModelConnectionConfig } from './common.js';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';

type WorkflowRunConfig = ModelConnectionConfig & Pick<WorkflowsConfig, 'instructions' | 'steps'>;

/** 按配置顺序执行各工作步骤，返回每一步的模型输出。 */
async function runWorkflow(config: WorkflowRunConfig, input: string): Promise<string[]> {
  const steps = config.steps.length ? config.steps : ['Respond to the input'];
  const output: string[] = [];
  let current = input;
  for (const step of steps) {
    current = await chatCompletion(config, [
      { role: 'system', content: config.instructions },
      { role: 'user', content: `Workflow step: ${step}\nInput: ${current}` },
    ]);
    output.push(current);
  }
  return output;
}

/** 创建带输入、输出校验 schema 的原生 Mastra Workflow。 */
function createMastraWorkflow(config: WorkflowsConfig) {
  const step = createStep({
    id: 'run-configured-steps',
    inputSchema: z.object({ message: z.string() }),
    outputSchema: z.object({ result: z.string() }),
    execute: async ({ inputData }) => ({ result: (await runWorkflow(config, inputData.message)).at(-1) ?? '' }),
  });
  return createWorkflow({
    id: config.id,
    inputSchema: z.object({ message: z.string() }),
    outputSchema: z.object({ result: z.string() }),
  }).then(step).commit();
}

export { createMastraWorkflow, runWorkflow };
