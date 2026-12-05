import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import aiUsers from '../../config/ai_user.json' with { type: 'json' };
import { HTTP_METHOD, HTTP_STATUS, JSON_MEDIA_TYPE } from '../../resources/scripts/common/agent_lab_protocol.js';
import { LLM_CHAT_API, LLM_CHAT_LIMITS } from '../../resources/scripts/common/llm_chat_protocol.js';
import { getLoginManager, type HTTPResponse } from '../login/login_manager.js';
import type { LLMChat, LLMChatMessage, LLMChatSettings, LLMChatStore } from '../sqlite/llm_chat_store.js';
import { getLogManager } from '../utility/log_manager.js';
import type { UnifiedMessage } from './chat.js';
import type { LLMConfig, LLMProtocol, LLMProviderConfig } from './config.js';

const LOG_SOURCE = 'llm_chat.ts';
const MAX_BODY_BYTES = 192 * 1024;
const MAX_CHAT_ACTION_BYTES = 2 * 1024 * 1024;
const PROVIDER_TIMEOUT_MS = 120_000;
const MAX_IDENTIFIER_LENGTH = 200;
const REQUEST_HEADERS = { 'Content-Type': `${JSON_MEDIA_TYPE}; charset=utf-8`, 'Cache-Control': 'no-store' };
const SUPPORTED_PROTOCOLS = ['completions', 'responses', 'anthropic'] as const;
const HTTP_UPSTREAM_ERROR = 502;
const HTTP_UPSTREAM_TIMEOUT = 504;
const MESSAGE_ID = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const IDENTIFIER = z.string().trim().min(1).max(MAX_IDENTIFIER_LENGTH);
const SETTINGS = z.strictObject({
  provider: IDENTIFIER,
  model: IDENTIFIER,
  prompt: z.string().max(LLM_CHAT_LIMITS.promptLength),
  temperature: z.number().min(0).max(LLM_CHAT_LIMITS.temperature).optional(),
  topP: z.number().min(0).max(LLM_CHAT_LIMITS.topP).optional(),
  maxOutputTokens: z.number().int().positive().max(LLM_CHAT_LIMITS.outputTokens).optional(),
});
const CREATE_CHAT = z.strictObject({ settings: SETTINGS.optional() });
const ACTION = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal(LLM_CHAT_API.settings), settings: SETTINGS }),
  z.strictObject({ action: z.literal(LLM_CHAT_API.select), leafId: MESSAGE_ID }),
  z.strictObject({ action: z.literal(LLM_CHAT_API.send), parentId: MESSAGE_ID.nullable(),
    content: z.string().trim().min(1).max(LLM_CHAT_LIMITS.messageLength), settings: SETTINGS }),
  z.strictObject({ action: z.literal(LLM_CHAT_API.reply), parentId: MESSAGE_ID, settings: SETTINGS }),
  z.strictObject({ action: z.literal(LLM_CHAT_API.edit), messageId: MESSAGE_ID,
    content: z.string().refine((content) => content.trim().length > 0) }),
  z.strictObject({ action: z.literal(LLM_CHAT_API.fork), messageId: MESSAGE_ID, settings: SETTINGS.optional() }),
  z.strictObject({ action: z.literal(LLM_CHAT_API.deleteMessage), messageId: MESSAGE_ID }),
  z.strictObject({ action: z.literal(LLM_CHAT_API.deleteChat) }),
]);

/** 新增用户消息或为已有用户消息生成下一条回复。 */
type GenerateAction = Extract<z.infer<typeof ACTION>, { action: 'send' | 'reply' }>;

/** 可直接展示在聊天页面中的请求错误。 */
class ChatRequestError extends Error {
  /** 保存 HTTP 状态和用户可读的消息。 */
  constructor(readonly status: number, message: string) { super(message); }
}

/** 返回私有、不可缓存的聊天数据。 */
function json(statusCode: number, payload: object): HTTPResponse {
  return { statusCode, headers: REQUEST_HEADERS, body: JSON.stringify(payload) };
}

