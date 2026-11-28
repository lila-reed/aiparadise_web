import { createRequire } from 'node:module';

/** SQLite 预编译语句需要的最小操作集合。 */
interface SqliteStatement {
  get(...parameters: Array<string | number>): unknown;
  all(...parameters: Array<string | number>): unknown[];
  run(...parameters: Array<string | number>): unknown;
}

/** SQLite 连接需要的最小操作集合。 */
interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

/** SQLite 数据库驱动的构造器签名。 */
interface SqliteDatabaseConstructor {
  new (filePath: string): SqliteDatabase;
}

/** 项目支持的用户身份。 */
enum UserRole {
  SuperAdministrator = 'super_administrator',
  OrdinaryUser = 'ordinary_user',
  AIAgent = 'ai_agent',
  Bot = 'bot',
  Other = 'other',
}

/** 数据库中的用户记录。 */
interface UserRow {
  id: number;
  username: string;
  role: UserRole;
  nickname: string;
  gender: string;
  bio: string;
  avatar_path: string | null;
}

/** 数据库中的登录临时 ID 记录。 */
interface LoginSessionRow {
  id: string;
  user_id: number;
  username: string;
  role: UserRole;
  nickname: string;
  gender: string;
  bio: string;
  avatar_path: string | null;
  created_at: string;
  last_access_at: string | null;
}

/** 用户会话及其最后访问时间。 */
interface UserSessionActivity {
  id: string;
  last_access_at: string | null;
  created_at: string;
}

const REQUIRE = createRequire(import.meta.url);
const SQLITE_DATABASE_CONSTRUCTOR = REQUIRE('better-sqlite3') as SqliteDatabaseConstructor;
const ENABLE_FOREIGN_KEYS_SQL = 'PRAGMA foreign_keys = ON';
const CREATE_USERS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT '${UserRole.OrdinaryUser}',
    nickname TEXT NOT NULL,
    gender TEXT NOT NULL DEFAULT '女',
    bio TEXT NOT NULL DEFAULT '',
    avatar_path TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`;
const CHECK_USER_COLUMNS_SQL = 'PRAGMA table_info(users)';
const ADD_USER_ROLE_COLUMN_SQL = `ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT '${UserRole.OrdinaryUser}'`;
const ADD_USER_NICKNAME_COLUMN_SQL = "ALTER TABLE users ADD COLUMN nickname TEXT NOT NULL DEFAULT ''";
const ADD_USER_GENDER_COLUMN_SQL = "ALTER TABLE users ADD COLUMN gender TEXT NOT NULL DEFAULT '女'";
const ADD_USER_BIO_COLUMN_SQL = "ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''";
const ADD_USER_AVATAR_COLUMN_SQL = 'ALTER TABLE users ADD COLUMN avatar_path TEXT';
const BACKFILL_USER_NICKNAME_SQL = "UPDATE users SET nickname = username WHERE nickname = ''";
const CREATE_LOGIN_SESSIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS login_sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_access_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )
`;
const ADD_SESSION_LAST_ACCESS_COLUMN_SQL = 'ALTER TABLE login_sessions ADD COLUMN last_access_at TEXT';
const BACKFILL_SESSION_LAST_ACCESS_SQL = 'UPDATE login_sessions SET last_access_at = CURRENT_TIMESTAMP WHERE last_access_at IS NULL';
const CHECK_SESSION_COLUMN_SQL = 'PRAGMA table_info(login_sessions)';
const USER_FIELDS = 'id, username, role, nickname, gender, bio, avatar_path';
const FIND_USER_SQL = `SELECT ${USER_FIELDS} FROM users WHERE username = ?`;
const FIND_USER_BY_ID_SQL = `SELECT ${USER_FIELDS} FROM users WHERE id = ?`;
const LIST_USERS_SQL = `SELECT ${USER_FIELDS} FROM users ORDER BY id`;
const CREATE_USER_SQL = "INSERT INTO users (username, role, nickname, gender, bio) VALUES (?, ?, ?, '女', '')";
const PROMOTE_USER_SQL = 'UPDATE users SET role = ? WHERE id = ?';
const UPDATE_PROFILE_SQL = 'UPDATE users SET nickname = ?, gender = ?, bio = ? WHERE id = ?';
const UPDATE_AVATAR_SQL = 'UPDATE users SET avatar_path = ? WHERE id = ?';
const DELETE_USER_SESSIONS_SQL = 'DELETE FROM login_sessions WHERE user_id = ?';
const DELETE_USER_SQL = 'DELETE FROM users WHERE id = ?';
const DELETE_ALL_SESSIONS_SQL = 'DELETE FROM login_sessions';
const REASSIGN_SESSION_SQL = 'UPDATE login_sessions SET user_id = ? WHERE id = ?';
const DROP_SESSIONS_TABLE_SQL = 'DROP TABLE IF EXISTS login_sessions';
const DROP_USERS_TABLE_SQL = 'DROP TABLE IF EXISTS users';
const CREATE_SESSION_SQL = 'INSERT INTO login_sessions (id, user_id, last_access_at) VALUES (?, ?, CURRENT_TIMESTAMP)';
const FIND_SESSION_SQL = `
  SELECT login_sessions.id, login_sessions.user_id, users.username, users.role,
    users.nickname, users.gender, users.bio, users.avatar_path,
    login_sessions.created_at, login_sessions.last_access_at
  FROM login_sessions
  INNER JOIN users ON users.id = login_sessions.user_id
  WHERE login_sessions.id = ?
`;
const FIND_USER_SESSIONS_SQL = 'SELECT id, last_access_at, created_at FROM login_sessions WHERE user_id = ?';
const DELETE_SESSION_SQL = 'DELETE FROM login_sessions WHERE id = ?';
const UPDATE_SESSION_ACCESS_SQL = 'UPDATE login_sessions SET last_access_at = CURRENT_TIMESTAMP WHERE id = ?';

