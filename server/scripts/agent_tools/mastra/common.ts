import { createChatClient } from '../../llm_apis/chat.js';
import type { ChatClientConfig, UnifiedMessage } from '../../llm_apis/chat.js';

interface ModelConnectionConfig extends Omit<Extract<ChatClientConfig, { provider: 'completions' }>, 'provider'> {
  provider?: ChatClientConfig['provider'];
}

/** 供 Mastra 脚本调用的兼容封装，通过公共工厂创建对应客户端。 */
async function chatCompletion(config: ModelConnectionConfig, messages: UnifiedMessage[]): Promise<string> {
  const provider = config.provider ?? 'completions';
  const client = createChatClient({
    ...config,
    provider,
    baseUrl: config.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com',
    model: config.model ?? process.env.DEEPSEEK_MODEL ?? 'deepseek-flash',
    apiKeyEnv: config.apiKeyEnv ?? 'DEEPSEEK_API_KEY',
    temperature: config.temperature ?? 0,
  } as ChatClientConfig);
  return client.complete(messages, { temperature: config.temperature ?? 0, maxOutputTokens: 256 });
}

class BaseToolConfig implements ModelConnectionConfig {
  baseUrl = 'https://api.deepseek.com';
  model = 'deepseek-flash';
  apiKeyEnv = 'DEEPSEEK_API_KEY';
  temperature = 0;
  provider: ChatClientConfig['provider'] = 'completions';
}

export { BaseToolConfig, chatCompletion };
export type { UnifiedMessage as ChatMessage, ModelConnectionConfig };
