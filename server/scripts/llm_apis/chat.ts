import { ChatCompletion } from './completions/chat.js';
import type { ChatMessage as OpenAIMessage, ChatCompletionConfig, ChatCompletionRequest } from './completions/chat.js';
import { Responses } from './responses/chat.js';
import type { ResponsesConfig, ResponsesRequest, ResponseMessage } from './responses/chat.js';
import { AnthropicChat } from './anthropic/chat.js';
import type { AnthropicConfig, AnthropicMessage, AnthropicRequest } from './anthropic/chat.js';

/** 可由公共接口统一传递的文本对话角色。 */
export type ChatProvider = 'completions' | 'responses' | 'anthropic';
export type UnifiedRole = 'system' | 'developer' | 'user' | 'assistant';

/** 公共文本消息格式；服务商专有消息结构仍使用各自客户端的类型。 */
export interface UnifiedMessage {
  role: UnifiedRole;
  content: string;
}

/** 三种接口共有的常用生成选项。 */
export interface UnifiedOptions {
  model?: string;
  /** 输出词元上限；在 Chat Completions 中映射为 max_tokens。 */
  maxOutputTokens?: number;
  temperature?: number;
  topP?: number;
}

/** 三种接口的配置联合类型；专有字段保留在各自配置中。 */
export type ChatClientConfig =
  | ({ provider: 'completions' } & ChatCompletionConfig)
  | ({ provider: 'responses' } & ResponsesConfig)
  | ({ provider: 'anthropic' } & AnthropicConfig);

/** 各类聊天客户端必须实现的公共文本生成能力。 */
export abstract class ChatClient {
  /** 以统一消息格式生成文本；历史由调用方每次传入。 */
  abstract complete(messages: UnifiedMessage[], options?: UnifiedOptions): Promise<string>;

  /** 根据服务商类型创建对应客户端。 */
  static create(config: ChatClientConfig): ChatClient {
    switch (config.provider) {
      case 'completions': return new OpenAIChatClient(config);
      case 'responses': return new OpenAIResponsesClient(config);
      case 'anthropic': return new AnthropicMessagesClient(config);
    }
  }
}

/** Chat Completions 的公共接口适配器。 */
class OpenAIChatClient extends ChatClient {
  private readonly client: ChatCompletion;
  constructor(config: Extract<ChatClientConfig, { provider: 'completions' }>) {
    super();
    const { provider: _provider, ...clientConfig } = config;
    this.client = new ChatCompletion(clientConfig);
  }
  complete(messages: UnifiedMessage[], options: UnifiedOptions = {}): Promise<string> {
    const request: Partial<ChatCompletionRequest> = {
      model: options.model,
      max_tokens: options.maxOutputTokens,
      temperature: options.temperature,
      top_p: options.topP,
    };
    return this.client.complete(messages as OpenAIMessage[], request);
  }
}

/** Responses API 的公共接口适配器。 */
class OpenAIResponsesClient extends ChatClient {
  private readonly client: Responses;
  constructor(config: Extract<ChatClientConfig, { provider: 'responses' }>) {
    super();
    const { provider: _provider, ...clientConfig } = config;
    this.client = new Responses(clientConfig);
  }
  complete(messages: UnifiedMessage[], options: UnifiedOptions = {}): Promise<string> {
    const request: Partial<ResponsesRequest> = {
      model: options.model,
      max_output_tokens: options.maxOutputTokens,
      temperature: options.temperature,
      top_p: options.topP,
    };
    return this.client.complete(messages as ResponseMessage[], request);
  }
}

/** Anthropic Messages API 的公共接口适配器。 */
class AnthropicMessagesClient extends ChatClient {
  private readonly client: AnthropicChat;
  constructor(config: Extract<ChatClientConfig, { provider: 'anthropic' }>) {
    super();
    const { provider: _provider, ...clientConfig } = config;
    this.client = new AnthropicChat(clientConfig);
  }
  complete(messages: UnifiedMessage[], options: UnifiedOptions = {}): Promise<string> {
    const system = messages.filter((message) => message.role === 'system' || message.role === 'developer')
      .map((message) => message.content).join('\n\n');
    const conversation: AnthropicMessage[] = messages
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .map((message) => ({ role: message.role, content: message.content }));
    const request: Partial<AnthropicRequest> = {
      model: options.model,
      max_tokens: options.maxOutputTokens,
      temperature: options.temperature,
      top_p: options.topP,
      ...(system ? { system } : {}),
    };
    return this.client.complete(conversation, request);
  }
}

/** 公共工厂函数，按 provider 创建具体客户端。 */
export function createChatClient(config: ChatClientConfig): ChatClient {
  return ChatClient.create(config);
}
