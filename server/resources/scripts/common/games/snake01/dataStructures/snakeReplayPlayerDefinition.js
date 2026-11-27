"use strict";

/**
 * 保存回放初始化所需的玩家信息。
 */
export class SnakeReplayPlayerDefinition {
  constructor() {
    this.playerId = "";
    this.initialX = 0;
    this.initialY = 0;
    this.initialDirection = 0;
  }

  static fromObject(value) {
    const player = new SnakeReplayPlayerDefinition();
    player.playerId = value.playerId;
    player.initialX = value.initialX;
    player.initialY = value.initialY;
    player.initialDirection = value.initialDirection;
    return player;
  }
}
