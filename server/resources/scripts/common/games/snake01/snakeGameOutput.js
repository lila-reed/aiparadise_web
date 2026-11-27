"use strict";

/**
 * 定义游戏状态读取和生命周期事件订阅的输出契约。
 */
export class SnakeGameOutput {
  subscribe() {
    throw new Error("必须由具体输出类实现 subscribe。");
  }

  get isGameStarted() {
    throw new Error("必须由具体输出类实现 isGameStarted。");
  }

  get width() {
    throw new Error("必须由具体输出类实现 width。");
  }

  get height() {
    throw new Error("必须由具体输出类实现 height。");
  }

  get isGameOver() {
    throw new Error("必须由具体输出类实现 isGameOver。");
  }

  get turnCount() {
    throw new Error("必须由具体输出类实现 turnCount。");
  }

  get beansGenerated() {
    throw new Error("必须由具体输出类实现 beansGenerated。");
  }

  get beansEaten() {
    throw new Error("必须由具体输出类实现 beansEaten。");
  }

  get players() {
    throw new Error("必须由具体输出类实现 players。");
  }

  get beans() {
    throw new Error("必须由具体输出类实现 beans。");
  }

  get turnHistory() {
    throw new Error("必须由具体输出类实现 turnHistory。");
  }

  get lastTurn() {
    throw new Error("必须由具体输出类实现 lastTurn。");
  }
}
