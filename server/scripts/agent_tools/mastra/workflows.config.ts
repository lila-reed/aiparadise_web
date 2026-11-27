import { BaseToolConfig } from './common.js';

/** Workflow 配置，描述工作流 ID、步骤指令以及模型连接信息。 */
class WorkflowsConfig extends BaseToolConfig {
  /** 创建配置实例；步骤按数组顺序依次执行。 */
  constructor(options: Partial<WorkflowsConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 工作流注册 ID。 */
  id = 'basic-workflow';

  /** 执行每个步骤时传给模型的系统指令。 */
  instructions = 'Complete the requested workflow step concisely.';

  /** 按顺序运行的步骤说明；为空时执行一个默认回复步骤。 */
  steps: string[] = [];
}

export { WorkflowsConfig };
