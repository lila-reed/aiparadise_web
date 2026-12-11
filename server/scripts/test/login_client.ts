import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DATABASE_FILENAME = 'auth-test.sqlite';
const STARTUP_TIMEOUT_MS = 20_000;
const DEFAULT_PASSWORD = 'aiparadise';
const SERVER_BOOTSTRAP = `
  const [databaseRoot, administrators] = process.argv.slice(1);
  const mainConfig = require('./server/config/main.json');
  Object.assign(mainConfig, { databaseRoot, logRoot: databaseRoot, uploadRoot: databaseRoot, databaseFileName: '${DATABASE_FILENAME}' });
  const authConfig = require('./server/config/auth.json');
  authConfig.superAdministrators = JSON.parse(administrators);
  require('./server/scripts/main.js');
`;

/** 启动使用临时数据库的真实 HTTP 服务器。 */
async function startTestServer(directory: string, administrators: Array<{ username: string; password: string }>) {
  const child = spawn(process.execPath, ['-e', SERVER_BOOTSTRAP, directory, JSON.stringify(administrators)], {
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { diagnostics += chunk; });

  /** 结束测试服务器进程，释放 SQLite 文件。 */
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const base = await new Promise<string>((resolve, reject) => {
      const lines = createInterface({ input: child.stdout });
      timer = setTimeout(() => reject(new Error(`服务器启动超时 ${diagnostics}`)), STARTUP_TIMEOUT_MS);
      lines.on('line', (line) => {
        const ready = line.match(/^SERVER_READY: http:\/\/localhost:(\d+)$/);
        if (ready) resolve(`http://127.0.0.1:${ready[1]}`);
      });
      child.once('error', reject);
      child.once('exit', (code) => reject(new Error(`服务器提前退出 (${code}) ${diagnostics}`)));
    });
    return { base, stop };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 调用 JSON 接口并断言响应状态。 */
async function call(base: string, route: string, status: number, body?: object | null, cookie?: string, method = 'POST') {
  const headers = new Headers();
  if (cookie) headers.set('Cookie', cookie);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  const response = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const payload = await response.json();
  assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(payload)}`);
  const setCookie = response.headers.get('set-cookie');
  return { payload, setCookie, cookie: setCookie?.split(';')[0] };
}

/** 计算测试要独立核对的数据库摘要。 */
function md5(password: string): string {
  return createHash('md5').update(password).digest('hex');
}

/** 创建尚无密码字段的旧版账户。 */
function createLegacyDatabase(filename: string): void {
  const database = new DatabaseSync(filename);
  try {
    database.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO users (username, role) VALUES
        ('legacy-player', 'ordinary_user'),
        ('legacy-admin', 'super_administrator'),
        ('existing-player', 'ordinary_user');
    `);
  } finally {
    database.close();
  }
}

/** 读取指定测试账户的摘要，独立检查迁移和账户删除。 */
function readPasswordHash(filename: string, username: string) {
  const database = new DatabaseSync(filename, { readOnly: true });
  try {
    return database.prepare('SELECT password_hash FROM users WHERE username = ?').get(username)?.password_hash;
  } finally {
    database.close();
  }
}

