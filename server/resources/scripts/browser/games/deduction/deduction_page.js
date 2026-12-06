import { DEDUCTION_SPEAK } from "../../../common/games/deduction/index.js";
import { AvalonFaction } from "../../../common/games/deduction/avalon/index.js";
import { WerewolfDecisionType, WerewolfPhase } from "../../../common/games/deduction/werewolf/index.js";
import { initializeUserBar } from "../../auth/user-bar.js";
import { byId, element } from "./deduction_dom.js";
import {
  createPlayerIds, describePublicAction, getOptionalEvilLimit, HISTORY_TAB, isOptionalEvil, isPrivatePhase,
  MODE, MODES, NIGHT_REQUEST_ORDER, ROLE_LABEL,
} from "./deduction_page_config.js";
import { createFactionLegend, createSeats, renderDeductionHistory, renderDeductionView, renderNightResult, renderRuleGuide } from "./deduction_view.js";

/** 下载的回放格式及释放临时 URL 的等待时间。 */
const JSON_MEDIA_TYPE = "application/json";
const DOWNLOAD_URL_LIFETIME_MS = 1000;
/** 规则说明和简述由静态配置提供。 */
const RULE_GUIDE_URL = new URL("../../../../config/deduction_rules.json", import.meta.url);

const settings = byId("deduction-settings");
const modePicker = settings.elements.namedItem("deduction-mode");
const countPicker = byId("player-count");
const optionalRolesField = byId("optional-roles");
const rolePickers = [...optionalRolesField.querySelectorAll("input")];
const replayFile = byId("replay-file");
const history = byId("history-dialog");
const rulesDialog = byId("rules-dialog");
const nightDialog = byId("night-dialog");

/** @typedef {object} GameConfiguration
 * @property {string} mode 页面对应的裁判标识。
 * @property {string[]} playerIds 按座位排列的标识。
 * @property {string[]} optionalRoles 阿瓦隆附加身份牌。
 */

/** @typedef {object} PageSession
 * @property {GameConfiguration} configuration 当前对局配置。
 * @property {object} game 当前玩法的裁判。
 * @property {Map} seats 座位对应的显示信息。
 * @property {string|null} viewerId 当前视角，null 表示全知旁观。
 * @property {object|null} binding 当前视角的注册接口与取消句柄。
 * @property {object|null} lastSpeech 最近一次实时提交或回放应用的发言。
 * @property {{ dataset: object, step: number }|null} replay 回放数据和已播放的记录数。
 * @property {number} announcedNight 已弹窗公布的最近夜晚。
 */

/** @type {PageSession|null} 当前页面对局，设置阶段为 null。 */
let session = null;
/** 文件读取异步完成时，与该标识比对以避免覆盖较新的选择。 */
let importRevision = 0;
/** 对局记录弹窗当前显示的页面。 */
let historyTab = HISTORY_TAB.Speech;
/** 已载入的玩法规则配置。 */
let ruleGuides = null;
/** 供界面初次加载及规则按钮共用的请求。 */
let ruleGuideRequest = null;

/** 提示设置、回放或玩家操作的错误。 */
function showError(id, error = null) {
  const target = byId(id);
  target.hidden = error === null;
  target.textContent = error === null ? "" : error instanceof Error ? error.message : String(error);
}

/** 更新人数选项，并保持阿瓦隆附加恶方角色在人数允许的范围内。 */
function renderSettings() {
  const mode = modePicker.value;
  const config = MODES[mode];
  if (countPicker.dataset.mode !== mode) {
    countPicker.dataset.mode = mode;
    const choices = Array.from({ length: config.max - config.min + 1 }, (_, index) => {
      const value = config.min + index;
      return new Option(`${value} 人`, String(value));
    });
    countPicker.replaceChildren(...choices);
    countPicker.value = String(config.defaultCount);
  }
  if (session) countPicker.value = String(session.configuration.playerIds.length);

  byId("match-settings").disabled = session !== null;
  optionalRolesField.hidden = optionalRolesField.disabled = mode !== MODE.Avalon;
  if (mode === MODE.Avalon) {
    const limit = getOptionalEvilLimit(Number(countPicker.value));
    const evilChoices = rolePickers.filter((option) => isOptionalEvil(option.value));
    const selected = evilChoices.filter((option) => option.checked);
    for (const option of selected.slice(limit)) option.checked = false;
    for (const option of evilChoices) option.disabled = selected.length >= limit && !option.checked;
  }
  const roles = readSettings().optionalRoles;
  const lineup = new Map();
  for (const role of config.buildDeck(Number(countPicker.value), roles)) {
    lineup.set(role, (lineup.get(role) ?? 0) + 1);
  }
  const pairs = [...lineup].map(([role, count]) => {
    const pair = element("div", "faction-card");
    pair.dataset.faction = config.getFaction(role);
    pair.append(element("dt", "", ROLE_LABEL[role]), element("dd", "", count));
    return pair;
  });
  byId("rule-lineup").replaceChildren(...pairs);
  byId("rule-factions").replaceChildren(createFactionLegend(mode));
  renderRuleSummary();
}

