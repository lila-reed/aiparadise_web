import { createRequire } from 'node:module';
import { EUserRole, UserRow, LoginSessionRow } from './user.data.js'
import { AGENT_EVENT, AGENT_RUN_STATUS } from '../../resources/scripts/common/agent_lab_protocol.js';
import { getLogManager } from '../utility/log_manager.js';
import { notifySessionRevoked, notifyUserDeleted } from '../utility/account_lifecycle.js';
import { LLMChatStore } from './llm_chat_store.js';

/** SQLite 写入语句的结果。 */
interface SqliteWriteResult {
  /** 本次语句直接影响的记录数。 */
  changes: number;
}

/** SQLite 预编译语句需要的最小操作集合。 */
interface SqliteStatement {
  get(...parameters: Array<string | number | null>): unknown;
  all(...parameters: Array<string | number>): unknown[];
  run(...parameters: Array<string | number | null>): SqliteWriteResult;
}

/** SQLite 连接需要的最小操作集合。 */
export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

/** SQLite 数据库驱动的构造器签名。 */
interface SqliteDatabaseConstructor {
  new (filePath: string): SqliteDatabase;
}

/** 用户会话及其最后访问时间。 */
interface UserSessionActivity {
  id: string;
  last_access_at: string | null;
  created_at: string;
}

/** 创建用户时可从 AI 配置继承的资料。 */
interface NewUserProfile {
  /** 用户列表显示的昵称。 */
  nickname: string;
  /** 用户资料使用的性别值。 */
  gender?: string;
  /** 头像的公开 URL 路径。 */
  avatarPath: string;
  /** AI 账户的模型及角色资料关联。 */
  aiBaseId?: string;
}

