import { chatCompletion, type ChatMessage } from './common.js';
import type { MemoryConfig } from './memory.config.js';

/** 将最近的历史消息与新问题一起提交给模型，模拟多轮对话记忆。 */
async function runWithMemory(config: MemoryConfig, prompt: string, history: ChatMessage[] = []): Promise<string> {
  const messages: ChatMessage[] = [
    { role: 'system', content: config.instructions },
    ...history.slice(-config.maxHistory),
    { role: 'user', content: prompt },
  ];
  return chatCompletion(config, messages);
}

/** 创建 Mastra Memory 模块；需要持久化时应在宿主中配置 storage adapter。 */
async function createMastraMemory(config: MemoryConfig) {
  const { Memory } = await import('@mastra/memory');
  return new Memory({ options: { lastMessages: config.maxHistory } });
}

export { createMastraMemory, runWithMemory };