/** 更新设置侧栏中的当前玩法简述。 */
function renderRuleSummary() {
  byId("rule-note").textContent = ruleGuides?.[modePicker.value]?.summary ?? "";
}

/** 读取两款玩法的静态说明，失败时可从规则按钮重试。 */
function loadRuleGuides() {
  if (ruleGuideRequest === null) {
    ruleGuideRequest = fetch(RULE_GUIDE_URL).then((response) => {
      if (!response.ok) throw new Error("规则说明加载失败。");
      return response.json();
    }).then((guides) => {
      ruleGuides = guides;
      renderRuleSummary();
      return guides;
    }).catch((error) => {
      ruleGuideRequest = null;
      throw error;
    });
  }
  return ruleGuideRequest;
}

/** 打开与当前玩法对应的规则说明。 */
async function openRules() {
  const mode = modePicker.value;
  rulesDialog.dataset.mode = mode;
  const guide = ruleGuides?.[mode];
  renderRuleGuide(mode, guide, "正在载入规则说明…");
  rulesDialog.showModal();
  if (guide) return;

  try {
    const guides = await loadRuleGuides();
    if (rulesDialog.open && rulesDialog.dataset.mode === mode) renderRuleGuide(mode, guides[mode], "暂无规则说明。");
  } catch {
    if (rulesDialog.open && rulesDialog.dataset.mode === mode) renderRuleGuide(mode, null, "规则说明加载失败，请重新打开。");
  }
}

/** 读取设置栏及其对应的固定座位。 */
function readSettings() {
  const mode = modePicker.value;
  return {
    mode,
    playerIds: createPlayerIds(Number(countPicker.value)),
    optionalRoles: mode === MODE.Avalon ? rolePickers.filter((option) => option.checked).map((option) => option.value) : [],
  };
}

/** 只绑定正在查看的 Input，实时对局中可另外绑定该座位的 Output。 */
function bindView(match, viewerId) {
  match.binding?.inputHandle.cancel();
  match.binding?.outputHandle?.cancel();
  match.viewerId = viewerId;
  match.binding = null;
  if (viewerId === null) return;
  const { game, replay, configuration: { mode } } = match;
  const { Input, Output } = MODES[mode];
  const input = new Input();
  const inputHandle = game.registerInput(input, viewerId);
  const output = replay === null ? new Output() : null;
  const outputHandle = output ? game.registerOutput(output, viewerId) : null;
  match.binding = { input, inputHandle, output, outputHandle };
}

/** 用新对局替换页面会话，回放从旁观开始，实时对局从首座开始。 */
function installSession(game, configuration, replay, viewerId) {
  session?.binding?.inputHandle.cancel();
  session?.binding?.outputHandle?.cancel();
  session = { game, configuration, seats: createSeats(configuration.playerIds), replay, binding: null, viewerId, lastSpeech: null, announcedNight: 0 };
  bindView(session, viewerId);
  modePicker.value = configuration.mode;
  if (configuration.mode === MODE.Avalon) {
    for (const input of rolePickers) input.checked = configuration.optionalRoles.includes(input.value);
  }
  renderSettings();
  showError("action-error");
  showError("control-error");
  refresh();
}

/** 夜间先按职位提示行动，职位内再按座次处理同时开放的请求。 */
function findPendingAction(game, playerIds, mode, state) {
  if (state.speakingPlayerId !== null) {
    const playerId = state.speakingPlayerId;
    return { playerId, request: game.getState(playerId).self.request };
  }
  const wolfNight = mode === MODE.Werewolf && state.phase === WerewolfPhase.Night;
  let pending = null;
  let rank = NIGHT_REQUEST_ORDER.length;
  for (const playerId of playerIds) {
    const request = game.getState(playerId).self.request;
    if (request === null) continue;
    if (!wolfNight) return { playerId, request };
    const priority = NIGHT_REQUEST_ORDER.indexOf(request.type);
    if (priority < rank) {
      rank = priority;
      pending = { playerId, request };
    }
    if (priority === 0) break;
  }
  return pending;
}

