/** OpenAI 兼容模型服务的基础连接配置。 */
interface ModelConnectionConfig {
  /** API 根地址，例如 `https://api.deepseek.com`，不包含 `/chat/completions`。 */
  baseUrl?: string;

  /** 模型名称；未设置时读取 `DEEPSEEK_MODEL`，默认 `deepseek-flash`。 */
  model?: string;

  /** 保存 API Key 的环境变量名称；不要把密钥写入源码。 */
  apiKeyEnv?: string;

  /** 模型采样温度；值越低，输出越稳定。 */
  temperature?: number;
}

/** Chat Completions 接口接受的单条文本消息。 */
interface ChatMessage {
  /** 消息角色，支持系统、用户或助手。 */
  role: 'system' | 'user' | 'assistant';

  /** 消息正文。 */
  content: string;
}

/** 调用兼容 OpenAI Chat Completions 的服务，并返回首个回复文本。 */
async function chatCompletion(
  config: ModelConnectionConfig,
  messages: ChatMessage[],
): Promise<string> {
  const envName = config.apiKeyEnv ?? 'DEEPSEEK_API_KEY';
  const apiKey = process.env[envName];
  if (!apiKey) throw new Error(`Missing API key in environment variable ${envName}`);

  const baseUrl = (
    config.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com'
  ).replace(/\/$/, '');
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.model ?? process.env.DEEPSEEK_MODEL ?? 'deepseek-flash',
      messages,
      temperature: config.temperature ?? 0,
      max_tokens: 256,
    }),
  });
  if (!response.ok) {
    const errorText = (await response.text()).slice(0, 300);
    throw new Error(`Model API returned HTTP ${response.status}: ${errorText}`);
  }

  const result = await response.json() as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = result.choices?.[0]?.message?.content;

  if (typeof content !== 'string') throw new Error('Model API response did not contain a message');
  return content;
}

/** 其他工具配置类可继承的默认模型连接配置。 */
class BaseToolConfig implements ModelConnectionConfig {
  /** OpenAI 兼容服务的 API 根地址。 */
  baseUrl = 'https://api.deepseek.com';

  /** 默认模型名称。 */
  model = 'deepseek-flash';

  /** 保存 API Key 的环境变量名。 */
  apiKeyEnv = 'DEEPSEEK_API_KEY';

  /** 默认采样温度。 */
  temperature = 0;
}

export { BaseToolConfig, chatCompletion };
export type { ChatMessage, ModelConnectionConfig };
