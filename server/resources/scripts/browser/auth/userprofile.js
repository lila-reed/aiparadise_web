const MANAGER_USERS_ENDPOINT = '/api/manager/users';
const MANAGER_LOGIN_PATH = '/html/manager-login.html';
const DEFAULT_AVATAR_PATH = '/image/auth/head.png';
const ROLE_NAMES = {
  super_administrator: '超级管理员',
  ordinary_user: '普通用户',
  ai_agent: 'AI Agent',
  bot: 'Bot',
  other: '其他',
};

async function loadUserProfile() {
  const userId = new URL(window.location.href).searchParams.get('id');
  if (!userId || !/^\d+$/.test(userId)) {
    document.getElementById('view-message').textContent = '用户编号无效';
    return;
  }
  try {
    const response = await fetch(`${MANAGER_USERS_ENDPOINT}/${userId}/profile`, { credentials: 'same-origin' });
    const result = await response.json();
    if (response.status === 401 || response.status === 403) {
      window.alert(result.error || '管理员登录已过期');
      window.location.replace(MANAGER_LOGIN_PATH);
      return;
    }
    if (!response.ok) throw new Error(result.error || '无法读取用户资料');
    const user = result.user;
    document.getElementById('view-username').textContent = user.username;
    document.getElementById('view-nickname').textContent = user.nickname;
    document.getElementById('view-gender').textContent = user.gender;
    document.getElementById('view-role').textContent = ROLE_NAMES[user.role] || user.role;
    document.getElementById('view-bio').textContent = user.bio || '暂无';
    document.getElementById('view-avatar').src = user.avatar_path || DEFAULT_AVATAR_PATH;
  } catch (error) {
    document.getElementById('view-message').textContent = error.message;
  }
}

loadUserProfile();
