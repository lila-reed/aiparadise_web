import { HOME_PAGE_PATH, LOGIN_PAGE_PATH, verifyLogin } from './session.js';
import { bindPageShare } from '../page_share.js';

const USER_BAR_HOST_ID = 'user-bar-host';
const DEFAULT_AVATAR_PATH = '/image/auth/head.png';
const PROFILE_PAGE_PATH = '/html/myprofile.html';
const BRAND_NAME = 'AI Paradise';
const BRAND_MARK = '✦';
const PROFILE_LINK_CLASS_NAME = 'profile-link';
const NICKNAME_CLASS_NAME = 'user-greeting';
/** 为启用分享的页面添加分享按钮与复制反馈。 */
function appendShareButton(host) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'site-topbar-share';
  button.textContent = '分享';
  const status = document.createElement('span');
  status.className = 'page-share-status';
  status.setAttribute('role', 'status');
  bindPageShare(button, status);
  host.append(button, status);
}

/** 在页首建立品牌、当前页面名称和账户入口。 */
function createTopbar(host) {
  const brand = document.createElement('a');
  const mark = document.createElement('span');
  const page = document.createElement('span');
  const profileLink = document.createElement('a');
  const avatar = document.createElement('img');
  const nickname = document.createElement('span');

  brand.className = 'site-topbar-brand';
  brand.href = HOME_PAGE_PATH;
  mark.className = 'site-topbar-mark';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = BRAND_MARK;
  brand.append(mark, BRAND_NAME);
  page.className = 'site-topbar-page';
  page.textContent = host.dataset.pageName;
  profileLink.className = PROFILE_LINK_CLASS_NAME;
  avatar.alt = '';
  nickname.className = NICKNAME_CLASS_NAME;
  profileLink.append(avatar, nickname);
  host.replaceChildren(brand, page, profileLink);
  if (host.hasAttribute('data-share-page')) appendShareButton(host);
  return profileLink;
}

/** 根据当前用户更新账户入口，保留顶栏布局与链接焦点。 */
function renderUserBar(userInfo) {
  const host = document.getElementById(USER_BAR_HOST_ID);
  const profileLink = host.querySelector(`.${PROFILE_LINK_CLASS_NAME}`) ?? createTopbar(host);
  const avatar = profileLink.querySelector('img');
  const nickname = profileLink.querySelector(`.${NICKNAME_CLASS_NAME}`);
  avatar.src = userInfo?.avatarPath || DEFAULT_AVATAR_PATH;
  nickname.textContent = userInfo?.nickname || '登录';
  profileLink.href = userInfo ? PROFILE_PAGE_PATH : LOGIN_PAGE_PATH;
  profileLink.setAttribute('aria-label', userInfo ? '个人资料' : '登录');
}

/** 为允许访客访问的页面读取用户信息。 */
async function initializeUserBar() {
  renderUserBar();
  try {
    const user = await verifyLogin();
    if (user.valid) renderUserBar(user);
  } catch {
    // 会话查询暂时不可用时保留登录入口。
  }
}

/** 加载必需的登录会话，验证失败时进入登录页。 */
async function loadRequiredUser() {
  let user;
  try {
    user = await verifyLogin({ notifyExpired: false });
  } catch {
    // 当前会话无法验证，交由登录页处理。
  }
  if (!user?.valid) {
    window.location.replace(LOGIN_PAGE_PATH);
    return null;
  }
  renderUserBar(user);
  return user;
}

/** 从浏览器历史恢复页面时重新校验，账号变更则重新初始化游戏。 */
async function requireUserBar() {
  const user = await loadRequiredUser();
  if (user) {
    window.addEventListener("pageshow", async (event) => {
      if (!event.persisted) return;
      const restored = await loadRequiredUser();
      if (restored && restored.userId !== user.userId) window.location.reload();
    });
  }
  return user;
}

export { initializeUserBar, renderUserBar, requireUserBar };