/** 发言座位和私有技能按各自的公开范围显示。 */
function getVisibleActor(mode, state, pending, privateAction) {
  if (pending === null) return null;
  const { playerId, request } = pending;
  const self = state.self;
  if (!privateAction || state.observer || self?.playerId === playerId) return playerId;
  if (mode === MODE.Werewolf) {
    if (request.type === DEDUCTION_SPEAK) return playerId;
    const alive = state.players.some((player) => player.playerId === self?.playerId && player.alive);
    return request.type === WerewolfDecisionType.WolfVote && alive && self.wolfTeammateIds.includes(playerId) ? playerId : null;
  }
  return request.type === DEDUCTION_SPEAK && self?.faction === AvalonFaction.Evil && self.knownEvilIds.includes(playerId) ? playerId : null;
}

/** 构造当前视角，并从其他座位隐藏夜间及刺杀的行动者。 */
function readView() {
  if (!session) {
    const { mode, playerIds, optionalRoles } = readSettings();
    const game = new MODES[mode].Game({ playerIds, optionalRoles });
    return {
      mode, seats: createSeats(playerIds), viewerId: null, state: game.getState(),
      activeActor: null, visibleActor: null, visibleSpeaker: null, actionPrompt: "", privateAction: false,
      lastSpeech: null, replaying: false, sessionActive: false,
    };
  }
  const { configuration: { mode, playerIds }, game, seats, viewerId, replay, binding, lastSpeech } = session;
  const state = viewerId === null ? game.getObserverState() : binding.input.getState();
  const pending = findPendingAction(game, playerIds, mode, state);
  const privateAction = isPrivatePhase(mode, state);
  const activeActor = pending?.playerId ?? null;
  const visibleActor = getVisibleActor(mode, state, pending, privateAction);
  const visibleSpeaker = pending?.request.type === DEDUCTION_SPEAK ? visibleActor : null;
  const actionPrompt = visibleSpeaker !== null ? "发言" : pending === null ? "" : describePublicAction(pending.request);
  return { mode, state, seats, viewerId, activeActor, visibleActor, visibleSpeaker, actionPrompt, privateAction, lastSpeech, replaying: replay !== null, sessionActive: true };
}

/** 同步页面及手动回放控制。 */
function refresh() {
  const view = readView();
  renderDeductionView(view, {
    onSwitch: switchView,
    onDecision: (decision, requestId) => submitDecision(view.viewerId, decision, requestId),
  });
  if (history.open) renderDeductionHistory(view, historyTab);
  byId("start-game").disabled = session !== null;
  byId("restart-game").disabled = session === null || session.replay !== null;
  byId("export-game").disabled = session === null || session.replay !== null;
  byId("return-settings").hidden = session === null;
  byId("open-history").disabled = session === null;
  const replay = session?.replay;
  byId("replay-controls").hidden = replay == null;
  if (replay) {
    byId("replay-progress").textContent = `回放进度 ${replay.step} / ${replay.dataset.actions.length}${session.game.isReplayFinished ? " · 已结束" : ""}`;
    byId("step-replay").disabled = session.game.isReplayFinished;
    byId("rewind-replay").disabled = replay.step === 0;
  }
  const latestNight = view.state.nightResults?.at(-1);
  if (session && latestNight && latestNight.round > session.announcedNight) {
    session.announcedNight = latestNight.round;
    renderNightResult(latestNight, view.seats);
    nightDialog.showModal();
  }
}

/** 创建实时对局，重新开始时保持当前设置。 */
function startGame() {
  try {
    const configuration = session?.configuration ?? readSettings();
    const { mode, playerIds, optionalRoles } = configuration;
    const game = new MODES[mode].Game({ playerIds, optionalRoles });
    game.start();
    importRevision += 1;
    installSession(game, configuration, null, playerIds[0]);
  } catch (error) {
    showError("control-error", error);
  }
}

/** 视角切换只改已注册座位，裁判状态保持不变。 */
function switchView(id) {
  if (!session || id === session.viewerId) return;
  bindView(session, id);
  showError("action-error");
  refresh();
}

