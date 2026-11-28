import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { getSqliteManager, UserRole } from '../sqlite/sqlite_manager.js';
import type { SqliteManager } from '../sqlite/sqlite_manager.js';
import type { UploadManager } from '../utility/upload_manager.js';

/** 鐧诲綍璇锋眰 JSON 鐨勬暟鎹粨鏋勩€?*/
interface LoginRequestBody {
  username?: unknown;
  nickname?: unknown;
  gender?: unknown;
  bio?: unknown;
}

/** 鐧诲綍鍣ㄨ繑鍥炵粰 HTTP 鏈嶅姟鍣ㄧ殑鍝嶅簲鏁版嵁銆?*/
interface HTTPResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/** 鐢ㄤ簬鐧诲綍 Cookie 鐨勯獙璇佺粨鏋溿€?*/
interface LoginValidationResult {
  valid: boolean;
  userId?: number;
  username?: string;
  role?: UserRole;
  nickname?: string;
  gender?: string;
  bio?: string;
  avatarPath?: string | null;
}

/** 鐢?HTTP 鏈嶅姟鍣ㄤ紶鍏ョ殑鐧诲綍閰嶇疆銆?*/
interface AuthConfig {
  tokenCookieName: string;
  tokenExpirationSeconds: number;
  expiredStatusCode: number;
  expiredError: string;
  successStatusCode: number;
  invalidRequestStatusCode: number;
  invalidUsernameError: string;
  loginFailedError: string;
  requestTooLargeError: string;
  invalidJsonError: string;
  jsonContentType: string;
  cookieAttributes: string;
  maxLoginRequestBytes: number;
  invalidRequestBodyError: string;
  serverErrorStatusCode: number;
  managerLoginPath: string;
  forbiddenStatusCode: number;
  permissionDeniedError: string;
  notFoundStatusCode: number;
  adminOperationError: string;
  profilePath: string;
  avatarPath: string;
  allowedGenders: string[];
  invalidProfileError: string;
  uploadFailedError: string;
  userNotFoundError: string;
}

const SESSION_COOKIE_HEADER = 'Set-Cookie';
const CONTENT_TYPE_HEADER = 'Content-Type';
const AUTHORIZATION_HEADER = 'authorization';
const BEARER_TOKEN_PREFIX = 'Bearer ';

/** 澶勭悊鐧诲綍 HTTP 璇锋眰骞堕€氳繃娉ㄥ叆鐨勬暟鎹簱璁块棶鐧诲綍鏁版嵁銆?*/
class LoginManager {
  private readonly sqliteManager: SqliteManager;
  private readonly authConfig: AuthConfig;
  private readonly uploadManager: UploadManager;

  /** 鎺ユ敹鐢辨湇鍔″櫒鍒涘缓鐨?SQLite 璁块棶瀹炰緥銆?*/
  public constructor(authConfig: AuthConfig, uploadManager: UploadManager) {
    this.sqliteManager = getSqliteManager();
    this.authConfig = authConfig;
    this.uploadManager = uploadManager;
  }

  /** 纭繚鏁版嵁搴撲腑瀛樺湪鐧诲綍浼氳瘽淇℃伅琛ㄣ€?*/
  public initialize(): void {
    this.sqliteManager.initializeLoginSessions();
  }