/** 由发起人持有的 Agent 任务状态。 */
interface AgentRunRow {
  id: string;
  owner_id: number;
  ai_user_id: number;
  /** 任务创建时所选 AI 用户的登录名。 */
  ai_username: string | null;
  ai_name: string;
  game: string;
  model: string;
  status: AgentRunStatus;
  result: string | null;
  source_hash: string | null;
  /** 任务结束时剩余的工作毫秒数，旧任务和不限时任务为空。 */
  remaining_ms: number | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** 数据库任务状态来自实验台协议。 */
type AgentRunStatus = (typeof AGENT_RUN_STATUS)[keyof typeof AGENT_RUN_STATUS];
/** 可以写入任务结束记录的状态。 */
type AgentRunTerminalStatus = Exclude<AgentRunStatus, typeof AGENT_RUN_STATUS.queued | typeof AGENT_RUN_STATUS.running>;

/** 一个可增量读取的任务事件。 */
interface AgentEventRow {
  id: number;
  type: string;
  data: string;
  created_at: string;
}

/** 一场归档比赛在历史列表中使用的任务统计。 */
interface AgentMatchRow {
  /** 比赛归档编号。 */
  id: string;
  /** 登记比赛的时间。 */
  createdAt: string;
  /** 席位总数。 */
  playerCount: number;
  /** 正在运行或等待运行的席位数。 */
  activeCount: number;
  /** 形成有效提交的席位数。 */
  completedCount: number;
  /** 未完成或中断的席位数。 */
  failedCount: number;
}

const REQUIRE = createRequire(import.meta.url);
const SQLITE_DATABASE_CONSTRUCTOR = REQUIRE('better-sqlite3') as SqliteDatabaseConstructor;
const LOG_SOURCE_FILE = 'sqlite_manager.ts';
const DEFAULT_USER_GENDER = '女';
const ENABLE_FOREIGN_KEYS_SQL = 'PRAGMA foreign_keys = ON';
const CREATE_USERS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    role TEXT NOT NULL DEFAULT '${EUserRole.OrdinaryUser}',
    nickname TEXT NOT NULL,
    gender TEXT NOT NULL DEFAULT '女',
    bio TEXT NOT NULL DEFAULT '',
    avatar_path TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`;
const CHECK_USER_COLUMNS_SQL = 'PRAGMA table_info(users)';
const ADD_USER_ROLE_COLUMN_SQL = `ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT '${EUserRole.OrdinaryUser}'`;
const ADD_USER_PASSWORD_HASH_COLUMN_SQL = 'ALTER TABLE users ADD COLUMN password_hash TEXT';
const ADD_USER_NICKNAME_COLUMN_SQL = "ALTER TABLE users ADD COLUMN nickname TEXT NOT NULL DEFAULT ''";
const ADD_USER_GENDER_COLUMN_SQL = "ALTER TABLE users ADD COLUMN gender TEXT NOT NULL DEFAULT '女'";
const ADD_USER_BIO_COLUMN_SQL = "ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT ''";
const ADD_USER_AVATAR_COLUMN_SQL = 'ALTER TABLE users ADD COLUMN avatar_path TEXT';
const ADD_AI_BASE_COLUMN_SQL = 'ALTER TABLE users ADD COLUMN ai_base_id TEXT';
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
const USER_FIELDS = 'id, username, role, nickname, gender, bio, avatar_path, ai_base_id';
const FIND_USER_SQL = `SELECT ${USER_FIELDS} FROM users WHERE username = ?`;
const FIND_USER_BY_ID_SQL = `SELECT ${USER_FIELDS} FROM users WHERE id = ?`;
const LIST_USERS_SQL = `SELECT ${USER_FIELDS} FROM users ORDER BY id`;
const CREATE_USER_SQL = `
  INSERT INTO users (username, role, nickname, gender, bio, avatar_path, ai_base_id) VALUES (?, ?, ?, ?, '', ?, ?)
  RETURNING ${USER_FIELDS}
`;
const FIND_USER_PASSWORD_HASH_SQL = 'SELECT password_hash FROM users WHERE id = ?';
const CREATE_USER_WITH_PASSWORD_SQL = `
  INSERT INTO users (username, password_hash, role, nickname, gender, bio, avatar_path, ai_base_id)
  VALUES (?, ?, ?, ?, ?, '', NULL, NULL)
  ON CONFLICT(username) DO NOTHING
  RETURNING ${USER_FIELDS}
`;
const INITIALIZE_USER_PASSWORD_SQL = "UPDATE users SET password_hash = ? WHERE id = ? AND (password_hash IS NULL OR password_hash = '')";
const UPDATE_USER_PASSWORD_SQL = 'UPDATE users SET password_hash = ? WHERE id = ?';
const UPDATE_USER_ROLE_SQL = 'UPDATE users SET role = ? WHERE id = ?';
const DELETE_OTHER_USER_SESSIONS_SQL = 'DELETE FROM login_sessions WHERE user_id = ? AND id <> ?';
const UPDATE_PROFILE_SQL = 'UPDATE users SET nickname = ?, gender = ?, bio = ? WHERE id = ?';
const UPDATE_AVATAR_SQL = 'UPDATE users SET avatar_path = ? WHERE id = ?';
const DELETE_USER_SESSIONS_SQL = 'DELETE FROM login_sessions WHERE user_id = ?';
const DELETE_USER_SQL = 'DELETE FROM users WHERE id = ?';
const DELETE_ALL_SESSIONS_SQL = 'DELETE FROM login_sessions';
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
const DELETE_OLDER_ROOM_SESSION_SQL = `
  DELETE FROM login_sessions
  WHERE rowid = (
    SELECT rowid FROM login_sessions WHERE user_id = ? AND id IN (?, ?)
    ORDER BY rowid DESC LIMIT 1 OFFSET 1
  )
  RETURNING id
`;
const UPDATE_SESSION_ACCESS_SQL = 'UPDATE login_sessions SET last_access_at = CURRENT_TIMESTAMP WHERE id = ?';
const AGENT_INPUT_COLUMN = 'input_json';
const AGENT_MATCH_COLUMN = 'match_id';
const AGENT_REMAINING_TIME_COLUMN = 'remaining_ms';
const CREATE_AGENT_TABLES_SQL = `
  CREATE TABLE IF NOT EXISTS agent_runs (
    id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ai_user_id INTEGER NOT NULL, ai_username TEXT, ai_name TEXT NOT NULL, game TEXT NOT NULL, model TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '${AGENT_RUN_STATUS.queued}', result TEXT, source_hash TEXT, error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ${AGENT_INPUT_COLUMN} TEXT, ${AGENT_MATCH_COLUMN} TEXT, ${AGENT_REMAINING_TIME_COLUMN} INTEGER
  );
  CREATE INDEX IF NOT EXISTS agent_runs_owner ON agent_runs(owner_id, created_at, id);
  CREATE TABLE IF NOT EXISTS agent_run_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
    type TEXT NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS agent_events_run ON agent_run_events(run_id, id);
`;
const CHECK_AGENT_RUN_COLUMNS_SQL = 'PRAGMA table_info(agent_runs)';
const AI_USERNAME_COLUMN = 'ai_username';
const ADD_AGENT_RUN_USERNAME_SQL = `ALTER TABLE agent_runs ADD COLUMN ${AI_USERNAME_COLUMN} TEXT`;
const ADD_AGENT_RUN_INPUT_SQL = `ALTER TABLE agent_runs ADD COLUMN ${AGENT_INPUT_COLUMN} TEXT`;
const ADD_AGENT_RUN_MATCH_SQL = `ALTER TABLE agent_runs ADD COLUMN ${AGENT_MATCH_COLUMN} TEXT`;
const ADD_AGENT_REMAINING_TIME_SQL = `ALTER TABLE agent_runs ADD COLUMN ${AGENT_REMAINING_TIME_COLUMN} INTEGER`;
const INSERT_AGENT_RUN_SQL = `INSERT INTO agent_runs (id, owner_id, ai_user_id, ai_name, game, model, ai_username, ${AGENT_INPUT_COLUMN}, ${AGENT_MATCH_COLUMN}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const AGENT_RUN_COLUMNS_SQL = `id, owner_id, ai_user_id, ai_username, ai_name, game, model, status, result, source_hash, error, created_at, updated_at, ${AGENT_REMAINING_TIME_COLUMN}`;
const FIND_AGENT_RUN_SQL = `SELECT ${AGENT_RUN_COLUMNS_SQL} FROM agent_runs WHERE id = ? AND owner_id = ? AND ${AGENT_MATCH_COLUMN} IS ?`;
const FIND_AGENT_RUN_INPUT_SQL = `SELECT ${AGENT_INPUT_COLUMN} FROM agent_runs WHERE id = ? AND owner_id = ?`;
const ACTIVE_AGENT_STATES_SQL = `'${AGENT_RUN_STATUS.queued}', '${AGENT_RUN_STATUS.running}'`;
const LIST_AGENT_RUNS_SQL = `SELECT ${AGENT_RUN_COLUMNS_SQL} FROM agent_runs WHERE owner_id = ? AND ${AGENT_MATCH_COLUMN} IS NULL ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`;
const LIST_AGENT_MATCHES_SQL = `
  SELECT ${AGENT_MATCH_COLUMN} AS id, MIN(created_at) AS createdAt, COUNT(*) AS playerCount,
    COUNT(*) FILTER (WHERE status IN (${ACTIVE_AGENT_STATES_SQL})) AS activeCount,
    COUNT(*) FILTER (WHERE status = '${AGENT_RUN_STATUS.completed}') AS completedCount,
    COUNT(*) FILTER (WHERE status IN ('${AGENT_RUN_STATUS.failed}', '${AGENT_RUN_STATUS.interrupted}')) AS failedCount
  FROM agent_runs WHERE owner_id = ? AND ${AGENT_MATCH_COLUMN} IS NOT NULL
  GROUP BY ${AGENT_MATCH_COLUMN} ORDER BY MAX(rowid) DESC LIMIT ? OFFSET ?
`;
const START_AGENT_RUN_SQL = `UPDATE agent_runs SET status = '${AGENT_RUN_STATUS.running}', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = '${AGENT_RUN_STATUS.queued}'`;
const FINISH_AGENT_RUN_SQL = `UPDATE agent_runs SET status = ?, result = ?, source_hash = ?, error = ?, ${AGENT_REMAINING_TIME_COLUMN} = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN (${ACTIVE_AGENT_STATES_SQL})`;
const SAVE_AGENT_SUBMISSION_SQL = `UPDATE agent_runs SET source_hash = ?, result = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = '${AGENT_RUN_STATUS.running}'`;
const INSERT_AGENT_EVENT_SQL = 'INSERT INTO agent_run_events (run_id, type, data) SELECT id, ?, ? FROM agent_runs WHERE id = ?';
const LIST_AGENT_EVENTS_SQL = 'SELECT id, type, data, created_at FROM agent_run_events WHERE run_id = ? AND id > ? ORDER BY id LIMIT ?';
const DROP_AGENT_TABLES_SQL = 'DROP TABLE IF EXISTS agent_run_events; DROP TABLE IF EXISTS agent_runs;';
const AGENT_INTERRUPTED_MESSAGE = '服务器重启，任务已中断';
const AGENT_RECOVERED_MESSAGE = '服务器重启，已恢复提交';
const AGENT_INTERRUPTED_EVENT = JSON.stringify({ status: AGENT_RUN_STATUS.interrupted, message: AGENT_INTERRUPTED_MESSAGE });
const AGENT_RECOVERED_EVENT = JSON.stringify({ status: AGENT_RUN_STATUS.completed, message: AGENT_RECOVERED_MESSAGE });
const INTERRUPT_AGENT_RUNS_SQL = `
  BEGIN;
  INSERT INTO agent_run_events (run_id, type, data)
    SELECT id, '${AGENT_EVENT.status}', CASE WHEN source_hash IS NULL THEN '${AGENT_INTERRUPTED_EVENT}'
      ELSE '${AGENT_RECOVERED_EVENT}' END
    FROM agent_runs WHERE status IN (${ACTIVE_AGENT_STATES_SQL});
  UPDATE agent_runs SET status = CASE WHEN source_hash IS NULL THEN '${AGENT_RUN_STATUS.interrupted}' ELSE '${AGENT_RUN_STATUS.completed}' END,
    error = CASE WHEN source_hash IS NULL THEN '${AGENT_INTERRUPTED_MESSAGE}' ELSE NULL END, updated_at = CURRENT_TIMESTAMP
    WHERE status IN (${ACTIVE_AGENT_STATES_SQL});
  COMMIT;
`;
const COUNT_LAST_CHANGES_SQL = 'SELECT changes() AS changes';

/** 提供登录功能所需的 SQLite 用户和临时登录 ID 访问接口。 */
class SqliteManager {
  private readonly database: SqliteDatabase;
  /** 使用当前连接保存用户的 LLM 对话。 */
  public readonly llmChat: LLMChatStore;

  /** 根据数据库文件路径打开 SQLite 数据库。 */
  public constructor(filePath: string) {
    this.database = new SQLITE_DATABASE_CONSTRUCTOR(filePath);
    this.database.exec(ENABLE_FOREIGN_KEYS_SQL);
    this.llmChat = new LLMChatStore(this.database);
  }

  /** 创建项目所需的基础用户表。 */
  public initialize(): void {
    this.database.exec(CREATE_USERS_TABLE_SQL);
    const columns = this.database.prepare(CHECK_USER_COLUMNS_SQL).all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'role')) {
      this.database.exec(ADD_USER_ROLE_COLUMN_SQL);
    }
    if (!columns.some((column) => column.name === 'password_hash')) this.database.exec(ADD_USER_PASSWORD_HASH_COLUMN_SQL);
    if (!columns.some((column) => column.name === 'nickname')) {
      this.database.exec(ADD_USER_NICKNAME_COLUMN_SQL);
      this.database.exec(BACKFILL_USER_NICKNAME_SQL);
    }
    if (!columns.some((column) => column.name === 'gender')) this.database.exec(ADD_USER_GENDER_COLUMN_SQL);
    if (!columns.some((column) => column.name === 'bio')) this.database.exec(ADD_USER_BIO_COLUMN_SQL);
    if (!columns.some((column) => column.name === 'avatar_path')) this.database.exec(ADD_USER_AVATAR_COLUMN_SQL);
    if (!columns.some((column) => column.name === 'ai_base_id')) this.database.exec(ADD_AI_BASE_COLUMN_SQL);
    this.llmChat.initialize();
    this.database.exec(CREATE_AGENT_TABLES_SQL);
    const agentColumns = this.database.prepare(CHECK_AGENT_RUN_COLUMNS_SQL).all() as Array<{ name: string }>;
    if (!agentColumns.some((column) => column.name === AI_USERNAME_COLUMN)) this.database.exec(ADD_AGENT_RUN_USERNAME_SQL);
    if (!agentColumns.some((column) => column.name === AGENT_INPUT_COLUMN)) this.database.exec(ADD_AGENT_RUN_INPUT_SQL);
    if (!agentColumns.some((column) => column.name === AGENT_MATCH_COLUMN)) this.database.exec(ADD_AGENT_RUN_MATCH_SQL);
    if (!agentColumns.some((column) => column.name === AGENT_REMAINING_TIME_COLUMN)) this.database.exec(ADD_AGENT_REMAINING_TIME_SQL);
    getLogManager().info(LOG_SOURCE_FILE, 'SQLite 用户和 Agent 任务表已就绪');
  }

