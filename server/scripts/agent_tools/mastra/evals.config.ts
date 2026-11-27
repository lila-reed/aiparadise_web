import { BaseToolConfig } from './common.js';

/** Evals 配置，定义评分标准和模型调用参数。 */
class EvalsConfig extends BaseToolConfig {
  /** 创建配置实例；可通过 `criteria` 指定输出评估维度。 */
  constructor(options: Partial<EvalsConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 评分时判断模型回答质量的标准。 */
  criteria = 'The response answers the user accurately and clearly.';
}

export { EvalsConfig };
