import { managerRequest } from './manager_request.js';

const USERS_ENDPOINT = '/api/manager/users';
const AI_USERS_ENDPOINT = '/api/manager/ai-users';
const CREATE_AI_ROLE_ACTION = 'create-role';
const RESET_ENDPOINT = '/api/manager/reset-database';
const SHUTDOWN_ENDPOINT = '/api/manager/shutdown';
const MANAGER_LOGIN_PATH = '/html/manager-login.html';
const HTTP_METHOD_GET = 'GET';
const HTTP_METHOD_POST = 'POST';
const HTTP_METHOD_PATCH = 'PATCH';
const HTTP_METHOD_DELETE = 'DELETE';
const USER_ROLE_ACTION = 'role';
const RESET_PASSWORD_ACTION = 'reset-password';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const USERS_LIST_ID = 'users-list';
const AI_USERS_LIST_ID = 'ai-users-list';
const MESSAGE_ID = 'manager-message';
const AI_MESSAGE_ID = 'ai-manager-message';
const RESET_BUTTON_ID = 'reset-database';
const SHUTDOWN_BUTTON_ID = 'shutdown-server';
const AI_DETAIL_DIALOG_ID = 'ai-detail-dialog';
const AI_DETAIL_MESSAGE_ID = 'ai-detail-message';
const AI_VIDEO_PANEL_ID = 'ai-video-panel';
const AI_VIDEO_LIST_ID = 'ai-video-list';
const AI_VIDEO_STAGE_ID = 'ai-video-stage';
const DEFAULT_AVATAR_PATH = '/image/auth/head.png';
const AI_AGENT_ROLE = 'ai_agent';
const ROLE_NAMES = {
  super_administrator: '超级管理员',
  ordinary_user: '普通用户',
  ai_agent: 'AI Agent',
  bot: 'Bot',
  other: '其他',
};
const GENDER_ICONS = {
  female: { icon: '♀', label: '女性' },
  male: { icon: '♂', label: '男性' },
  other: { icon: '⚧', label: '其他' },
};

let activeAIUser;
let usersRefreshVersion = 0;
const aiResourceCache = new Map();
const expandedAIGroups = new Set();

function showMessage(message) {
  document.getElementById(MESSAGE_ID).textContent = message;
}

/** 创建管理列表中的操作按钮。 */
function createUserActionButton(label, action, dangerous = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = dangerous ? 'danger-button user-action-button' : 'user-action-button';
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

/** 在用户当前身份旁提供保存操作，避免仅切换选项时提交。 */
function createUserRoleEditor(user) {
  const editor = document.createElement('div');
  editor.className = 'user-role-editor';
  const select = document.createElement('select');
  select.setAttribute('aria-label', `${user.username}的用户类型`);
  for (const [role, name] of Object.entries(ROLE_NAMES)) {
    select.add(new Option(name, role));
  }
  if (!Object.hasOwn(ROLE_NAMES, user.role)) select.add(new Option(user.role, user.role));
  select.value = user.role;

  const save = createUserActionButton('保存', async () => {
    const role = select.value;
    select.disabled = true;
    save.disabled = true;
    try {
      await managerRequest(`${USERS_ENDPOINT}/${user.id}/${USER_ROLE_ACTION}`, {
        method: HTTP_METHOD_PATCH,
        headers: JSON_HEADERS,
        body: JSON.stringify({ role }),
      });
      user.role = role;
      await refreshUsers('用户类型已更新');
    } catch (error) {
      showMessage(error.message);
    } finally {
      select.disabled = false;
      save.disabled = select.value === user.role;
    }
  });
  save.setAttribute('aria-label', `保存${user.username}的用户类型`);
  save.disabled = true;
  select.addEventListener('change', () => { save.disabled = select.value === user.role; });
  editor.append(select, save);
  return editor;
}

/** 渲染用户列表及各账户的管理操作。 */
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
    roleCell.append(createUserRoleEditor(user));
    const profileLink = document.createElement('a');
    profileLink.className = 'user-profile-link';
    profileLink.href = `/html/userprofile.html?id=${encodeURIComponent(user.id)}`;
    profileLink.textContent = user.role === AI_AGENT_ROLE ? '编辑资料' : '查看资料';
    actionsCell.append(
      profileLink,
      createUserActionButton('重置密码', () => resetUserPassword(user)),
      createUserActionButton('清空 Token', () => clearUserTokens(user.id)),
      createUserActionButton('删除用户', () => deleteUser(user.id), true),
    );
    row.append(avatarCell, usernameCell, nicknameCell, genderCell, roleCell, actionsCell);
    tableBody.append(row);
  }
}

