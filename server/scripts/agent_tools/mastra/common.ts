import { createChatClient } from '../../llm_apis/chat.js';
import type { ChatClientConfig, UnifiedMessage } from '../../llm_apis/chat.js';
import { LLM_CONSTANTS } from '../../llm_apis/constants.js';

interface ModelConnectionConfig {
  provider?: ChatClientConfig['provider'];
  baseUrl?: string;
  chatUrl?: string;
  model?: string;
  apiKeyEnv?: string;
  apiKey?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  temperature?: number;
  [key: string]: unknown;
}

/** 供 Mastra 脚本调用的兼容封装，通过公共工厂创建对应客户端。 */
async function chatCompletion(config: ModelConnectionConfig, messages: UnifiedMessage[]): Promise<string> {
  const provider = config.provider ?? LLM_CONSTANTS.provider.completions;
  const client = createChatClient({
    ...config,
    provider,
    baseUrl: config.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? LLM_CONSTANTS.default.deepseekBaseUrl,
    model: config.model ?? process.env.DEEPSEEK_MODEL ?? LLM_CONSTANTS.default.deepseekModel,
    apiKeyEnv: config.apiKeyEnv ?? LLM_CONSTANTS.default.deepseekApiKeyEnv,
    temperature: config.temperature ?? 0,
  } as ChatClientConfig);
  return client.complete(messages, { temperature: config.temperature ?? 0, maxOutputTokens: 256 });
}

class BaseToolConfig implements ModelConnectionConfig {
  [key: string]: unknown;
  baseUrl = LLM_CONSTANTS.default.deepseekBaseUrl;
  model = LLM_CONSTANTS.default.deepseekModel;
  apiKeyEnv = LLM_CONSTANTS.default.deepseekApiKeyEnv;
  temperature = 0;
  provider: ChatClientConfig['provider'] = LLM_CONSTANTS.provider.completions;
}

export { BaseToolConfig, chatCompletion };
export type { UnifiedMessage as ChatMessage, ModelConnectionConfig };
