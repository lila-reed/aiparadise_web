"use strict";

/**
 * 保存一个回合中玩家的移动方向、位置和结果。
 */
export class SnakeReplayPlayerTurn {
  constructor() {
    this.playerId = "";
    this.fromX = 0;
    this.fromY = 0;
    this.toX = 0;
    this.toY = 0;
    this.direction = 0;
    this.ateBean = false;
    this.wasEliminated = false;
    this.eliminatedPlayerIds = [];
  }

  static fromObject(value) {
    const playerTurn = new SnakeReplayPlayerTurn();
    playerTurn.playerId = value.playerId;
    playerTurn.fromX = value.fromX;
    playerTurn.fromY = value.fromY;
    playerTurn.toX = value.toX;
    playerTurn.toY = value.toY;
    playerTurn.direction = value.direction;
    playerTurn.ateBean = value.ateBean;
    playerTurn.wasEliminated = value.wasEliminated;
    playerTurn.eliminatedPlayerIds = Array.isArray(value.eliminatedPlayerIds)
      ? [...value.eliminatedPlayerIds]
      : value.eliminatedPlayerIds;
    return playerTurn;
  }
}
