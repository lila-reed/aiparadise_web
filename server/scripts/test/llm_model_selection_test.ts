import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import aiUsers from '../../config/ai_user.json' with { type: 'json' };
import providers from '../../config/llms.json' with { type: 'json' };
import { getAgentManager, initializeAgentManager } from '../agent_tools/mastra/agent_manager.js';
import { LLMConfig } from '../llm_apis/config.js';

/** 模型选择测试使用的本地存储和占位凭据。 */
const MODEL_TEST = {
  storageDirectory: fileURLToPath(new URL('../../../.bin/llm_model_selection_test/', import.meta.url)),
  apiKey: 'offline-test-key',
  game: 'snake01',
  id: 'llm-model-selection-test',
} as const;

test('按 AI 资料组选出供应商和模型，并限制各供应商下的模型组', async () => {
  const previousKeys = new Map(providers.map(({ api_key_env: name }) => [name, process.env[name]]));
  for (const name of previousKeys.keys()) process.env[name] = MODEL_TEST.apiKey;

  try {
    const llmConfig = await LLMConfig.load();
    await initializeAgentManager({ storageDirectory: MODEL_TEST.storageDirectory, llmConfig });
    const manager = getAgentManager();
    try {
      for (const { llmId } of Object.values(aiUsers.ai_groups)) {
        if (!llmId) continue;
        const { provider, model } = llmId.default;
        assert.deepEqual(manager.selectGameModel(llmId), { provider, model });
        assert.deepEqual(manager.selectGameModel(llmId, []), { provider, model });
      }

      const { chatgpt, claude, glm, seed } = aiUsers.ai_groups;
      const gptSol = aiUsers.ai_base_infos['chatgpt-sol'].modelList;
      const claudeOpus = aiUsers.ai_base_infos['claude-opus'].modelList;
      assert.deepEqual(manager.selectGameModel(chatgpt.llmId, gptSol), { provider: 'openai-chatgpt', model: gptSol[0] });
      const alternate = manager.selectGameModel(chatgpt.llmId, [gptSol[1], gptSol[0]]);
      assert.deepEqual(alternate, { provider: 'cherryin', model: gptSol[1] });
      assert.ok(llmConfig.createClient(alternate.provider, 'completions', alternate.model));
      assert.throws(() => llmConfig.createClient(alternate.provider, 'completions', gptSol[0]), /未配置模型/);
      assert.deepEqual(manager.getGameAgentInput(MODEL_TEST.game, { id: MODEL_TEST.id, name: chatgpt.name, ...alternate }).model,
        { provider: alternate.provider, name: alternate.model });
      assert.throws(() => manager.selectGameModel(chatgpt.llmId, [claudeOpus[1]]), /未配置可用模型/);
      assert.throws(() => manager.selectGameModel(seed.llmId), /尚未配置模型连接/);

      const { default: glmDefault } = glm.llmId;
      const glmProviders = { 'zai-glm': glm.llmId.providers['zai-glm'], 'bigmodel-glm': glm.llmId.providers['bigmodel-glm'] };
      assert.deepEqual(manager.selectGameModel({ ...glm.llmId, providers: glmProviders }, [glmDefault.model]),
        { provider: glmDefault.provider, model: glmDefault.model });

      const narrowed = { ...chatgpt.llmId, providers: { 'openai-chatgpt': [chatgpt.llmId.default.group] } };
      assert.throws(() => manager.selectGameModel(narrowed, gptSol), /未配置可用模型/);
      const wrongGroup = { ...chatgpt.llmId, default: { ...chatgpt.llmId.default, model: gptSol[0] } };
      assert.throws(() => manager.selectGameModel(wrongGroup), /不属于模型组/);
    } finally {
      await manager.stop();
    }
  } finally {
    for (const [name, key] of previousKeys) {
      if (key === undefined) delete process.env[name];
      else process.env[name] = key;
    }
  }
});
