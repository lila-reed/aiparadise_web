import { MahjongAction, MahjongSpecialMeld } from "./mahjong_constants.js";
import { findWaits, isWinningHand } from "./mahjong_hand.js";
import { isHonor, isSuited } from "./mahjong_tiles.js";

export { MahjongAction };

/** 座位按东、南、西、北依次编号。 */
export const SEAT_COUNT = 4;
/** 顺子和刻子的张数。 */
export const SET_SIZE = 3;
/** 同牌杠的张数。 */
export const KONG_SIZE = 4;
/** 每门数牌的点数个数。 */
const SUIT_SIZE = 9;

/** 报听后只需摸切时保留一秒操作提示。 */
export const MAHJONG_AUTOMATIC_DISCARD_DELAY_MS = 1000;

/** 大同开局亮出的字牌和补出的花牌分开保存，各自有独立的占面子规则。 */
export const HONOR_BANK = MahjongSpecialMeld.HonorBank;
export const FLOWER = MahjongSpecialMeld.Flower;
const TILE_NOT_IN_HAND = "手牌中没有足够的指定牌。";

/** 报听后摸牌且只有摸切一种合法动作时，返回该弃牌。 */
export function getMahjongAutomaticDiscard(state) {
  const self = state?.self;
  if (!Array.isArray(self?.waits) || !Number.isInteger(self.drawnTile)) return null;
  const legalActions = self.legalActions;
  if (!Array.isArray(legalActions) || legalActions.length !== 1) return null;
  const [decision] = legalActions;
  return decision?.type === MahjongAction.Discard && decision.tile === self.drawnTile ? decision : null;
}

/** 四个座位以庄家或出牌者为起点顺次轮转。 */
export function nextSeat(seat, distance = 1) {
  return (seat + distance) % SEAT_COUNT;
}

/** 去掉指定张数的相同牌，保留原手牌，供模拟和执行共用。 */
export function withoutTile(hand, tile, count = 1) {
  const rest = [...hand];
  for (let i = 0; i < count; i++) {
    const index = rest.indexOf(tile);
    if (index < 0) throw new RangeError(TILE_NOT_IN_HAND);
    rest.splice(index, 1);
  }
  return rest;
}

/** 只有大同开局亮字能触发后续摸字补牌，碰出的字不能触发。 */
export function honorBank(player) {
  return player.melds.find(meld => meld.type === HONOR_BANK);
}

/** @returns {object} 添加一组固定的碰或杠时使用的鸣牌描述。 */
export function repeatedMeld(type, tile, count, fromSeat) {
  return { type, tiles: Array(count).fill(tile), fromSeat };
}

/** 报听后的明杠和暗杠要逐一比对杠前、杠后的全部胡口。 */
function preservesWaits(player, tile, discardKong, rules, wildTile) {
  if (player.waits === null) return true;
  const count = discardKong ? SET_SIZE : KONG_SIZE;
  const type = discardKong ? MahjongAction.ExposedKong : MahjongAction.ConcealedKong;
  const hand = withoutTile(player.hand, tile, count);
  const melds = [...player.melds, repeatedMeld(type, tile, KONG_SIZE, null)];
  const waits = findWaits(hand, melds, rules, wildTile);
  return waits.length === player.waits.length && waits.every((value, i) => value === player.waits[i]);
}

/** 生成打牌、报听、自摸、暗杠与补杠选项。摸入牌与吃碰后的回合来源分别记录。 */
export function turnChoices(player, turn, rules, wildTile, canReplace) {
  const actions = [];
  const distinct = [...new Set(player.hand)].sort((a, b) => a - b);
  const forcedHonors = rules.datongHonors && !honorBank(player) && distinct.some(isHonor);
  const locked = player.waits !== null;
  for (const tile of distinct) {
    if ((locked && tile !== turn.drawnTile) || (forcedHonors && !isHonor(tile))) continue;
    actions.push({ type: MahjongAction.Discard, tile });
    if (!locked && rules.allowReady) {
      const rest = withoutTile(player.hand, tile);
      // 一旦报听，只能摸打。仍有必须先打的字时，不能锁死这张字牌。
      if (forcedHonors && rest.some(isHonor)) continue;
      if (findWaits(rest, player.melds, rules, wildTile).length) {
        actions.push({ type: MahjongAction.DeclareReady, tile });
      }
    }
  }
  if (turn.drawnTile !== null && isWinningHand(player.hand, player.melds, rules, wildTile)) {
    actions.push({ type: MahjongAction.Win });
  }
  if (canReplace) {
    for (const tile of distinct) {
      if (player.hand.filter(value => value === tile).length === KONG_SIZE
        && preservesWaits(player, tile, false, rules, wildTile)) {
        actions.push({ type: MahjongAction.ConcealedKong, tile });
      }
    }
    if (player.melds.some(meld => meld.type === MahjongAction.Peng && meld.tiles[0] === turn.drawnTile)) {
      actions.push({ type: MahjongAction.AddedKong, tile: turn.drawnTile });
    }
  }
  return actions;
}

/** 产生对某张打牌或补杠的应答。宝牌只按本身的牌面参与吃、碰、杠。 */
export function responseChoices(player, offer, seat, rules, wildTile, canReplace) {
  const { tile } = offer;
  const actions = [];
  if (isWinningHand([...player.hand, tile], player.melds, rules, wildTile)) {
    actions.push({ type: MahjongAction.Win });
  }
  if (offer.type === MahjongAction.Discard) {
    const count = player.hand.filter(value => value === tile).length;
    if (canReplace && count === SET_SIZE && preservesWaits(player, tile, true, rules, wildTile)) {
      actions.push({ type: MahjongAction.ExposedKong });
    }
    if (player.waits === null) {
      if (count >= 2) actions.push({ type: MahjongAction.Peng });
      if (rules.allowChi && seat === nextSeat(offer.seat) && isSuited(tile)) {
        const suitStart = tile - tile % SUIT_SIZE;
        const lastStart = Math.min(tile, suitStart + SUIT_SIZE - SET_SIZE);
        for (let start = Math.max(suitStart, tile - SET_SIZE + 1); start <= lastStart; start++) {
          const needed = [start, start + 1, start + 2].filter(value => value !== tile);
          if (needed.every(value => player.hand.includes(value))) actions.push({ type: MahjongAction.Chi, start });
        }
      }
    }
  }
  if (actions.length) actions.push({ type: MahjongAction.Pass });
  return actions;
}
