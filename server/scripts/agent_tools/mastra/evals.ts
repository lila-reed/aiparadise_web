import { chatCompletion } from './common.js';
import type { EvalsConfig } from './evals.config.js';

/** 模型评分结果，分数范围为 0 到 1。 */
interface EvaluationResult {
  /** 对输出质量的归一化评分，范围为 0 到 1。 */
  score: number;

  /** 评分模型给出的理由。 */
  reason: string;
}

/** 按评分标准评估一条输出，返回 0 到 1 的分数及评分理由。 */
async function evaluateResponse(config: EvalsConfig, input: string, output: string): Promise<EvaluationResult> {
  const text = await chatCompletion(config, [
    {
      role: 'system',
      content: [
        `Evaluate the response by this criterion: ${config.criteria}.`,
        'Return only JSON: {"score": number from 0 to 1, "reason": string}.',
      ].join(' '),
    },
    { role: 'user', content: `Input: ${input}\nResponse: ${output}` },
  ]);

  const value = JSON.parse(text) as { score?: number; reason?: string };
  if (typeof value.score !== 'number' || value.score < 0 || value.score > 1) {
    throw new Error('Evaluator returned an invalid score');
  }

  return { score: value.score, reason: value.reason ?? '' };
}

/** 创建原生 Mastra scorer，用于检查 Agent 是否生成了非空结果。 */
async function createMastraPresenceScorer() {
  const { createScorer } = await import('@mastra/core/evals');
  return createScorer({
    id: 'response-presence',
    description: 'Checks whether the agent produced output.',
    type: 'agent',
  }).generateScore(({ run }) => run.output.length > 0 ? 1 : 0);
}

export { createMastraPresenceScorer, evaluateResponse };
export type { EvaluationResult };
