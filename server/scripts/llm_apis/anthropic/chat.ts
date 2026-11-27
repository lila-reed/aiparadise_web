/** Anthropic Messages API 支持的消息角色。 */
export type AnthropicRole = 'user' | 'assistant';

/** Anthropic 消息内容块；扩展字段用于容纳图像、工具等内容块。 */
export interface AnthropicContentBlock {
  /** 内容块类型，例如 `text`、`tool_use` 或 `tool_result`。 */
  type: string;
  /** 文本内容。 */
  text?: string;
  /** 工具调用 ID，用于关联工具结果。 */
  id?: string;
  /** 工具名称。 */
  name?: string;
  /** 工具输入参数或工具执行结果。 */
  input?: Record<string, unknown>;
  content?: string | AnthropicContentBlock[];
  /** 服务端返回的其他内容块字段。 */
  [key: string]: unknown;
}

/** 一条输入消息；对话历史由调用方在每次请求中传入。 */
export interface AnthropicMessage {
  /** 消息角色。 */
  role: AnthropicRole;
  /** 文本内容或结构化内容块。 */
  content: string | AnthropicContentBlock[];
}

/** Anthropic Messages API 的常用请求参数。 */
export interface AnthropicRequest {
  /** 要调用的 Claude 模型名称。 */
  model: string;
  /** 每次请求需提供的最大输出词元数。 */
  max_tokens: number;
  /** 按顺序排列的对话消息，不包含 system 指令。 */
  messages: AnthropicMessage[];
  /** 系统级指令，可为文本或文本内容块。 */
  system?: string | Array<Record<string, unknown>>;
  /** 采样温度。 */
  temperature?: number;
  /** 核采样阈值。 */
  top_p?: number;
  /** Top-k 采样数量。 */
  top_k?: number;
  /** 是否以事件流方式返回响应。 */
  stream?: boolean;
  /** 停止生成的自定义字符串。 */
  stop_sequences?: string[];
  /** 可供模型调用的工具定义。 */
  tools?: Array<Record<string, unknown>>;
  /** 工具选择策略，例如自动选择、禁用或指定工具。 */
  tool_choice?: Record<string, unknown>;
  /** Claude 扩展思考配置。 */
  thinking?: { type: 'enabled' | 'disabled' | 'adaptive'; budget_tokens?: number; [key: string]: unknown };
  /** 提示词缓存等 beta 功能的版本标识。 */
  betas?: string[];
  /** Anthropic API 支持的其他请求字段。 */
  [key: string]: unknown;
}

/** Anthropic Messages API 的响应结构。 */
export interface AnthropicResponse {
  /** 本条消息的唯一标识。 */
  id: string;
  /** 响应类型，通常为 `message`。 */
  type: string;
  /** 响应角色，通常为 `assistant`。 */
  role: AnthropicRole;
  /** 实际使用的模型名称。 */
  model: string;
  /** 文本、工具调用或其他内容块。 */
  content: AnthropicContentBlock[];
  /** 结束原因，例如 `end_turn`、`max_tokens` 或 `tool_use`。 */
  stop_reason: string | null;
  /** 命中的自定义停止字符串；未命中时为 null。 */
  stop_sequence: string | null;
  /** 输入与输出词元用量。 */
  usage?: Record<string, unknown>;
  /** 服务端返回的其他字段。 */
  [key: string]: unknown;
}

/** Anthropic 客户端配置。 */
export interface AnthropicConfig {
  /** API 根地址；默认会追加 `/v1/messages`。 */
  baseUrl?: string;
  /** 完整 Messages API 地址，优先于 baseUrl。 */
  messagesUrl?: string;
  /** 默认模型名称。 */
  model?: string;
  /** 默认最大输出词元数。 */
  max_tokens?: number;
  /** 保存 API Key 的环境变量名称。 */
  apiKeyEnv?: string;
  /** 显式 API Key；部署时建议通过环境变量提供。 */
  apiKey?: string;
  /** Anthropic API 版本请求头，默认为 `2023-06-01`。 */
  anthropicVersion?: string;
  /** 额外请求头，例如 Anthropic beta 功能标识。 */
  headers?: Record<string, string>;
  /** 可注入 Fetch 实现，便于测试和自定义运行环境。 */
  fetch?: typeof fetch;
  /** 服务商特有的其他配置字段。 */
  [key: string]: unknown;
}

/** 无状态 Anthropic Messages 客户端；每次请求由调用方传入对话消息。 */
export class AnthropicChat {
  protected readonly config: AnthropicConfig;

  /** 设置请求地址、凭据和默认模型参数。 */
  constructor(config: AnthropicConfig = {}) { this.config = config; }

  /** 生成完整请求地址；派生类可重写以适配其他服务商。 */
  protected endpoint(): string {
    if (this.config.messagesUrl) return this.config.messagesUrl;
    return `${(this.config.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`;
  }

  /** 合并默认模型参数与单次请求选项。 */
  protected buildRequest(messages: AnthropicMessage[], options: Partial<AnthropicRequest> = {}): AnthropicRequest {
    return {
      model: options.model ?? this.config.model ?? 'claude-sonnet-4-5',
      max_tokens: options.max_tokens ?? this.config.max_tokens ?? 1024,
      ...options,
      messages,
    } as AnthropicRequest;
  }

  /** 发送请求并返回完整 Anthropic 消息响应。 */
  async create(messages: AnthropicMessage[], options: Partial<AnthropicRequest> = {}): Promise<AnthropicResponse> {
    const keyEnv = this.config.apiKeyEnv ?? 'ANTHROPIC_API_KEY';
    const apiKey = this.config.apiKey ?? process.env[keyEnv];
    if (!apiKey) throw new Error(`Missing API key in environment variable ${keyEnv}`);
    const response = await (this.config.fetch ?? fetch)(this.endpoint(), {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': this.config.anthropicVersion ?? '2023-06-01',
        'content-type': 'application/json',
        ...this.config.headers,
      },
      body: JSON.stringify(this.buildRequest(messages, options)),
    });
    if (!response.ok) throw new Error(`Anthropic Messages API returned HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return await response.json() as AnthropicResponse;
  }

  /** 发送请求并拼接响应中的文本块；工具调用等非文本块由 create 方法读取。 */
  async complete(messages: AnthropicMessage[], options: Partial<AnthropicRequest> = {}): Promise<string> {
    const result = await this.create(messages, options);
    const text = (result.content ?? [])
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text as string)
      .join('');
    if (!text) throw new Error('Anthropic Messages API response did not contain text content');
    return text;
  }
}