  /** 瑙ｆ瀽鐧诲綍璇锋眰锛屾煡鎵炬垨鍒涘缓鐢ㄦ埛锛屽苟杩斿洖涓存椂 ID銆?*/
  public async handleLoginRequest(request: IncomingMessage): Promise<HTTPResponse> {
    let requestBody: LoginRequestBody;
    try {
      requestBody = await this.readRequestBody(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : this.authConfig.invalidRequestBodyError;
      return this.createResponse(this.authConfig.invalidRequestStatusCode, { error: message });
    }

    if (typeof requestBody.username !== 'string' || requestBody.username.trim().length === 0) {
      return this.createResponse(this.authConfig.invalidRequestStatusCode, { error: this.authConfig.invalidUsernameError });
    }

    const username = requestBody.username.trim();
    try {
      const user = this.sqliteManager.findUser(username) ?? this.sqliteManager.createUser(username);
      const currentTime = Date.now();
      for (const session of this.sqliteManager.findUserLoginSessions(user.id)) {
        if (this.isSessionExpired(session.last_access_at ?? session.created_at, currentTime)) {
          this.sqliteManager.deleteLoginSession(session.id);
        }
      }
      const sessionId = randomUUID();
      this.sqliteManager.createLoginSession(sessionId, user.id);
      const headers = {
        [CONTENT_TYPE_HEADER]: this.authConfig.jsonContentType,
        [SESSION_COOKIE_HEADER]: this.createSessionCookie(sessionId),
      };
      return this.createResponse(this.authConfig.successStatusCode, { userId: user.id, username: user.username }, headers);
    } catch {
      return this.createResponse(this.authConfig.serverErrorStatusCode, { error: this.authConfig.loginFailedError });
    }
  }

  /** 鍒涘缓鎴栧鐢?Token 鐧诲綍绠＄悊鐣岄潰锛屽苟灏嗘寚瀹氱敤鎴峰悕鎻愬崌涓鸿秴绾х鐞嗗憳銆?*/
  public async handleManagerLoginRequest(request: IncomingMessage): Promise<HTTPResponse> {
    let requestBody: LoginRequestBody;
    try {
      requestBody = await this.readRequestBody(request);
    } catch (error) {
      return this.createResponse(this.authConfig.invalidRequestStatusCode, {
        error: error instanceof Error ? error.message : this.authConfig.invalidRequestBodyError,
      });
    }
    if (typeof requestBody.username !== 'string' || requestBody.username.trim().length === 0) {
      return this.createResponse(this.authConfig.invalidRequestStatusCode, { error: this.authConfig.invalidUsernameError });
    }

    const username = requestBody.username.trim();
    try {
      let sessionId = this.getSessionId(request);
      let session = sessionId === undefined ? undefined : this.sqliteManager.findLoginSession(sessionId);
      if (session !== undefined && sessionId !== undefined && this.isSessionExpired(session.last_access_at ?? session.created_at)) {
        this.sqliteManager.deleteLoginSession(sessionId);
        session = undefined;
      }
      const user = this.sqliteManager.findUser(username) ??
        this.sqliteManager.createUserWithRole(username, UserRole.SuperAdministrator);
      this.sqliteManager.promoteUser(user.id);
      let headers: Record<string, string> = { [CONTENT_TYPE_HEADER]: this.authConfig.jsonContentType };
      if (session !== undefined && sessionId !== undefined) {
        this.sqliteManager.reassignLoginSession(sessionId, user.id);
        this.sqliteManager.updateLoginSessionAccess(sessionId);
      } else {
        sessionId = randomUUID();
        this.sqliteManager.createLoginSession(sessionId, user.id);
        headers = {
          ...headers,
          [SESSION_COOKIE_HEADER]: this.createSessionCookie(sessionId),
        };
      }
      return this.createResponse(this.authConfig.successStatusCode, { userId: user.id, username, role: UserRole.SuperAdministrator }, headers);
    } catch {
      return this.createResponse(this.authConfig.serverErrorStatusCode, { error: this.authConfig.loginFailedError });
    }
  }

  /** 楠岃瘉璇锋眰鏄惁鐢辫秴绾х鐞嗗憳韬唤鐨勬湁鏁?Token 鍙戣捣銆?*/
  public authorizeAdminRequest(request: IncomingMessage): HTTPResponse | undefined {
    const expiredResponse = this.filterRequest(request);
    if (expiredResponse !== undefined) return expiredResponse;
    const sessionId = this.getSessionId(request);
    const session = sessionId === undefined ? undefined : this.sqliteManager.findLoginSession(sessionId);
    if (session?.role !== UserRole.SuperAdministrator) {
      return this.createResponse(this.authConfig.forbiddenStatusCode, { error: this.authConfig.permissionDeniedError });
    }
    return undefined;
  }

  /** 鑾峰彇褰撳墠 Token 瀵瑰簲鐨勭敤鎴疯祫鏂欍€?*/
  public handleGetProfileRequest(request: IncomingMessage): HTTPResponse {
    const sessionId = this.getSessionId(request);
    const expiredResponse = this.filterRequest(request);
    if (expiredResponse !== undefined) return expiredResponse;
    if (sessionId === undefined) return this.createResponse(this.authConfig.expiredStatusCode, { error: this.authConfig.expiredError });
    const session = this.sqliteManager.findLoginSession(sessionId);
    const user = session === undefined ? undefined : this.sqliteManager.findUserById(session.user_id);
    return user === undefined
      ? this.createResponse(this.authConfig.expiredStatusCode, { error: this.authConfig.expiredError })
      : this.createResponse(this.authConfig.successStatusCode, { user });
  }

  /** 瓒呯骇绠＄悊鍛樻寜鐢ㄦ埛缂栧彿鏌ョ湅鍏朵粬鐢ㄦ埛璧勬枡銆?*/
  public handleGetUserProfileRequest(request: IncomingMessage, userId: number): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    const user = this.sqliteManager.findUserById(userId);
    return user === undefined
      ? this.createResponse(this.authConfig.notFoundStatusCode, { error: this.authConfig.userNotFoundError })
      : this.createResponse(this.authConfig.successStatusCode, { user });
  }