  /** 确保登录临时 ID 信息表存在。 */
  public initializeLoginSessions(): void {
    this.database.exec(CREATE_LOGIN_SESSIONS_TABLE_SQL);
    const columns = this.database.prepare(CHECK_SESSION_COLUMN_SQL).all() as Array<{ name: string }>;
    const migratedLastAccess = !columns.some((column) => column.name === 'last_access_at');
    if (migratedLastAccess) {
      this.database.exec(ADD_SESSION_LAST_ACCESS_COLUMN_SQL);
    }
    const { changes } = this.database.prepare(BACKFILL_SESSION_LAST_ACCESS_SQL).run();
    getLogManager().info(LOG_SOURCE_FILE, 'SQLite 登录会话表已就绪', { migratedLastAccess, backfilledSessionCount: changes });
  }

  /** 按登录用户名查找用户；用户不存在时返回 undefined。 */
  public findUser(username: string): UserRow | undefined {
    return this.database.prepare(FIND_USER_SQL).get(username) as UserRow | undefined;
  }

  /** 按用户编号读取用户资料。 */
  public findUserById(userId: number): UserRow | undefined {
    return this.database.prepare(FIND_USER_BY_ID_SQL).get(userId) as UserRow | undefined;
  }

  /** 按用户编号读取密码哈希；用户不存在时返回 undefined，未设置时返回 null。 */
  public findUserPasswordHash(userId: number): string | null | undefined {
    const row = this.database.prepare(FIND_USER_PASSWORD_HASH_SQL).get(userId) as { password_hash: string | null } | undefined;
    return row?.password_hash;
  }

