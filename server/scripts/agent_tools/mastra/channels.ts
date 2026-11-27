import { chatCompletion } from './common.js';
import type { ChannelsConfig } from './channels.config.js';

/** 处理一条通道消息，生成回复，并在配置发送回调时将回复投递回通道。 */
async function handleChannelMessage(config: ChannelsConfig, message: string): Promise<string> {
  const reply = await chatCompletion(config, [
    { role: 'system', content: `Channel: ${config.channel}. ${config.instructions}` },
    { role: 'user', content: message },
  ]);
  await config.send?.(config.channel, reply);
  return reply;
}

/** 创建 Mastra 原生通道注册器；具体平台适配器由宿主应用提供。 */
async function createMastraChannels(config: ChannelsConfig) {
  const { AgentChannels } = await import('@mastra/core/channels');
  return new AgentChannels(config as never);
}

export { createMastraChannels, handleChannelMessage };