/** 提供登录功能所需的 SQLite 用户和临时登录 ID 访问接口。 */
class SqliteManager {
  private readonly database: SqliteDatabase;

  /** 根据数据库文件路径打开 SQLite 数据库。 */
  public constructor(filePath: string) {
    this.database = new SQLITE_DATABASE_CONSTRUCTOR(filePath);
    this.database.exec(ENABLE_FOREIGN_KEYS_SQL);
  }

  /** 创建项目所需的基础用户表。 */
  public initialize(): void {
    this.database.exec(CREATE_USERS_TABLE_SQL);
    const columns = this.database.prepare(CHECK_USER_COLUMNS_SQL).all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'role')) {
      this.database.exec(ADD_USER_ROLE_COLUMN_SQL);
    }
    if (!columns.some((column) => column.name === 'nickname')) {
      this.database.exec(ADD_USER_NICKNAME_COLUMN_SQL);
      this.database.exec(BACKFILL_USER_NICKNAME_SQL);
    }
    if (!columns.some((column) => column.name === 'gender')) this.database.exec(ADD_USER_GENDER_COLUMN_SQL);
    if (!columns.some((column) => column.name === 'bio')) this.database.exec(ADD_USER_BIO_COLUMN_SQL);
    if (!columns.some((column) => column.name === 'avatar_path')) this.database.exec(ADD_USER_AVATAR_COLUMN_SQL);
  }

  /** 确保登录临时 ID 信息表存在。 */
  public initializeLoginSessions(): void {
    this.database.exec(CREATE_LOGIN_SESSIONS_TABLE_SQL);
    const columns = this.database.prepare(CHECK_SESSION_COLUMN_SQL).all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'last_access_at')) {
      this.database.exec(ADD_SESSION_LAST_ACCESS_COLUMN_SQL);
    }
    this.database.exec(BACKFILL_SESSION_LAST_ACCESS_SQL);
  }

  /** 按登录用户名查找用户；用户不存在时返回 undefined。 */
  public findUser(username: string): UserRow | undefined {
    return this.database.prepare(FIND_USER_SQL).get(username) as UserRow | undefined;
  }

  /** 按用户编号读取用户资料。 */
  public findUserById(userId: number): UserRow | undefined {
    return this.database.prepare(FIND_USER_BY_ID_SQL).get(userId) as UserRow | undefined;
  }

  /** 更新用户可编辑的个人资料。 */
  public updateUserProfile(userId: number, nickname: string, gender: string, bio: string): void {
    this.database.prepare(UPDATE_PROFILE_SQL).run(nickname, gender, bio, userId);
  }

  /** 更新用户头像相对路径。 */
  public updateUserAvatar(userId: number, avatarPath: string): void {
    this.database.prepare(UPDATE_AVATAR_SQL).run(avatarPath, userId);
  }

  /** 创建用户并返回新用户的记录。 */
  public createUser(username: string): UserRow {
    this.database.prepare(CREATE_USER_SQL).run(username, UserRole.OrdinaryUser, username);
    const user = this.findUser(username);
    if (user === undefined) {
      throw new Error('Created user could not be loaded from the database');
    }
    return user;
  }

  /** 创建指定身份的用户并返回记录。 */
  public createUserWithRole(username: string, role: UserRole): UserRow {
    this.database.prepare(CREATE_USER_SQL).run(username, role, username);
    const user = this.findUser(username);
    if (user === undefined) throw new Error('Created user could not be loaded from the database');
    return user;
  }

  /** 列出所有用户及其身份。 */
  public listUsers(): UserRow[] {
    return this.database.prepare(LIST_USERS_SQL).all() as UserRow[];
  }

  /** 将用户提升为超级管理员。 */
  public promoteUser(userId: number): void {
    this.database.prepare(PROMOTE_USER_SQL).run(UserRole.SuperAdministrator, userId);
  }

  /** 删除用户及其全部会话。 */
  public deleteUser(userId: number): void {
    this.database.prepare(DELETE_USER_SESSIONS_SQL).run(userId);
    this.database.prepare(DELETE_USER_SQL).run(userId);
  }

  /** 清除指定用户的全部会话。 */
  public clearUserSessions(userId: number): void {
    this.database.prepare(DELETE_USER_SESSIONS_SQL).run(userId);
  }

  /** 将现有 Token 转移给指定用户。 */
  public reassignLoginSession(sessionId: string, userId: number): void {
    this.database.prepare(REASSIGN_SESSION_SQL).run(userId, sessionId);
  }

  /** 清空并重新创建登录和用户数据表。 */
  public resetDatabase(): void {
    this.database.exec(DROP_SESSIONS_TABLE_SQL);
    this.database.exec(DROP_USERS_TABLE_SQL);
    this.initialize();
    this.initializeLoginSessions();
  }

  /** 保存用户对应的临时登录 ID。 */
  public createLoginSession(sessionId: string, userId: number): void {
    this.database.prepare(CREATE_SESSION_SQL).run(sessionId, userId);
  }

  /** 按临时登录 ID 查询其登录记录。 */
  public findLoginSession(sessionId: string): LoginSessionRow | undefined {
    return this.database.prepare(FIND_SESSION_SQL).get(sessionId) as LoginSessionRow | undefined;
  }

  /** 查询指定用户的全部登录令牌及其访问时间。 */
  public findUserLoginSessions(userId: number): UserSessionActivity[] {
    return this.database.prepare(FIND_USER_SESSIONS_SQL).all(userId) as UserSessionActivity[];
  }

  /** 删除指定的登录临时 ID。 */
  public deleteLoginSession(sessionId: string): void {
    this.database.prepare(DELETE_SESSION_SQL).run(sessionId);
  }

  /** 更新指定登录临时 ID 的最后访问时间。 */
  public updateLoginSessionAccess(sessionId: string): void {
    this.database.prepare(UPDATE_SESSION_ACCESS_SQL).run(sessionId);
  }

  /** 关闭数据库连接。 */
  public close(): void {
    this.database.close();
  }
}

let sqliteManager: SqliteManager | undefined;

/** 使用给定数据库路径创建并初始化唯一 SQLite 管理器。 */
function initializeSqliteManager(filePath: string): void {
  if (sqliteManager !== undefined) throw new Error('SqliteManager has already been initialized');
  const manager = new SqliteManager(filePath);
  manager.initialize();
  sqliteManager = manager;
}

/** 获取已初始化的唯一 SQLite 管理器。 */
function getSqliteManager(): SqliteManager {
  if (sqliteManager === undefined) throw new Error('SqliteManager has not been initialized');
  return sqliteManager;
}

export { SqliteManager, UserRole, initializeSqliteManager, getSqliteManager };
