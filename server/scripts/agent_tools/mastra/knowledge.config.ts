import { BaseToolConfig } from './common.js';

/** Knowledge 配置，包含待检索文档、返回数量和回答指令。 */
class KnowledgeConfig extends BaseToolConfig {
  /** 创建配置实例；文档数组中的 `id` 用于标识上下文来源。 */
  constructor(options: Partial<KnowledgeConfig> = {}) {
    super();
    Object.assign(this, options);
  }

  /** 指导模型仅依据检索到的知识回答。 */
  instructions = 'Answer using the relevant knowledge context. State when the context is insufficient.';

  /** 可检索的文档列表，每项包含来源 ID 和文本内容。 */
  documents: Array<{ id: string; text: string }> = [];

  /** 最多带入提示词的匹配文档数。 */
  topK = 3;
}

export { KnowledgeConfig };
