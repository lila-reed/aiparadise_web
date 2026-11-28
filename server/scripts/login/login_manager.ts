import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { SqliteManager, UserRole } from '../sqlite/sqlite_manager.js';
import type { UploadManager } from '../utility/upload_manager.js';

/** 登录请求 JSON 的数据结构。 */
interface LoginRequestBody {
  username?: unknown;
  nickname?: unknown;
  gender?: unknown;
  bio?: unknown;
}

/** 登录器返回给 HTTP 服务器的响应数据。 */
interface HTTPResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/** 用于登录 Cookie 的验证结果。 */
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

/** 由 HTTP 服务器传入的登录配置。 */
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

/** 处理登录 HTTP 请求并通过注入的数据库访问登录数据。 */
class LoginManager {
  private readonly sqliteManager: SqliteManager;
  private readonly authConfig: AuthConfig;
  private readonly uploadManager: UploadManager;

  /** 接收由服务器创建的 SQLite 访问实例。 */
  public constructor(sqliteManager: SqliteManager, authConfig: AuthConfig, uploadManager: UploadManager) {
    this.sqliteManager = sqliteManager;
    this.authConfig = authConfig;
    this.uploadManager = uploadManager;
  }

  /** 确保数据库中存在登录会话信息表。 */
  public initialize(): void {
    this.sqliteManager.initializeLoginSessions();
  }

  /** 解析登录请求，查找或创建用户，并返回临时 ID。 */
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

  /** 创建或复用 Token 登录管理界面，并将指定用户名提升为超级管理员。 */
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

  /** 验证请求是否由超级管理员身份的有效 Token 发起。 */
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

  /** 获取当前 Token 对应的用户资料。 */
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

  /** 超级管理员按用户编号查看其他用户资料。 */
  public handleGetUserProfileRequest(request: IncomingMessage, userId: number): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    const user = this.sqliteManager.findUserById(userId);
    return user === undefined
      ? this.createResponse(this.authConfig.notFoundStatusCode, { error: this.authConfig.userNotFoundError })
      : this.createResponse(this.authConfig.successStatusCode, { user });
  }

  /** 修改当前用户的昵称、性别和个性签名。 */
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

  /** 上传并更新当前用户头像，随后删除旧头像文件。 */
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

  /** 返回全部用户；仅限超级管理员 Token 调用。 */
  public handleListUsersRequest(request: IncomingMessage): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    return this.createResponse(this.authConfig.successStatusCode, { users: this.sqliteManager.listUsers() });
  }

  /** 删除指定用户及其所有 Token；仅限超级管理员 Token 调用。 */
  public handleDeleteUserRequest(request: IncomingMessage, userId: number): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    this.sqliteManager.deleteUser(userId);
    return this.createResponse(this.authConfig.successStatusCode, { success: true });
  }

  /** 清除指定用户的所有 Token；仅限超级管理员 Token 调用。 */
  public handleClearUserTokensRequest(request: IncomingMessage, userId: number): HTTPResponse {
    const deniedResponse = this.authorizeAdminRequest(request);
    if (deniedResponse !== undefined) return deniedResponse;
    this.sqliteManager.clearUserSessions(userId);
    return this.createResponse(this.authConfig.successStatusCode, { success: true });
  }

  /** 为管理员操作构造 JSON 成功响应。 */
  public createAdminOperationResponse(payload: object): HTTPResponse {
    return this.createResponse(this.authConfig.successStatusCode, payload);
  }

  /** 为管理员操作构造失败响应。 */
  public createAdminOperationErrorResponse(): HTTPResponse {
    return this.createResponse(this.authConfig.serverErrorStatusCode, { error: this.authConfig.adminOperationError });
  }

  /** 使用请求中的 HttpOnly Cookie 验证登录状态。 */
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

  /** 删除请求中的登录临时 ID，并清除浏览器 Cookie。 */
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

  /** 检查请求携带的 Token，记录访问时间并报告过期状态。 */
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

  /** 根据 Token 校验并返回对应用户身份，同时刷新该 Token 的访问时间。 */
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
