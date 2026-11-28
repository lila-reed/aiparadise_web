const PROFILE_ENDPOINT = '/api/profile';
const AVATAR_ENDPOINT = '/api/profile/avatar';
const LOGIN_ENDPOINT = '/html/login.html';
const METHOD_GET = 'GET';
const METHOD_PATCH = 'PATCH';
const METHOD_POST = 'POST';
const DEFAULT_AVATAR_PATH = '/image/auth/head.png';
const ROLE_NAMES = {
  super_administrator: '超级管理员',
  ordinary_user: '普通用户',
  ai_agent: 'AI Agent',
  bot: 'Bot',
  other: '其他',
};

async function profileRequest(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const result = await response.json();
  if (response.status === 401) {
    window.alert(result.error || '登录已过期，请重新登录。');
    window.location.replace(LOGIN_ENDPOINT);
    throw new Error('登录已过期');
  }
  if (!response.ok) throw new Error(result.error || '请求失败');
  return result;
}

function showMessage(message) {
  document.getElementById('profile-message').textContent = message;
}

function displayProfile(profile) {
  document.getElementById('profile-username').value = profile.username;
  document.getElementById('profile-nickname').value = profile.nickname;
  document.getElementById('profile-gender').value = profile.gender;
  document.getElementById('profile-bio').value = profile.bio;
  document.getElementById('profile-role').textContent = ROLE_NAMES[profile.role] || profile.role;
  const avatar = document.getElementById('profile-avatar-preview');
  avatar.src = profile.avatar_path || DEFAULT_AVATAR_PATH;
}

async function loadProfile() {
  try {
    const { user } = await profileRequest(PROFILE_ENDPOINT, { method: METHOD_GET });
    displayProfile(user);
  } catch (error) { showMessage(error.message); }
}

document.getElementById('profile-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const result = await profileRequest(PROFILE_ENDPOINT, {
      method: METHOD_PATCH,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nickname: document.getElementById('profile-nickname').value,
        gender: document.getElementById('profile-gender').value,
        bio: document.getElementById('profile-bio').value,
      }),
    });
    displayProfile(result.user);
    showMessage('资料已保存');
  } catch (error) { showMessage(error.message); }
});

document.getElementById('profile-avatar-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  const formData = new FormData();
  formData.append('avatar', file);
  try {
    const result = await profileRequest(AVATAR_ENDPOINT, { method: METHOD_POST, body: formData });
    displayProfile(result.user);
    showMessage('头像已更新');
  } catch (error) { showMessage(error.message); }
});

document.getElementById('profile-logout').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/login/logout', { method: METHOD_POST, credentials: 'same-origin' });
    if (!response.ok) throw new Error('退出登录失败');
    window.location.replace(LOGIN_ENDPOINT);
  } catch (error) { showMessage(error.message); }
});

loadProfile();
