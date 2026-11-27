"use strict";

/**
 * 定义每回合由外部提供玩家移动方向的输入契约。
 */
export class SnakeGameInput {
  getDirection() {
    throw new Error("必须由具体输入类实现 getDirection。");
  }
}
