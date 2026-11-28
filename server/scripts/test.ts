import assert from 'node:assert/strict';
import { runAgent } from './agent_tools/mastra/agents.js';
import { classify } from './agent_tools/mastra/classifier.js';
import { handleChannelMessage } from './agent_tools/mastra/channels.js';
import { evaluateResponse } from './agent_tools/mastra/evals.js';
import { runHarness } from './agent_tools/mastra/harness.js';
import { queryKnowledge } from './agent_tools/mastra/knowledge.js';
import { runWithMemory } from './agent_tools/mastra/memory.js';
import { tracedGenerate } from './agent_tools/mastra/observability.js';
import { runWithSkills } from './agent_tools/mastra/skills.js';
import { delegateToSubagents } from './agent_tools/mastra/subagents.js';
import { runWorkflow } from './agent_tools/mastra/workflows.js';
import { browse } from './agent_tools/mastra/browser.js';
import { requestConnection } from './agent_tools/mastra/connections.js';
import { executeInSandbox } from './agent_tools/mastra/sandbox.js';
import { createSignal, sendMastraSignal } from './agent_tools/mastra/signals.js';
import { emitMastraMetric, Metrics } from './agent_tools/mastra/metrics.js';
import { LLMConfig } from './llm_apis/config.js';
import type { LLMProviderConfig } from './llm_apis/config.js';
import { LLM_CONSTANTS } from './llm_apis/constants.js';
import type { BaseToolConfig } from './agent_tools/mastra/common.js';

let deepseekConfig!: LLMProviderConfig;
let baseConfig!: BaseToolConfig;

