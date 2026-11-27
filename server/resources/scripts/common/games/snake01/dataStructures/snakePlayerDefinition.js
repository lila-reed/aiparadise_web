"use strict";

import { GridPosition } from "./gridPosition.js";
import { SnakeDirection } from "./snakeDirection.js";

/**
 * 定义一个玩家的标识、初始蛇头位置和移动方向。
 */
export class SnakePlayerDefinition {
  constructor(playerId = "", initialPosition = new GridPosition(), initialDirection = SnakeDirection.up) {
    this.playerId = playerId;
    this.initialPosition = initialPosition;
    this.initialDirection = initialDirection;
  }

  static fromObject(value) {
    return new SnakePlayerDefinition(
      value.playerId,
      GridPosition.fromObject(value.initialPosition),
      value.initialDirection
    );
  }
}
