import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { HTTP_METHOD, HTTP_STATUS, JSON_MEDIA_TYPE } from '../../resources/scripts/common/agent_lab_protocol.js';
import { LLM_CHAT_API } from '../../resources/scripts/common/llm_chat_protocol.js';
import { initializeLoginManager } from '../login/login_manager.js';
import { LLMConfig } from '../llm_apis/config.js';
import { LLMChatService } from '../llm_apis/llm_chat.js';
import type { LLMChat, LLMChatSettings } from '../sqlite/llm_chat_store.js';
import { getSqliteManager, initializeSqliteManager } from '../sqlite/sqlite_manager.js';
import { EUserRole } from '../sqlite/user.data.js';
import { initializeUploadManager } from '../utility/upload_manager.js';

/** 本地模拟供应商及其模型调用所用的固定参数。 */
const TEST = {
  host: '127.0.0.1',
  port: 0,
  apiKeyEnv: 'AIPARADISE_LLM_CHAT_TEST_KEY',
  apiKey: 'offline-test-key',
  storage: ':memory:',
  uploadDirectory: '.bin/uploads',
  prompt: 'Use the selected branch.',
  firstProvider: 'deepseek',
  firstModel: 'deepseek-flash',
  secondProvider: 'cherryin',
  secondModel: 'openai/gpt-6.2-sol',
  invalidUpstreamStatus: 429,
} as const;

/** 模拟服务器收到的请求。 */
interface ModelRequest {
  /** 供应商收到的消息序列。 */
  messages: Array<{ role: string; content: string }>;
  /** 请求模型。 */
  model: string;
  /** 请求采样温度。 */
  temperature?: number;
  /** 请求输出上限。 */
  max_tokens?: number;
}

