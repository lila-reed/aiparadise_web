import { chatCompletion } from './common.js';
import type { ChannelsConfig } from './channels.config.js';

/** 处理一条通道消息，生成回复，并在配置发送回调时将回复投递回通道。 */
async function handleChannelMessage(config: ChannelsConfig, message: string): Promise<string> {
  if (!config.channel) throw new Error('Channel name is required');
  if (!config.instructions) throw new Error('Channel instructions are required');
  const reply = await chatCompletion(config, [
    { role: 'system', content: `Channel: ${config.channel}. ${config.instructions}` },
    { role: 'user', content: message },
  ]);
  await config.send?.(config.channel, reply);
  return reply;
}

/** 创建 Mastra 原生通道注册器；具体平台适配器由宿主应用提供。 */
async function createMastraChannels(config: ChannelsConfig, options: Record<string, unknown> = {}) {
  const { AgentChannels } = await import('@mastra/core/channels');
  if (!config.adapters || Object.keys(config.adapters).length === 0) throw new Error('At least one channel adapter is required');
  return new AgentChannels({ ...options, ...config });
}

export { createMastraChannels, handleChannelMessage };
