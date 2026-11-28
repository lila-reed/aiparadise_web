import type { IncomingMessage } from 'node:http';
import type { LoginManager, HTTPResponse } from './login_manager.js';
import { getSqliteManager, type SqliteManager } from '../sqlite/sqlite_manager.js';

/** 澶勭悊涓嶇洿鎺ユ秹鍙婂崟涓敤鎴疯处鎴风殑绠＄悊鍛樻搷浣溿€?*/
class AdminOperationManager {
  private readonly sqliteManager: SqliteManager;

  /** 鎺ユ敹鐢辨湇鍔″櫒鍒涘缓鐨?SQLite 璁块棶瀹炰緥銆?*/
  public constructor() {
    this.sqliteManager = getSqliteManager();
  }

  /** 鏍￠獙绠＄悊鍛樿韩浠藉悗娓呯┖骞堕噸鏂板垵濮嬪寲鏁版嵁搴撱€?*/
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

  /** 鏍￠獙绠＄悊鍛樿韩浠藉悗杩斿洖鏈嶅姟鍣ㄥ仠鏈鸿姹傛垚鍔熷搷搴斻€?*/
  public handleServerShutdownRequest(request: IncomingMessage, loginManager: LoginManager): HTTPResponse {
    const deniedResponse = loginManager.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    return loginManager.createAdminOperationResponse({ success: true });
  }
}

export { AdminOperationManager };