  /** 淇敼褰撳墠鐢ㄦ埛鐨勬樀绉般€佹€у埆鍜屼釜鎬х鍚嶃€?*/
  public async handleUpdateProfileRequest(request: IncomingMessage): Promise<HTTPResponse> {
    const sessionId = this.getSessionId(request);
    const expiredResponse = this.filterRequest(request);
    if (expiredResponse !== undefined) return expiredResponse;
    if (sessionId === undefined) return this.createResponse(this.authConfig.expiredStatusCode, { error: this.authConfig.expiredError });
    const session = this.sqliteManager.findLoginSession(sessionId);
    if (session === undefined) return this.createResponse(this.authConfig.expiredStatusCode, { error: this.authConfig.expiredError });
    try {
      const body = await this.readRequestBody(request);
      if (typeof body.nickname !== 'string' || typeof body.gender !== 'string' ||
        typeof body.bio !== 'string' || !this.authConfig.allowedGenders.includes(body.gender)) {
        return this.createResponse(this.authConfig.invalidRequestStatusCode, { error: this.authConfig.invalidProfileError });
      }
      this.sqliteManager.updateUserProfile(session.user_id, body.nickname, body.gender, body.bio);
      return this.handleGetProfileRequest(request);
    } catch {
      return this.createResponse(this.authConfig.invalidRequestStatusCode, { error: this.authConfig.invalidProfileError });
    }
  }

  /** 涓婁紶骞舵洿鏂板綋鍓嶇敤鎴峰ご鍍忥紝闅忓悗鍒犻櫎鏃уご鍍忔枃浠躲€?*/
  public async handleAvatarUploadRequest(request: IncomingMessage): Promise<HTTPResponse> {
    const sessionId = this.getSessionId(request);
    const expiredResponse = this.filterRequest(request);
    if (expiredResponse !== undefined) return expiredResponse;
    if (sessionId === undefined) return this.createResponse(this.authConfig.expiredStatusCode, { error: this.authConfig.expiredError });
    const session = this.sqliteManager.findLoginSession(sessionId);
    const user = session === undefined ? undefined : this.sqliteManager.findUserById(session.user_id);
    if (user === undefined) return this.createResponse(this.authConfig.expiredStatusCode, { error: this.authConfig.expiredError });
    try {
      const uploadedAvatar = await this.uploadManager.saveAvatar(request, user.username);
      this.sqliteManager.updateUserAvatar(user.id, uploadedAvatar.relativePath);
      if (user.avatar_path !== null) await this.uploadManager.deleteAvatar(user.avatar_path);
      return this.handleGetProfileRequest(request);
    } catch {
      return this.createResponse(this.authConfig.invalidRequestStatusCode, { error: this.authConfig.uploadFailedError });
    }
  }

