const USER_BAR_HOST_ID = 'user-bar-host';
const DEFAULT_AVATAR_PATH = '/image/auth/head.png';
const PROFILE_PAGE_PATH = '/html/myprofile.html';
const LOGIN_PAGE_PATH = '/html/login.html';
const HEADER_CLASS_NAME = 'user-bar';
const CONTENT_CLASS_NAME = 'user-bar-content';
const ACTIONS_CLASS_NAME = 'user-bar-actions';
const PROFILE_LINK_CLASS_NAME = 'profile-link';
const NICKNAME_CLASS_NAME = 'user-greeting';
const HOME_LINK_PATH = '/index.html';
const HOME_LINK_TEXT = '返回首页';
const HOME_LINK_CLASS_NAME = 'home-link';

/** 在首页和游戏页渲染一致的用户顶栏。 */
function renderUserBar(userInfo, showHomeLink = false) {
  const host = document.getElementById(USER_BAR_HOST_ID);
  const header = document.createElement('header');
  const content = document.createElement('div');
  const actions = document.createElement('div');
  const profileLink = document.createElement('a');
  const avatar = document.createElement('img');
  const nickname = document.createElement('span');

  header.className = HEADER_CLASS_NAME;
  content.className = CONTENT_CLASS_NAME;
  actions.className = ACTIONS_CLASS_NAME;
  profileLink.className = PROFILE_LINK_CLASS_NAME;
  avatar.alt = '';
  avatar.src = userInfo?.avatarPath || DEFAULT_AVATAR_PATH;
  nickname.className = NICKNAME_CLASS_NAME;
  nickname.textContent = userInfo?.nickname || '登录';
  profileLink.href = userInfo ? PROFILE_PAGE_PATH : LOGIN_PAGE_PATH;
  profileLink.setAttribute('aria-label', userInfo ? '个人资料' : '登录');
  profileLink.append(avatar, nickname);
  actions.append(profileLink);
  if (showHomeLink) {
    const homeLink = document.createElement('a');
    homeLink.className = HOME_LINK_CLASS_NAME;
    homeLink.href = HOME_LINK_PATH;
    homeLink.textContent = HOME_LINK_TEXT;
    content.append(homeLink, actions);
  } else {
    content.append(actions);
  }
  header.append(content);
  host.replaceChildren(header);
}

export { renderUserBar };
