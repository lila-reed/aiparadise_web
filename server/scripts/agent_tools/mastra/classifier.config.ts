import { BaseToolConfig } from './common.js';

/** 分类器配置，提供候选类别及指导模型判定的说明。 */
class ClassifierConfig extends BaseToolConfig {
  /** 创建配置实例；例如 `{ categories: ['question', 'other'] }`。 */
  constructor(options: Partial<ClassifierConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 可选分类标签；模型只能从这些类别中选择。 */
  categories: string[] = [];

  /** 指导模型如何区分各个类别。 */
  instructions = 'Choose the single best category for the input.';
}

export { ClassifierConfig };