  /** 创建带密码哈希的普通资料用户；登录名冲突时返回 undefined。 */
  public createUserWithPassword(username: string, role: EUserRole, passwordHash: string): UserRow | undefined {
    return this.database.prepare(CREATE_USER_WITH_PASSWORD_SQL).get(
      username, passwordHash, role, username, DEFAULT_USER_GENDER,
    ) as UserRow | undefined;
  }

  /** 仅为尚未设置密码的用户初始化密码哈希，不改变会话。 */
  public initializeUserPassword(userId: number, passwordHash: string): void {
    this.database.prepare(INITIALIZE_USER_PASSWORD_SQL).run(passwordHash, userId);
  }

  /** 原子更新密码并撤销其他会话；用户不存在时返回 false。 */
  public updateUserPassword(userId: number, passwordHash: string, keepSessionId?: string): boolean {
    this.database.exec('BEGIN');
    let revoked: string[];
    try {
      const { changes } = this.database.prepare(UPDATE_USER_PASSWORD_SQL).run(passwordHash, userId);
      if (changes === 0) {
        this.database.exec('COMMIT');
        return false;
      }
      revoked = this.removeUserSessions(userId, keepSessionId);
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    for (const token of revoked) notifySessionRevoked(token);
    return true;
  }

  /** 更新用户身份；AI Agent 和 Bot 账户会撤销现有登录会话。 */
  public updateUserRole(userId: number, role: EUserRole): boolean {
    this.database.exec('BEGIN');
    let revoked: string[] = [];
    try {
      const { changes } = this.database.prepare(UPDATE_USER_ROLE_SQL).run(role, userId);
      if (changes === 0) {
        this.database.exec('COMMIT');
        return false;
      }
      if (role === EUserRole.AIAgent || role === EUserRole.Bot) revoked = this.removeUserSessions(userId);
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    for (const token of revoked) notifySessionRevoked(token);
    return true;
  }

  /** 更新用户可编辑的个人资料。 */
  public updateUserProfile(userId: number, nickname: string, gender: string, bio: string): void {
    this.database.prepare(UPDATE_PROFILE_SQL).run(nickname, gender, bio, userId);
  }

  /** 更新用户头像相对路径。 */
  public updateUserAvatar(userId: number, avatarPath: string): void {
    this.database.prepare(UPDATE_AVATAR_SQL).run(avatarPath, userId);
  }

  /** 创建指定身份的用户并返回记录。 */
  public createUser(username: string, role: EUserRole, profile?: NewUserProfile): UserRow {
    const user = this.database.prepare(CREATE_USER_SQL).get(
      username, role, profile?.nickname ?? username, profile?.gender ?? DEFAULT_USER_GENDER, profile?.avatarPath ?? null, profile?.aiBaseId ?? null,
    ) as UserRow | undefined;
    if (user === undefined) {
      throw new Error('Created user could not be loaded from the database');
    }
    getLogManager().info(LOG_SOURCE_FILE, '用户记录已创建', { userId: user.id, role });
    return user;
  }

  /** 列出所有用户及其身份。 */
  public listUsers(): UserRow[] {
    return this.database.prepare(LIST_USERS_SQL).all() as UserRow[];
  }

  /** 删除用户及其全部会话。 */
  public deleteUser(userId: number): void {
    this.database.exec('BEGIN');
    let removedSessionCount = 0;
    let removedUserCount = 0;
    try {
      removedSessionCount = this.database.prepare(DELETE_USER_SESSIONS_SQL).run(userId).changes;
      removedUserCount = this.database.prepare(DELETE_USER_SQL).run(userId).changes;
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    if (removedUserCount) notifyUserDeleted(userId);
    getLogManager().info(LOG_SOURCE_FILE, '用户删除操作已完成', { userId, removedUserCount, removedSessionCount });
  }

  /** 清除指定用户的全部会话。 */
  public clearUserSessions(userId: number): void {
    const revoked = this.removeUserSessions(userId);
    for (const token of revoked) notifySessionRevoked(token);
    getLogManager().info(LOG_SOURCE_FILE, '用户会话清理操作已完成', { userId, removedSessionCount: revoked.length });
  }

  /** 返回实际删除的会话，事务调用方在提交后通知房间服务。 */
  private removeUserSessions(userId: number, keepSessionId?: string): string[] {
    const sql = keepSessionId === undefined ? DELETE_USER_SESSIONS_SQL : DELETE_OTHER_USER_SESSIONS_SQL;
    const ids = keepSessionId === undefined ? [userId] : [userId, keepSessionId];
    const rows = this.database.prepare(`${sql} RETURNING id`).all(...ids) as Array<{ id: string }>;
    return rows.map(({ id }) => id);
  }

  /** 清空并重新创建登录和用户数据表。 */
  public resetDatabase(): void {
    const deletedUsers = this.listUsers();
    this.llmChat.reset();
    this.database.exec(DROP_AGENT_TABLES_SQL);
    this.database.exec(DROP_SESSIONS_TABLE_SQL);
    this.database.exec(DROP_USERS_TABLE_SQL);
    this.initialize();
    this.initializeLoginSessions();
    for (const { id } of deletedUsers) notifyUserDeleted(id);
    getLogManager().info(LOG_SOURCE_FILE, 'SQLite 数据库已重置');
  }

  /** 将上次进程遗留的任务恢复为终态。 */
  public interruptAgentRuns(): void {
    this.database.exec(INTERRUPT_AGENT_RUNS_SQL);
    const { changes } = this.database.prepare(COUNT_LAST_CHANGES_SQL).get() as SqliteWriteResult;
    getLogManager().info(LOG_SOURCE_FILE, '遗留 Agent 任务已检查', { finalizedRunCount: changes });
  }

  /** 为已校验的游戏和 AI 用户一并保存任务和参数快照。 */
  public createAgentRun(id: string, owner: number, aiUserId: number, aiName: string, game: string, model: string,
    aiUsername: string | null = null, inputJson: string | null = null, matchId: string | null = null): void {
    this.database.prepare(INSERT_AGENT_RUN_SQL).run(id, owner, aiUserId, aiName, game, model, aiUsername, inputJson, matchId);
  }

  /** 在同一事务中登记一组 Agent，避免只创建一部分席位。 */
  public createAgentRuns(rows: Parameters<SqliteManager['createAgentRun']>[], queuedEvents: object[]): void {
    this.database.exec('BEGIN');
    try {
      for (const [index, row] of rows.entries()) {
        this.createAgentRun(...row);
        this.appendAgentEvent(row[0], AGENT_EVENT.queued, queuedEvents[index]);
      }
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      getLogManager().error(LOG_SOURCE_FILE, '批量登记 Agent 任务失败，事务已回滚', { runCount: rows.length, error });
      throw error;
    }
    getLogManager().info(LOG_SOURCE_FILE, 'Agent 任务已批量登记', { runCount: rows.length });
  }

  /** 强制限定在发起者的记录中查询。 */
  public findAgentRun(id: string, owner: number, matchId: string | null = null): AgentRunRow | undefined {
    return this.database.prepare(FIND_AGENT_RUN_SQL).get(id, owner, matchId) as AgentRunRow | undefined;
  }

  /** 按需读取发起者任务的原始参数快照。 */
  public findAgentRunInput(id: string, owner: number): string | null | undefined {
    const row = this.database.prepare(FIND_AGENT_RUN_INPUT_SQL).get(id, owner) as { [AGENT_INPUT_COLUMN]: string | null } | undefined;
    return row?.[AGENT_INPUT_COLUMN];
  }

  /** 分页返回用户的任务。 */
  public listAgentRuns(owner: number, offset: number, limit: number): AgentRunRow[] {
    return this.database.prepare(LIST_AGENT_RUNS_SQL).all(owner, limit, offset) as AgentRunRow[];
  }

  /** 分页读取发起者的比赛，包括升级前已归档的记录。 */
  public listAgentMatches(owner: number, offset: number, limit: number): AgentMatchRow[] {
    return this.database.prepare(LIST_AGENT_MATCHES_SQL).all(owner, limit, offset) as AgentMatchRow[];
  }

  /** 标记任务为运行中。 */
  public startAgentRun(id: string): void {
    const { changes } = this.database.prepare(START_AGENT_RUN_SQL).run(id);
    if (changes > 0) getLogManager().info(LOG_SOURCE_FILE, 'Agent 任务已进入运行状态', { runId: id });
    else getLogManager().warn(LOG_SOURCE_FILE, 'Agent 任务状态更新未匹配排队记录', { runId: id });
  }

  /** 在最终回复前记录已落盘的提交，服务器重启后仍可恢复。 */
  public saveAgentSubmission(id: string, hash: string, summary: string): void {
    this.database.prepare(SAVE_AGENT_SUBMISSION_SQL).run(hash, summary, id);
  }

  /** 记录任务终态、已提交源码的哈希及冻结的倒计时读数。 */
  public finishAgentRun(id: string, status: AgentRunTerminalStatus, result: string | null, hash: string | null,
    error: string | null, remainingMs: number | null = null): void {
    const { changes } = this.database.prepare(FINISH_AGENT_RUN_SQL).run(status, result, hash, error, remainingMs, id);
    if (changes === 0) getLogManager().warn(LOG_SOURCE_FILE, 'Agent 任务终态更新未匹配活动记录', { runId: id, status });
  }

  /** 附加任务记录，用户被删除后不再写入已清理的任务。 */
  public appendAgentEvent(runId: string, type: string, data: object): void {
    this.database.prepare(INSERT_AGENT_EVENT_SQL).run(type, JSON.stringify(data), runId);
  }

  /** 按事件游标增量读取任务记录。调用方应先检查任务归属。 */
  public listAgentEvents(runId: string, after: number, limit: number): AgentEventRow[] {
    return this.database.prepare(LIST_AGENT_EVENTS_SQL).all(runId, after, limit) as AgentEventRow[];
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
    if (this.database.prepare(DELETE_SESSION_SQL).run(sessionId).changes) notifySessionRevoked(sessionId);
  }

  /** 同一账号的两个令牌入同一房间时，原子删除较早创建的令牌。 */
  public revokeOlderRoomSession(userId: number, firstToken: string, secondToken: string): string | undefined {
    const revoked = this.database.prepare(DELETE_OLDER_ROOM_SESSION_SQL).get(userId, firstToken, secondToken) as { id: string } | undefined;
    return revoked?.id;
  }

  /** 更新指定登录临时 ID 的最后访问时间。 */
  public updateLoginSessionAccess(sessionId: string): void {
    this.database.prepare(UPDATE_SESSION_ACCESS_SQL).run(sessionId);
  }

  /** 关闭数据库连接。 */
  public close(): void {
    this.database.close();
    getLogManager().info(LOG_SOURCE_FILE, 'SQLite 数据库连接已关闭');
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

export { initializeSqliteManager, getSqliteManager };
export type { SqliteManager, AgentRunRow };
