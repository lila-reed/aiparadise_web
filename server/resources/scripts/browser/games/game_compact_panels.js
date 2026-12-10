/** 窄屏或中等宽度的触屏设备使用收纳面板。 */
const COMPACT_VIEW = "(max-width: 760px), (max-width: 960px) and (pointer: coarse)";

/** 用原生弹出层切换面板，保留原来的表单、事件和桌面布局。 */
function initializeCompactPanels() {
  const layout = document.querySelector(".game-layout");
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
}

if (typeof HTMLElement.prototype.showPopover === "function") initializeCompactPanels();
