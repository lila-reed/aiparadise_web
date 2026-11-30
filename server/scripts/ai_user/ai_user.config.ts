
class AIBaseGroup {
  id!: string;
  name!: string;
  creatorName?: string;
  /** 保存该组别的 AI 共用形象的目录名*/
  imageDirectoryName?: string;
  /** LLM 信息，对应 LLMProviderDefinition.id */
  llmId!: string;
}

/** 定义 AI User 会用到的一些静态基本资料数据，部分数据是显示用的。该数据并不与 AIUserConfig 具有一一对应关系 */
class AIBaseInfo {
  id!: string;
  /** 显示用的名称 */
  name!: string;
  /** 对应 AIBaseGroup.id */
  groupId!: string;
  /** 排序用的序号，可以是小数 */
  sort!: number;
  nickname?: string = "";
  gender?: string = "female";
  race?: string = "human";
  description?: string = "";
  /** 保存该 AI 形象的目录名，该目录为 group 目录的子目录 */
  imageDirectoryName?: string;
  /** 该 AI 可用的模型列表，应当在 group llm 范围内。不填写则默认可用所有 llm */
  /** todo 不同的 AI 之间的区别不只在于模型，此字段以后可能会扩展 */
  modelList?: string[];
}

class AIPersonalityInfo {
  id!: string;
}

/** 定义 AI User 配置数据结构和数据处理方法的类型。 */
class AIUserConfig {
  /** 创建 AI User 配置。 */
  constructor(options: any = {}) {
    Object.assign(this, options);
  }

  id!: string;
  /** 显示用的名称 */
  name!: string;
  /** 排序用的序号，可以是小数 */
  sort!: number;
  /** 展示用的基本信息，对应 AIBaseInfo.id */
  baseInfoId!: string;
  /** 用于令 AI 理解自身设定的个性化信息，对应 AIPersonalityInfo.id */
  personalityId!: string;
  /** 用于 AI 调用工具时，登录后端系统的 user id，对应 UserRow.id */
  systemUid?: string;
}

export type { AIBaseGroup, AIBaseInfo, AIUserConfig };
