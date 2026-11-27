import { BaseToolConfig } from './common.js';

/** 消息通道配置，保存通道名称、回复指令和可选的发送适配器。 */
class ChannelsConfig extends BaseToolConfig {
  /** 创建配置实例；可用 `send` 回调将回复发回 Slack 等宿主通道。 */
  constructor(options: Partial<ChannelsConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 当前消息所属通道名称。 */
  channel = 'default';

  /** 生成回复时使用的系统级指令。 */
  instructions = 'Reply to the incoming channel message.';

  /** 宿主发送回调；提供后会在模型生成回复后调用。 */
  send?: (channel: string, text: string) => Promise<void>;
}

export { ChannelsConfig };