/** 读取来自同源页面的有界 JSON 请求。 */
async function parseBody<T>(request: IncomingMessage, schema: z.ZodType<T>, maxBytes = MAX_BODY_BYTES): Promise<T> {
  const { origin, host, 'sec-fetch-site': site, 'content-type': contentType } = request.headers;
  if (site === 'cross-site' || (origin && URL.parse(origin)?.host !== host)) {
    throw new ChatRequestError(HTTP_STATUS.forbidden, '请从本站页面发起聊天请求。');
  }
  if (contentType?.split(';', 1)[0].trim().toLowerCase() !== JSON_MEDIA_TYPE) {
    throw new ChatRequestError(HTTP_STATUS.unsupportedMediaType, '聊天请求需要使用 JSON。');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBytes) {
      request.resume();
      throw new ChatRequestError(HTTP_STATUS.payloadTooLarge, '聊天请求过大。');
    }
    chunks.push(bytes);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ChatRequestError(HTTP_STATUS.badRequest, '聊天请求的 JSON 无效。'); }
  const result = schema.safeParse(body);
  if (!result.success) throw new ChatRequestError(HTTP_STATUS.badRequest, '请检查消息、模型选择或生成参数。');
  return result.data;
}

/** 返回供应商首选的文本生成协议。 */
function selectProtocol({ definition }: LLMProviderConfig): LLMProtocol | undefined {
  return SUPPORTED_PROTOCOLS.find((protocol) => definition.client_urls[protocol]);
}

/** 沿父节点读取当前分支路径，包含目标消息。 */
function pathFor(chat: LLMChat, leafId: number | null): LLMChatMessage[] {
  const byId = new Map(chat.messages.map((message) => [message.id, message]));
  const result: LLMChatMessage[] = [];
  for (let id = leafId; id !== null;) {
    const message = byId.get(id);
    if (!message) throw new ChatRequestError(HTTP_STATUS.badRequest, '该消息不在当前对话中。');
    result.push(message);
    id = message.parentId;
  }
  return result.reverse();
}

/** 查找属于当前对话的目标消息。 */
function findMessage(chat: LLMChat, id: number): LLMChatMessage {
  const message = chat.messages.find((item) => item.id === id);
  if (!message) throw new ChatRequestError(HTTP_STATUS.badRequest, '该消息不在当前对话中。');
  return message;
}

/** 处理已登录用户的聊天、模型选择和分支切换。 */
export class LLMChatService {
  /** 每个对话只同时接收一次生成，历史读取和分支切换可继续进行。 */
  private readonly generating = new Set<string>();

  /** 使用应用配置的模型连接和用户数据库。 */
  constructor(private readonly catalog: LLMConfig, private readonly store: LLMChatStore) {}

