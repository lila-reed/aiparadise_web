import { createPokerDeck, getPokerCard, PokerJoker, PokerSuit } from "../../../common/games/poker/poker_cards.js";
import { HEARTS_TRICKS_PER_ROUND, HeartsPhase } from "../../../common/games/poker/hearts/index.js";
import {
  getLandloadRank, LANDLOAD_PLAYER_COUNT, LandloadPhase, LandloadRole, LandloadSpring,
} from "../../../common/games/poker/landload/index.js";
import {
  getHuolongCard, getHuolongPower, getHuolongSuit, HUOLONG_TRUMP_SUIT, HuolongPhase,
} from "../../../common/games/poker/huolong/index.js";
import { countHuolongPoints } from "../../../common/games/poker/huolong/huolong_rules.js";
import { MODE, MODES, PLAYER_TYPE } from "./poker_page_config.js";
import { formatHuolongRank, huolongTeamName } from "./poker_huolong.js";

const IMAGE_ROOT = new URL("../../../../image/poker/", import.meta.url);
const BACK_IMAGE = new URL("back.png", IMAGE_ROOT).href;
const PREVIEW_CARDS = ["hearts_k", "spades_a", "diamonds_10"];
const CARD_ORDER = new Map(createPokerDeck(true).map((card, index) => [card, index]));
const DENSE_HAND_SIZE = 12;
const SUIT_LABELS = { clubs: "梅花", diamonds: "方块", hearts: "红桃", spades: "黑桃" };
const SUIT_SYMBOLS = { clubs: "♣", diamonds: "♦", hearts: "♥", spades: "♠" };
const PASS_LABELS = { left: "左传", right: "右传", across: "对传", hold: "不传" };
const ROLE_LABELS = { [LandloadRole.Landlord]: "地主", [LandloadRole.Farmer]: "农民" };
const COMBINATION_LABELS = {
  single: "单张", pair: "对子", triple: "三张", tripleSingle: "三带一", triplePair: "三带对",
  straight: "顺子", pairStraight: "连对", airplane: "飞机", airplaneSingles: "飞机带单",
  airplanePairs: "飞机带对", fourTwoSingles: "四带两单", fourTwoPairs: "四带两对", bomb: "炸弹", rocket: "王炸",
};

/**
 * @param {string} type 斗地主的牌型标识。
 * @returns {string} 牌型中文名称。
 */
export function getCombinationLabel(type) {
  return COMBINATION_LABELS[type];
}

/** 在当前页面查找指定元素。 */
const byId = (id) => document.getElementById(id);
const board = document.querySelector(".board-panel");
const tableSeats = byId("table-seats");
const tableCards = byId("table-cards");
const handCards = byId("hand-cards");
const playerActions = byId("player-actions");
const huolongBottom = byId("huolong-bottom");
let renderedHand = "";
let renderedBottom = "";

/**
 * 创建带有可选类名和文本的 DOM 元素。
 * @param {string} tag 元素类型。
 * @param {string} [className] CSS 类名。
 * @param {string} [value] 文本内容。
 */
function create(tag, className = "", value = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = value;
  return node;
}

/** 获取牌面和历史列表共用的点数、花色及无障碍名称。 */
export function getPokerCardLabel(cardId) {
  cardId = getHuolongCard(cardId)?.faceId ?? cardId;
  if (cardId === PokerJoker.Black || cardId === PokerJoker.Red) {
    const name = cardId === PokerJoker.Red ? "大王" : "小王";
    return { text: name, name, red: cardId === PokerJoker.Red };
  }
  const { suit } = getPokerCard(cardId);
  const index = cardId.slice(cardId.lastIndexOf("_") + 1).toUpperCase();
  return {
    text: `${index}${SUIT_SYMBOLS[suit]}`,
    name: `${SUIT_LABELS[suit]}${index}`,
    red: suit === PokerSuit.Hearts || suit === PokerSuit.Diamonds,
  };
}

/**
 * 创建以 fore.png 为牌底的牌面叠层。
 * @param {string} cardId 要显示的牌。
 * @param {boolean} [showIndex] 是否放大显示左上角的点数和花色。
 */
function makeCard(cardId, showIndex = false) {
  const { text, name, red } = getPokerCardLabel(cardId);
  const face = create("span", "card-face");
  face.setAttribute("role", "img");
  face.setAttribute("aria-label", name);
  const art = create("img");
  art.alt = "";
  art.draggable = false;
  art.src = new URL((getHuolongCard(cardId) ?? getPokerCard(cardId)).imageFile, IMAGE_ROOT).href;
  face.append(art);
  if (showIndex) {
    face.append(create("span", red ? "card-index card-index-red" : "card-index", text));
  }
  return face;
}