/** 从服务端刷新用户列表并显示最近一次操作结果。 */
async function refreshUsers(message) {
  const version = ++usersRefreshVersion;
  try {
    const result = await managerRequest(USERS_ENDPOINT, { method: HTTP_METHOD_GET });
    if (version !== usersRefreshVersion) return;
    renderUsers(result.users);
    showMessage(message ?? `共 ${result.users.length} 位用户`);
  } catch (error) {
    if (version === usersRefreshVersion) showMessage(error.message);
  }
}

/** 确认后将指定账户的密码恢复为初始密码。 */
async function resetUserPassword(user) {
  if (!window.confirm(`确定将「${user.username}」的密码恢复为初始密码并撤销其全部登录会话吗？`)) return;
  try {
    await managerRequest(`${USERS_ENDPOINT}/${user.id}/${RESET_PASSWORD_ACTION}`, { method: HTTP_METHOD_POST });
    showMessage(`「${user.username}」的密码已恢复为初始密码 aiparadise`);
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

function createAIImage(path, className, alt) {
  const image = document.createElement('img');
  image.className = className;
  image.src = path;
  image.alt = alt;
  image.loading = 'lazy';
  image.addEventListener('error', () => image.classList.add('is-missing'));
  return image;
}

function createAIImageCell(path, className, alt) {
  const cell = document.createElement('td');
  cell.className = 'ai-image-cell';
  cell.append(createAIImage(path, className, alt));
  return cell;
}

function createAITextCell(value, className = '') {
  const cell = document.createElement('td');
  cell.textContent = value || '—';
  if (className) cell.className = className;
  return cell;
}

function createGenderIcon(gender) {
  const details = GENDER_ICONS[gender] || { icon: '·', label: gender || '未设置' };
  const icon = document.createElement('span');
  icon.className = `ai-gender-icon ai-gender-${gender || 'unknown'}`;
  icon.textContent = details.icon;
  icon.title = details.label;
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', details.label);
  return icon;
}

function renderAIUsers(entries) {
  const tableBody = document.getElementById(AI_USERS_LIST_ID);
  tableBody.replaceChildren();
  const groupedEntries = new Map();
  for (const entry of entries) {
    const groupId = entry.aiUser.group.id;
    if (!groupedEntries.has(groupId)) groupedEntries.set(groupId, []);
    groupedEntries.get(groupId).push(entry);
  }

  for (const [groupId, groupEntries] of groupedEntries) {
    for (const [entryIndex, entry] of groupEntries.entries()) {
      const { aiUser, logoPath, portraitPath, chibiWaitingPath } = entry;
      const organizationName = aiUser.group.creatorName;
      const row = document.createElement('tr');
      row.dataset.groupId = groupId;
      row.hidden = entryIndex > 0 && !expandedAIGroups.has(groupId);
      const groupCell = document.createElement('td');
      const groupContents = document.createElement('div');
      groupContents.className = 'ai-group-cell';
      if (entryIndex === 0 && groupEntries.length > 1) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'ai-group-toggle';
        const expanded = expandedAIGroups.has(groupId);
        toggle.textContent = expanded ? '−' : '+';
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.setAttribute('aria-label', `${expanded ? '折叠' : '展开'}${organizationName}，${groupEntries.length - 1} 项`);
        toggle.addEventListener('click', () => {
          const shouldExpand = !expandedAIGroups.has(groupId);
          if (shouldExpand) expandedAIGroups.add(groupId);
          else expandedAIGroups.delete(groupId);
          toggle.textContent = shouldExpand ? '−' : '+';
          toggle.setAttribute('aria-expanded', String(shouldExpand));
          toggle.setAttribute('aria-label', `${shouldExpand ? '折叠' : '展开'}${organizationName}，${groupEntries.length - 1} 项`);
          for (const groupRow of tableBody.querySelectorAll('tr[data-group-id]')) {
            if (groupRow.dataset.groupId === groupId && groupRow !== row) groupRow.hidden = !shouldExpand;
          }
        });
        groupContents.append(toggle);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'ai-group-toggle-spacer';
        groupContents.append(spacer);
      }
      if (entryIndex === 0) {
        const groupName = document.createElement('span');
        groupName.textContent = organizationName;
        groupContents.append(groupName);
      }
      groupCell.append(groupContents);
      row.append(
        groupCell,
        createAITextCell(aiUser.base.name, 'ai-name-cell'),
        createAIImageCell(logoPath, 'ai-logo-image', `${aiUser.base.name} Logo`),
        createAITextCell(aiUser.base.nickname),
      );
      const genderCell = document.createElement('td');
      genderCell.append(createGenderIcon(aiUser.base.gender));
      row.append(
        genderCell,
        createAITextCell(aiUser.base.race),
        createAITextCell(aiUser.base.description, 'ai-description-cell'),
        createAIImageCell(chibiWaitingPath, 'ai-chibi-thumbnail', `${aiUser.base.name} Q 版形象`),
        createAIImageCell(portraitPath, 'ai-portrait-thumbnail', `${aiUser.base.name} 立绘`),
      );
      const actionCell = document.createElement('td');
      actionCell.className = 'ai-user-actions';
      actionCell.append(
        createUserActionButton('查看详情', () => openAIDetails(entry)),
        createUserActionButton('创建角色', (event) => createAIRole(aiUser.base.id, event.currentTarget)),
      );
      row.append(actionCell);
      tableBody.append(row);
    }
  }
}

/** 根据 AI 列表中的一项创建角色，并刷新用户列表。 */
async function createAIRole(aiUserId, button) {
  const message = document.getElementById(AI_MESSAGE_ID);
  button.disabled = true;
  message.textContent = '正在创建角色…';
  try {
    const endpoint = `${AI_USERS_ENDPOINT}/${encodeURIComponent(aiUserId)}/${CREATE_AI_ROLE_ACTION}`;
    const { user } = await managerRequest(endpoint, { method: HTTP_METHOD_POST });
    await refreshUsers();
    message.textContent = `已创建角色「${user.nickname}」`;
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function refreshAIUsers() {
  const message = document.getElementById(AI_MESSAGE_ID);
  message.textContent = '正在加载 AI 列表…';
  try {
    const result = await managerRequest(AI_USERS_ENDPOINT, { method: HTTP_METHOD_GET });
    renderAIUsers(result.aiUsers);
    message.textContent = `共 ${result.aiUsers.length} 个 AI`;
  } catch (error) {
    message.textContent = error.message;
  }
}

function appendDetailField(list, label, value) {
  const term = document.createElement('dt');
  const description = document.createElement('dd');
  term.textContent = label;
  description.textContent = value || '—';
  list.append(term, description);
}

function renderAIDetailInfo(entry) {
  const infoList = document.getElementById('ai-detail-info');
  const { aiUser } = entry;
  infoList.replaceChildren();
  const portrait = document.getElementById('ai-info-portrait');
  portrait.classList.remove('is-missing');
  portrait.src = entry.portraitPath;
  portrait.alt = `${aiUser.base.name} 立绘`;
  appendDetailField(infoList, '组织', aiUser.group.creatorName);
  appendDetailField(infoList, '名称', aiUser.base.name);
  appendDetailField(infoList, '昵称', aiUser.base.nickname);
  appendDetailField(infoList, '性别', (GENDER_ICONS[aiUser.base.gender] || {}).label || aiUser.base.gender);
  appendDetailField(infoList, '形象', aiUser.base.race);
  appendDetailField(infoList, '设定描述', aiUser.base.description);
}

function setDetailTab(panelId) {
  document.querySelectorAll('.ai-detail-tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.detailPanel === panelId);
  });
  document.querySelectorAll('.ai-detail-panel').forEach((panel) => {
    panel.hidden = panel.id !== panelId;
  });
  const videoStage = document.getElementById(AI_VIDEO_STAGE_ID);
  if (panelId !== AI_VIDEO_PANEL_ID) videoStage.replaceChildren();
  if (activeAIUser === undefined) return;
  if (panelId === 'ai-portrait-panel') loadAIResources(activeAIUser, 'cartoon-actions');
  if (panelId === 'ai-chibi-panel') loadAIResources(activeAIUser, 'chibi-animations');
  if (panelId === AI_VIDEO_PANEL_ID && !videoStage.hasChildNodes()) renderAIVideos(activeAIUser, videoStage);
}

function openAIDetails(entry) {
  activeAIUser = entry;
  document.getElementById('ai-detail-title').textContent = `${entry.aiUser.base.name} · 详情`;
  document.getElementById(AI_DETAIL_MESSAGE_ID).textContent = '';
  document.getElementById('ai-portrait-list').replaceChildren();
  document.getElementById('ai-chibi-list').replaceChildren();
  document.getElementById('ai-portrait-stage').replaceChildren();
  document.getElementById('ai-chibi-stage').replaceChildren();
  renderAIDetailInfo(entry);
  setDetailTab('ai-info-panel');
  document.getElementById(AI_DETAIL_DIALOG_ID).showModal();
}

function createGalleryItemButton(resource, onSelect) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ai-resource-button';
  button.textContent = resource.key;
  button.addEventListener('click', () => {
    button.parentElement.querySelectorAll('.ai-resource-button').forEach((candidate) => {
      candidate.classList.toggle('is-active', candidate === button);
    });
    onSelect(resource);
  });
  return button;
}

/** 显示角色专属和组别共用的视频，按配置顺序播放所选链接。 */
function renderAIVideos(entry, stage) {
  const { base, group } = entry.aiUser;
  const videosByUrl = new Map();
  for (const value of [...(base.videos ?? []), ...(group.videos ?? [])]) {
    const video = typeof value === 'string' ? { url: value } : value;
    let url;
    try {
      url = new URL(video.url);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
    const name = typeof video.name === 'string' ? video.name.trim() : '';
    videosByUrl.set(url.href, videosByUrl.get(url.href) || name);
  }

  const list = document.getElementById(AI_VIDEO_LIST_ID);
  list.replaceChildren();
  if (videosByUrl.size === 0) {
    stage.textContent = '暂无可播放的视频';
    return;
  }

  for (const [index, [url, name]] of [...videosByUrl].entries()) {
    const resource = { key: name || `视频 ${index + 1}`, path: url };
    list.append(createGalleryItemButton(resource, (selected) => {
      const player = document.createElement('iframe');
      player.className = 'ai-video-player';
      player.title = `${base.name} · ${selected.key}`;
      player.allowFullscreen = true;
      player.src = selected.path;
      stage.replaceChildren(player);
    }));
  }
  list.querySelector('.ai-resource-button').click();
}

function renderAIResource(entry, resource, resourceType) {
  const isChibi = resourceType === 'chibi-animations';
  const stageId = isChibi ? 'ai-chibi-stage' : 'ai-portrait-stage';
  const stage = document.getElementById(stageId);
  stage.replaceChildren();
  const media = isChibi ? document.createElement('video') : document.createElement('img');
  media.className = isChibi ? 'ai-chibi-player' : 'ai-portrait-viewer';
  media.src = resource.path;
  media.alt = isChibi ? '' : `${entry.aiUser.base.name} · ${resource.key}`;
  if (isChibi) {
    //media.controls = true;
    media.autoplay = true;
    media.muted = true;
    media.loop = true;
    media.playsInline = true;
  }
  media.addEventListener('error', () => {
    const message = document.createElement('p');
    message.textContent = '无法加载该资源';
    stage.replaceChildren(message);
  });
  const caption = document.createElement('p');
  caption.className = 'ai-resource-caption';
  caption.textContent = resource.key;
  stage.append(media, caption);
}

async function loadAIResources(entry, resourceType) {
  const aiUserId = entry.aiUser.base.id;
  const cacheKey = `${aiUserId}:${resourceType}`;
  const isChibi = resourceType === 'chibi-animations';
  const listId = isChibi ? 'ai-chibi-list' : 'ai-portrait-list';
  const list = document.getElementById(listId);
  const detailMessage = document.getElementById(AI_DETAIL_MESSAGE_ID);
  if (aiResourceCache.has(cacheKey)) {
    renderGallery(entry, aiResourceCache.get(cacheKey), resourceType, list);
    return;
  }

  list.replaceChildren();
  detailMessage.textContent = '正在加载图片资源…';
  try {
    const endpoint = `${AI_USERS_ENDPOINT}/${encodeURIComponent(aiUserId)}/${resourceType}`;
    const result = await managerRequest(endpoint, { method: HTTP_METHOD_GET });
    aiResourceCache.set(cacheKey, result.resources);
    if (activeAIUser?.aiUser.base.id !== aiUserId) return;
    renderGallery(entry, result.resources, resourceType, list);
    detailMessage.textContent = result.resources.length === 0 ? '没有可展示的资源' : '';
  } catch (error) {
    if (activeAIUser?.aiUser.base.id === aiUserId) detailMessage.textContent = error.message;
  }
}

function renderGallery(entry, resources, resourceType, list) {
  list.replaceChildren();
  const stageId = resourceType === 'chibi-animations' ? 'ai-chibi-stage' : 'ai-portrait-stage';
  if (resources.length === 0) {
    const emptyMessage = document.createElement('p');
    emptyMessage.textContent = '没有可展示的资源';
    document.getElementById(stageId).replaceChildren(emptyMessage);
    return;
  }
  for (const resource of resources) {
    list.append(createGalleryItemButton(resource, (selected) => renderAIResource(entry, selected, resourceType)));
  }
  list.querySelector('.ai-resource-button').click();
}

function bindTabs() {
  const tabs = document.querySelectorAll('.manager-tab');
  tabs.forEach((tab) => tab.addEventListener('click', () => {
    tabs.forEach((candidate) => candidate.classList.toggle('is-active', candidate === tab));
    document.querySelectorAll('.manager-main > .manager-panel').forEach((panel) => {
      panel.hidden = panel.id !== tab.dataset.panel;
    });
  }));
}

function bindDetailDialog() {
  document.querySelectorAll('.ai-detail-tab').forEach((tab) => {
    tab.addEventListener('click', () => setDetailTab(tab.dataset.detailPanel));
  });
  const dialog = document.getElementById(AI_DETAIL_DIALOG_ID);
  const infoPortrait = document.getElementById('ai-info-portrait');
  infoPortrait.addEventListener('error', () => infoPortrait.classList.add('is-missing'));
  document.getElementById('ai-detail-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => document.getElementById(AI_VIDEO_STAGE_ID).replaceChildren());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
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
bindDetailDialog();
bindResetDatabase();
bindShutdownServer();
refreshUsers();
refreshAIUsers();
