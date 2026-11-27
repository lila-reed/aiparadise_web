"use strict";

/**
 * 表示可取消的事件订阅。
 */
export class Subscription {
  constructor(cancelAction) {
    this._cancelAction = cancelAction;
    this._isCancelled = false;
  }

  cancel() {
    if (this._isCancelled) {
      return;
    }
    this._isCancelled = true;
    this._cancelAction();
  }
}