/** 显示登录用户头像，其他座位使用身份占位符。 */
function makeAvatar(seat) {
  const type = seat?.type;
  const avatar = create("span", "avatar", type === PLAYER_TYPE.Human ? "人" : type === PLAYER_TYPE.Bot ? "机" : "·");
  if (seat?.avatarPath) {
    const image = create("img");
    image.alt = "";
    image.src = seat.avatarPath;
    avatar.replaceChildren(image);
  }
  return avatar;
}

/** 返回一名玩家在牌桌和计分栏上的简短公开状态。 */
function seatDetail(mode, state, player, seat) {
  if (player && (state.roundNumber || state.dealNumber)) {
    const role = mode === MODE.Landload ? ROLE_LABELS[player.role] : undefined;
    const detail = role ? `${role} · ` : "";
    return `${detail}${player.handSize} 张`;
  }
  return seat.type === PLAYER_TYPE.Human ? "本地玩家" : seat.type === PLAYER_TYPE.Bot ? "初学者 Bot" : "";
}

/**
 * @param {HTMLElement} avatar 已渲染的玩家头像。
 * @param {number} score 玩家本局得分。
 * @param {boolean} isDealer 该玩家是否为本局庄家。
 */
function makeHuolongPortrait(avatar, score, isDealer) {
  const portrait = create("span", "seat-portrait");
  portrait.append(avatar);
  if (isDealer) {
    const badge = create("span", "seat-dealer-badge", "庄");
    badge.setAttribute("aria-label", "庄家");
    portrait.append(badge);
  }
  portrait.append(create("span", "seat-score", `${score} 分`));
  return portrait;
}

/** 刷新实际座位、牌背、攉龙得分和当前行动标记。 */
function renderSeats(mode, state, seats) {
  const nodes = seats.map((seat) => {
    const player = state?.players.find((entry) => entry.playerId === seat.id);
    const current = state?.currentPlayerId === seat.id;
    const passing = mode === MODE.Hearts && state?.phase === HeartsPhase.Passing;
    const acting = current || (passing && player && !player.hasPassed);
    const status = passing ? (player?.hasPassed ? "已提交" : "待换牌") : current ? "行动中" : "";
    const node = create("div", `seat seat-${seat.position}${acting ? " seat-active" : ""}`);
    const detail = seatDetail(mode, state, player, seat);
    const avatar = makeAvatar(seat);
    const portrait = mode === MODE.Huolong && player && state.roundNumber
      ? makeHuolongPortrait(avatar, player.score, state.dealerId === seat.id) : avatar;
    const name = create("strong", "seat-label", seat.name);
    name.title = seat.name;
    node.append(portrait, name);
    if (status) node.append(create("small", "seat-state compact-only", status));
    if (detail) node.append(create("small", "seat-detail", detail));
    if (player?.handSize) {
      const back = create("img", "seat-back");
      back.src = BACK_IMAGE;
      back.alt = "";
      node.append(back);
    }
    return node;
  });
  tableSeats.replaceChildren(...nodes);
}

/** 按自由首引划分斗地主每轮出牌和过牌。 */
export function groupLandloadPlays(history) {
  const rounds = [];
  let passes = 0;
  for (const play of history) {
    if (!rounds.length || passes === LANDLOAD_PLAYER_COUNT - 1) rounds.push([]);
    rounds.at(-1).push(play);
    passes = play.combination === null ? passes + 1 : 0;
  }
  return rounds;
}

/** 在对应座位旁单排显示一手牌，或显示过牌提示。 */
function makeSeatPlay(seat, cards, combination = null, current = false) {
  const group = create("div", `table-play table-play-${seat.position}`);
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", `${seat.name}${cards.length ? "出牌" : "过牌"}`);
  group.toggleAttribute("data-current", current);
  const row = create("div", "table-play-row");
  group.append(row);
  if (!cards.length) {
    group.toggleAttribute("data-pass", true);
    const pass = create("div", "table-pass");
    pass.append(create("strong", "", "过牌"));
    row.append(pass);
  } else {
    const faces = create("div", "table-play-faces");
    row.dataset.play = cards.join(" ");
    if (cards.length > 1) row.tabIndex = 0;
    faces.append(...cards.map((cardId) => makeCard(cardId, true)));
    row.append(faces);
  }
  const label = create("small", combination ? "table-play-label" : "table-play-label compact-only");
  const name = create("span", "table-play-name compact-only", seat.name);
  name.title = seat.name;
  label.append(name);
  if (combination) label.append(getCombinationLabel(combination.type));
  group.append(label);
  return group;
}