test('聊天 API 只把所选分支发给模型，并保留历史与回复来源', async () => {
  initializeSqliteManager(TEST.storage);
  initializeUploadManager(resolve(TEST.uploadDirectory));
  initializeLoginManager();
  const sqlite = getSqliteManager();
  const owner = sqlite.createUser('chat-user', EUserRole.OrdinaryUser);
  const avatarPath = '/image/auth/head.png';
  sqlite.updateUserAvatar(owner.id, avatarPath);
  const stranger = sqlite.createUser('chat-stranger', EUserRole.OrdinaryUser);
  const token = randomUUID();
  const otherToken = randomUUID();
  sqlite.createLoginSession(token, owner.id);
  sqlite.createLoginSession(otherToken, stranger.id);
  const previousKey = process.env[TEST.apiKeyEnv];
  process.env[TEST.apiKeyEnv] = TEST.apiKey;

  const requests: ModelRequest[] = [];
  let service: LLMChatService;
  let origin: string;
  let failNext = false;
  const server = createServer(async (request, response) => {
    try {
      if (request.url === '/model') {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ModelRequest;
        requests.push(body);
        const status = failNext ? TEST.invalidUpstreamStatus : HTTP_STATUS.ok;
        failNext = false;
        response.writeHead(status, { 'Content-Type': JSON_MEDIA_TYPE }).end(JSON.stringify({
          choices: [{ message: { content: `reply-${requests.length}` } }],
        }));
        return;
      }
      const result = await service.handle(request, new URL(request.url ?? '/', origin));
      response.writeHead(result.statusCode, result.headers).end(result.body);
    } catch (error) {
      response.writeHead(HTTP_STATUS.internalServerError).end();
      console.error(error);
    }
  });

  try {
    await once(server.listen(TEST.port, TEST.host), 'listening');
    origin = `http://${TEST.host}:${(server.address() as AddressInfo).port}`;
    const realConfig = await LLMConfig.load();
    const providers = [TEST.firstProvider, TEST.secondProvider].map((id) => {
      const definition = realConfig.getProvider(id).definition;
      return { ...definition, api_key_env: TEST.apiKeyEnv, base_url: origin,
        client_urls: { ...definition.client_urls, completions: `${origin}/model` } };
    });
    service = new LLMChatService(new LLMConfig(providers), sqlite.llmChat);
    const call = async (id = '', body?: object, bearer: string = token) =>
      fetch(origin + LLM_CHAT_API.root + (id ? `/${id}` : ''), {
        method: body ? HTTP_METHOD.post : HTTP_METHOD.get,
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': JSON_MEDIA_TYPE },
        body: body && JSON.stringify(body),
      });
    const resultChat = async (response: Response, status: number = HTTP_STATUS.ok): Promise<LLMChat> => {
      const data = await response.json();
      assert.equal(response.status, status, JSON.stringify(data));
      return data.chat;
    };
    const settings: LLMChatSettings = { provider: TEST.firstProvider, model: TEST.firstModel, prompt: TEST.prompt };
    const alternate = { ...settings, provider: TEST.secondProvider, model: TEST.secondModel, temperature: 0.3, maxOutputTokens: 256 };
    assert.equal((await call('', undefined, '')).status, HTTP_STATUS.unauthorized);
    const catalog = await (await call()).json();
    assert.deepEqual(catalog.user, { nickname: owner.nickname, avatarPath });
    assert.deepEqual(catalog.chats, []);
    assert.equal(catalog.defaultSettings.model, TEST.firstModel);
    assert.equal(JSON.stringify(catalog).includes(TEST.apiKeyEnv), false);

    const { id } = await resultChat(await call('', { settings }));
    assert.equal((await call(id, undefined, otherToken)).status, HTTP_STATUS.notFound);
    const send = (parentId: number | null, content: string, current = settings) =>
      call(id, { action: LLM_CHAT_API.send, parentId, content, settings: current });
    const first = await resultChat(await send(null, 'original question'));
    const [userNode, firstReply] = first.messages;
    assert.equal(first.activeLeafId, firstReply.id);
    assert.equal(firstReply.model, TEST.firstModel);
    assert.equal(requests[0].temperature, 0.7);

    const follow = await resultChat(await send(firstReply.id, 'original follow-up'));
    const followReply = follow.messages.at(-1)!;
    const retry = await resultChat(await call(id, { action: LLM_CHAT_API.reply, parentId: userNode.id, settings: alternate }));
    const retryReply = retry.messages.at(-1)!;
    assert.equal(retry.activeLeafId, retryReply.id);
    assert.equal(retryReply.provider, TEST.secondProvider);
    assert.equal(retryReply.model, TEST.secondModel);
    assert.equal(retry.messages.find(({ id }) => id === userNode.id)?.selectedChildId, retryReply.id);
    assert.deepEqual(requests[2].messages.map(({ content }) => content), [TEST.prompt, 'original question']);
    assert.equal(requests[2].temperature, alternate.temperature);
    assert.equal(requests[2].max_tokens, alternate.maxOutputTokens);
    assert.ok(retry.messages.some(({ id }) => id === followReply.id));

    const edited = await resultChat(await send(null, 'edited question', alternate));
    assert.equal(edited.messages.filter(({ parentId }) => parentId === null).length, 2);
    assert.deepEqual(requests[3].messages.map(({ content }) => content), [TEST.prompt, 'edited question']);
    const restored = await resultChat(await call(id, { action: LLM_CHAT_API.select, leafId: followReply.id }));
    assert.equal(restored.activeLeafId, followReply.id);
    assert.equal(restored.messages.find(({ id }) => id === userNode.id)?.selectedChildId, firstReply.id);
    assert.equal(restored.messages.find(({ id }) => id === firstReply.id)?.selectedChildId, follow.messages.at(-2)?.id);
    assert.equal((await resultChat(await call(id))).activeLeafId, followReply.id);

    failNext = true;
    const failed = await resultChat(await send(followReply.id, 'next question'), 502);
    const failedUser = failed.messages.at(-1)!;
    assert.equal(failedUser.id, failed.activeLeafId);
    assert.equal(failedUser.role, 'user');
    assert.deepEqual(requests[4].messages.map(({ content }) => content), [
      TEST.prompt, 'original question', 'reply-1', 'original follow-up', 'reply-2', 'next question',
    ]);
    const resumed = await resultChat(await call(id, { action: LLM_CHAT_API.reply, parentId: failedUser.id, settings: alternate }));
    assert.equal(resumed.messages.at(-1)?.parentId, failedUser.id);
    assert.equal(resumed.messages.at(-1)?.provider, TEST.secondProvider);
    assert.equal((await call(id, { action: LLM_CHAT_API.select, leafId: Number.MAX_SAFE_INTEGER })).status, HTTP_STATUS.badRequest);

    const requestCount = requests.length;
    const newQuestion = 'corrected first question';
    const newReply = '  corrected reply\nwith spacing  ';
    const editedUser = await resultChat(await call(id, { action: LLM_CHAT_API.edit, messageId: userNode.id, content: newQuestion }));
    const editedReply = await resultChat(await call(id, { action: LLM_CHAT_API.edit, messageId: firstReply.id, content: newReply }));
    assert.equal(editedUser.title, newQuestion);
    assert.equal(editedReply.activeLeafId, resumed.activeLeafId);
    assert.deepEqual(editedReply.messages, resumed.messages.map((message) => {
      if (message.id === userNode.id) return { ...message, content: newQuestion };
      if (message.id === firstReply.id) return { ...message, content: newReply };
      return message;
    }));
    assert.equal(requests.length, requestCount);

    const assistantFork = await resultChat(await call(id, { action: LLM_CHAT_API.fork, messageId: firstReply.id, settings: alternate }));
    const [copiedUser, copiedReply] = assistantFork.messages;
    assert.notEqual(assistantFork.id, id);
    assert.deepEqual(assistantFork.settings, alternate);
    assert.equal(assistantFork.messages.length, 2);
    assert.equal(copiedUser.content, newQuestion);
    assert.equal(copiedReply.content, newReply);
    assert.equal(copiedReply.provider, firstReply.provider);
    assert.equal(copiedReply.model, firstReply.model);
    assert.notEqual(copiedUser.id, userNode.id);
    assert.equal(copiedReply.parentId, copiedUser.id);
    assert.equal(copiedUser.selectedChildId, copiedReply.id);
    assert.equal(assistantFork.activeLeafId, copiedReply.id);
    assert.equal(requests.length, requestCount);

    const userFork = await resultChat(await call(id, { action: LLM_CHAT_API.fork, messageId: failedUser.id }));
    assert.notEqual(userFork.id, assistantFork.id);
    assert.equal(userFork.messages.at(-1)?.role, 'user');
    assert.equal(userFork.messages.some(({ content }) => content === 'edited question'), false);
    await resultChat(await call(userFork.id, { action: LLM_CHAT_API.reply, parentId: userFork.activeLeafId, settings: alternate }));
    assert.deepEqual(requests.at(-1)?.messages.map(({ content }) => content), [
      TEST.prompt, newQuestion, newReply, 'original follow-up', 'reply-2', 'next question',
    ]);
    assert.deepEqual((await resultChat(await call(id))).messages, editedReply.messages);

    assert.equal((await call(id, { action: LLM_CHAT_API.deleteMessage, messageId: firstReply.id }, otherToken)).status, HTTP_STATUS.notFound);
    assert.equal((await call(id, { action: LLM_CHAT_API.deleteMessage, messageId: copiedUser.id })).status, HTTP_STATUS.badRequest);
    const pruned = await resultChat(await call(id, { action: LLM_CHAT_API.deleteMessage, messageId: firstReply.id }));
    assert.equal(pruned.activeLeafId, retryReply.id);
    assert.deepEqual(pruned.messages.map(({ id }) => id), [userNode.id, retryReply.id, ...edited.messages.slice(-2).map(({ id }) => id)]);
    assert.equal(pruned.messages.find(({ id }) => id === userNode.id)?.selectedChildId, retryReply.id);
    assert.deepEqual((await resultChat(await call(assistantFork.id))).messages, assistantFork.messages);

    const alternateRoot = await resultChat(await call(id, { action: LLM_CHAT_API.deleteMessage, messageId: userNode.id }));
    assert.equal(alternateRoot.title, 'edited question');
    assert.equal(alternateRoot.activeLeafId, alternateRoot.messages.at(-1)?.id);
    const empty = await resultChat(await call(id, { action: LLM_CHAT_API.deleteMessage, messageId: alternateRoot.messages[0].id }));
    assert.equal(empty.activeLeafId, null);
    assert.equal(empty.title, '新对话');
    assert.deepEqual(empty.messages, []);

    assert.equal((await call(assistantFork.id, { action: LLM_CHAT_API.deleteChat }, otherToken)).status, HTTP_STATUS.notFound);
    const deleted = await call(assistantFork.id, { action: LLM_CHAT_API.deleteChat });
    assert.equal(deleted.status, HTTP_STATUS.ok);
    assert.equal((await deleted.json()).chat, null);
    assert.equal((await call(assistantFork.id)).status, HTTP_STATUS.notFound);
    assert.equal((await call(userFork.id)).status, HTTP_STATUS.ok);

    sqlite.deleteUser(owner.id);
    assert.equal(sqlite.llmChat.get(owner.id, id), undefined);
  } finally {
    server.close();
    if (previousKey === undefined) delete process.env[TEST.apiKeyEnv];
    else process.env[TEST.apiKeyEnv] = previousKey;
    sqlite.close();
  }
});
