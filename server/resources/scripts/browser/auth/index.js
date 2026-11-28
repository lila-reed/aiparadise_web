import { verifyLogin } from './session.js';
import { renderUserBar } from './user-bar.js';

async function initializePortal() {
  try {
    const result = await verifyLogin();
    renderUserBar(result.valid ? result : undefined);
  } catch {
    renderUserBar(undefined);
  }
}

initializePortal();