/** 绘制准备牌面、吃墩牌面或斗地主出牌与底牌。 */
function renderTable(mode, state, seats, nameFor, selected) {
  const center = create("div", "table-center");
  if (!state || state.phase === HeartsPhase.Ready) {
    const fan = create("div", "idle-cards");
    fan.append(...PREVIEW_CARDS.map((cardId) => makeCard(cardId)));
    center.append(fan, create("p", "table-caption", "等待开局"));
    tableCards.replaceChildren(center);
    return;
  }

  const groups = [];
  let caption = "";
  if (mode !== MODE.Landload) {
    const lastTrick = state.completedTricks.at(-1);
    const showingLast = state.currentTrick.length === 0 && lastTrick;
    const shown = showingLast ? lastTrick.plays : state.currentTrick;
    for (const { playerId, cardId, cardIds } of shown) {
      const seat = seats.find((entry) => entry.id === playerId);
      groups.push(makeSeatPlay(seat, cardIds ?? [cardId]));
    }
    caption = showingLast ? `${nameFor(lastTrick.winnerId)} 收墩 · +${lastTrick.points} 分`
      : state.phase === HeartsPhase.Passing ? `换牌 · ${PASS_LABELS[state.passDirection]}三张`
      : `第 ${state.completedTricks.length + 1} 墩`;
    if (mode === MODE.Huolong) {
      if (state.phase === HuolongPhase.Drawing) caption = `摸牌中 · 剩余 ${state.drawRemaining} 张`;
      else if (state.phase === HuolongPhase.Redeal) caption = "未定出主花色";
      else if (state.phase === HuolongPhase.ReturningBottom) caption = "庄家扣底";
      else if (state.phase === HuolongPhase.PlantingJokers) caption = "依次询问栽王";
      else if (state.phase === HuolongPhase.TakingBottom) {
        caption = `已亮 ${state.pendingJokers.map((id) => getPokerCardLabel(id).name).join("、")} · 选回底牌`;
      }
    }
  } else {
    const latest = groupLandloadPlays(state.playHistory).at(-1) ?? [];
    const playsBySeat = new Map(latest.map((play) => [play.playerId, play]));
    for (const seat of seats) {
      const play = playsBySeat.get(seat.id);
      if (play) groups.push(makeSeatPlay(seat, play.cardIds, play.combination, state.currentPlay?.playerId === seat.id));
    }
    if (state.phase === LandloadPhase.Bidding) {
      caption = state.bids.length ? state.bids.map(({ playerId, score }) => `${nameFor(playerId)} ${score ? `${score} 分` : "不叫"}`).join(" · ") : "等待叫分";
    } else if (!state.currentPlay) {
      caption = state.phase === LandloadPhase.Redeal ? "三家不叫，等待重发" : "自由首引";
      if (state.bottomCards.length) center.classList.add("table-center-with-bottom");
    }
  }
  const scrollOffsets = new Map(Array.from(tableCards.querySelectorAll(".table-play-row[data-play]"), (row) => [
    row.dataset.play, row.scrollLeft,
  ]));
  tableCards.replaceChildren(...groups);
  for (const row of tableCards.querySelectorAll(".table-play-row[data-play]")) {
    if (scrollOffsets.has(row.dataset.play)) row.scrollLeft = scrollOffsets.get(row.dataset.play);
  }
  if (mode === MODE.Landload && state.bottomCards.length > 0) {
    const bottom = create("div", "bottom-cards");
    bottom.append(create("span", "", "底牌"), ...state.bottomCards.map((cardId) => {
      const face = makeCard(cardId);
      face.classList.toggle("card-selected", selected.has(cardId));
      return face;
    }));
    tableCards.append(bottom);
  }
  if (caption) {
    center.append(create("p", "table-caption", caption));
    tableCards.append(center);
  }
}

/**
 * @param {string} mode 当前玩法。
 * @param {object|null} state 牌桌公开状态。
 * @param {object|null} privateState 当前视角的私有状态。
 * @param {Set<string>} selected 已选的牌。
 */
