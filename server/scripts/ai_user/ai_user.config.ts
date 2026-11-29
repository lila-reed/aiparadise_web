/** 定义 AI User 配置数据结构和数据处理方法的类型。 */
class AIUserConfig {
  /** 创建 AI User 配置。 */
  constructor(options: any = {}) {
    Object.assign(this, options);
  }

  id!: string;
  name!: string;
  llmId!: string;
  personalityId!: string;
  systemUid?:string;
}

export {AIUserConfig};
