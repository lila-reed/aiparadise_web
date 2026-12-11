import { MahjongAction } from "./mahjong_constants.js";

/** @implements {import("./mahjong_game_bot_container.js").MahjongBot} */
export class MahjongGameBotExample {
  /**
   * 能胡就胡，应答时否则选择过，轮到打牌就打出第一张可打的牌。
   * @param {import("./mahjong_game.js").MahjongState} state 本座位可读状态。
   * @returns {import("./mahjong_game.js").MahjongDecision|null} 选定的合法操作。
   */
  chooseAction(state) {
    const actions = state.self?.legalActions ?? [];
    return actions.find(action => action.type === MahjongAction.Win)
      ?? actions.find(action => action.type === MahjongAction.Pass)
      ?? actions.find(action => action.type === MahjongAction.Discard)
      ?? null;
  }
}
