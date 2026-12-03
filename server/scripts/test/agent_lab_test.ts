import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { AddressInfo } from 'node:net';
import { initializeAIUserManager } from '../ai_user/ai_user_manager.js';
import { AgentLab } from '../agent_tools/mastra/agent_lab.js';
import { initializeAgentManager, getAgentManager } from '../agent_tools/mastra/agent_manager.js';
import { readSnakeSimulation } from '../agent_tools/mastra/agent_configuration.js';
import { readSnakeSpec, simulateSnake } from '../agent_tools/mastra/snake_simulation.js';
import { initializeLoginManager } from '../login/login_manager.js';
import { getSqliteManager, initializeSqliteManager } from '../sqlite/sqlite_manager.js';
import { EUserRole } from '../sqlite/user.data.js';
import { initializeUploadManager } from '../utility/upload_manager.js';

/** 使用内存数据库及真正的模型、沙箱和引擎验证实验台。 */
async function run(): Promise<void> {
  initializeSqliteManager(':memory:');
  initializeUploadManager(resolve('.bin/uploads'));
  initializeLoginManager();
  initializeAIUserManager();
  await initializeAgentManager();
  const config = getAgentManager().getGameCatalog().games.get('snake01');
  assert.ok(config);
  const settings = readSnakeSimulation(config.simulation);
  const { botInterface } = await readSnakeSpec();
  const simulate = (source: string) => simulateSnake(source, botInterface, settings, 'solo', 1337, AbortSignal.timeout(8000));
  await assert.rejects(simulate(`import 'node:fs'; export default class Bot {}`), /未开放/);
  await assert.rejects(simulate(`import {ISnakeGameBot} from './iSnakeGameBot.js';
    export default class Bot extends ISnakeGameBot { getDirection() { while (true) {} } }`), /interrupted/i);
  const sandboxResult = await simulate(`import {ISnakeGameBot} from './iSnakeGameBot.js';
    export default class Bot extends ISnakeGameBot { getDirection() {
      if (typeof process !== 'undefined' || typeof require !== 'undefined' || typeof fetch !== 'undefined') throw Error('宿主能力暴露');
      return 3;
    } }`);
  assert.equal(sandboxResult.summary.turns, 2);
  console.log('通过：禁止宿主模块与宿主 API，并按单回合时限停止无限循环。');

  const db = getSqliteManager();
  const owner = db.createUser('lab-test', EUserRole.OrdinaryUser);
  const other = db.createUser('lab-test-other', EUserRole.OrdinaryUser);
  const ai = db.createUser('lab-test-ai', EUserRole.AIAgent, { nickname: 'DeepSeek 集成测试', avatarPath: '', aiBaseId: 'deepseek' });
  const token = randomUUID();
  const otherToken = randomUUID();
  db.createLoginSession(token, owner.id);
  db.createLoginSession(otherToken, other.id);
  const lab = new AgentLab();
  const server = createServer((request, response) => {
    void lab.handle(request, new URL(request.url ?? '', 'http://127.0.0.1')).then((result) => {
      response.writeHead(result.statusCode, result.headers).end(result.body);
    });
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/agent-lab`;
  const fetchApi = (path: string, body?: object, auth = token) => fetch(`${origin}${path}`, {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  try {
    assert.equal((await fetch(`${origin}/options`)).status, 401);
    const options = await (await fetchApi('/options')).json();
    assert.equal(options.aiUsers.find(({ id }: { id: number }) => id === ai.id).available, true);
    const launch = await fetchApi('/runs', { aiUserId: ai.id, game: 'snake01' });
    assert.equal(launch.status, 202);
    const { id } = await launch.json();
    const route = `/runs/${id}`;
    assert.equal((await fetchApi(route, undefined, otherToken)).status, 404);
    let latest = db.findAgentRun(id, owner.id);
    const timeout = Date.now() + 255_000;
    let cursor = 0;
    let sawRules = false;
    while (Date.now() < timeout) {
      const { events } = await (await fetchApi(`${route}?after=${cursor}`)).json();
      for (const event of events) {
        cursor = event.id;
        if (event.type === 'tool-call' && event.data.toolName === 'get_game_spec') sawRules = true;
        if (['benchmark', 'tool-error', 'final'].includes(event.type)) {
          console.log(event.type, event.data.passed ?? event.data.status ?? '', event.data.report ?? event.data.message ?? event.data.error ?? '');
        }
      }
      latest = db.findAgentRun(id, owner.id);
      if (latest?.status !== 'running' && latest?.status !== 'queued' && events.length < 200) break;
      await delay(600);
    }
    assert.ok(sawRules, '任务应通过专用工具读取规则');
    assert.equal(latest?.status, 'completed', latest?.error ?? undefined);
    const { source } = await (await fetchApi(`${route}/source`)).json();
    assert.match(source, /ISnakeGameBot/);
    const engineUrl = new URL('../../resources/scripts/common/games/snake01/index.js', import.meta.url);
    const { NativeJsonSerializer, SnakeGame, SnakeReplayDataset } = await import(engineUrl.href);
    const serializer = new NativeJsonSerializer();
    for (const mode of ['solo', 'duel']) {
      const simulation = await fetchApi(`${route}/tests`, { mode, seed: 1337 });
      assert.equal(simulation.status, 200);
      const match = await simulation.json();
      assert.ok(match.replay.turns.length > 0);
      assert.equal(match.replay.players.length, mode === 'solo' ? 1 : 2);
      const [candidate, baseline] = match.replay.players;
      assert.equal(candidate.username, ai.username);
      assert.equal(candidate.nickname, ai.nickname);
      if (baseline) assert.equal(baseline.username, '');
      const download = await fetchApi(`${route}/tests/${match.id}`);
      assert.equal(download.status, 200);
      const saved = await download.text();
      assert.deepEqual(JSON.parse(saved), match.replay);
      const dataset = SnakeReplayDataset.fromJson(saved, serializer);
      const playback = SnakeGame.createReplay(dataset);
      playback.start();
      for (let turn = 0; turn < dataset.turnCount; turn++) playback.advanceTurn();
      assert.equal(playback.turnCount, match.replay.turnCount);
      assert.equal(playback.isReplayFinished, true);
      assert.equal(playback.isGameOver, match.replay.isGameOver);
      console.log(`通过：${mode} 模拟及回放 JSON 下载（${match.replay.turnCount} 回合）。`);
    }
    console.log('通过：DeepSeek 实际读取规则、写入 Bot、评测并提交，任务归属与工作记录可查询。');
  } finally {
    await lab.stop();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    db.close();
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
