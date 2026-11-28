const USERS_ENDPOINT = '/api/manager/users';
const RESET_ENDPOINT = '/api/manager/reset-database';
const SHUTDOWN_ENDPOINT = '/api/manager/shutdown';
const MANAGER_LOGIN_PATH = '/html/manager-login.html';
const TOKEN_EXPIRED_STATUS = 401;
const FORBIDDEN_STATUS = 403;
const HTTP_METHOD_GET = 'GET';
const HTTP_METHOD_POST = 'POST';
const HTTP_METHOD_DELETE = 'DELETE';
const USERS_LIST_ID = 'users-list';
const MESSAGE_ID = 'manager-message';
const RESET_BUTTON_ID = 'reset-database';
const SHUTDOWN_BUTTON_ID = 'shutdown-server';
const DEFAULT_AVATAR_PATH = '/image/auth/head.png';
const ROLE_NAMES = {
  super_administrator: '超级管理员',
  ordinary_user: '普通用户',
  ai_agent: 'AI Agent',
  bot: 'Bot',
  other: '其他',
};

async function managerRequest(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  if (response.status === TOKEN_EXPIRED_STATUS) {
    const result = await response.json();
    window.alert(result.error || '登录已过期，请重新登录。');
    window.location.replace(MANAGER_LOGIN_PATH);
    throw new Error('管理 Token 已过期');
  }
  if (response.status === FORBIDDEN_STATUS) {
    window.alert('当前 Token 没有管理员权限，请重新登录管理界面。');
    window.location.replace(MANAGER_LOGIN_PATH);
    throw new Error('Token 无管理员权限');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '管理请求失败');
  return result;
}

function showMessage(message) {
  document.getElementById(MESSAGE_ID).textContent = message;
}

function createUserActionButton(label, action, userId, dangerous = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = dangerous ? 'danger-button user-action-button' : 'user-action-button';
  button.textContent = label;
  button.addEventListener('click', () => action(userId));
  return button;
}

function renderUsers(users) {
  const tableBody = document.getElementById(USERS_LIST_ID);
  tableBody.replaceChildren();
  for (const user of users) {
    const row = document.createElement('tr');
    const avatarCell = document.createElement('td');
    const avatar = document.createElement('img');
    avatar.className = 'user-list-avatar';
    avatar.alt = `${user.nickname}的头像`;
    avatar.src = user.avatar_path || DEFAULT_AVATAR_PATH;
    avatarCell.append(avatar);
    const usernameCell = document.createElement('td');
    const nicknameCell = document.createElement('td');
    const genderCell = document.createElement('td');
    const roleCell = document.createElement('td');
    const actionsCell = document.createElement('td');
    usernameCell.textContent = user.username;
    nicknameCell.textContent = user.nickname;
    genderCell.textContent = user.gender;
    roleCell.textContent = ROLE_NAMES[user.role] || user.role;
    const profileLink = document.createElement('a');
    profileLink.className = 'user-profile-link';
    profileLink.href = `/html/userprofile.html?id=${encodeURIComponent(user.id)}`;
    profileLink.textContent = '查看资料';
    actionsCell.append(
      profileLink,
      createUserActionButton('清空 Token', clearUserTokens, user.id),
      createUserActionButton('删除用户', deleteUser, user.id, true),
    );
    row.append(avatarCell, usernameCell, nicknameCell, genderCell, roleCell, actionsCell);
    tableBody.append(row);
  }
}

async function refreshUsers() {
  try {
    const result = await managerRequest(USERS_ENDPOINT, { method: HTTP_METHOD_GET });
    renderUsers(result.users);
    showMessage(`共 ${result.users.length} 位用户`);
  } catch (error) {
    showMessage(error.message);
  }
}

async function deleteUser(userId) {
  if (!window.confirm('确定删除该用户及其全部 Token 吗？')) return;
  try {
    await managerRequest(`${USERS_ENDPOINT}/${userId}`, { method: HTTP_METHOD_DELETE });
    await refreshUsers();
  } catch (error) {
    showMessage(error.message);
  }
}

async function clearUserTokens(userId) {
  if (!window.confirm('确定清空该用户的全部 Token 吗？')) return;
  try {
    await managerRequest(`${USERS_ENDPOINT}/${userId}/clear-tokens`, { method: HTTP_METHOD_POST });
    showMessage('该用户的 Token 已清空');
  } catch (error) {
    showMessage(error.message);
  }
}

function bindTabs() {
  const tabs = document.querySelectorAll('.manager-tab');
  tabs.forEach((tab) => tab.addEventListener('click', () => {
    tabs.forEach((candidate) => candidate.classList.toggle('is-active', candidate === tab));
    document.querySelectorAll('.manager-panel').forEach((panel) => {
      panel.hidden = panel.id !== tab.dataset.panel;
    });
  }));
}

function bindResetDatabase() {
  document.getElementById(RESET_BUTTON_ID).addEventListener('click', async () => {
    if (!window.confirm('此操作将删除全部用户和 Token，确定继续吗？')) return;
    try {
      await managerRequest(RESET_ENDPOINT, { method: HTTP_METHOD_POST });
      window.location.replace(MANAGER_LOGIN_PATH);
    } catch (error) {
      showMessage(error.message);
    }
  });
}

function bindShutdownServer() {
  document.getElementById(SHUTDOWN_BUTTON_ID).addEventListener('click', async () => {
    if (!window.confirm('确定停止服务器并结束进程吗？')) return;
    try {
      await managerRequest(SHUTDOWN_ENDPOINT, { method: HTTP_METHOD_POST });
      showMessage('服务器正在停机');
    } catch (error) {
      showMessage(error.message);
    }
  });
}

bindTabs();
bindResetDatabase();
bindShutdownServer();
refreshUsers();
