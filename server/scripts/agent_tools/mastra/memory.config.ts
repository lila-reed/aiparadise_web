import { BaseToolConfig } from './common.js';

/** Memory 配置，控制模型指令及每次调用带入的历史消息数量。 */
class MemoryConfig extends BaseToolConfig {
  /** 创建配置实例；例如将 `maxHistory` 设为 6 以限制上下文长度。 */
  constructor(options: Partial<MemoryConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 提醒模型参考输入的对话历史。 */
  instructions = 'Use the supplied conversation history to answer accurately.';

  /** 每次模型调用最多保留的最近消息数量。 */
  maxHistory = 12;
}

export { MemoryConfig };
