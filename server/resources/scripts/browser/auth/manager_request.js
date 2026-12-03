const MANAGER_LOGIN_PATH = '/html/manager-login.html';
const TOKEN_EXPIRED_STATUS = 401;
const FORBIDDEN_STATUS = 403;
const METHOD_NOT_ALLOWED_STATUS = 405;
const JSON_CONTENT_TYPE = 'application/json';

/** 请求管理接口，处理登录状态以及非 JSON 错误响应。 */
export async function managerRequest(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const contentType = response.headers.get('Content-Type') || '';
  const result = contentType.includes(JSON_CONTENT_TYPE) ? await response.json().catch(() => null) : null;

  if (response.status === TOKEN_EXPIRED_STATUS || response.status === FORBIDDEN_STATUS) {
    const fallback = response.status === TOKEN_EXPIRED_STATUS
      ? '登录已过期，请重新登录管理界面。'
      : '当前 Token 没有管理员权限，请重新登录管理界面。';
    const message = result?.error || fallback;
    window.alert(message);
    window.location.replace(MANAGER_LOGIN_PATH);
    throw new Error(message);
  }
  if (response.status === METHOD_NOT_ALLOWED_STATUS) {
    throw new Error('服务器不支持此操作（HTTP 405）。请确认当前服务器已加载最新后端代码。');
  }
  if (!response.ok) throw new Error(result?.error || `管理请求失败（HTTP ${response.status}）`);
  if (result === null) throw new Error('服务器返回了无效的管理接口响应');
  return result;
}
