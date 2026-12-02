"use strict";

import { SnakePlayerDefinition } from "./snakePlayerDefinition.js";

/**
 * 保存一局游戏的棋盘尺寸、豆子生成设置和玩家初始信息。
 */
export class SnakeGameConfiguration {
  constructor() {
    this.width = 0;
    this.height = 0;
    this.minimumBeansPerGeneration = 0;
    this.maximumBeansPerGeneration = 0;
    this.beanGenerationIntervalTurns = 0;
    this.beanGenerationMaxLimit = 10;
    this.players = [];
  }

  static fromObject(value) {
    const configuration = new SnakeGameConfiguration();
    configuration.width = value.width;
    configuration.height = value.height;
    configuration.minimumBeansPerGeneration = value.minimumBeansPerGeneration;
    configuration.maximumBeansPerGeneration = value.maximumBeansPerGeneration;
    configuration.beanGenerationIntervalTurns = value.beanGenerationIntervalTurns;
    configuration.beanGenerationMaxLimit = value.beanGenerationMaxLimit;
    configuration.players = Array.isArray(value.players)
      ? value.players.map(SnakePlayerDefinition.fromObject)
      : value.players;
    return configuration;
  }
}
