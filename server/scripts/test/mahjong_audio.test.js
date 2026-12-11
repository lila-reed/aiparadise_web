import assert from "node:assert/strict";
import test from "node:test";
import {
  getMahjongDiscardSound, getMahjongMeldSound, getMahjongVoice, getMahjongWinSound,
} from "../../resources/scripts/browser/games/mahjong/mahjong_audio.js";

test("discard voice names cover numbered tiles, honors, and flower tiles", () => {
  assert.equal(getMahjongDiscardSound(0), "wan_1");
  assert.equal(getMahjongDiscardSound(17), "tiao_9");
  assert.equal(getMahjongDiscardSound(18), "tong_1");
  assert.equal(getMahjongDiscardSound(26), "tong_9");
  assert.equal(getMahjongDiscardSound(27), "feng_dong");
  assert.equal(getMahjongDiscardSound(30), "feng_bei");
  assert.equal(getMahjongDiscardSound(31), "jian_zhong");
  assert.equal(getMahjongDiscardSound(33), "jian_bai");
  assert.equal(getMahjongDiscardSound(34), "hua");
  assert.equal(getMahjongDiscardSound(41), "hua");
  assert.equal(getMahjongDiscardSound(-1), null);
  assert.equal(getMahjongDiscardSound(42), null);
});

test("meld and win voices follow the operation and winning context", () => {
  assert.equal(getMahjongMeldSound("chi"), "chi");
  assert.equal(getMahjongMeldSound("peng"), "peng");
  assert.equal(getMahjongMeldSound("concealedKong"), "gang");
  assert.equal(getMahjongMeldSound("addedKong"), "gang");
  assert.equal(getMahjongMeldSound("flower"), "buhua");
  assert.equal(getMahjongMeldSound("pass"), null);
  assert.equal(getMahjongWinSound({ fromSeat: 2 }, null), "hule");
  assert.equal(getMahjongWinSound({ fromSeat: null }, null), "zimo");
  assert.equal(getMahjongWinSound({
    fromSeat: null, patterns: [{ id: "lastTileDraw" }],
  }, null), "haidilaoyue");
  assert.equal(getMahjongWinSound({ fromSeat: 1, robKong: true }, null), "qianggang");
});

test("bots use male voice while only male profile gender selects male for other users", () => {
  assert.equal(getMahjongVoice("女", true), "male");
  assert.equal(getMahjongVoice("男", false), "male");
  assert.equal(getMahjongVoice("其他", false), "female");
  assert.equal(getMahjongVoice(undefined, false), "female");
});
