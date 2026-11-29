/* 管理全部 AIUser 的管理器 */
class AIUserManager {
  /** 初始化管理器，读取配置，创建 AI User 实例。 */
  public initialize(): void {
  }
}

let manager: AIUserManager | undefined;

/** 使用给定数据库路径创建并初始化唯一 SQLite 管理器。 */
function initializeAIUserManager(): void {
  if (manager !== undefined) throw new Error('SqliteManager has already been initialized');
  manager = new AIUserManager();
  manager.initialize();
}

/** 获取已初始化的唯一 SQLite 管理器。 */
function getAIUserManager(): AIUserManager {
  if (manager === undefined) throw new Error('SqliteManager has not been initialized');
  return manager;
}

export { initializeAIUserManager, getAIUserManager }
export type { AIUserManager }