function renderHuolongBottom(mode, state, privateState, selected) {
  const hidden = mode !== MODE.Huolong || !state || [HuolongPhase.Ready, HuolongPhase.Redeal].includes(state.phase);
  huolongBottom.hidden = hidden;
  if (hidden) return;
  const dealt = state.phase === HuolongPhase.ReturningBottom;
  const cards = dealt ? state.dealtBottomCards : privateState?.self?.bottomCards ?? state.bottomCards;
  const label = dealt ? "庄家收取的底牌" : state.phase === HuolongPhase.Drawing ? "预留底牌"
    : state.bottomVisible ? "公开底牌" : cards.length ? "暗底 · 当前视角可见" : "暗底";
  const key = JSON.stringify([label, cards, state.bottomSize, cards.filter((id) => selected.has(id))]);
  if (key === renderedBottom) return;
  const caption = create("span", "huolong-bottom-label", `${label} · ${state.bottomSize} 张`);
  if (!dealt && cards.length) {
    caption.append(" · ", create("strong", "huolong-card-meta", `共 ${countHuolongPoints(cards)} 分`));
  }
  const row = create("div", "huolong-bottom-row");
  if (cards.length) {
    row.append(...cards.map((id) => {
      const face = makeCard(id, true);
      face.classList.toggle("card-selected", selected.has(id));
      return face;
    }));
  } else {
    for (let index = 0; index < state.bottomSize; index += 1) {
      const back = create("img", "huolong-bottom-back");
      back.src = BACK_IMAGE;
      back.alt = "";
      row.append(back);
    }
  }
  huolongBottom.replaceChildren(caption, row);
  renderedBottom = key;
}

/** 以正负号表示斗地主的积分。 */
function signedScore(score) {
  return score > 0 ? `+${score}` : String(score);
}

/**
 * @param {import("../../../common/games/poker/huolong/huolong_types.js").HuolongState|null} state 攉龙公开快照。
 * @param {(id: string|null|undefined) => string|null|undefined} nameFor 座位显示名查询。
 * @param {import("../../../common/games/poker/huolong/huolong_types.js").HuolongState|null} privateState 当前座位视角。
 */
function getHuolongStats(state, nameFor, privateState) {
  const dealer = state?.players.find(({ playerId }) => playerId === state.dealerId);
  const dealerTeam = dealer && state.teams.find(({ teamIndex }) => teamIndex === dealer.teamIndex);
  const attackingTeam = dealer && state.teams.find(({ teamIndex }) => teamIndex !== dealer.teamIndex);
  return [
    ["局数", state?.roundNumber || "—"], ["庄家", nameFor(state?.dealerId) || "—"],
    ["庄家等级", formatHuolongRank(dealerTeam?.level)], ["闲家等级", formatHuolongRank(attackingTeam?.level)],
    ["闲家得分", attackingTeam ? `${attackingTeam.score} 分` : "—", "match-stat-points"],
    ["闲家胜利线", state?.targetScore ?? "—"], ["庄家得分", dealerTeam ? `${dealerTeam.score} 分` : "—"],
    ["主花色", SUIT_LABELS[state?.trumpSuit] ?? "—"], ["主点数", formatHuolongRank(state?.trumpRank)],
    ["本墩首引", nameFor(state?.leaderId) || "—"],
    ...(privateState?.self && state?.roundNumber ? [["当前手牌主牌", privateState.self.trumpCount]] : []),
  ];
}