  /** 杩斿洖鍏ㄩ儴鐢ㄦ埛锛涗粎闄愯秴绾х鐞嗗憳 Token 璋冪敤銆?*/
  public handleListUsersRequest(request: IncomingMessage): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    return this.createResponse(this.authConfig.successStatusCode, { users: this.sqliteManager.listUsers() });
  }

  /** 鍒犻櫎鎸囧畾鐢ㄦ埛鍙婂叾鎵€鏈?Token锛涗粎闄愯秴绾х鐞嗗憳 Token 璋冪敤銆?*/
  public handleDeleteUserRequest(request: IncomingMessage, userId: number): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    this.sqliteManager.deleteUser(userId);
    return this.createResponse(this.authConfig.successStatusCode, { success: true });
  }

  /** 娓呴櫎鎸囧畾鐢ㄦ埛鐨勬墍鏈?Token锛涗粎闄愯秴绾х鐞嗗憳 Token 璋冪敤銆?*/
  public handleClearUserTokensRequest(request: IncomingMessage, userId: number): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    this.sqliteManager.clearUserSessions(userId);
    return this.createResponse(this.authConfig.successStatusCode, { success: true });
  }

  /** 涓虹鐞嗗憳鎿嶄綔鏋勯€?JSON 鎴愬姛鍝嶅簲銆?*/
  public createAdminOperationResponse(payload: object): HTTPResponse {
    return this.createResponse(this.authConfig.successStatusCode, payload);
  }

  /** 涓虹鐞嗗憳鎿嶄綔鏋勯€犲け璐ュ搷搴斻€?*/
  public createAdminOperationErrorResponse(): HTTPResponse {
    return this.createResponse(this.authConfig.serverErrorStatusCode, { error: this.authConfig.adminOperationError });
  }

  /** 浣跨敤璇锋眰涓殑 HttpOnly Cookie 楠岃瘉鐧诲綍鐘舵€併€?*/
  public handleVerifyRequest(request: IncomingMessage): HTTPResponse {
    const expiredResponse = this.filterRequest(request);
    if (expiredResponse !== undefined) {
      return expiredResponse;
    }
    const sessionId = this.getSessionId(request);
    const session = sessionId === undefined
      ? undefined
      : this.sqliteManager.findLoginSession(sessionId);
    const validationResult: LoginValidationResult = session === undefined
      ? { valid: false }
      : { valid: true, userId: session.user_id, username: session.username, role: session.role, nickname: session.nickname, gender: session.gender, bio: session.bio, avatarPath: session.avatar_path };
    return this.createResponse(this.authConfig.successStatusCode, validationResult);
  }

  /** 鍒犻櫎璇锋眰涓殑鐧诲綍涓存椂 ID锛屽苟娓呴櫎娴忚鍣?Cookie銆?*/
  public handleLogoutRequest(request: IncomingMessage): HTTPResponse {
    const sessionId = this.getSessionId(request);
    if (sessionId !== undefined) {
      this.sqliteManager.deleteLoginSession(sessionId);
    }
    const headers = {
      [CONTENT_TYPE_HEADER]: this.authConfig.jsonContentType,
      [SESSION_COOKIE_HEADER]: `${this.authConfig.tokenCookieName}=; ${this.authConfig.cookieAttributes}; Max-Age=0`,
    };
    return this.createResponse(this.authConfig.successStatusCode, { success: true }, headers);
  }

  private async readRequestBody(request: IncomingMessage): Promise<LoginRequestBody> {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.length;
      if (totalBytes > this.authConfig.maxLoginRequestBytes) {
        throw new Error(this.authConfig.requestTooLargeError);
      }
      chunks.push(buffer);
    }

    const body = Buffer.concat(chunks).toString('utf8');
    try {
      return JSON.parse(body) as LoginRequestBody;
    } catch {
      throw new Error(this.authConfig.invalidJsonError);
    }
  }

  private getSessionId(request: IncomingMessage): string | undefined {
    const cookieHeader = request.headers.cookie;
    const cookiePrefix = `${this.authConfig.tokenCookieName}=`;
    const sessionCookie = (cookieHeader || '').split(';').map((cookie) => cookie.trim())
      .find((cookie) => cookie.startsWith(cookiePrefix));
    if (sessionCookie !== undefined) {
      try {
        return decodeURIComponent(sessionCookie.slice(cookiePrefix.length));
      } catch {
        return undefined;
      }
    }
    const authorizationHeader = request.headers[AUTHORIZATION_HEADER];
    if (authorizationHeader?.startsWith(BEARER_TOKEN_PREFIX)) {
      return authorizationHeader.slice(BEARER_TOKEN_PREFIX.length).trim() || undefined;
    }
    return undefined;
  }

  /** 妫€鏌ヨ姹傛惡甯︾殑 Token锛岃褰曡闂椂闂村苟鎶ュ憡杩囨湡鐘舵€併€?*/
  public filterRequest(request: IncomingMessage): HTTPResponse | undefined {
    const sessionId = this.getSessionId(request);
    if (sessionId === undefined) return undefined;
    const session = this.sqliteManager.findLoginSession(sessionId);
    if (session === undefined || this.isSessionExpired(session.last_access_at ?? session.created_at)) {
      this.sqliteManager.deleteLoginSession(sessionId);
      return this.createResponse(this.authConfig.expiredStatusCode, { error: this.authConfig.expiredError });
    }
    this.sqliteManager.updateLoginSessionAccess(sessionId);
    return undefined;
  }

  /** 鏍规嵁 Token 鏍￠獙骞惰繑鍥炲搴旂敤鎴疯韩浠斤紝鍚屾椂鍒锋柊璇?Token 鐨勮闂椂闂淬€?*/
  public verifyUserIdentity(token: string): UserRole | undefined {
    const session = this.sqliteManager.findLoginSession(token);
    if (session === undefined || this.isSessionExpired(session.last_access_at ?? session.created_at)) {
      this.sqliteManager.deleteLoginSession(token);
      return undefined;
    }
    this.sqliteManager.updateLoginSessionAccess(token);
    return session.role;
  }

  private isSessionExpired(lastAccessValue: string | null, currentTime: number = Date.now()): boolean {
    const lastAccessTime = lastAccessValue === null
      ? Number.NaN
      : new Date(`${lastAccessValue.replace(' ', 'T')}Z`).getTime();
    if (!Number.isFinite(lastAccessTime)) return false;
    return currentTime - lastAccessTime > this.authConfig.tokenExpirationSeconds * 1000;
  }

  private createSessionCookie(sessionId: string): string {
    return `${this.authConfig.tokenCookieName}=${encodeURIComponent(sessionId)}; ${this.authConfig.cookieAttributes}`;
  }

  private createResponse(
    statusCode: number,
    payload: object,
    headers: Record<string, string> = { [CONTENT_TYPE_HEADER]: this.authConfig.jsonContentType },
  ): HTTPResponse {
    return {
      statusCode,
      headers,
      body: JSON.stringify(payload),
    };
  }
}

export { LoginManager };
export type { AuthConfig, HTTPResponse, LoginValidationResult };
