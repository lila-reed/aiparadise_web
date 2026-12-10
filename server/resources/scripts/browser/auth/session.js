const VERIFY_ENDPOINT = '/api/login/verify';
const LOGOUT_ENDPOINT = '/api/login/logout';
const LOGIN_ENDPOINT = '/api/login';
const REPLAY_NICKNAMES_ENDPOINT = '/api/profile/replay-nicknames';
const LOGIN_PAGE_PATH = '/html/login.html';
const HOME_PAGE_PATH = '/index.html';
const SNAKE_PAGE_PATH = '/html/snake01.html';
const POST_METHOD = 'POST';
const JSON_CONTENT_TYPE = 'application/json';
const TOKEN_EXPIRED_STATUS_CODE = 401;
const REPLAY_NICKNAMES_TIMEOUT_MS = 2_000;

/** 查询回放中已知账号的显示昵称。 */
async function lookupReplayNicknames(usernames) {
  if (usernames.length === 0) return new Map();
  const response = await fetch(REPLAY_NICKNAMES_ENDPOINT, {
    method: POST_METHOD,
    credentials: 'same-origin',
    headers: { 'Content-Type': JSON_CONTENT_TYPE },
    body: JSON.stringify({ usernames }),
    signal: AbortSignal.timeout(REPLAY_NICKNAMES_TIMEOUT_MS),
  });
  if (!response.ok) return new Map();
  const { players } = await response.json();
  return new Map(players.map(({ username, nickname }) => [username, nickname]));
}

/** 向服务器验证浏览器自动附带的 HttpOnly 登录 Cookie。 */
async function verifyLogin({ notifyExpired = true } = {}) {
  const response = await fetch(VERIFY_ENDPOINT, {
    method: POST_METHOD,
    credentials: 'same-origin',
  });
  if (response.status === TOKEN_EXPIRED_STATUS_CODE) {
    if (notifyExpired) {
      const result = await response.json();
      window.alert(result.error);
    }
    return { valid: false };
  }
  if (!response.ok) {
    return { valid: false };
  }
  return response.json();
}

/** 使用用户名创建登录，并让浏览器保存服务器返回的 HttpOnly Cookie。 */
async function login(username) {
  const response = await fetch(LOGIN_ENDPOINT, {
    method: POST_METHOD,
    credentials: 'same-origin',
    headers: { 'Content-Type': JSON_CONTENT_TYPE },
    body: JSON.stringify({ username }),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || '登录失败，请稍后重试。');
  }
  return result;
}

/** 请求服务器撤销当前临时 ID，并删除浏览器登录 Cookie。 */
async function logout() {
  const response = await fetch(LOGOUT_ENDPOINT, {
    method: POST_METHOD,
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new Error('退出登录失败，请稍后重试。');
  }
}

export {
  HOME_PAGE_PATH,
  LOGIN_PAGE_PATH,
  SNAKE_PAGE_PATH,
  login,
  logout,
  lookupReplayNicknames,
  verifyLogin,
};
