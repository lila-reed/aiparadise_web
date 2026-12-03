import { parentPort, workerData } from 'node:worker_threads';
import { getQuickJS } from 'quickjs-emscripten';
import {
  GridPosition, ISnakeGameBot, SnakeDirection, SnakeGame, SnakeGameBotContainer,
  SnakeGameBotExample, SnakeGameConfiguration, SnakePlayerDefinition,
} from '../../../resources/scripts/common/games/snake01/index.js';

const CANDIDATE = 'candidate';
const BASELINE = 'example';
const MEMORY_LIMIT = 12 * 1024 * 1024;
const STACK_LIMIT = 512 * 1024;
const BOT_FILE = 'bot.js';
const INTERFACE_FILE = 'iSnakeGameBot.js';
const OUTPUT_FILE = 'snakeGameOutput.js';
const DIRECTION_FILE = 'dataStructures/snakeDirection.js';
const HARNESS_FILE = 'bot_entry.js';

/** 游戏输出在沙箱中的只读视图。此模块不引用宿主对象。 */
const OUTPUT_MODULE = `
class Position {
  constructor({x, y}) { this.x = x; this.y = y; Object.freeze(this); }
  equals(other) { return this.x === other?.x && this.y === other?.y; }
  toKey() { return this.x + ',' + this.y; }
}
export class SnakeGameOutput {
  #state;
  setSnapshot(json) {
    const state = JSON.parse(json);
    state.players = Object.freeze(state.players.map(player => Object.freeze({
      ...player, position: new Position(player.position), segments: Object.freeze(player.segments.map(p => new Position(p))),
    })));
    state.beans = Object.freeze(state.beans.map(p => new Position(p)));
    this.#state = Object.freeze(state);
  }
  get isRegistered() { return true; }
  get isReplay() { return false; }
  get isGameStarted() { return true; }
  get isGameOver() { return false; }
  get players() { return this.#state.players; }
  get beans() { return this.#state.beans; }
  get width() { return this.#state.width; }
  get height() { return this.#state.height; }
  get turnCount() { return this.#state.turnCount; }
  get beansGenerated() { return this.#state.beansGenerated; }
  get beansEaten() { return this.#state.beansEaten; }
}`;

/** 沙箱唯一入口。只接收序列化状态并返回可验证的方向。 */
const HARNESS_MODULE = `
import Bot from './${BOT_FILE}';
import { ISnakeGameBot } from './${INTERFACE_FILE}';
import { SnakeGameOutput } from './${OUTPUT_FILE}';
const output = new SnakeGameOutput();
const instance = new Bot();
if (!(instance instanceof ISnakeGameBot)) throw new TypeError('默认导出必须继承 ISnakeGameBot');
export function register(playerNumber) { instance.register(playerNumber, output); }
export function turn(snapshot) { output.setSnapshot(snapshot); return instance.getDirection(); }
`;

/** 在独立 QuickJS 堆建立候选实例，并且只加载白名单模块。 */
function loadBot(quickJS, source, interfaceSource, settings, seed) {
  const runtime = quickJS.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT);
  runtime.setMaxStackSize(STACK_LIMIT);
  let deadline = performance.now() + settings.loadTimeoutMs;
  runtime.setInterruptHandler(() => performance.now() >= deadline);
  const directionValues = Object.fromEntries(['up', 'right', 'down', 'left'].map(key => [key, SnakeDirection[key]]));
  const modules = new Map([
    [BOT_FILE, source], [INTERFACE_FILE, interfaceSource], [OUTPUT_FILE, OUTPUT_MODULE],
    [DIRECTION_FILE, `export const SnakeDirection = Object.freeze({ ...${JSON.stringify(directionValues)}, isValid(value) { return Number.isInteger(value) && value >= 0 && value <= 3; } });`],
  ]);
  runtime.setModuleLoader((name) => {
    if (!modules.has(name)) throw new Error('Bot 导入了未开放的模块');
    return modules.get(name);
  });
  const context = runtime.newContext();
  let namespace;
  let step;
  let register;
  try {
    context.unwrapResult(context.evalCode(`
      Math.random = (() => {
        let state = ${seed >>> 0};
        return () => {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          return state / 4294967296;
        };
      })();
    `)).dispose();
    namespace = context.unwrapResult(context.evalCode(HARNESS_MODULE, HARNESS_FILE, { type: 'module' }));
    step = context.getProp(namespace, 'turn');
    register = context.getProp(namespace, 'register');
  } catch (error) {
    register?.dispose();
    step?.dispose();
    namespace?.dispose();
    context.dispose();
    runtime.dispose();
    throw error;
  }

  /** 调用一个沙箱函数，并在每次调用后释放临时句柄。 */
  function call(fn, input, timeout, convert) {
    deadline = performance.now() + timeout;
    try {
      return context.unwrapResult(context.callFunction(fn, context.undefined, input)).consume(convert);
    } finally {
      input.dispose();
    }
  }
  return {
    start: (number) => call(register, context.newNumber(number), settings.loadTimeoutMs, () => undefined),
    direction: (snapshot) => call(step, context.newString(snapshot), settings.turnTimeoutMs, (value) => {
      if (context.typeof(value) !== 'number') throw new Error('getDirection() 必须同步返回数字方向');
      const direction = context.getNumber(value);
      if (!SnakeDirection.isValid(direction)) throw new Error('getDirection() 返回了非法方向');
      return direction;
    }),
    close() {
      register.dispose();
      step.dispose();
      namespace.dispose();
      context.dispose();
      runtime.dispose();
    },
  };
}

