import { chatCompletion } from './common.js';
import type { KnowledgeConfig } from './knowledge.config.js';

/** 从配置文档中选出与问题词语匹配的片段，并据此生成答案。 */
async function queryKnowledge(config: KnowledgeConfig, question: string): Promise<string> {
  const terms = new Set(question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const docs = config.documents
    .map(d => ({
      ...d,
      score: [...terms].filter(term => d.text.toLowerCase().includes(term)).length,
    }))
    .sort((a, b) => b.score - a.score).slice(0, Math.max(1, config.topK));
  const context = docs.map(d => `[${d.id}] ${d.text}`).join('\n');
  return chatCompletion(config, [
    { role: 'system', content: `${config.instructions}\nKnowledge:\n${context || '(no matching documents)'}` },
    { role: 'user', content: question },
  ]);
}

/** 使用宿主提供的 storage 与 scope 声明创建原生 Mastra Knowledge。 */
async function createMastraKnowledge(nativeKnowledgeConfig: Record<string, unknown>) {
  const { Knowledge } = await import('@mastra/core/knowledge');
  return new Knowledge(nativeKnowledgeConfig as never);
}

export { createMastraKnowledge, queryKnowledge };
