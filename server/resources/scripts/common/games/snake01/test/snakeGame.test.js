import assert from "node:assert/strict";
import test from "node:test";
import {
  BeanGenerator,
  GridPosition,
  NativeJsonSerializer,
  RandomBeanGenerator,
  SnakeDirection,
  SnakeGame,
  SnakeGameConfiguration,
  SnakeGameInput,
  SnakePlayerDefinition,
  SnakeReplayDataset,
} from "../index.js";

class PlannedBeanGenerator extends BeanGenerator {
  constructor(waves = []) {
    super();
    this.waves = [...waves];
  }

  generateBeans() {
    return this.waves.shift() ?? [];
  }
}

class RecordingBeanGenerator extends BeanGenerator {
  constructor(waves = []) {
    super();
    this.waves = [...waves];
    this.calls = [];
  }

  generateBeans(context) {
    this.calls.push({
      turnNumber: context.turnNumber,
      emptyCellKeys: new Set(context.emptyCells.map((position) => position.toKey())),
    });
    return this.waves.shift() ?? [];
  }
}

class DirectionInput extends SnakeGameInput {
  constructor(directions = {}) {
    super();
    this.directions = directions;
  }

  getDirection(playerId, currentDirection) {
    return this.directions[playerId] ?? currentDirection;
  }
}

function createGame(players, beanWaves = [[]]) {
  const configuration = new SnakeGameConfiguration();
  configuration.width = 9;
  configuration.height = 9;
  configuration.minimumBeansPerGeneration = 0;
  configuration.maximumBeansPerGeneration = 2;
  configuration.beanGenerationIntervalTurns = 0;
  configuration.players = players;
  return new SnakeGame(
    configuration,
    null,
    new PlannedBeanGenerator(beanWaves),
  );
}

function player(playerId, x, y, direction) {
  return new SnakePlayerDefinition(
    playerId,
    new GridPosition(x, y),
    direction,
  );
}

test("starts with beans and grows a player when it eats one", () => {
  const game = createGame(
    [
      player("player-1", 1, 1, SnakeDirection.right),
      player("player-2", 7, 7, SnakeDirection.left),
    ],
    [[new GridPosition(3, 1)], []],
  );

  game.start();
  assert.equal(game.beans.length, 1);
  assert.equal(game.players[0].length, 1);

  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.left,
  }));
  assert.equal(game.players[0].length, 1);
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.left,
  }));

  assert.equal(game.turnCount, 2);
  assert.equal(game.beansEaten, 1);
  assert.equal(game.beansGenerated, 1);
  assert.equal(game.players[0].length, 2);
  assert.equal(game.players[0].beansEaten, 1);
  assert.deepEqual(game.players[0].position, new GridPosition(3, 1));
  assert.equal(game.beans.length, 0);
});

test("random bean generation uses distinct open cells inside the walls", () => {
  const configuration = new SnakeGameConfiguration();
  configuration.width = 9;
  configuration.height = 9;
  configuration.minimumBeansPerGeneration = 2;
  configuration.maximumBeansPerGeneration = 2;
  configuration.beanGenerationIntervalTurns = 0;
  configuration.players = [
    player("player-1", 1, 1, SnakeDirection.right),
    player("player-2", 7, 7, SnakeDirection.left),
  ];
  const game = new SnakeGame(configuration, null, new RandomBeanGenerator(42));
  game.start();

  const beanKeys = game.beans.map((bean) => bean.toKey());
  assert.equal(beanKeys.length, 2);
  assert.equal(new Set(beanKeys).size, 2);
  for (const bean of game.beans) {
    assert.ok(bean.x > 0 && bean.x < 8);
    assert.ok(bean.y > 0 && bean.y < 8);
    assert.equal(bean.equals(new GridPosition(1, 1)), false);
    assert.equal(bean.equals(new GridPosition(7, 7)), false);
  }
});

test("a length-one player can turn around without hitting its previous head cell", () => {
  const game = createGame([
    player("player-1", 2, 2, SnakeDirection.right),
  ]);
  game.start();

  game.advanceTurn(new DirectionInput({ "player-1": SnakeDirection.right }));
  game.advanceTurn(new DirectionInput({ "player-1": SnakeDirection.left }));

  assert.equal(game.players[0].isAlive, true);
  assert.equal(game.players[0].length, 1);
  assert.deepEqual(game.players[0].position, new GridPosition(2, 2));
});

test("eliminates a player that reaches the wall and declares the survivor winner", () => {
  const game = createGame([
    player("player-1", 1, 1, SnakeDirection.left),
    player("player-2", 7, 7, SnakeDirection.left),
  ]);
  game.start();

  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.left,
    "player-2": SnakeDirection.left,
  }));

  assert.equal(game.players[0].isAlive, false);
  assert.deepEqual(game.players[0].segments, []);
  assert.equal(game.players[1].isAlive, true);
  assert.equal(game.players[1].isWinner, true);
  assert.equal(game.isGameOver, true);
});

