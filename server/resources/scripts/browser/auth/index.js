import { initializeUserBar } from './user-bar.js';
import { openAuthDialog } from './auth_dialog.js';

const ADMIN_ROLE = 'super_administrator';

function updateAdminGroup(user) {
  const adminGroup = document.getElementById('portal-admin-group');
  if (adminGroup) adminGroup.hidden = user?.role !== ADMIN_ROLE;
}

const url = new URL(location.href);
const mode = url.searchParams.get('auth');
const expired = url.searchParams.get('expired') === '1';
const user = await initializeUserBar(updateAdminGroup);
if (mode === 'login' || mode === 'register') {
  url.searchParams.delete('auth');
  url.searchParams.delete('expired');
  history.replaceState(null, '', url);
  if (!user) void openAuthDialog({ mode, message: expired ? '登录已过期，请重新登录。' : '' });
}
