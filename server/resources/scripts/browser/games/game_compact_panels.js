/** 窄屏或中等宽度的触屏设备使用收纳面板。 */
const COMPACT_VIEW = "(max-width: 760px), (max-width: 960px) and (pointer: coarse)";

/**
 * 登录后显示游戏，并在窄屏展开指定的初始面板。
 * @param {string} initialPanelId 首次展开的面板 ID，默认打开对局控制。
 */
export function initializeGamePanels(initialPanelId = "game-controls") {
  const layout = document.querySelector(".game-layout");
  const controls = document.getElementById("game-controls");
  const reopen = document.createElement("button");
  reopen.className = "button game-controls-reopen";
  reopen.type = "button";
  reopen.textContent = "展开对局控制";
  reopen.setAttribute("aria-controls", controls.id);
  reopen.addEventListener("click", () => {
    layout.removeAttribute("data-controls-collapsed");
    controls.focus({ preventScroll: true });
  });
  controls.tabIndex = -1;
  controls.after(reopen);
  layout.parentElement.hidden = false;

  if (typeof HTMLElement.prototype.showPopover !== "function") return;

  const viewport = matchMedia(COMPACT_VIEW);
  const panels = [...layout.querySelectorAll(".game-panel-nav button")].map((trigger) => {
    const panel = document.getElementById(trigger.getAttribute("popovertarget"));
    const close = document.createElement("button");
    close.type = "button";
    close.className = "button game-panel-close";
    close.textContent = "收起";
    close.setAttribute("aria-label", `收起${trigger.textContent}`);
    close.setAttribute("popovertarget", panel.id);
    close.setAttribute("popovertargetaction", "hide");
    close.autofocus = true;
    panel.prepend(close);
    return panel;
  });

  /** 窗口或设备方向变化时恢复适合当前宽度的布局。 */
  function updateLayout() {
    layout.parentElement.toggleAttribute("data-compact-game", viewport.matches);
    for (const panel of panels) {
      if (viewport.matches) panel.setAttribute("popover", "auto");
      else panel.removeAttribute("popover");
    }
  }

  const settings = document.getElementById("game-settings");
  settings.addEventListener("invalid", () => {
    if (settings.hasAttribute("popover") && !settings.matches(":popover-open")) {
      settings.showPopover();
    }
  }, true);
  viewport.addEventListener("change", updateLayout);
  updateLayout();
  if (viewport.matches) layout.querySelector(`.game-panel-nav [popovertarget="${initialPanelId}"]`).click();
}

/** 开局成功后收起对局控制，保留用于回放等操作的重新展开入口。 */
export function collapseGameControls() {
  const controls = document.getElementById("game-controls");
  const compact = controls.hasAttribute("popover");
  const focused = controls.contains(document.activeElement);
  if (compact && controls.matches(":popover-open")) controls.hidePopover();
  controls.parentElement.setAttribute("data-controls-collapsed", "");
  if (!compact && focused) controls.nextElementSibling.focus({ preventScroll: true });
}