  /** 根据 HTTP 请求读取或更新当前账户下的对话。 */
  async handle(request: IncomingMessage, url: URL): Promise<HTTPResponse> {
    const user = getLoginManager().getAuthenticatedUser(request);
    if (!user) return json(HTTP_STATUS.unauthorized, { error: '登录后即可开启和继续对话。' });
    const ownerId = user.user_id;

    try {
      const path = url.pathname.slice(LLM_CHAT_API.root.length);
      if (!path) {
        const providers = this.listModels();
        const defaultSettings = this.defaultSettings(providers);
        if (request.method === HTTP_METHOD.get) {
          return json(HTTP_STATUS.ok, {
            user: { nickname: user.nickname, avatarPath: user.avatar_path },
            providers, defaultSettings, chats: this.store.list(ownerId),
          });
        }
        if (request.method === HTTP_METHOD.post) {
          const body = await parseBody(request, CREATE_CHAT);
          const settings = body.settings ?? defaultSettings;
          if (!settings) throw new ChatRequestError(HTTP_STATUS.serviceUnavailable, '没有配置可选的聊天模型。');
          this.modelFor(settings);
          const id = randomUUID();
          this.store.create(ownerId, id, settings);
          return this.chatResponse(ownerId, id);
        }
      } else if (/^\/[\da-f-]{36}$/.test(path)) {
        const id = path.slice(1);
        if (request.method === HTTP_METHOD.get) return json(HTTP_STATUS.ok, { chat: this.findChat(ownerId, id) });
        if (request.method === HTTP_METHOD.post) {
          const action = await parseBody(request, ACTION, MAX_CHAT_ACTION_BYTES);
          const chat = this.findChat(ownerId, id);
          switch (action.action) {
            case LLM_CHAT_API.settings:
              this.modelFor(action.settings);
              this.store.updateSettings(id, action.settings);
              return this.chatResponse(ownerId, id);
            case LLM_CHAT_API.select:
              if (!chat.messages.some((message) => message.id === action.leafId)) {
                throw new ChatRequestError(HTTP_STATUS.badRequest, '该分支不在当前对话中。');
              }
              this.store.select(id, action.leafId);
              return this.chatResponse(ownerId, id);
            case LLM_CHAT_API.edit:
              this.requireIdle(id);
              this.store.editMessage(chat, findMessage(chat, action.messageId), action.content);
              return this.chatResponse(ownerId, id);
            case LLM_CHAT_API.fork: {
              if (action.settings) this.modelFor(action.settings);
              const newId = randomUUID();
              this.store.fork(ownerId, newId, pathFor(chat, action.messageId), action.settings ?? chat.settings);
              return this.chatResponse(ownerId, newId);
            }
            case LLM_CHAT_API.deleteMessage:
              this.requireIdle(id);
              this.store.deleteMessage(chat, findMessage(chat, action.messageId));
              return this.chatResponse(ownerId, id);
            case LLM_CHAT_API.deleteChat:
              this.requireIdle(id);
              this.store.deleteChat(ownerId, id);
              return json(HTTP_STATUS.ok, { chat: null, chats: this.store.list(ownerId) });
            default:
              return await this.generate(ownerId, chat, action);
          }
        }
      } else {
        throw new ChatRequestError(HTTP_STATUS.notFound, '未找到该对话。');
      }
      return { ...json(HTTP_STATUS.methodNotAllowed, { error: '不支持该请求方法。' }), headers: { ...REQUEST_HEADERS, Allow: 'GET, POST' } };
    } catch (error) {
      if (error instanceof ChatRequestError) return json(error.status, { error: error.message });
      throw error;
    }
  }

  /** 返回可安全下发的模型目录和各协议的生成默认值。 */
  private listModels() {
    return this.catalog.listProviders().map((provider) => {
      const { id, name, model_groups: groups, api_key_env: apiKeyEnv, client_config: config } = provider.definition;
      const protocol = selectProtocol(provider);
      const defaults = protocol && config[protocol].default_request;
      const maxOutputTokens = protocol === 'responses' ? config.responses.default_request?.max_output_tokens
        : protocol === 'completions' ? config.completions.default_request?.max_completion_tokens ?? config.completions.default_request?.max_tokens
          : config.anthropic.default_request?.max_tokens;
      return {
        id, name, groups, available: Boolean(protocol && process.env[apiKeyEnv]),
        defaults: { temperature: defaults ? defaults.temperature : undefined, topP: defaults ? defaults.top_p : undefined, maxOutputTokens },
      };
    }).filter(({ groups }) => groups.some(({ models }) => models.length));
  }

  /** 优先沿用资料中设定的 DeepSeek 默认选择，并考虑部署凭据。 */
  private defaultSettings(providers: ReturnType<LLMChatService['listModels']>): LLMChatSettings | null {
    const preferred = aiUsers.ai_groups.deepseek?.llmId?.default;
    const fallback = providers.find(({ id, available }) => id === preferred?.provider && available)
      ?? providers.find(({ available }) => available)
      ?? providers.find(({ id }) => id === preferred?.provider)
      ?? providers[0];
    const models = fallback?.groups.flatMap(({ models }) => models);
    if (!fallback || !models?.length) return null;
    const model = fallback.id === preferred?.provider && models.includes(preferred.model) ? preferred.model : models[0];
    return { provider: fallback.id, model, prompt: '' };
  }

