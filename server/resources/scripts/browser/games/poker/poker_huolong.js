import { PokerRank } from "../../../common/games/poker/poker_cards.js";
import { HuolongPhase } from "../../../common/games/poker/huolong/index.js";
import { isHuolongJoker, requireHuolongJokerPlanting } from "../../../common/games/poker/huolong/huolong_rules.js";
import { COMMAND } from "./poker_page_config.js";

const RANK_LABELS = { [PokerRank.Jack]: "J", [PokerRank.Queen]: "Q", [PokerRank.King]: "K", [PokerRank.Ace]: "A" };

/** @param {number|null|undefined} rank 主点数或等级。 */
export function formatHuolongRank(rank) {
  return rank == null ? "—" : RANK_LABELS[rank] ?? String(rank);
}

/** @param {number} teamIndex 对家组成的队伍编号。 */
export function huolongTeamName(teamIndex) {
  return teamIndex === 0 ? "南北队" : "东西队";
}

/** @param {import("../../../common/games/poker/huolong/huolong_types.js").HuolongState} state 座位的摸牌快照。 */
export function declarationWindow(state) {
  const jokerCount = state.pendingDeclaration?.jokerCount ?? state.declaration?.jokerCount ?? 0;
  return `${state.dealNumber}:${state.self.hand.length}:${jokerCount}`;
}

/**
 * @param {import("../../../common/games/poker/huolong/huolong_types.js").HuolongState} state 牌桌公开状态。
 * @param {(id: string) => string} nameFor 座位显示名查询。
 * @param {boolean} waitingForDeclaration 是否暂停等待本地玩家。
 */
export function describeHuolongTurn(state, nameFor, waitingForDeclaration) {
  const name = state.currentPlayerId ? nameFor(state.currentPlayerId) : "等待操作";
  switch (state.phase) {
    case HuolongPhase.Drawing:
      if (waitingForDeclaration) return { title: "可亮王定主", note: "亮王，或继续摸牌" };
      return {
        title: name,
        note: state.pendingDeclaration
          ? `${nameFor(state.pendingDeclaration.playerId)}已亮 ${state.pendingDeclaration.jokerCount} 张大王，等待定花色`
          : "自动摸牌中",
      };
    case HuolongPhase.Redeal: return { title: "等待重发", note: "本次发牌未定出主花色" };
    case HuolongPhase.ReturningBottom: return { title: name, note: `庄家扣回 ${state.bottomSize} 张底牌` };
    case HuolongPhase.PlantingJokers: return { title: name, note: "可栽王或跳过" };
    case HuolongPhase.TakingBottom: return { title: name, note: "从同点候选牌中选回底牌" };
    case HuolongPhase.RoundEnded:
      return { title: "本局结束", note: `下一局由${nameFor(state.lastRound.nextDealerId)}坐庄` };
    case HuolongPhase.GameOver: return { title: "整场结束", note: `${huolongTeamName(state.winningTeamIndex)}升到 2` };
    default: return { title: name, note: state.currentTrick.length ? "待跟牌" : "本墩首引" };
  }
}

/**
 * @param {import("../../../common/games/poker/huolong/huolong_types.js").HuolongState} state 本地玩家的状态。
 * @param {Set<string>} selected 正在选择的实体牌。
 * @param {(cards: string[]) => boolean} canPlant 栽王合法性查询。
 */
export function huolongSelection(state, selected, canPlant) {
  const { self, phase } = state;
  const ids = [...selected];
  let { hand: cards } = self;
  let selectable = cards;
  let note = "";
  let enabled = false;
  let label = "出牌";
  let title = "";
  if (phase === HuolongPhase.ReturningBottom) {
    label = "确认扣底";
    note = `选择 ${state.bottomSize} 张 · 已选 ${ids.length} 张`;
    selectable = state.rules.allowJokerPlanting ? cards : cards.filter((id) => !isHuolongJoker(id));
    if (ids.length === state.bottomSize) {
      try {
        requireHuolongJokerPlanting(ids);
        enabled = true;
      } catch {
        note = "扣小王时，底牌中须有大王";
      }
      selectable = ids;
    }
  } else if (phase === HuolongPhase.PlantingJokers) {
    label = "确认栽王";
    selectable = cards.filter(isHuolongJoker);
    enabled = canPlant(ids);
    const hasTry = selectable.some((id) => canPlant([id]));
    note = ids.length
      ? enabled ? `已选 ${ids.length} 张王` : "这组王无法栽入底牌"
      : hasTry ? "请选择要栽的王" : "当前手牌无法栽王";
  } else if (phase === HuolongPhase.TakingBottom) {
    const exchange = self.bottomExchange;
    title = "可取回的底牌";
    label = "确认取回";
    cards = exchange.choices;
    enabled = ids.length === exchange.choiceCount;
    note = `选 ${exchange.choiceCount} 张 · 已选 ${ids.length} 张${exchange.required.length ? ` · 另有 ${exchange.required.length} 张自动取回` : ""}`;
    selectable = enabled ? ids : cards;
  } else {
    const { leadGroups, cardCount, matchingCardIds, requiredMatchingCount } = self.playConstraint;
    if (cardCount === null) {
      const group = leadGroups.find((group) => group.includes(ids[0]));
      selectable = group ?? cards;
      enabled = ids.length > 0 && ids.every((id) => selectable.includes(id));
      note = ids.length ? `已选 ${ids.length} 张` : "首引可出单张或多张相同牌面";
    } else {
      const matching = new Set(matchingCardIds);
      const matchingSelected = ids.filter((id) => matching.has(id)).length;
      const otherCount = cardCount - requiredMatchingCount;
      const otherSelected = ids.length - matchingSelected;
      selectable = cards.filter((id) => selected.has(id)
        || (matching.has(id) ? matchingSelected < requiredMatchingCount : otherSelected < otherCount));
      enabled = ids.length === cardCount && matchingSelected === requiredMatchingCount;
      note = `出 ${cardCount} 张 · 同花色 ${matchingSelected}/${requiredMatchingCount} 张`;
    }
  }
  const actions = [{ command: COMMAND.Confirm, label, primary: true, enabled }];
  if (phase === HuolongPhase.PlantingJokers) actions.push({ command: COMMAND.SkipPlanting, label: "不栽王" });
  if (phase === HuolongPhase.Playing) actions.push({ command: COMMAND.Hint, label: "提示" });
  actions.push({ command: COMMAND.Clear, label: "清除选择", enabled: ids.length > 0 });
  return { title, cards, selectable: new Set(selectable), note, actions };
}