/** 显示行动者、规则统计和各座位的公开积分。 */
function renderInfo(mode, state, seats, turn, nameFor, privateState) {
  byId("turn-player").textContent = turn.title;
  byId("turn-note").textContent = turn.note;
  byId("scores-title").textContent = mode === MODE.Landload ? "累计积分" : "玩家积分";
  const stats = mode === MODE.Hearts
    ? [["轮次", state?.roundNumber || "—"], ["已完成墩数", `${state?.completedTricks.length ?? 0}/${HEARTS_TRICKS_PER_ROUND}`], ["终局分数", state?.scoreLimit ?? turn.scoreLimit]]
    : mode === MODE.Landload
      ? [["局数", state?.roundNumber || "—"], ["发牌次数", state?.dealNumber || "—"], ["最高叫分", state?.highestBid || "—"], ["当前倍数", `×${state?.multiplier ?? 1}`]]
      : getHuolongStats(state, nameFor, privateState);
  byId("match-stats").replaceChildren(...stats.map(([label, value, className]) => {
    const row = create("div", className);
    row.append(create("dt", "", label), create("dd", "", String(value)));
    return row;
  }));

  byId("score-list").replaceChildren(...seats.map((seat, index) => {
    const player = state?.players[index];
    const isCurrent = state?.currentPlayerId === seat.id;
    const row = create("div", `score-row score-${seat.position}${isCurrent ? " score-row-active" : ""}`);
    const name = create("div");
    let detail = seatDetail(mode, state, player, seat);
    let score = player?.score ?? 0;
    if (mode === MODE.Hearts && state?.roundNumber) detail = `本轮罚分 ${player.capturedPoints}`;
    if (mode === MODE.Landload) {
      const bid = state?.bids.find((entry) => entry.playerId === seat.id);
      if (bid && !player.role) detail = bid.score ? `叫 ${bid.score} 分` : "不叫";
      if (state?.result) detail = `本局 ${signedScore(state.result.scores[index].delta)}`;
      score = signedScore(score);
    }
    if (mode === MODE.Huolong && state?.roundNumber) {
      detail = `${huolongTeamName(player.teamIndex)}${state.dealerId === player.playerId ? " · 庄家" : ""}`;
    }
    name.append(create("strong", "", seat.name), create("small", "", detail));
    row.append(makeAvatar(seat), name, create("span", "score-value", String(score)));
    return row;
  }));

  const result = byId("match-result");
  let outcome = "";
  if (mode === MODE.Hearts && state?.phase === HeartsPhase.GameOver) {
    outcome = `${state.winnerIds.map(nameFor).join("、")}获胜`;
  } else if (mode === MODE.Hearts && state?.phase === HeartsPhase.RoundEnded) {
    outcome = state.lastRound.moonPlayerId ? `${nameFor(state.lastRound.moonPlayerId)}射月` : "本轮积分已结算";
  } else if (mode === MODE.Landload && state?.result) {
    const { winnerIds, winningRole, spring } = state.result;
    const bonus = spring === LandloadSpring.Spring ? " · 春天" : spring === LandloadSpring.ReverseSpring ? " · 反春天" : "";
    outcome = `${ROLE_LABELS[winningRole]}获胜 · ${winnerIds.map(nameFor).join("、")}${bonus}`;
  } else if (mode === MODE.Huolong && [HuolongPhase.RoundEnded, HuolongPhase.GameOver].includes(state?.phase)) {
    const summary = state.lastRound;
    const team = huolongTeamName(summary.winningTeamIndex);
    outcome = `${team}${state.phase === HuolongPhase.GameOver ? "赢得整场" : "本局获胜"} · ${nameFor(summary.bottomCollectorId)}抠底 ${summary.bottomPoints} 分`;
    if (summary.levelsGained) outcome += ` · 升 ${summary.levelsGained} 级`;
    if (summary.downgraded) outcome += " · 庄家降级";
  }
  result.textContent = outcome;
  result.hidden = !outcome;
}

/**
 * @param {string[]} cards 当前视角的实体牌。
 * @param {object|null} trump 已定主时的主牌配置。
 */
function groupHuolongHand(cards, trump) {
  const groups = new Map();
  for (const id of cards) {
    const suit = trump ? getHuolongSuit(id, trump) : getHuolongCard(id).suit ?? "jokers";
    if (!groups.has(suit)) groups.set(suit, []);
    groups.get(suit).push(id);
  }
  return [HUOLONG_TRUMP_SUIT, "jokers", ...Object.values(PokerSuit)].filter((suit) => groups.has(suit)).map((suit) => ({
    suit,
    cards: groups.get(suit).sort((left, right) => {
      const a = getHuolongCard(left);
      const b = getHuolongCard(right);
      const power = trump ? getHuolongPower(right, trump) - getHuolongPower(left, trump) : (b.rank ?? 0) - (a.rank ?? 0);
      return power || CARD_ORDER.get(a.faceId) - CARD_ORDER.get(b.faceId) || a.deckNumber - b.deckNumber;
    }),
  }));
}

