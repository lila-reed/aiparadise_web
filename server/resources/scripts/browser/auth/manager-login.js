import { loginAsManager } from './session.js';

const MANAGER_PAGE_PATH = '/html/manager.html';
const FORM_ID = 'manager-login-form';
const USERNAME_ID = 'manager-username';
const PASSWORD_ID = 'manager-password';
const ERROR_ID = 'manager-login-error';
const EXPIRED_QUERY_PARAMETER = 'expired';
const EXPIRED_QUERY_VALUE = '1';
const EXPIRED_TOKEN_MESSAGE = '登录已过期，请重新登录管理员界面。';

const currentUrl = new URL(window.location.href);
if (currentUrl.searchParams.get(EXPIRED_QUERY_PARAMETER) === EXPIRED_QUERY_VALUE) {
  window.alert(EXPIRED_TOKEN_MESSAGE);
  currentUrl.searchParams.delete(EXPIRED_QUERY_PARAMETER);
  window.history.replaceState(null, '', currentUrl);
}

const form = document.getElementById(FORM_ID);
const submitButton = form.querySelector('button[type="submit"]');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const username = document.getElementById(USERNAME_ID).value.trim();
  const password = document.getElementById(PASSWORD_ID).value;
  const errorElement = document.getElementById(ERROR_ID);
  errorElement.textContent = '';
  submitButton.disabled = true;
  try {
    await loginAsManager(username, password);
    window.location.replace(MANAGER_PAGE_PATH);
  } catch (error) {
    errorElement.textContent = error instanceof Error ? error.message : '管理员登录失败';
    submitButton.disabled = false;
  }
});
