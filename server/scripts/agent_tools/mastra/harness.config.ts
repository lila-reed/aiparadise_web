import { BaseToolConfig } from './common.js';

/** Harness 配置，描述长期任务目标、轮次上限和 Agent 行为。 */
class HarnessConfig extends BaseToolConfig {
  /** 创建配置实例；`goal` 是默认执行目标。 */
  constructor(options: Partial<HarnessConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 默认要持续推进的目标；运行时也可传入其他 task 覆盖它。 */
  goal = '';

  /** 提示 Harness 预计可用的最大工作轮数。 */
  maxTurns = 1;

  /** 指导模型推进目标和汇报进展的系统说明。 */
  instructions = 'Make progress toward the goal and report the next useful result.';
}

export { HarnessConfig };
