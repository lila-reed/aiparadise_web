const MANAGER_LOGIN_ENDPOINT = '/api/manager/login';
const MANAGER_PAGE_PATH = '/html/manager.html';
const FORM_ID = 'manager-login-form';
const USERNAME_ID = 'manager-username';
const ERROR_ID = 'manager-login-error';
const REQUEST_METHOD = 'POST';
const JSON_CONTENT_TYPE = 'application/json';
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
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const username = document.getElementById(USERNAME_ID).value.trim();
  const errorElement = document.getElementById(ERROR_ID);
  errorElement.textContent = '';
  try {
    const response = await fetch(MANAGER_LOGIN_ENDPOINT, {
      method: REQUEST_METHOD,
      credentials: 'same-origin',
      headers: { 'Content-Type': JSON_CONTENT_TYPE },
      body: JSON.stringify({ username }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '管理员登录失败');
    window.location.replace(MANAGER_PAGE_PATH);
  } catch (error) {
    errorElement.textContent = error instanceof Error ? error.message : '管理员登录失败';
  }
});
