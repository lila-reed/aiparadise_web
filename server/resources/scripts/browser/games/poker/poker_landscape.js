/** 在当前牌局切换横屏牌桌，并在支持时请求原生全屏和方向锁定。 */
export function initializePokerLandscape() {
  const board = document.getElementById("poker-board");
  const button = document.getElementById("toggle-landscape");
  const page = board.closest("main");
  const touchDevice = matchMedia("(pointer: coarse)");
  const orientation = screen.orientation;
  let requestingFullscreen = false;
  let ownsFullscreen = false;
  let scrollBefore = 0;

  /** 更新横屏布局和切换按钮，沿用当前对局的 DOM。 */
  function setLandscape(enabled) {
    board.toggleAttribute("data-landscape", enabled);
    button.textContent = enabled ? "退出横屏" : "横屏模式";
    button.setAttribute("aria-pressed", String(enabled));
  }

  /** 回到进入横屏前的页面位置。 */
  function leaveLandscape() {
    if (!board.hasAttribute("data-landscape")) return;
    setLandscape(false);
    if (ownsFullscreen && document.fullscreenElement === page) {
      ownsFullscreen = false;
      void document.exitFullscreen().catch(() => {});
    }
    window.scrollTo(0, scrollBefore);
    button.focus({ preventScroll: true });
  }

  /** 优先使用触屏设备的原生横屏，失败时保留页面内的横屏布局。 */
  async function enterLandscape() {
    scrollBefore = window.scrollY;
    for (const panel of page.querySelectorAll("[popover]")) {
      if (panel.matches(":popover-open")) panel.hidePopover();
    }
    setLandscape(true);
    button.focus({ preventScroll: true });
    if (requestingFullscreen || document.fullscreenElement || !document.fullscreenEnabled
      || !touchDevice.matches || typeof orientation?.lock !== "function") return;

    requestingFullscreen = true;
    try {
      await page.requestFullscreen();
      if (document.fullscreenElement !== page) return;
      if (!board.hasAttribute("data-landscape")) {
        await document.exitFullscreen();
        return;
      }
      ownsFullscreen = true;
      await orientation.lock("landscape");
    } catch {
      // 浏览器拒绝全屏或方向锁定时，由页面布局旋转牌桌。
    } finally {
      requestingFullscreen = false;
    }
  }

  button.addEventListener("click", () => {
    if (board.hasAttribute("data-landscape")) leaveLandscape();
    else void enterLandscape();
  });
  document.addEventListener("fullscreenchange", () => {
    if (!ownsFullscreen || document.fullscreenElement === page) return;
    ownsFullscreen = false;
    leaveLandscape();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !board.hasAttribute("data-landscape")) return;
    event.preventDefault();
    leaveLandscape();
  });
}
