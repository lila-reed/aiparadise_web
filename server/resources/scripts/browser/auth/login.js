import { HOME_PAGE_PATH, login, verifyLogin } from './session.js';

const LOGIN_FORM_ID = 'login-form';
const USERNAME_INPUT_ID = 'username';
const PASSWORD_INPUT_ID = 'password';
const LOGIN_BUTTON_ID = 'login-submit';
const LOGIN_MESSAGE_ID = 'login-message';
const EXPIRED_QUERY_PARAMETER = 'expired';
const EXPIRED_QUERY_VALUE = '1';
const EXPIRED_TOKEN_MESSAGE = '登录已过期，请重新登录。';
const REGISTERED_QUERY_PARAMETER = 'registered';

/** 已有登录会话时直接返回首页。 */
async function redirectIfAlreadyLoggedIn() {
  try {
    const result = await verifyLogin();
    if (result.valid) {
      window.location.replace(HOME_PAGE_PATH);
    }
  } catch {
    // 登录页在验证服务不可用时仍可提交登录请求。
  }
}

/** 提交用户名和密码并显示服务端返回的错误。 */
function bindLoginForm() {
  const form = document.getElementById(LOGIN_FORM_ID);
  const usernameInput = document.getElementById(USERNAME_INPUT_ID);
  const passwordInput = document.getElementById(PASSWORD_INPUT_ID);
  const submitButton = document.getElementById(LOGIN_BUTTON_ID);
  const message = document.getElementById(LOGIN_MESSAGE_ID);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.textContent = '';
    submitButton.disabled = true;
    try {
      await login(usernameInput.value.trim(), passwordInput.value);
      window.location.replace(HOME_PAGE_PATH);
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : '登录失败，请稍后重试。';
      submitButton.disabled = false;
    }
  });
}

/** 显示注册完成或会话过期提示，再清理 URL 中的提示参数。 */
function showLoginNotice() {
  const currentUrl = new URL(window.location.href);
  if (currentUrl.searchParams.get(EXPIRED_QUERY_PARAMETER) === EXPIRED_QUERY_VALUE) {
    window.alert(EXPIRED_TOKEN_MESSAGE);
    currentUrl.searchParams.delete(EXPIRED_QUERY_PARAMETER);
  }
  if (currentUrl.searchParams.has(REGISTERED_QUERY_PARAMETER)) {
    const status = document.getElementById('login-status');
    status.textContent = '注册成功，请登录。';
    status.hidden = false;
    currentUrl.searchParams.delete(REGISTERED_QUERY_PARAMETER);
  }
  if (currentUrl.href !== window.location.href) window.history.replaceState(null, '', currentUrl);
}

bindLoginForm();
showLoginNotice();
redirectIfAlreadyLoggedIn();
