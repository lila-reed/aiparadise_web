import { BaseToolConfig } from './common.js';

/** Subagents 配置，定义 supervisor、专家 Agent 及结果汇总指令。 */
class SubagentsConfig extends BaseToolConfig {
  /** 创建配置实例；每个专家项由唯一 id 和专属 instructions 构成。 */
  constructor(options: Partial<SubagentsConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 协调其他 Agent 的 supervisor 唯一 ID。 */
  supervisorId = 'supervisor';

  /** Supervisor 的展示名称。 */
  supervisorName = 'Supervisor';

  /** 原生 Mastra Agent 使用的 provider/model 路由标识。 */
  mastraModel = 'deepseek/deepseek-flash';

  /** Supervisor 分配任务并汇总专家结果时遵循的指令。 */
  supervisorInstructions = 'Delegate work to the appropriate specialist and combine the results.';

  /** 专家 Agent 列表；每个专家有独立 ID 和任务指令。 */
  agents: Array<{ id: string; instructions: string }> = [];

  /** 将并行专家结果整合为最终回答时使用的指令。 */
  synthesisInstructions = 'Combine the specialist findings into one concise answer.';
}

export { SubagentsConfig };
