import type { IncomingMessage } from 'node:http';
import type { LoginManager, HTTPResponse } from './login_manager.js';
import type { SqliteManager } from '../sqlite/sqlite_manager.js';

/** 处理不直接涉及单个用户账户的管理员操作。 */
class AdminOperationManager {
  private readonly sqliteManager: SqliteManager;

  /** 接收由服务器创建的 SQLite 访问实例。 */
  public constructor(sqliteManager: SqliteManager) {
    this.sqliteManager = sqliteManager;
  }

  /** 校验管理员身份后清空并重新初始化数据库。 */
  public handleResetDatabaseRequest(request: IncomingMessage, loginManager: LoginManager): HTTPResponse {
    const deniedResponse = loginManager.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    try {
      this.sqliteManager.resetDatabase();
      return loginManager.createAdminOperationResponse({ success: true });
    } catch {
      return loginManager.createAdminOperationErrorResponse();
    }
  }

  /** 校验管理员身份后返回服务器停机请求成功响应。 */
  public handleServerShutdownRequest(request: IncomingMessage, loginManager: LoginManager): HTTPResponse {
    const deniedResponse = loginManager.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    return loginManager.createAdminOperationResponse({ success: true });
  }
}

export { AdminOperationManager };