const checks: Array<[string, () => Promise<void>]> = [
  ['DeepSeek Chat Completions 协议真实请求', async () => {
    const client = deepseekConfig.createClient('completions', process.env.DEEPSEEK_MODEL ?? deepseekConfig.definition.default_model);
    const text = await client.complete([{ role: 'user', content: '只回复：接口正常' }], { maxOutputTokens: 128 });
    assert.ok(text.trim().length > 0, '模型应返回非空文本');
    console.log('DeepSeek Chat Completions 回复：', text.trim());
  }],
  ['DeepSeek Responses 协议真实请求', async () => {
    const client = deepseekConfig.createClient('responses', process.env.DEEPSEEK_MODEL ?? deepseekConfig.definition.default_model);
    const text = await client.complete([{ role: 'user', content: '只回复：接口正常' }], { maxOutputTokens: 128 });
    assert.ok(text.trim().length > 0, '模型应返回非空文本');
    console.log('DeepSeek Responses 回复：', text.trim());
  }],
  ['DeepSeek Anthropic Messages 协议真实请求', async () => {
    const client = deepseekConfig.createClient('anthropic', process.env.DEEPSEEK_MODEL ?? deepseekConfig.definition.default_model);
    const text = await client.complete([{ role: 'user', content: '只回复：接口正常' }], { maxOutputTokens: 128 });
    assert.ok(text.trim().length > 0, '模型应返回非空文本');
    console.log('DeepSeek Anthropic Messages 回复：', text.trim());
  }],
  ['Agent', async () => assert.ok((await runAgent({ ...baseConfig, instructions: '简短回答。' }, '回复 OK')).length)],
  ['Classifier', async () => {
    const result = await classify({ ...baseConfig, instructions: '按内容分类。', categories: ['greeting', 'other'] }, '你好');
    assert.ok(['greeting', 'other'].includes(result.category));
  }],
  ['Channel', async () => {
    let sent = '';
    const result = await handleChannelMessage({ ...baseConfig, channel: 'test', instructions: '简短回复。', send: async (_channel: string, text: string) => { sent = text; } }, '回复 OK');
    assert.equal(sent, result);
  }],
  ['Evaluator', async () => {
    const result = await evaluateResponse({ ...baseConfig, criteria: '回答是否相关' }, '问候', '你好');
    assert.ok(result.score >= 0 && result.score <= 1);
  }],
  ['Harness', async () => assert.ok((await runHarness({ ...baseConfig, goal: '回复 OK', instructions: '简短回答。', maxTurns: 1 })).length)],
  ['Knowledge', async () => assert.ok((await queryKnowledge({ ...baseConfig, instructions: '根据资料简短回答。', topK: 1, documents: [{ id: 'greeting', text: '测试资料内容为：接口正常。' }] }, '测试资料说什么？')).length)],
  ['Memory', async () => assert.ok((await runWithMemory({ ...baseConfig, instructions: '简短回答。', maxHistory: 4 }, '我叫小明', [{ role: 'assistant', content: '你好。' }])).length)],
  ['Observability', async () => {
    let traceOk = false;
    const result = await tracedGenerate({ ...baseConfig, instructions: '简短回答。', onTrace: (trace: { ok: boolean }) => { traceOk = trace.ok; } }, '回复 OK');
    assert.ok(result.length); assert.equal(traceOk, true);
  }],
  ['Skills', async () => assert.ok((await runWithSkills({ ...baseConfig, baseInstructions: '简短回答。', skills: [{ name: 'concise', instructions: '只用一句话回答。' }] }, '回复 OK')).length)],
  ['Subagents', async () => {
    const result = await delegateToSubagents({ ...baseConfig, synthesisInstructions: '用一句话总结。', agents: [{ id: 'a', instructions: '简短回答。' }] }, '回复 OK');
    assert.equal(result.results.length, 1); assert.ok(result.summary.length);
  }],
  ['Workflow', async () => assert.equal((await runWorkflow({ ...baseConfig, instructions: '简短回答。', steps: ['回答 OK'] }, '开始')).length, 1)],
  ['Browser', async () => {
    const page = await browse({ allowedHosts: ['example.com'], runtime: { open: async (url: string) => ({ url }) } }, 'https://example.com');
    assert.equal(page.url, 'https://example.com/');
  }],
  ['Connections', async () => {
    const originalFetch = globalThis.fetch;
    let requested = '';
    globalThis.fetch = (async (url: string | URL | Request) => { requested = String(url); return new Response('ok'); }) as typeof fetch;
    try { assert.equal((await requestConnection({ baseUrl: 'https://example.com/api/', apiKeyEnv: 'TEST_NO_KEY', headers: {} }, 'health')).status, 200); }
    finally { globalThis.fetch = originalFetch; }
    assert.equal(requested, 'https://example.com/api/health');
  }],
  ['Sandbox', async () => {
    const result = await executeInSandbox({ timeoutMs: 100, options: {}, runtime: { execute: async (code: string) => code } }, '2 + 2');
    assert.equal(result, '2 + 2');
  }],
  ['Signals', async () => {
    const signal = createSignal({ signalType: 'test', target: '' }, { value: 1 });
    assert.equal(signal.type, 'test'); assert.ok(signal.id);
    let sent = '';
    await sendMastraSignal({ sendMessage: async (message: string) => { sent = message; } }, 'hello', { resourceId: 'r', threadId: 't' });
    assert.equal(sent, 'hello');
  }],
  ['Metrics', async () => {
    const metrics = new Metrics({ namespace: 'test', prefix: 'mastra.' });
    assert.equal(metrics.increment('requests'), 1); assert.equal(metrics.snapshot()['test.mastra.requests'], 1);
    let emitted = false;
    emitMastraMetric({ emit: () => { emitted = true; } }, 'requests', 1);
    assert.equal(emitted, true);
  }],
];

async function main(): Promise<void> {
  deepseekConfig = (await LLMConfig.load()).getProvider('deepseek');
  baseConfig = {
    provider: LLM_CONSTANTS.provider.completions,
    baseUrl: process.env.DEEPSEEK_BASE_URL ?? deepseekConfig.definition.base_url,
    model: process.env.DEEPSEEK_MODEL ?? deepseekConfig.definition.default_model,
    apiKeyEnv: deepseekConfig.definition.api_key_env,
    temperature: 0,
  } as BaseToolConfig;
  if (!process.env[deepseekConfig.definition.api_key_env]) {
    throw new Error(`请先在环境变量 ${deepseekConfig.definition.api_key_env} 中设置 DeepSeek API Key；测试文件不会保存密钥。`);
  }
  let failed = 0;
  for (const [name, check] of checks) {
    try { await check(); console.log(`✓ ${name}`); }
    catch (error) { failed++; console.error(`✗ ${name}:`, error); }
  }
  if (failed) throw new Error(`${failed}/${checks.length} 项 Mastra 接口验证失败`);
  console.log(`全部 ${checks.length} 项 Mastra 接口验证通过。`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
