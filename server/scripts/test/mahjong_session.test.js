import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { MahjongAction, MahjongPhase } from "../../resources/scripts/common/games/mahjong/mahjong_constants.js";
import { createWall } from "../../resources/scripts/common/games/mahjong/mahjong_tiles.js";
import { getMahjongAutomaticDiscard } from "../../resources/scripts/common/games/mahjong/mahjong_turn.js";
import { MahjongSession } from "../../resources/scripts/browser/games/mahjong/mahjong_session.js";

const BOT_RESPONSE_TIMEOUT_MS = 1_000;

/** Build a valid fixed wall whose seat two hand wins on a discard of tile zero. */
function createBotResponseWall(rules) {
  const hands = [
    [0, 5, 5, 5, 6, 6, 6, 7, 7, 7, 8, 8, 8],
    [9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12, 12, 13],
    [0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4],
    [14, 14, 14, 15, 15, 15, 16, 16, 16, 17, 17, 17, 18],
  ];
  const wall = [];
  let offset = 0;
  for (const batchSize of [4, 4, 4, 1]) {
    for (const hand of hands) {
      for (let index = 0; index < batchSize; index += 1) wall.push(hand[offset + index]);
    }
    offset += batchSize;
  }
  const remaining = new Map();
  for (const tile of createWall(rules)) remaining.set(tile, (remaining.get(tile) ?? 0) + 1);
  for (const tile of wall) remaining.set(tile, remaining.get(tile) - 1);
  for (const [tile, count] of remaining) {
    for (let copy = 0; copy < count; copy += 1) wall.push(tile);
  }
  return wall;
}

/** Build a wall where seat zero declares ready, then draws a non-winning single discard. */
function createReadyDiscardWall(rules) {
  const dealerHand = [0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 14, 18];
  const wall = [];
  const remaining = new Map();
  for (const tile of createWall(rules)) remaining.set(tile, (remaining.get(tile) ?? 0) + 1);
  for (const tile of dealerHand) remaining.set(tile, remaining.get(tile) - 1);
  let randomState = 0x4d41484a;
  const randomIndex = limit => {
    randomState = (Math.imul(randomState, 1_664_525) + 1_013_904_223) >>> 0;
    return randomState % limit;
  };
  const drawRandom = () => {
    const candidates = [...remaining].filter(([, count]) => count > 0);
    const [tile] = candidates[randomIndex(candidates.length)];
    remaining.set(tile, remaining.get(tile) - 1);
    return tile;
  };
  // Keep the dealer's hand fixed and give the bots deterministic mixed hands.
  for (let batch = 0, offset = 0; batch < 4; batch += 1) {
    const batchSize = batch < 3 ? 4 : 1;
    for (let index = 0; index < batchSize; index += 1) wall.push(dealerHand[offset + index]);
    for (let seat = 1; seat < 4; seat += 1) for (let index = 0; index < batchSize; index += 1) wall.push(drawRandom());
    offset += batchSize;
  }
  // The dealer's opening draw is 26; three turns pass before seat zero draws 19.
  for (const tile of [26, 25, 25, 25, 19]) {
    wall.push(tile);
    remaining.set(tile, remaining.get(tile) - 1);
  }
  for (const [tile, count] of remaining) for (let copy = 0; copy < count; copy += 1) wall.push(tile);
  return wall;
}

test("local Bot responds from private legal actions when the discarder remains currentSeat", { timeout: 3_000 }, async () => {
  const rules = { includeHonors: false, includeFlowers: false, useWildTile: false, reserveTiles: 16 };
  const session = new MahjongSession();
  session.start("basic", rules, 0, createBotResponseWall(rules));
  try {
    const opening = session.state;
    assert.equal(opening.currentSeat, 0);
    const discard = opening.self.legalActions.find(action => action.type === MahjongAction.Discard && action.tile === 0);
    assert.ok(discard, "fixed dealer hand can discard tile zero");
    assert.equal(session.move(discard), true);

    assert.equal(session.state.phase, MahjongPhase.Response);
    assert.equal(session.state.currentSeat, 0, "currentSeat identifies the discarder while replies are pending");
    const deadline = Date.now() + BOT_RESPONSE_TIMEOUT_MS;
    while (!session.state.result && Date.now() < deadline) await wait(5);
    const response = session.state;
    assert.equal(response.phase, MahjongPhase.RoundEnded);
    assert.deepEqual(response.result.wins.map(win => win.seat), [2]);
    assert.equal(session.lastDecision.seat, 2);
    assert.equal(session.lastDecision.decision.type, MahjongAction.Win);
  } finally {
    session.close();
  }
});

test("ready player auto-discard is recorded as a normal action and replays identically", { timeout: 3_000 }, async () => {
  const rules = { includeHonors: false, includeFlowers: false, useWildTile: false, allowReady: true, reserveTiles: 16 };
  const session = new MahjongSession();
  session.start("basic", rules, 0, createReadyDiscardWall(rules));
  try {
    const opening = session.state;
    assert.ok(opening.self.legalActions.some(action => action.type === MahjongAction.DeclareReady && action.tile === 26));
    assert.equal(session.move({ type: MahjongAction.DeclareReady, tile: 26 }), true);
    const deadline = Date.now() + BOT_RESPONSE_TIMEOUT_MS;
    while (session.dataset.actions.filter(action => action.type !== "deal").length < 5 && Date.now() < deadline) await wait(5);
    const actions = session.dataset.actions.filter(action => action.type !== "deal");
    const automatic = actions.find(action => action.seat === 0 && action.decision.type === MahjongAction.Discard && action.decision.tile === 19);
    assert.ok(automatic, `ready player's sole discard is submitted after passing bot responses: ${JSON.stringify(actions)}`);
    const replay = (await import("../../resources/scripts/common/games/mahjong/mahjong_game.js")).MahjongGame.createReplay(session.dataset);
    while (replay.advanceReplay()) { /* Replay each explicit automatic action. */ }
    assert.deepEqual(replay.getState(0), { ...session.state, isReplay: true, isReplayFinished: true });
  } finally {
    session.close();
  }
});

test("automatic discard waits when a ready player can win or kong", () => {
  const discard = { type: MahjongAction.Discard, tile: 5 };
  const base = { self: { waits: [5], drawnTile: 5, legalActions: [discard] } };
  assert.deepEqual(getMahjongAutomaticDiscard(base), discard);
  assert.equal(getMahjongAutomaticDiscard({ self: { ...base.self, legalActions: [discard, { type: MahjongAction.Win }] } }), null);
  assert.equal(getMahjongAutomaticDiscard({ self: { ...base.self, legalActions: [discard, { type: MahjongAction.ConcealedKong, tile: 5 }] } }), null);
});