test("eliminates a player that moves into a body segment other than its vacating tail", () => {
  const game = createGame(
    [
      player("player-1", 1, 1, SnakeDirection.right),
      player("player-2", 7, 7, SnakeDirection.left),
    ],
    [[new GridPosition(3, 1), new GridPosition(4, 1)], [], []],
  );
  game.start();

  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.left,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.left,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.left,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.left,
    "player-2": SnakeDirection.left,
  }));

  assert.equal(game.players[0].isAlive, false);
  assert.equal(game.players[0].length, 3);
  assert.equal(game.players[0].eliminatedPlayers, 0);
  assert.equal(game.players[1].isWinner, true);
});

test("a player can enter an opponent's tail cell when that tail moves away", () => {
  const game = createGame(
    [
      player("player-1", 2, 3, SnakeDirection.right),
      player("player-2", 2, 1, SnakeDirection.up),
    ],
    [[new GridPosition(4, 3)], []],
  );
  game.start();

  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.up,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.up,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.right,
  }));

  assert.equal(game.players[1].isAlive, true);
  assert.deepEqual(game.players[1].position, new GridPosition(3, 3));
});

test("eating a bean keeps the tail and eliminates a player that enters it", () => {
  const game = createGame(
    [
      player("player-1", 2, 3, SnakeDirection.right),
      player("player-2", 2, 1, SnakeDirection.up),
    ],
    [[new GridPosition(4, 3), new GridPosition(5, 3)], [], []],
  );
  game.start();

  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.up,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.up,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.right,
  }));

  assert.equal(game.players[0].length, 3);
  assert.equal(game.players[1].isAlive, false);
  assert.equal(game.players[0].eliminatedPlayers, 1);
  assert.equal(game.players[0].isWinner, true);
});

test("bean generation excludes previous body cells and neighbors of each current head", () => {
  const configuration = new SnakeGameConfiguration();
  configuration.width = 9;
  configuration.height = 9;
  configuration.minimumBeansPerGeneration = 0;
  configuration.maximumBeansPerGeneration = 1;
  configuration.beanGenerationIntervalTurns = 1;
  configuration.players = [player("player-1", 2, 3, SnakeDirection.right)];
  const generator = new RecordingBeanGenerator([[new GridPosition(5, 3)]]);
  const game = new SnakeGame(configuration, null, generator);
  game.start();

  const startCells = generator.calls[0].emptyCellKeys;
  for (const key of ["1,3", "3,3", "2,2", "2,4"]) {
    assert.equal(startCells.has(key), false, `initial head neighbor ${key} is blocked`);
  }

  for (let turn = 0; turn < 4; turn += 1) {
    game.advanceTurn(new DirectionInput({ "player-1": SnakeDirection.right }));
  }

  const fourthTurnCall = generator.calls.find((call) => call.turnNumber === 4);
  assert.ok(fourthTurnCall);
  assert.equal(fourthTurnCall.emptyCellKeys.has("4,3"), false);
  for (const key of ["5,3", "7,3", "6,2", "6,4"]) {
    assert.equal(
      fourthTurnCall.emptyCellKeys.has(key),
      false,
      `head neighbor ${key} is blocked`,
    );
  }
});

test("the unique longest player survives a head-on collision", () => {
  const game = createGame(
    [
      player("player-1", 2, 2, SnakeDirection.right),
      player("player-2", 5, 5, SnakeDirection.down),
    ],
    [[new GridPosition(4, 2)], []],
  );
  game.start();

  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.down,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.down,
  }));
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.down,
  }));

  assert.equal(game.players[0].length, 2);
  assert.equal(game.players[0].isAlive, true);
  assert.equal(game.players[0].eliminatedPlayers, 1);
  assert.equal(game.players[1].isAlive, false);
  assert.equal(game.isGameOver, true);
});

test("eliminates every player when the longest collision length is tied", () => {
  const game = createGame([
    player("player-1", 2, 2, SnakeDirection.right),
    player("player-2", 4, 2, SnakeDirection.left),
  ]);
  game.start();

  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.left,
  }));

  assert.equal(game.players.every((snapshot) => !snapshot.isAlive), true);
  assert.equal(game.players.some((snapshot) => snapshot.isWinner), false);
  assert.equal(game.isGameOver, true);
});

test("serializes and replays a completed turn", () => {
  const game = createGame([
    player("player-1", 2, 2, SnakeDirection.right),
    player("player-2", 7, 7, SnakeDirection.left),
  ]);
  game.start();
  game.advanceTurn(new DirectionInput({
    "player-1": SnakeDirection.right,
    "player-2": SnakeDirection.left,
  }));

  const serializer = new NativeJsonSerializer();
  const dataset = SnakeReplayDataset.fromJson(
    game.exportReplayDataset().toJson(serializer),
    serializer,
  );
  const replay = SnakeGame.createReplay(dataset);
  replay.start();
  replay.advanceTurn(new DirectionInput());

  assert.equal(replay.turnCount, game.turnCount);
  assert.deepEqual(
    replay.players.map(({ playerId, position, isAlive }) => ({ playerId, position, isAlive })),
    game.players.map(({ playerId, position, isAlive }) => ({ playerId, position, isAlive })),
  );
});