/** 可信游戏适配器。候选端收到的数据与引擎状态隔离。 */
class SandboxedBot extends ISnakeGameBot {
  constructor(sandbox) {
    super();
    this.sandbox = sandbox;
  }

  getDirection() {
    const { players, beans, width, height, turnCount, beansGenerated, beansEaten } = this.output;
    return this.sandbox.direction(JSON.stringify({ players, beans, width, height, turnCount, beansGenerated, beansEaten }));
  }
}

/** 使用真实引擎运行一局，仅在指定时返回完整回放。 */
function runMatch(quickJS, data, { seed, mode, seat }, includeReplay) {
  const { source, interfaceSource, settings } = data;
  const order = mode === 'solo' ? [CANDIDATE] : seat === 1 ? [BASELINE, CANDIDATE] : [CANDIDATE, BASELINE];
  const positions = [new GridPosition(2, 2), new GridPosition(settings.width - 3, settings.height - 3)];
  const directions = [SnakeDirection.right, SnakeDirection.left];
  const config = new SnakeGameConfiguration();
  Object.assign(config, settings);
  config.players = order.map((id, index) => {
    const isSystemBot = id === BASELINE || source === null;
    const identity = isSystemBot ? undefined : data.candidate;
    return new SnakePlayerDefinition(id, positions[index], directions[index], isSystemBot ? '' : identity?.username, identity?.nickname);
  });
  const game = new SnakeGame(config, seed);
  const sandbox = source === null ? null : loadBot(quickJS, source, interfaceSource, settings, seed);
  try {
    const playerNumber = order.indexOf(CANDIDATE) + 1;
    if (sandbox) sandbox.start(playerNumber);
    for (const id of order) {
      const bot = id === CANDIDATE && sandbox ? new SandboxedBot(sandbox) : new SnakeGameBotExample();
      new SnakeGameBotContainer(bot).registerToGame(game, id);
    }
    game.start();
    while (!game.isGameOver && game.turnCount < settings.maxTurns) {
      try {
        game.advanceTurn();
      } catch (error) {
        throw new Error(`第 ${game.turnCount + 1} 回合：${error.message}`);
      }
    }
    const replay = game.exportReplayDataset();
    const winner = replay.turns.at(-1)?.players.find(player => player.isWinner)?.playerId ?? null;
    const eliminations = Object.fromEntries(replay.turns.flatMap(turn => turn.playerTurns
      .filter(player => player.wasEliminated).map(player => [player.playerId, player.eliminationReason])));
    const summary = {
      mode, seed, seat, winner, truncated: !game.isGameOver, turns: game.turnCount, eliminations,
      players: game.players.map(({ playerId, survivalTurns, beansEaten, eliminatedPlayers, health }) =>
        ({ playerId, survivalTurns, beansEaten, eliminatedPlayers, health })),
    };
    if (includeReplay) return { summary, replay };
    const lastTurn = replay.turns.at(-1);
    const before = replay.turns.at(-2)?.players ?? replay.players;
    const failure = eliminations[CANDIDATE] && lastTurn ? {
      turn: lastTurn.turnNumber,
      moves: lastTurn.playerTurns.map(({ playerId, fromX, fromY, toX, toY, direction, wasEliminated }) => ({
        playerId, fromX, fromY, toX, toY, direction, wasEliminated,
        lengthBefore: before.find((player) => player.playerId === playerId)?.length ?? 1,
      })),
    } : undefined;
    return { summary: { ...summary, failure } };
  } finally {
    sandbox?.close();
  }
}

/** 用相同种子比较单人局，并在双人局中轮换座位。 */
function benchmark(quickJS, data) {
  const seeds = data.settings.benchmarkSeeds;
  const solo = seeds.map(seed => {
    const args = { seed, mode: 'solo', seat: 0 };
    const candidate = runMatch(quickJS, data, args, false).summary;
    const baseline = runMatch(quickJS, { ...data, source: null }, args, false).summary;
    return { seed, candidate: candidate.players[0], baseline: baseline.players[0], eliminated: candidate.eliminations[CANDIDATE] };
  });
  const duel = seeds.map((seed, index) => runMatch(quickJS, data, { seed, mode: 'duel', seat: index % 2 }, false).summary);
  const wins = duel.filter(match => match.winner === CANDIDATE).length;
  const losses = duel.filter(match => match.winner === BASELINE).length;
  const totalSurvival = (key) => solo.reduce((sum, match) => sum + match[key].survivalTurns, 0);
  const passed = wins > losses && wins >= Math.ceil(duel.length / 2) && totalSurvival('candidate') >= totalSurvival('baseline');
  return { passed, report: JSON.stringify({ wins, losses, ties: duel.length - wins - losses, solo, duel }) };
}

try {
  const quickJS = await getQuickJS();
  const data = workerData;
  const value = data.operation === 'benchmark' ? benchmark(quickJS, data) : runMatch(quickJS, data, data.match, true);
  parentPort.postMessage({ ok: true, value });
} catch (error) {
  parentPort.postMessage({ ok: false, error: String(error?.message ?? error).slice(0, 700) });
}
