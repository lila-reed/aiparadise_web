import {
  getMahjongWaitDetails, MahjongAction as Action, MahjongFan as Fan, MahjongSpecialMeld as Meld,
} from "../../../common/games/mahjong/index.js";
import { getMahjongAutomaticDiscard } from "../../../common/games/mahjong/mahjong_turn.js";
import { getMahjongDiscardSound, getMahjongMeldSound, getMahjongWinSound } from "./mahjong_audio.js";

const IMAGE_DIR = new URL("../../../../image/mahjong/", import.meta.url);
const BOT_PORTRAITS = ["claude", "chatgpt", "deepseek", "qwen"];
const SUITS = ["wan", "tiao", "tong"];
const SUIT_NAMES = ["万", "条", "筒"];
export const WINDS = ["东", "南", "西", "北"];
const TILE_SUFFIXES = [
  "feng_dong", "feng_nan", "feng_xi", "feng_bei", "jian_zhong", "jian_fa", "jian_bai",
  "hua_chun", "hua_xia", "hua_qiu", "hua_dong", "hua_mei", "hua_lan", "hua_zhu", "hua_ju",
];
const HONOR_NAMES = [...WINDS, "中", "发", "白", "春", "夏", "秋", "冬", "梅", "兰", "竹", "菊"];
const POSITIONS = ["self", "next", "opposite", "previous"];
const ACTION_GROUPS = [
  ["吃", [Action.Chi]], ["碰", [Action.Peng]], ["杠", [Action.ExposedKong, Action.ConcealedKong, Action.AddedKong]],
  ["听", [Action.DeclareReady]], ["胡", [Action.Win]],
];
const MELD_LABELS = {
  [Action.Chi]: "吃", [Action.Peng]: "碰", [Action.ExposedKong]: "明杠", [Action.ConcealedKong]: "暗杠",
  [Action.AddedKong]: "补杠", [Meld.HonorBank]: "亮字", [Meld.Flower]: "补花",
};
const CALL_MS = 1750;
const byId = id => document.getElementById(id);

/** 按引擎牌面 ID 查找本地牌图与可访问名称。 */
function tileFace(tile) {
  if (!Number.isInteger(tile)) return null;
  if (tile < 27) {
    const suit = Math.floor(tile / 9);
    const rank = tile % 9 + 1;
    return [`${SUITS[suit]}_${rank}`, `${rank}${SUIT_NAMES[suit]}`];
  }
  const index = tile - 27;
  return [TILE_SUFFIXES[index], HONOR_NAMES[index]];
}

/** 将空白牌面和透明牌字合成；暗杠用相同尺寸的牌背。 */
export function tileElement(tile, wildTile = null) {
  const item = document.createElement("span");
  item.className = "mj-tile";
  item.setAttribute("role", "img");
  const face = tileFace(tile);
  item.setAttribute("aria-label", face?.[1] ?? "牌背");
  item.title = item.getAttribute("aria-label");
  if (!face) item.dataset.back = "";
  else {
    const image = new Image();
    image.src = new URL(`${face[0]}.png`, IMAGE_DIR).href;
    image.alt = "";
    item.append(image);
    if (tile === wildTile) item.dataset.wild = "";
  }
  return item;
}

/** 通过座位旋转视图，座位 0 仍是裁判的东位。 */
function positionOf(seat, viewer) {
  return POSITIONS[(seat + 4 - viewer) % 4];
}

/** 优先使用当前操作上下文确定胡法，也兼容关闭相关番型的配置。 */
export function winLabel(win, offer) {
  if (win.fromSeat === null) {
    if (win.patterns.some(pattern => pattern.id === Fan.kongFlower)) return "杠上开花";
    if (win.patterns.some(pattern => pattern.id === Fan.lastTileDraw)) return "海底捞月";
    if (win.patterns.some(pattern => pattern.id === Fan.heavenlyWin)) return "天胡";
    return "自摸";
  }
  return win.robKong || offer?.type === Action.AddedKong || win.patterns.some(pattern => pattern.id === Fan.robKong) ? "抢杠胡" : "炮胡";
}

/** 计分显示去掉浮点均分留下的小数误差。 */
export function formatScore(score, signed = false) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2, signDisplay: signed ? "exceptZero" : "auto" }).format(score);
}

