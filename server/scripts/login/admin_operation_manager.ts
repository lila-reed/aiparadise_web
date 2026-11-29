import type { IncomingMessage } from 'node:http';
import type { LoginManager, HTTPResponse } from './login_manager.js';
import { getLoginManager } from './login_manager.js'
import { getSqliteManager, type SqliteManager } from '../sqlite/sqlite_manager.js';

/** 处理不直接涉及单个用户账户的管理员操作。 */
class AdminOperationManager {
  private readonly loginManager: LoginManager;
  private readonly sqliteManager: SqliteManager;

  /** 接收由服务器创建的 SQLite 访问实例。 */
  public constructor() {
    this.loginManager = getLoginManager()
    this.sqliteManager = getSqliteManager();
  }

  /** 校验管理员身份后清空并重新初始化数据库。 */
  public handleResetDatabaseRequest(request: IncomingMessage): HTTPResponse {
    const deniedResponse = this.loginManager.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    try {
      this.sqliteManager.resetDatabase();
      return this.loginManager.createAdminOperationResponse({ success: true });
    } catch {
      return this.loginManager.createAdminOperationErrorResponse();
    }
  }

  /** 校验管理员身份后返回服务器停机请求成功响应。 */
  public handleServerShutdownRequest(request: IncomingMessage): HTTPResponse {
    const deniedResponse = this.loginManager.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    return this.loginManager.createAdminOperationResponse({ success: true });
  }
}

let adminOperationManager: AdminOperationManager | undefined;

/** 初始化唯一管理员操作管理器。 */
function initializeAdminOperationManager(): void {
  if (adminOperationManager !== undefined) throw new Error('AdminOperationManager has already been initialized');
  adminOperationManager = new AdminOperationManager();
}

/** 获取已初始化的管理员操作管理器。 */
function getAdminOperationManager(): AdminOperationManager {
  if (adminOperationManager === undefined) throw new Error('AdminOperationManager has not been initialized');
  return adminOperationManager;
}

export { initializeAdminOperationManager, getAdminOperationManager };