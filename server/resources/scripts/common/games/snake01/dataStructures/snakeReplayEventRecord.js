"use strict";

/**
 * 保存一次有序生命周期事件及其参数。
 */
export class SnakeReplayEventRecord {
  constructor() {
    this.type = "";
    this.turnNumber = 0;
    this.playerId = "";
    this.x = 0;
    this.y = 0;
    this.width = 0;
    this.height = 0;
    this.relatedPlayerIds = [];
  }

  static fromObject(value) {
    const gameEvent = new SnakeReplayEventRecord();
    gameEvent.type = value.type;
    gameEvent.turnNumber = value.turnNumber;
    gameEvent.playerId = value.playerId;
    gameEvent.x = value.x;
    gameEvent.y = value.y;
    gameEvent.width = value.width;
    gameEvent.height = value.height;
    gameEvent.relatedPlayerIds = Array.isArray(value.relatedPlayerIds)
      ? [...value.relatedPlayerIds]
      : value.relatedPlayerIds;
    return gameEvent;
  }

  clone() {
    return SnakeReplayEventRecord.fromObject(this);
  }
}