/** 将各个胡口的牌面与对应余牌、最低番数放在同一列。 */
function waitCards(waits, wildTile) {
  const cards = document.createElement("span");
  cards.className = "mj-wait-cards";
  if (!waits.length) cards.textContent = "—";
  for (const { tile, remaining, minFan } of waits) {
    const card = document.createElement("span");
    card.className = "mj-wait-card";
    card.toggleAttribute("data-depleted", remaining === 0);
    const count = document.createElement("small");
    count.textContent = `余 ${remaining} 张`;
    const fan = document.createElement("small");
    fan.textContent = minFan === null ? "— 番" : `${formatScore(minFan)} 番起`;
    fan.title = "最低番数";
    card.append(tileElement(tile, wildTile), count, fan);
    cards.append(card);
  }
  return cards;
}

/** 由外部裁判提供状态，负责渲染座位、牌河和合法决策。 */
export class MahjongView {
  /** 裁判状态、界面选择和提交函数。 */
  #data;
  #submit;
  #group = null;
  #revision = null;
  #previous = null;
  #buttons = [];
  #seatElements;
  #playSound;
  #waitRevision = null;
  #waits = [];

  /** @param {(decision: object) => void} submit 提交合法选项。 @param {(sound: string, voice: string) => void} playSound 播放动作语音。 */
  constructor(submit, playSound = () => {}) {
    this.#submit = submit;
    this.#playSound = playSound;
    this.#seatElements = WINDS.map(() => this.#makeSeat());
    byId("mj-seat-zones").append(...this.#seatElements.map(seat => seat.zone));
    byId("mj-table-emblem").append(...[0, 31, 19].map(tile => tileElement(tile)));
    this.#buttons = ACTION_GROUPS.map(([label, types]) => this.#actionButton(label, types));
    this.#buttons.push(this.#actionButton("过", [Action.Pass]));
    byId("mj-actions").append(...this.#buttons.map(entry => entry.button));
    const form = byId("mj-ready-form");
    form.addEventListener("change", () => {
      byId("mj-ready-submit").disabled = !form.querySelector("input:checked");
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const selected = form.querySelector("input:checked");
      if (!selected) return;
      const choice = this.#legalActions.find(action => action.type === Action.DeclareReady
        && action.tile === Number(selected.value));
      byId("mj-ready-confirm").close();
      if (choice) this.#submit(choice);
    });
  }

  /** 保留头像与操作按钮节点，让状态刷新不打断按钮焦点。 */
  #makeSeat() {
    const zone = document.createElement("section");
    zone.className = "mj-seat";
    const player = document.createElement("div");
    player.className = "mj-player";
    const avatar = document.createElement("div");
    avatar.className = "mj-avatar";
    const portrait = new Image();
    portrait.alt = "";
    const wind = document.createElement("span");
    const dealer = document.createElement("b");
    dealer.className = "mj-seat-badge";
    dealer.textContent = "庄";
    const ready = document.createElement("b");
    ready.className = "mj-seat-badge mj-ready";
    ready.textContent = "报听";
    const name = document.createElement("span");
    name.className = "mj-seat-name";
    avatar.append(portrait, wind, dealer, ready);
    player.append(avatar, name);
    const river = document.createElement("div");
    river.className = "mj-river";
    const melds = document.createElement("div");
    melds.className = "mj-melds";
    zone.append(player, river, melds);
    return { zone, portrait, wind, dealer, ready, name, river, melds };
  }

  /** 为五种主要操作和过牌绑定持久按钮。 */
  #actionButton(label, types) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mj-button";
    button.textContent = label;
    button.toggleAttribute("data-win", types.includes(Action.Win));
    button.addEventListener("click", () => this.#pickAction(types));
    return { button, types };
  }

  /** 页面切换对局或回放位置后，清理上一个请求的候选牌。 */
  render(data) {
    const revision = [data.identity, data.state?.actionCount, data.state?.self?.seat, data.canAct].join(":");
    if (revision !== this.#revision) {
      this.#group = null;
      const dialog = byId("mj-ready-confirm");
      if (dialog.open) dialog.close();
      this.#revision = revision;
    }
    this.#data = data;
    this.#updateTable();
    this.#renderHand();
    this.#renderActions();
    this.#renderWaits();
    this.#notifyCalls(data.state, data.identity);
  }