/** 更新手牌、选中状态和适用于当前回合的操作按钮。 */
function renderHand(mode, state, hand, selected, actions, isActionAvailable) {
  byId("hand-title").textContent = hand.title;
  byId("hand-count").textContent = hand.cards.length ? `${hand.cards.length} 张` : "";
  byId("hand-note").textContent = hand.note;
  const trump = mode === MODE.Huolong && state?.trumpSuit
    ? { suit: state.trumpSuit, rank: state.trumpRank, constantTrumpTwo: state.rules.constantTrumpTwo } : null;
  const key = JSON.stringify([mode, trump, hand.cards]);
  if (key !== renderedHand) {
    /** @param {string} cardId 可选择的牌标识。 */
    const makeHandButton = (cardId) => {
      const button = create("button", "hand-card");
      const face = makeCard(cardId, true);
      button.type = "button";
      button.dataset.card = cardId;
      const copy = getHuolongCard(cardId)?.deckNumber;
      const name = face.getAttribute("aria-label");
      button.setAttribute("aria-label", copy ? `${name}，第 ${copy} 副` : name);
      button.append(face);
      return button;
    };
    if (mode === MODE.Huolong) {
      const handOffset = handCards.scrollLeft;
      const offsets = new Map(Array.from(handCards.querySelectorAll("[data-suit]"), (row) => [row.dataset.suit, row.scrollLeft]));
      handCards.replaceChildren(...groupHuolongHand(hand.cards, trump).map(({ suit, cards }) => {
        const isTrump = suit === HUOLONG_TRUMP_SUIT;
        const label = SUIT_LABELS[suit] ?? (isTrump ? "主牌" : "王牌");
        const heading = create("span", "huolong-suit-label", SUIT_SYMBOLS[suit] ? `${SUIT_SYMBOLS[suit]} ${label}` : label);
        if (isTrump) heading.append(" · ", create("strong", "huolong-card-meta", `${cards.length} 张`));
        const group = create("div", "huolong-hand-group");
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", isTrump ? `${label}，${cards.length} 张` : label);
        const row = create("div", "huolong-hand-row");
        row.dataset.suit = suit;
        row.append(...cards.map(makeHandButton));
        group.append(heading, row);
        return group;
      }));
      for (const row of handCards.querySelectorAll("[data-suit]")) row.scrollLeft = offsets.get(row.dataset.suit) ?? 0;
      handCards.scrollLeft = handOffset;
    } else {
      const ordered = [...hand.cards].sort((left, right) => mode === MODE.Hearts
        ? CARD_ORDER.get(left) - CARD_ORDER.get(right)
        : getLandloadRank(right) - getLandloadRank(left) || CARD_ORDER.get(left) - CARD_ORDER.get(right)
      );
      handCards.replaceChildren(...ordered.map(makeHandButton));
    }
    renderedHand = key;
  }
  handCards.toggleAttribute("data-dense", hand.cards.length > DENSE_HAND_SIZE);
  handCards.toggleAttribute("data-interactive", isActionAvailable);
  for (const button of handCards.querySelectorAll("button[data-card]")) {
    button.disabled = !hand.selectable.has(button.dataset.card);
    button.setAttribute("aria-pressed", String(selected.has(button.dataset.card)));
  }
  const previousFocus = playerActions.contains(document.activeElement) ? document.activeElement.dataset.action : null;
  const buttons = actions.map(({ command, label, enabled = true, primary = false }) => {
    const button = create("button", primary ? "button button-primary" : "button", label);
    button.type = "button";
    button.dataset.action = command;
    button.disabled = !enabled;
    return button;
  });
  playerActions.replaceChildren(...buttons);
  buttons.find((button) => !button.disabled && button.dataset.action === previousFocus)?.focus({ preventScroll: true });
}

/**
 * 把状态快照和当前操作渲染为牌桌。
 * @param {object} view 页面控制器给出的当前视图。
 */
export function renderPokerView({ mode, state, privateState, seats, turn, hand, selected, actions, isActionAvailable }) {
  const nameFor = (id) => seats.find((seat) => seat.id === id)?.name ?? id;
  board.dataset.mode = mode;
  byId("table-title").textContent = MODES[mode].title;
  byId("table-suit").textContent = MODES[mode].suit;
  byId("table-status").textContent = turn.status;
  const tableTurn = byId("table-turn");
  const turnText = [turn.title, turn.note].filter(Boolean).join(" · ");
  if (tableTurn.textContent !== turnText) tableTurn.textContent = turnText;
  renderSeats(mode, state, seats);
  renderTable(mode, state, seats, nameFor, selected);
  renderHuolongBottom(mode, state, privateState, selected);
  renderHand(mode, state, hand, selected, actions, isActionAvailable);
  renderInfo(mode, state, seats, turn, nameFor, privateState);
}
