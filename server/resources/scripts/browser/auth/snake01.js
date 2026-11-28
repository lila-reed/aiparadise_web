import { LOGIN_PAGE_PATH, verifyLogin } from './session.js';
import { renderUserBar } from './user-bar.js';

const GAME_SCRIPT_PATH = '../games/snake01/snake01.js';

async function requireLogin() {
  try {
    const result = await verifyLogin();
    if (!result.valid) {
      window.location.replace(LOGIN_PAGE_PATH);
      return;
    }

    renderUserBar(result, true);
    await import(GAME_SCRIPT_PATH);
  } catch {
    window.location.replace(LOGIN_PAGE_PATH);
  }
}

requireLogin();
