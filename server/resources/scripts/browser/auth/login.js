import { HOME_PAGE_PATH, login, verifyLogin } from './session.js';

const LOGIN_FORM_ID = 'login-form';
const USERNAME_INPUT_ID = 'username';
const LOGIN_BUTTON_ID = 'login-submit';
const LOGIN_MESSAGE_ID = 'login-message';
const EXPIRED_QUERY_PARAMETER = 'expired';
const EXPIRED_QUERY_VALUE = '1';
const EXPIRED_TOKEN_MESSAGE = '登录已过期，请重新登录。';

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

function bindLoginForm() {
  const form = document.getElementById(LOGIN_FORM_ID);
  const usernameInput = document.getElementById(USERNAME_INPUT_ID);
  const submitButton = document.getElementById(LOGIN_BUTTON_ID);
  const message = document.getElementById(LOGIN_MESSAGE_ID);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    message.textContent = '';
    submitButton.disabled = true;
    try {
      await login(usernameInput.value.trim());
      window.location.replace(HOME_PAGE_PATH);
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : '登录失败，请稍后重试。';
      submitButton.disabled = false;
    }
  });
}

function notifyExpiredLoginRedirect() {
  const currentUrl = new URL(window.location.href);
  if (currentUrl.searchParams.get(EXPIRED_QUERY_PARAMETER) === EXPIRED_QUERY_VALUE) {
    window.alert(EXPIRED_TOKEN_MESSAGE);
    currentUrl.searchParams.delete(EXPIRED_QUERY_PARAMETER);
    window.history.replaceState(null, '', currentUrl);
  }
}

bindLoginForm();
notifyExpiredLoginRedirect();
redirectIfAlreadyLoggedIn();