test('登录注册、旧账户迁移、管理员权限与账户安全', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'aiparadise-auth-'));
  const filename = join(directory, DATABASE_FILENAME);
  let server: Awaited<ReturnType<typeof startTestServer>> | undefined;
  try {
    createLegacyDatabase(filename);
    const administrators = [
      { username: 'initial-admin', password: 'first-config-password' },
      { username: 'second-admin', password: 'second-config-password' },
      { username: 'existing-player', password: 'ignored-config-password' },
    ];
    server = await startTestServer(directory, administrators);
    const { base } = server;
    const loginPath = '/api/login';
    const managerLoginPath = '/api/manager/login';
    const verifyPath = '/api/login/verify';
    const profilePath = '/api/profile';
    const passwordPath = '/api/profile/password';
    const registerPath = '/api/register';
    const registerPage = await fetch(base + '/html/register.html', { headers: { Cookie: 'aiparadise_token=expired' } });
    assert.equal(registerPage.status, 200);
    assert.equal(registerPage.headers.get('location'), null);
    assert.match(registerPage.headers.get('set-cookie') ?? '', /aiparadise_token=;.*Max-Age=0/);
    assert.match(await registerPage.text(), /name="confirmPassword"/);
    const managerPage = await fetch(base + '/html/manager.html', { headers: { Cookie: 'aiparadise_token=expired' } });
    assert.equal(managerPage.status, 200);
    assert.equal(managerPage.headers.get('location'), null);
    assert.match(managerPage.headers.get('set-cookie') ?? '', /aiparadise_token=;.*Max-Age=0/);
    await call(base, '/api/manager/users', 401, undefined, 'aiparadise_token=expired', 'GET');

    assert.equal(readPasswordHash(filename, 'legacy-player'), null);
    assert.equal(readPasswordHash(filename, 'existing-player'), null);
    assert.equal(readPasswordHash(filename, 'initial-admin'), md5(administrators[0].password));
    assert.equal(readPasswordHash(filename, 'second-admin'), md5(administrators[1].password));
    await call(base, loginPath, 400, { username: 'legacy-player' });
    await call(base, loginPath, 400, { username: 'legacy-player', password: '   ' });
    await call(base, loginPath, 404, { username: 'unknown-player', password: DEFAULT_PASSWORD });
    assert.equal(readPasswordHash(filename, 'unknown-player'), undefined);
    await call(base, loginPath, 403, { username: 'legacy-player', password: 'wrong' });
    const legacy = await call(base, loginPath, 200, { username: 'legacy-player', password: DEFAULT_PASSWORD });
    assert.equal(readPasswordHash(filename, 'legacy-player'), md5(DEFAULT_PASSWORD));
    await call(base, managerLoginPath, 200, { username: 'legacy-admin', password: DEFAULT_PASSWORD });
    assert.equal(readPasswordHash(filename, 'legacy-admin'), md5(DEFAULT_PASSWORD));
    await call(base, managerLoginPath, 403, { username: 'existing-player', password: administrators[2].password });
    await call(base, managerLoginPath, 403, { username: 'unknown-player', password: DEFAULT_PASSWORD });
    assert.equal(readPasswordHash(filename, 'unknown-player'), undefined);

    const password = ' player-secret ';
    const username = 'new-player';
    await call(base, registerPath, 400, null);
    await call(base, registerPath, 400, { username, password: '', confirmPassword: '' });
    await call(base, registerPath, 400, { username, password, confirmPassword: 'different' });
    const registration = await call(base, registerPath, 200, { username, password, confirmPassword: password, role: 'super_administrator' });
    assert.equal(registration.setCookie, null);
    assert.equal(readPasswordHash(filename, username), md5(password));
    await call(base, registerPath, 400, { username, password, confirmPassword: password });
    await call(base, loginPath, 403, { username, password: password.trim() });
    const player = await call(base, loginPath, 200, { username, password });
    assert.ok(player.cookie);
    const playerSession = await call(base, verifyPath, 200, undefined, player.cookie);
    assert.equal(playerSession.payload.role, 'ordinary_user');

    await call(base, managerLoginPath, 403, { username, password }, player.cookie);
    const manager = await call(base, managerLoginPath, 200, administrators[0], player.cookie);
    assert.ok(manager.cookie);
    assert.notEqual(manager.cookie, player.cookie);
    assert.equal((await call(base, verifyPath, 200, undefined, player.cookie)).payload.role, 'ordinary_user');
    const usersPath = '/api/manager/users';
    const users = await call(base, usersPath, 200, undefined, manager.cookie, 'GET');
    assert.ok(users.payload.users.every((user: object) => !Object.hasOwn(user, 'password_hash')));
    assert.equal(users.payload.users.find((user: { username: string }) => user.username === 'existing-player').role, 'ordinary_user');

    const userPath = `${usersPath}/${registration.payload.userId}`;
    const rolePath = `${userPath}/role`;
    const resetPath = `${userPath}/reset-password`;
    await call(base, rolePath, 403, { role: 'super_administrator' }, player.cookie, 'PATCH');
    await call(base, resetPath, 403, undefined, player.cookie);
    await call(base, rolePath, 400, { role: 'invalid' }, manager.cookie, 'PATCH');
    await call(base, rolePath, 200, { role: 'super_administrator' }, manager.cookie, 'PATCH');
    assert.equal((await call(base, verifyPath, 200, undefined, player.cookie)).payload.role, 'super_administrator');
    await call(base, rolePath, 200, { role: 'bot' }, manager.cookie, 'PATCH');
    await call(base, verifyPath, 401, undefined, player.cookie);
    await call(base, loginPath, 400, { username, password });
    await call(base, rolePath, 200, { role: 'other' }, manager.cookie, 'PATCH');
    const other = await call(base, loginPath, 200, { username, password });
    await call(base, resetPath, 200, undefined, manager.cookie);
    await call(base, verifyPath, 401, undefined, other.cookie);
    await call(base, loginPath, 403, { username, password });

    const current = await call(base, loginPath, 200, { username, password: DEFAULT_PASSWORD });
    const otherSession = await call(base, loginPath, 200, { username, password: DEFAULT_PASSWORD });
    const newPassword = 'new-player-password';
    await call(base, passwordPath, 403, { currentPassword: 'wrong', newPassword, confirmPassword: newPassword }, current.cookie, 'PATCH');
    await call(base, passwordPath, 400, { currentPassword: DEFAULT_PASSWORD, newPassword, confirmPassword: 'different' }, current.cookie, 'PATCH');
    await call(base, passwordPath, 200, { currentPassword: DEFAULT_PASSWORD, newPassword, confirmPassword: newPassword }, current.cookie, 'PATCH');
    assert.equal(readPasswordHash(filename, username), md5(newPassword));
    await call(base, verifyPath, 401, undefined, otherSession.cookie);
    const profile = await call(base, profilePath, 200, undefined, current.cookie, 'GET');
    assert.ok(!Object.hasOwn(profile.payload.user, 'password_hash'));
    await call(base, profilePath, 403, { password: DEFAULT_PASSWORD }, current.cookie, 'DELETE');
    const deletion = await call(base, profilePath, 200, { password: newPassword, userId: legacy.payload.userId }, current.cookie, 'DELETE');
    assert.match(deletion.setCookie ?? '', /Max-Age=0/);
    assert.equal(readPasswordHash(filename, username), undefined);
    await call(base, verifyPath, 401, undefined, current.cookie);
    await call(base, profilePath, 200, undefined, legacy.cookie, 'GET');

    const changedAdminPassword = 'changed-admin-password';
    await call(base, passwordPath, 200, {
      currentPassword: administrators[0].password, newPassword: changedAdminPassword, confirmPassword: changedAdminPassword,
    }, manager.cookie, 'PATCH');
    await server.stop();
    server = await startTestServer(directory, administrators);
    await call(server.base, managerLoginPath, 403, administrators[0]);
    const restartedAdmin = await call(server.base, managerLoginPath, 200, {
      username: administrators[0].username, password: changedAdminPassword,
    });
    const oldPlayer = await call(server.base, loginPath, 200, { username: 'existing-player', password: DEFAULT_PASSWORD });
    assert.equal((await call(server.base, verifyPath, 200, undefined, oldPlayer.cookie)).payload.role, 'ordinary_user');

    await call(server.base, '/api/manager/reset-database', 200, undefined, restartedAdmin.cookie);
    await call(server.base, verifyPath, 401, undefined, restartedAdmin.cookie);
    await call(server.base, managerLoginPath, 200, administrators[0]);
    await call(server.base, managerLoginPath, 200, administrators[1]);
  } finally {
    await server?.stop();
    await rm(directory, { recursive: true, force: true });
  }
});