  /** 最后一次更新后的玩家名字和合法操作都来自当前视角。 */
  get #legalActions() {
    const { canAct, state } = this.#data;
    return canAct && !getMahjongAutomaticDiscard(state) ? state?.self?.legalActions ?? [] : [];
  }

  /** 渲染当前座位映射、头像、实际可见的鸣牌及仍在各家牌河的弃牌。 */
  #updateTable() {
    const { state, names, avatars, bots, viewer, turn, caption, modeLabel } = this.#data;
    byId("mj-table-title").textContent = modeLabel;
    byId("mj-table-status").textContent = turn;
    byId("mj-round-caption").textContent = caption;
    byId("mj-table-emblem").hidden = Boolean(state?.roundNumber);
    // 响应期间仍指向供牌者，避免公开哪些座位有应答机会。
    const activeSeat = state?.offer?.seat ?? state?.currentSeat;
    const arrow = byId("mj-turn-arrow");
    arrow.hidden = activeSeat == null;
    byId("mj-table-core").hidden = !arrow.hidden;
    if (activeSeat != null) arrow.dataset.position = positionOf(activeSeat, viewer);
    const scores = [];
    for (let seat = 0; seat < WINDS.length; seat++) {
      const player = state?.players[seat];
      const item = this.#seatElements[seat];
      item.zone.dataset.position = positionOf(seat, viewer);
      const name = names[seat] || WINDS[seat] + "位";
      item.zone.setAttribute("aria-label", name);
      item.zone.toggleAttribute("data-active", activeSeat === seat);
      item.name.textContent = name;
      item.name.title = name;
      item.wind.textContent = WINDS[seat];
      const avatar = avatars[seat] ?? (bots.includes(seat) ? `/image/ai/${BOT_PORTRAITS[seat]}/game/mahjong.png` : null);
      if (avatar && item.portrait.getAttribute("src") !== avatar) item.portrait.src = avatar;
      item.portrait.hidden = !avatar;
      item.wind.hidden = Boolean(avatar);
      item.dealer.hidden = seat !== (state?.dealer ?? 0);
      item.ready.hidden = !player?.declaredReady;
      item.river.setAttribute("aria-label", `${name}的牌河`);
      item.melds.setAttribute("aria-label", `${name}的鸣牌`);
      item.melds.hidden = seat === viewer;
      item.river.replaceChildren(...(player?.discardHistory ?? player?.discards ?? []).map((tile, index) => {
        const node = tileElement(tile, state.wildTile);
        if (state.lastDiscard?.seat === seat && state.lastDiscard.index === index) {
          node.dataset.latest = "";
          node.setAttribute("aria-label", `最近出牌：${node.getAttribute("aria-label")}`);
        }
        return node;
      }));
      item.melds.replaceChildren(...(player?.melds ?? []).map(meld => {
        const group = document.createElement("span");
        group.className = "mj-meld";
        group.setAttribute("role", "group");
        group.title = MELD_LABELS[meld.type] ?? "";
        group.setAttribute("aria-label", group.title || "鸣牌");
        group.append(...meld.tiles.map((tile, index) =>
          tileElement(seat === viewer && meld.type === Action.ConcealedKong && index === 0 ? null : tile, state.wildTile)));
        return group;
      }));
      const score = document.createElement("div");
      const wind = document.createElement("dt");
      const points = document.createElement("dd");
      wind.textContent = WINDS[seat];
      points.textContent = formatScore(player?.score ?? 0);
      score.append(wind, points);
      scores.push(score);
    }
    byId("mj-mini-scores").replaceChildren(...scores);
  }

  /** 自动排序并分隔刚摸入牌。证实可打的牌可直接单击或用键盘打出。 */
  #renderHand() {
    const hand = byId("mj-hand");
    const state = this.#data.state;
    const focusedIndex = hand.contains(document.activeElement) ? document.activeElement.dataset.index : null;
    hand.style.removeProperty("--tile");
    if (!state?.self) {
      const note = document.createElement("span");
      note.className = "mj-hand-placeholder";
      note.textContent = "手牌将在开局后显示";
      hand.setAttribute("aria-label", "我的手牌");
      hand.replaceChildren(note);
      return;
    }
    const tiles = state.self.hand.map((tile, index) => ({ tile, index }));
    const lastDraw = state.self.hand.lastIndexOf(state.self.drawnTile);
    if (lastDraw >= 0) tiles.splice(lastDraw, 1);
    tiles.sort((a, b) => a.tile - b.tile);
    if (lastDraw >= 0) tiles.push({ tile: state.self.drawnTile, index: lastDraw });
    const discards = new Map(this.#legalActions.filter(action => action.type === Action.Discard)
      .map(action => [action.tile, action]));
    const items = tiles.map(({ tile, index }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mj-hand-button";
      button.dataset.index = index;
      button.toggleAttribute("data-drawn", index === lastDraw);
      button.disabled = !discards.has(tile);
      button.setAttribute("aria-label", `${button.disabled ? "" : "打出"}${tileFace(tile)[1]}${index === lastDraw ? "，摸入" : ""}`);
      button.toggleAttribute("data-blocked", button.disabled && discards.size > 0);
      button.append(tileElement(tile, state.wildTile));
      if (!button.disabled) button.addEventListener("click", () => this.#submit(discards.get(tile)));
      return button;
    });
    const ownMelds = Number.isInteger(this.#data.viewer) ? this.#seatElements[this.#data.viewer]?.melds : null;
    const meldGroups = ownMelds ? [...ownMelds.children] : [];
    const tileCount = items.length + meldGroups.reduce((count, group) => count + group.querySelectorAll(".mj-tile").length, 0);
    const tileProbe = document.createElement("span");
    tileProbe.className = "mj-tile";
    tileProbe.style.cssText = "position: absolute; visibility: hidden";
    hand.append(tileProbe);
    const normalTileSize = tileProbe.getBoundingClientRect().width;
    tileProbe.remove();
    if (tileCount) {
      const fittedTileSize = Math.min(normalTileSize, (hand.clientWidth - 24) / tileCount);
      if (fittedTileSize < normalTileSize) hand.style.setProperty("--tile", `${fittedTileSize}px`);
    }
    hand.setAttribute("aria-label", meldGroups.length ? "我的手牌与鸣牌" : "我的手牌");
    hand.replaceChildren(...meldGroups, ...items);
    if (focusedIndex != null) items.find(item => item.dataset.index === focusedIndex)?.focus({ preventScroll: true });
  }

  /** 报听一律通过确认框，其他操作在有唯一选项时直接提交。 */
  #pickAction(types) {
    const choices = this.#legalActions.filter(action => types.includes(action.type));
    if (types.includes(Action.DeclareReady)) {
      this.#openReadyConfirmation(choices);
      return;
    }
    if (choices.length === 1) {
      this.#submit(choices[0]);
      return;
    }
    this.#group = this.#group === types ? null : types;
    this.#renderActions();
    byId("mj-choice").querySelector("button")?.focus({ preventScroll: true });
  }

  /** 并排显示弃牌及其胡口。即使只有一个选项，也需确认才提交。 */
  #openReadyConfirmation(choices) {
    if (!choices.length) return;
    const { state, rules } = this.#data;
    const rows = choices.map(({ tile }) => {
      const row = document.createElement("label");
      row.className = "mj-ready-option";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "ready-tile";
      radio.value = tile;
      radio.checked = choices.length === 1;
      radio.setAttribute("aria-label", `打出${tileFace(tile)[1]}后报听`);

      const discard = document.createElement("span");
      discard.className = "mj-ready-discard";
      const discardLabel = document.createElement("small");
      discardLabel.textContent = "打出";
      discard.append(discardLabel, tileElement(tile, state.wildTile));
      const details = document.createElement("span");
      const waits = getMahjongWaitDetails(state, rules, tile);
      details.className = "mj-ready-waits";
      const detailsLabel = document.createElement("small");
      detailsLabel.textContent = `听 ${waits.length} 口`;
      details.append(detailsLabel, waitCards(waits, state.wildTile));
      row.append(radio, discard, details);
      return row;
    });
    byId("mj-ready-options").replaceChildren(...rows);
    byId("mj-ready-submit").disabled = choices.length !== 1;
    byId("mj-ready-confirm").showModal();
    rows[0].querySelector("input").focus({ preventScroll: true });
  }

  /** 更新可用操作，展开时直接用牌图显示具体吃、杠的候选。 */
  #renderActions() {
    const choices = this.#legalActions;
    for (const { button, types } of this.#buttons) {
      const available = choices.some(action => types.includes(action.type));
      button.hidden = types.includes(Action.Pass) && !available;
      button.disabled = !available;
      button.setAttribute("aria-pressed", String(types === this.#group));
    }
    const box = byId("mj-choice");
    const options = this.#group ? choices.filter(action => this.#group.includes(action.type)) : [];
    box.hidden = options.length === 0;
    box.replaceChildren(...options.map(action => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "mj-button";
      const tiles = action.type === Action.Chi ? [action.start, action.start + 1, action.start + 2]
        : [action.tile ?? this.#data.state?.offer?.tile];
      const label = MELD_LABELS[action.type];
      item.setAttribute("aria-label", `${label} ${tiles.map(tile => tileFace(tile)?.[1]).join(" ")}`);
      if (label && action.type !== Action.Chi) item.append(label);
      item.append(...tiles.map(tile => tileElement(tile, this.#data.state?.wildTile)));
      item.addEventListener("click", () => this.#submit(action));
      return item;
    }));
  }

  /** 使用与报听确认框相同的胡口、活张和最低番计算。 */
  #renderWaits() {
    const { state, rules } = this.#data;
    const key = this.#revision;
    if (key !== this.#waitRevision) {
      this.#waitRevision = key;
      this.#waits = state?.self && rules && !state.result ? getMahjongWaitDetails(state, rules) : [];
    }
    const panel = byId("mj-mini-state");
    const remain = document.createElement("span");
    remain.textContent = `余牌 ${state?.remainingDraws ?? "—"} 张`;
    const label = document.createElement("span");
    label.textContent = this.#waits.length ? `听 ${this.#waits.length} 口` : "听口 —";
    panel.replaceChildren(remain, label);
    if (this.#waits.length) panel.append(waitCards(this.#waits, state?.wildTile));
    const fullWaits = byId("mj-full-waits");
    if (fullWaits) fullWaits.replaceChildren(waitCards(this.#waits, state?.wildTile));
  }

  /** 只为已执行操作播报。若多个座位同时胡牌，各自在头像旁显示。 */
  #notifyCalls(state, identity) {
    const before = this.#previous?.identity === identity ? this.#previous.state : null;
    this.#previous = { state, identity };
    const overlay = byId("mj-announcements");
    if (!before || !state || before.roundNumber !== state.roundNumber || before.actionCount > state.actionCount) {
      overlay.replaceChildren();
      return;
    }
    if (state.isReplay) return;
    if (before.actionCount === state.actionCount) return;
    for (const player of state.players) {
      const prior = before.players[player.seat];
      const voice = this.#data.voices[player.seat];
      const oldDiscards = prior.discardHistory ?? prior.discards;
      const newDiscards = player.discardHistory ?? player.discards;
      for (const tile of newDiscards.slice(oldDiscards.length)) {
        this.#playSound(getMahjongDiscardSound(tile), voice);
      }
      const reports = player.melds.flatMap((meld, index) => {
        const old = prior.melds[index];
        const label = MELD_LABELS[meld.type];
        if (!old || old.type !== meld.type || old.tiles.length !== meld.tiles.length) {
          const sound = getMahjongMeldSound(meld.type);
          if (sound) this.#playSound(sound, voice);
        }
        return label && meld.type !== Meld.Flower && old?.type !== meld.type
          ? [label] : [];
      });
      if (player.declaredReady && !prior.declaredReady) {
        reports.push("报听");
        this.#playSound("tingpai", voice);
      }
      const win = !before.result && state.result?.wins.find(entry => entry.seat === player.seat);
      if (win || reports.length) {
        if (win) this.#playSound(getMahjongWinSound(win, before.offer), voice);
        const position = positionOf(player.seat, this.#data.viewer);
        overlay.querySelector(`[data-position="${position}"]`)?.remove();
        const item = document.createElement("span");
        item.className = "mj-callout";
        item.dataset.position = position;
        item.toggleAttribute("data-win", Boolean(win));
        item.textContent = win ? `${winLabel(win, before.offer)} · ${formatScore(win.fan)} 番` : reports.join(" · ");
        item.setAttribute("aria-label", `${this.#data.names[player.seat]} ${item.textContent}`);
        overlay.append(item);
        setTimeout(() => item.remove(), CALL_MS);
      }
    }
  }
}