/** 读取一条已接受的发言，用当前视角的可见记录决定是否在圆桌展示。 */
function rememberSpeech(game, playerId, decision) {
  return decision?.type === DEDUCTION_SPEAK ? game.getState(playerId).speechHistory.at(-1) ?? null : null;
}

/** 使用已绑定的玩家端口提交由当前控制器发出的决策。 */
function submitDecision(viewerId, decision, requestId) {
  if (!session || session.viewerId !== viewerId || !session.binding?.output || nightDialog.open) return;
  try {
    session.binding.output.submitDecision(decision, requestId);
    session.lastSpeech = rememberSpeech(session.game, viewerId, decision);
    showError("action-error");
    refresh();
  } catch (error) {
    showError("action-error", error);
  }
}

/** 下载可重新载入的裁判回放数据。 */
function exportGame() {
  const { game, configuration } = session;
  const blob = new Blob([JSON.stringify(game.exportReplayDataset(), null, 2)], { type: JSON_MEDIA_TYPE });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${configuration.mode}-replay.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
}

/** 读取文件后验证玩法及数据格式，成功时再替换当前对局。 */
async function importReplay(file) {
  const revision = ++importRevision;
  try {
    const dataset = JSON.parse(await file.text());
    if (revision !== importRevision) return;
    const mode = dataset?.gameId;
    if (!Object.hasOwn(MODES, mode)) throw new TypeError("文件不是狼人杀或阿瓦隆的回放数据。");
    const game = MODES[mode].Game.createReplay(dataset);
    const optionalRoles = mode === MODE.Avalon ? dataset.options.optionalRoles ?? [] : [];
    const configuration = { mode, playerIds: dataset.playerIds, optionalRoles };
    installSession(game, configuration, { dataset, step: 0 }, null);
  } catch (error) {
    if (revision === importRevision) showError("control-error", error);
  }
}

/** 每次点击恰好应用一条回放记录。 */
function advanceReplay() {
  if (!session?.replay || nightDialog.open) return;
  const { game, replay } = session;
  try {
    if (!game.advanceReplay()) return;
    const action = replay.dataset.actions[replay.step];
    replay.step += 1;
    session.lastSpeech = rememberSpeech(game, action.playerId, action.decision);
    showError("control-error");
    refresh();
  } catch (error) {
    showError("control-error", error);
  }
}

/** 重建回放起点并保留观看座位。 */
function rewindReplay() {
  if (!session?.replay) return;
  const { configuration, replay: { dataset }, viewerId } = session;
  try {
    const game = MODES[configuration.mode].Game.createReplay(dataset);
    installSession(game, configuration, { dataset, step: 0 }, viewerId);
  } catch (error) {
    showError("control-error", error);
  }
}

/** 退出实时或回放对局，保留当前设置供下一局调整。 */
function returnToSettings() {
  importRevision += 1;
  session.binding?.inputHandle.cancel();
  session.binding?.outputHandle?.cancel();
  session = null;
  showError("control-error");
  showError("action-error");
  renderSettings();
  refresh();
}

settings.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!session) startGame();
});
settings.addEventListener("change", () => {
  renderSettings();
  refresh();
});
byId("restart-game").addEventListener("click", startGame);
byId("return-settings").addEventListener("click", returnToSettings);
byId("export-game").addEventListener("click", exportGame);
byId("import-replay").addEventListener("click", () => replayFile.click());
byId("step-replay").addEventListener("click", advanceReplay);
byId("rewind-replay").addEventListener("click", rewindReplay);
byId("spectate").addEventListener("click", () => switchView(null));
byId("switch-turn").addEventListener("click", () => {
  const { activeActor } = readView();
  if (activeActor !== null) switchView(activeActor);
});
replayFile.addEventListener("change", () => {
  const [file] = replayFile.files;
  replayFile.value = "";
  if (file) void importReplay(file);
});
byId("open-history").addEventListener("click", () => {
  historyTab = HISTORY_TAB.Speech;
  renderDeductionHistory(readView(), historyTab);
  history.showModal();
});
byId("open-rules").addEventListener("click", openRules);
for (const tab of Object.values(HISTORY_TAB)) {
  byId(`${tab}-tab`).addEventListener("click", () => {
    historyTab = tab;
    renderDeductionHistory(readView(), historyTab);
  });
}

void initializeUserBar();
renderSettings();
refresh();
void loadRuleGuides().catch(() => {});
