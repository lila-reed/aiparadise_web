import { BaseToolConfig } from './common.js';

/** Agent 配置，包含 Mastra 模型标识、角色说明和模型连接参数。 */
class AgentsConfig extends BaseToolConfig {
  /** 创建配置实例；传入字段会覆盖默认值。 */
  constructor(options: Partial<AgentsConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** Mastra 注册使用的唯一 Agent ID。 */
  id = 'assistant';

  /** Agent 的展示名称。 */
  name = 'Assistant';

  /** 作为系统消息提供给 Agent 的角色说明。 */
  instructions = 'You are a helpful assistant.';

  /** Mastra 模型路由标识，格式为 provider/model。 */
  mastraModel = 'deepseek/deepseek-flash';
}

export { AgentsConfig };
