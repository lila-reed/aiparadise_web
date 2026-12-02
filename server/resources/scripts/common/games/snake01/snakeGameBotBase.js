"use strict";

import { Subscription } from "./runtime/subscription.js";
import { SnakeGameInput } from "./snakeGameInput.js";
import { SnakeGameOutput } from "./snakeGameOutput.js";

/**
 * 定义 AI Bot 的抽象基类：继承 SnakeGameInput 并持有一个 SnakeGameOutput 实例，
 * 可同时将自身（Input）与输出成员（Output）注册到 SnakeGame，由派生类实现具体决策算法。
 */
export class SnakeGameBotBase extends SnakeGameInput {
  /**
   * 创建一个 Bot 基类实例。
   * @param {SnakeGameOutput} [output] 可选的 SnakeGameOutput 实例，默认新建一个。
   */
  constructor(output = new SnakeGameOutput()) {
    super();
    if (!(output instanceof SnakeGameOutput)) {
      throw new TypeError("Bot 的输出成员必须是 SnakeGameOutput 实例。");
    }
    this._output = output;
    this._registration = null;
  }

  /**
   * 获取 Bot 持有的只读游戏输出对象。
   * @returns {SnakeGameOutput} 输出对象实例。
   */
  get output() {
    return this._output;
  }

  /**
   * 获取当前 Bot 是否已注册到游戏。
   * @returns {boolean} 是否已注册。
   */
  get isRegistered() {
    return this._registration !== null;
  }

  /**
   * 同时将自身（Input）与内部 Output 成员注册到指定的 SnakeGame。
   * @param {import("./snakeGame.js").SnakeGame} game 目标游戏实例。
   * @param {string|number} targetPlayer 目标玩家标识或玩家位置索引。
   * @returns {Subscription} 可同时取消 Input 与 Output 注册的订阅句柄。
   */
  registerToGame(game, targetPlayer) {
    if (game === null
      || typeof game?.registerInput !== "function"
      || typeof game?.registerOutput !== "function") {
      throw new TypeError("必须提供有效的 SnakeGame 实例。");
    }
    if (this._registration !== null) {
      throw new Error("Bot 已经注册到游戏。");
    }

    const inputSubscription = game.registerInput(targetPlayer, this);
    let outputSubscription;
    try {
      outputSubscription = game.registerOutput(this._output);
    } catch (error) {
      inputSubscription.cancel();
      throw error;
    }

    const registration = new Subscription(() => {
      if (this._registration === registration) {
        this._registration = null;
      }
      inputSubscription.cancel();
      outputSubscription.cancel();
    });
    this._registration = registration;
    return registration;
  }

  /**
   * 取消当前 Bot 在游戏中的 Input 与 Output 注册。
   * @returns {void}
   */
  unregister() {
    if (this._registration !== null) {
      this._registration.cancel();
    }
  }

  /**
   * 根据算法返回当前回合移动方向；SnakeGameBotBase 本身不实现具体算法，必须由子类覆写。
   * @param {string} playerId 分配给该 Bot 的玩家标识。
   * @param {number} currentDirection 该玩家当前的移动方向。
   * @returns {number} SnakeDirection 中定义的有效方向值。
   */
  getDirection(playerId, currentDirection) {
    throw new Error("必须由具体 Bot 类实现 getDirection。");
  }
}
