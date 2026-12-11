import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreWin, settleKong, settleWins } from '../../resources/scripts/common/games/mahjong/mahjong_score.js';
import { MahjongAction, MahjongSpecialMeld } from '../../resources/scripts/common/games/mahjong/mahjong_constants.js';
import { createMahjongRules } from '../../resources/scripts/common/games/mahjong/mahjong_rules.js';

const rules = createMahjongRules('basic');
const repeatRules = createMahjongRules('basic', {
  dealerWinMultiplier: 2,
  nonDealerDiscardShare: 0.5,
  dealerDiscardShare: 1,
  dealerOtherShare: 1,
  dealerSelfDrawShare: 0.5,
});
const join = (...groups) => groups.flat();

test('scores seven pairs and adds the luxury seven pairs pattern once', () => {
  const hand = join([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  const result = scoreWin(hand, [], rules, null, { selfDraw: true });
  assert.ok(result);
  assert.ok(result.patterns.some(({ id }) => id === 'sevenPairs'));
  assert.ok(result.patterns.some(({ id }) => id === 'luxurySevenPairs'));
  assert.ok(result.patterns.some(({ id }) => id === 'selfDraw'));
});

test('every legal winning hand includes the fixed base fan even when all configured patterns are disabled', () => {
  const disabledFans = Object.fromEntries(Object.keys(rules.fan).map(id => [id, 0]));
  const noPatternRules = createMahjongRules('basic', { fan: disabledFans });
  const hand = join([0, 1, 2], [9, 10, 11], [18, 19, 20], [3, 4, 5], [6, 6]);
  const result = scoreWin(hand, [], noPatternRules);
  assert.equal(result.fan, 1);
  assert.deepEqual(result.patterns, [{ id: 'baseFan', fan: 1 }]);
});

test('scores additive big three dragons, all pungs, and a simple hand', () => {
  const dragons = join(Array(3).fill(31), Array(3).fill(32), Array(3).fill(33), [0, 1, 2], [5, 5]);
  const dragonResult = scoreWin(dragons, [], rules, null, {});
  assert.ok(dragonResult.patterns.some(({ id }) => id === 'bigThreeDragons'));
  assert.equal(dragonResult.fan, dragonResult.patterns.reduce((sum, item) => sum + item.fan, 0));

  const pungs = join(Array(3).fill(0), Array(3).fill(9), Array(3).fill(18), Array(3).fill(27), [31, 31]);
  const pungResult = scoreWin(pungs, [], rules, null, {});
  assert.ok(pungResult.patterns.some(({ id }) => id === 'allPungs'));

  const simples = join([1, 2, 3], [4, 5, 6], [10, 11, 12], [13, 14, 15], [7, 7]);
  const simpleResult = scoreWin(simples, [], rules, null, {});
  assert.ok(simpleResult.patterns.some(({ id }) => id === 'pureTerminals'));
});

test('returns null for an invalid winning hand and selects the highest legal decomposition', () => {
  assert.equal(scoreWin([0, 1, 2], [], rules), null);
  const customRules = createMahjongRules('basic', { fan: { sevenPairs: 100 } });
  const seven = join([0, 0, 1, 1, 2, 2, 9, 9, 10, 10, 11, 11, 18, 18]);
  assert.equal(scoreWin(seven, [], customRules).fan >= 100, true);
});

test('scores suit patterns, four distinct winds, and slot-backed bright honors', () => {
  const flushRules = createMahjongRules('basic');
  const halfFlush = join([0, 0, 0], [1, 2, 3], [4, 5, 6], [6, 7, 8], [27, 27]);
  const halfResult = scoreWin(halfFlush, [], flushRules);
  assert.ok(halfResult.patterns.some(({ id }) => id === 'halfFlush'));
  assert.ok(halfResult.patterns.some(({ id }) => id === 'dragon'));

  const missingRules = createMahjongRules('basic', { fan: { missingSuit: 2 } });
  const twoSuits = join([0, 1, 2], [3, 4, 5], [9, 10, 11], [12, 13, 14], [2, 2]);
  assert.ok(scoreWin(twoSuits, [], missingRules).patterns.some(({ id }) => id === 'missingSuit'));

  const windPungs = join(Array(3).fill(27), Array(3).fill(28), Array(3).fill(29), Array(3).fill(30), [5, 5]);
  assert.ok(scoreWin(windPungs, [], rules).patterns.some(({ id }) => id === 'bigFourWinds'));

  const brightBank = { type: 'honorBank', tiles: [27, 27, 27, 28, 28, 28, 29, 29, 29, 30, 30, 30], slots: 4 };
  const brightResult = scoreWin([0, 0], [brightBank], rules);
  assert.ok(brightResult.patterns.some(({ id }) => id === 'bigFourWinds'));
});

test('the big dangling pattern permits a chi while hand-in-one requires only pungs and kongs', () => {
  const melds = [
    { type: 'peng', tiles: [0, 0, 0] },
    { type: 'peng', tiles: [9, 9, 9] },
    { type: 'exposedKong', tiles: [18, 18, 18, 18] },
    { type: 'concealedKong', tiles: [27, 27, 27, 27] },
  ];
  const result = scoreWin([31, 31], melds, rules);
  assert.ok(result.patterns.some(({ id }) => id === 'bigFour'));
  assert.ok(result.patterns.some(({ id }) => id === 'singlePairHand'));

  const chiMelds = [
    { type: 'chi', tiles: [0, 1, 2] },
    ...melds.slice(1),
  ];
  const chiResult = scoreWin([31, 31], chiMelds, rules);
  assert.ok(chiResult.patterns.some(({ id }) => id === 'bigFour'));
  assert.ok(!chiResult.patterns.some(({ id }) => id === 'singlePairHand'));
});

test('settles multiple winners as a zero-sum result and applies dealer repeat multiplier', () => {
  const result = settleWins([
    { seat: 0, fromSeat: null, fan: 4 },
    { seat: 2, fromSeat: 1, fan: 2 },
  ], 0, 1, repeatRules);
  assert.equal(result.reduce((sum, score) => sum + score, 0), 0);
  assert.equal(result[0], 12);
  assert.equal(result[1], -7);
  assert.equal(result[2], 2);
  assert.equal(result[3], -7);
});

test('settles only against losing players and treats dealer responsibility as an amount share', () => {
  const threeWinners = settleWins([
    { seat: 0, fromSeat: 3, fan: 2 },
    { seat: 1, fromSeat: 3, fan: 2 },
    { seat: 2, fromSeat: 3, fan: 2 },
  ], 0, 0, repeatRules);
  assert.deepEqual(threeWinners, [4, 2, 2, -8]);

  const seatZeroSource = settleWins([{ seat: 2, fromSeat: 0, fan: 10 }], 0, 0, repeatRules);
  assert.deepEqual(seatZeroSource, [-10, 0, 10, 0]);

  const selfDraw = settleWins([{ seat: 1, fromSeat: null, fan: 10 }], 0, 0, repeatRules);
  assert.deepEqual(selfDraw, [-5, 10, -2.5, -2.5]);

  const pointOut = settleWins([{ seat: 1, fromSeat: 2, fan: 10 }], 0, 0, repeatRules);
  assert.deepEqual(pointOut, [-5, 10, -5, 0]);
});

test('settles all-player and source-only kong payments, including dealer doubling', () => {
  const kongRules = createMahjongRules('basic', {
    kongPayments: {
      exposedKong: { amount: 2, payer: 'source', dealerDouble: true },
      concealedKong: { amount: 1, payer: 'all', dealerDouble: false },
    },
  });
  assert.deepEqual(settleKong(0, 'exposedKong', 1, 0, kongRules), [4, -4, 0, 0]);
  assert.deepEqual(settleKong(2, 'concealedKong', null, 0, kongRules), [-1, -1, 3, -1]);
  assert.deepEqual(settleKong(2, 'concealedKong', null, 0, createMahjongRules('basic', {
    kongPayments: { concealedKong: { amount: 1, payer: 'all', dealerDouble: true } },
  })), [-2, -1, 4, -1]);
  assert.equal(settleKong(2, 'exposedKong', null, 0, kongRules).reduce((a, b) => a + b, 0), 0);
});

test('亮字杠使用独立分值，普通明杠仍按原配置结算', () => {
  const datongRules = createMahjongRules('datong');
  assert.deepEqual(settleKong(0, MahjongSpecialMeld.HonorBank, null, 0, datongRules), [0, 0, 0, 0]);
  assert.deepEqual(settleKong(0, MahjongAction.ExposedKong, null, 0, datongRules), [6, -2, -2, -2]);
});

test('胡牌得失分应用基础倍率但杠分保持原值', () => {
  const scaledRules = createMahjongRules('datong', { baseScoreMultiplier: 3 });
  const winScores = settleWins([{ seat: 3, fromSeat: 0, fan: 1 }], 0, 0, scaledRules);
  const kongScores = settleKong(0, MahjongAction.ExposedKong, null, 0, scaledRules);
  assert.deepEqual(winScores, [-3, 0, 0, 3]);
  assert.deepEqual(kongScores, [6, -2, -2, -2]);
  assert.equal(winScores.reduce((sum, score) => sum + score, 0), 0);
});

test('对倒需要两个口都能补刻，全胡需要一门九口齐全', () => {
  const config = createMahjongRules('basic', { fan: { closedWaits: 2, allWaits: 3 } });
  const doublePung = [0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 31, 31, 31];
  assert.ok(scoreWin(doublePung, [], config, null, { winningTile: 31 }).patterns.some(p => p.id === 'closedWaits'));
  const straight = [0, 1, 2, 9, 10, 11, 18, 19, 20, 27, 27, 4, 5, 6];
  assert.ok(!scoreWin(straight, [], config, null, { winningTile: 6 }).patterns.some(p => p.id === 'closedWaits'));
  const nineWaits = [0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8, 8, 4];
  assert.ok(scoreWin(nineWaits, [], config, null, { winningTile: 4 }).patterns.some(p => p.id === 'allWaits'));
});

test('大同混合字牌的每个初始面子各计一个公开字杠，不凭首张字牌虚计字刻', () => {
  const config = createMahjongRules('datong', { fan: { exposedKong: 1, honorKong: 2, honorTriplet: 8 } });
  const melds = [{ type: 'honorBank', tiles: [27, 28, 29, 30, 31, 32], slots: 2 }];
  const { patterns, fan } = scoreWin([0, 1, 2, 9, 10, 11, 22, 22], melds, config);
  assert.equal(patterns.find(p => p.id === 'exposedKong').fan, 2);
  assert.equal(patterns.find(p => p.id === 'honorKong').fan, 4);
  assert.ok(!patterns.some(p => p.id === 'honorTriplet'));
  assert.equal(fan, patterns.reduce((sum, p) => sum + p.fan, 0));
});