  /** 查找已配置的供应商与模型。 */
  private modelFor(settings: LLMChatSettings): LLMProviderConfig {
    const provider = this.catalog.listProviders().find(({ id }) => id === settings.provider);
    if (!provider?.hasModel(settings.model)) throw new ChatRequestError(HTTP_STATUS.badRequest, '所选供应商没有配置该模型。');
    return provider;
  }

  /** 读取账户内的对话，统一处理无权限或不存在的情况。 */
  private findChat(ownerId: number, id: string): LLMChat {
    const chat = this.store.get(ownerId, id);
    if (!chat) throw new ChatRequestError(HTTP_STATUS.notFound, '未找到该对话。');
    return chat;
  }

  /** 返回最新对话状态与列表，以保持页面两处视图同步。 */
  private chatResponse(ownerId: number, id: string, status: number = HTTP_STATUS.ok, error?: string): HTTPResponse {
    return json(status, { chat: this.findChat(ownerId, id), chats: this.store.list(ownerId), error });
  }

  /** 等待当前生成结束后再修改请求使用的历史记录。 */
  private requireIdle(id: string): void {
    if (this.generating.has(id)) throw new ChatRequestError(HTTP_STATUS.conflict, '该对话正在等待模型回复。');
  }

  /** 使用目标分支生成一条回复，保留所有已有的分支。 */
  private async generate(ownerId: number, chat: LLMChat, action: GenerateAction): Promise<HTTPResponse> {
    this.requireIdle(chat.id);
    const { settings, parentId } = action;
    const provider = this.modelFor(settings);
    const protocol = selectProtocol(provider);
    if (!protocol || !process.env[provider.definition.api_key_env]) {
      throw new ChatRequestError(HTTP_STATUS.serviceUnavailable, '所选供应商尚未配置可用的连接。');
    }
    const context: UnifiedMessage[] = pathFor(chat, parentId).map(({ role, content }) => ({ role, content }));
    const isSend = action.action === LLM_CHAT_API.send;
    const parent = context.at(-1);
    if (isSend ? parent && parent.role !== 'assistant' : parent?.role !== 'user') {
      throw new ChatRequestError(HTTP_STATUS.badRequest, '请选择该对话中正确的消息分支。');
    }
    const signal = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
    const client = provider.createClient(protocol, settings.model, (input, init) => fetch(input, { ...init, signal }));

    this.generating.add(chat.id);
    try {
      const { provider: providerId, model, prompt, ...parameters } = settings;
      if (prompt.trim()) context.unshift({ role: 'system', content: prompt });
      let previousLeafId = chat.activeLeafId;
      let replyTo: number;
      if (isSend) {
        replyTo = this.store.appendUser(chat, action.parentId, action.content, settings);
        previousLeafId = replyTo;
        context.push({ role: 'user', content: action.content });
      } else {
        replyTo = action.parentId;
        this.store.updateSettings(chat.id, settings);
      }
      let content: string;
      try {
        content = await client.complete(context, parameters);
        if (!content.trim()) throw new Error('Empty LLM reply');
      } catch (error) {
        const statusCode = signal.aborted ? HTTP_UPSTREAM_TIMEOUT : HTTP_UPSTREAM_ERROR;
        const upstreamStatus = error instanceof Error ? / returned HTTP (\d{3}):/.exec(error.message)?.[1] : undefined;
        getLogManager().warn(LOG_SOURCE, '聊天模型生成失败', { chatId: chat.id, provider: providerId, model, statusCode, upstreamStatus });
        const message = signal.aborted ? '模型回复超时，可以重试。'
          : upstreamStatus ? `供应商请求失败（HTTP ${upstreamStatus}），可以重试或切换模型。` : '未能取得模型回复，可以重试或切换模型。';
        return this.chatResponse(ownerId, chat.id, statusCode, message);
      }
      this.findChat(ownerId, chat.id);
      this.store.appendReply(chat.id, replyTo, content, settings, previousLeafId);
      return this.chatResponse(ownerId, chat.id);
    } finally {
      this.generating.delete(chat.id);
    }
  }
}
