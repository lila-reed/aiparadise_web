import { LOGIN_PAGE_PATH, verifyLogin } from './session.js';
import { renderUserBar } from './user-bar.js';

const GAME_SCRIPT_PATH = '../games/snake01/snake01.js';
const GAME_STATUS_SELECTOR = '#game-status';

async function requireLogin() {
  let result;
  try {
    result = await verifyLogin();
  } catch {
    window.location.replace(LOGIN_PAGE_PATH);
    return;
  }

  if (!result.valid) {
    window.location.replace(LOGIN_PAGE_PATH);
    return;
  }

  renderUserBar(result);

  try {
    const { initializeSnake01Page } = await import(GAME_SCRIPT_PATH);
    initializeSnake01Page({ username: result.username, nickname: result.nickname });
  } catch (error) {
    console.error('Failed to load snake01 game script:', error);
    const statusElement = document.querySelector(GAME_STATUS_SELECTOR);
    if (statusElement !== null) {
      statusElement.textContent = `游戏加载失败：${error instanceof Error ? error.message : String(error)}`;
    }
  }
}

renderUserBar();
requireLogin();
