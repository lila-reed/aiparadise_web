const CLOCK_REFRESH_MS = 1000;
const BOARD_FIT_STEPS = 6;
const BOARD_UI_MIN_SCALE = 0.6;
const FULL_BATTERY_PERCENT = 100;
const HIGH_BATTERY_PERCENT = 75;
const MEDIUM_BATTERY_PERCENT = 35;
const BATTERY_ICONS = new URL("../../../../image/common/battery_status.svg", import.meta.url);

/** 充电中优先显示闪电图标，其余状态按剩余百分比划分。 */
function batteryIcon(percent, charging) {
  if (charging) return "charging";
  if (percent === FULL_BATTERY_PERCENT) return "full";
  if (percent >= HIGH_BATTERY_PERCENT) return "high";
  if (percent >= MEDIUM_BATTERY_PERCENT) return "medium";
  return percent > 0 ? "low" : "empty";
}

/** 监听系统电量与浏览器网络状态，并只在横屏时刷新本地时钟。 */
function initializeDeviceStatus() {
  const batteryStatus = document.getElementById("poker-battery-status");
  const batteryValue = document.getElementById("poker-battery-value");
  const batteryGraphic = batteryStatus.querySelector("svg");
  const batterySymbol = batteryGraphic.querySelector("use");
  const clock = document.getElementById("poker-local-time");
  const networkStatus = document.getElementById("poker-network-status");
  const clockFormat = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  let timer;

  /** 按浏览器报告的在线状态更新标签。 */
  function updateNetwork() {
    const online = navigator.onLine;
    networkStatus.textContent = online ? "在线" : "离线";
    networkStatus.toggleAttribute("data-offline", !online);
  }

  /** 以设备时区显示当前时间。 */
  function updateClock() {
    const time = clockFormat.format(new Date());
    if (clock.dateTime === time) return;
    clock.dateTime = time;
    clock.textContent = time;
  }

  /** 电量接口被拒绝或不可用时提供明确状态。 */
  async function watchBattery() {
    try {
      const battery = await navigator.getBattery?.();
      if (battery) {
        /** 同步当前电量和充电状态。 */
        function updateBattery() {
          const percent = Math.round(battery.level * FULL_BATTERY_PERCENT);
          const charging = battery.charging && battery.level < 1;
          const label = charging ? "充电中" : battery.charging ? "已充满" : "未充电";
          batterySymbol.setAttribute("href", `${BATTERY_ICONS.href}#${batteryIcon(percent, charging)}`);
          batteryGraphic.removeAttribute("hidden");
          batteryValue.textContent = `${percent}%`;
          batteryStatus.setAttribute("aria-label", `电量 ${percent}%，${label}`);
          batteryStatus.title = batteryStatus.getAttribute("aria-label");
        }
        battery.addEventListener("levelchange", updateBattery);
        battery.addEventListener("chargingchange", updateBattery);
        updateBattery();
        return;
      }
    } catch {
      // 浏览器可能限制页面读取电量。
    }
    batteryValue.textContent = "电量不可用";
    batteryStatus.setAttribute("aria-label", batteryValue.textContent);
  }

  window.addEventListener("online", updateNetwork);
  window.addEventListener("offline", updateNetwork);
  updateNetwork();
  void watchBattery();
  return (visible) => {
    clearInterval(timer);
    if (visible) {
      updateClock();
      timer = setInterval(updateClock, CLOCK_REFRESH_MS);
    }
  };
}

/** 手牌或操作区占用高度变化时，调整牌桌信息和出牌区布局。 */
function initializeBoardFit(page) {
  const viewport = page.querySelector(".board-play-area");
  const content = page.querySelector(".board-play-content");
  const stage = content.querySelector(".table-stage");
  const handPanel = content.querySelector(".hand-panel");
  let pendingFrame = 0;

  /** 压缩排布时，检查同一侧的头像和手牌信息是否互相遮挡。 */
  function overlaps(first, second) {
    if (!first || !second) return false;
    const a = first.getBoundingClientRect();
    const b = second.getBoundingClientRect();
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  /** 只缩放头像和文字，不改变桌面牌组的牌面大小。 */
  function fits(scale) {
    stage.style.setProperty("--table-ui-scale", scale);
    if (stage.scrollHeight > stage.clientHeight || viewport.scrollHeight > viewport.clientHeight) return false;
    if (!stage.hasAttribute("data-dense-table")) return true;
    const west = stage.querySelector('.seat[data-landscape-position="west"]');
    const east = stage.querySelector('.seat[data-landscape-position="east"]');
    return !overlaps(west, stage.querySelector("#viewer-seat"))
      && !overlaps(east, stage.querySelector(".table-hand-info"));
  }

  /** 优先保留原始大小，空间不足时寻找能容纳完整牌桌的最大缩放。 */
  function fitBoard() {
    pendingFrame = 0;
    if (!page.hasAttribute("data-landscape") || !viewport.clientHeight) {
      stage.style.removeProperty("--table-ui-scale");
      stage.removeAttribute("data-dense-table");
      return;
    }
    stage.removeAttribute("data-dense-table");
    if (fits(1)) return;
    if (!fits(BOARD_UI_MIN_SCALE)) {
      stage.setAttribute("data-dense-table", "");
      if (fits(1)) return;
    }
    let low = 0;
    let high = 1;
    for (let step = 0; step < BOARD_FIT_STEPS; step++) {
      const scale = (low + high) / 2;
      if (fits(scale)) low = scale;
      else high = scale;
    }
    fits(Math.max(low, 1 / (2 ** BOARD_FIT_STEPS)));
  }

  /** 将同一帧内的尺寸和出牌变化合并测量。 */
  function scheduleFit() {
    if (!pendingFrame) pendingFrame = requestAnimationFrame(fitBoard);
  }
  const observer = new ResizeObserver(scheduleFit);
  for (const item of [viewport, stage, handPanel]) {
    observer.observe(item);
  }
  new MutationObserver(scheduleFit).observe(stage.querySelector("#table-cards"), { childList: true });
  return fitBoard;
}

/**
 * 默认展示横屏牌桌，并在触屏设备首次交互时进入原生全屏。
 * @param {(() => void)|undefined} updateGamePanels 同步普通布局与横屏浮层。
 */
export function initializePokerLandscape(updateGamePanels) {
  const button = document.getElementById("toggle-landscape");
  const page = button.closest("main");
  const touchDevice = matchMedia("(pointer: coarse)");
  const orientation = screen.orientation;
  const updateDeviceClock = initializeDeviceStatus();
  const fitBoard = initializeBoardFit(page);
  let requestingFullscreen = false;
  let ownsFullscreen = false;
  let scrollBefore = 0;

  /** 更新横屏布局和切换按钮，沿用当前对局的 DOM。 */
  function setLandscape(enabled) {
    for (const panel of page.querySelectorAll(":popover-open")) panel.hidePopover();
    page.toggleAttribute("data-landscape", enabled);
    updateGamePanels?.();
    updateDeviceClock(enabled);
    fitBoard();
    button.textContent = enabled ? "退出横屏" : "横屏模式";
    button.setAttribute("aria-pressed", String(enabled));
  }

  /** 回到进入横屏前的页面位置。 */
  function leaveLandscape() {
    if (!page.hasAttribute("data-landscape")) return;
    setLandscape(false);
    if (ownsFullscreen && document.fullscreenElement === page) {
      ownsFullscreen = false;
      void document.exitFullscreen().catch(() => {});
    }
    window.scrollTo(0, scrollBefore);
    button.focus({ preventScroll: true });
  }

  /** 用当前用户手势申请全屏，再按浏览器能力锁定横屏方向。 */
  async function requestLandscapeFullscreen(panel = null) {
    if (requestingFullscreen || document.fullscreenElement || !document.fullscreenEnabled
      || !page.hasAttribute("data-landscape") || !touchDevice.matches || typeof page.requestFullscreen !== "function") return;

    requestingFullscreen = true;
    try {
      await page.requestFullscreen();
      if (document.fullscreenElement !== page) return;
      if (!page.hasAttribute("data-landscape")) {
        await document.exitFullscreen();
        return;
      }
      ownsFullscreen = true;
      if (panel?.hasAttribute("popover") && !page.querySelector(":popover-open, dialog[open]")) panel.showPopover();
      await orientation?.lock?.("landscape");
    } catch {
      // 浏览器拒绝全屏或方向锁定时，由页面布局旋转牌桌。
    } finally {
      requestingFullscreen = false;
    }
  }

  button.addEventListener("click", () => {
    if (page.hasAttribute("data-landscape")) {
      leaveLandscape();
    } else {
      scrollBefore = window.scrollY;
      setLandscape(true);
      button.focus({ preventScroll: true });
      void requestLandscapeFullscreen();
    }
  });
  page.addEventListener("click", (event) => {
    if (!event.isTrusted || button.contains(event.target) || event.target.closest("dialog")) return;
    const keepPanel = !event.target.closest('button[type="submit"], [popovertargetaction]');
    const panel = keepPanel ? event.target.closest(":popover-open") : null;
    void requestLandscapeFullscreen(panel);
  });
  document.addEventListener("fullscreenchange", () => {
    if (!ownsFullscreen || document.fullscreenElement === page) return;
    ownsFullscreen = false;
    leaveLandscape();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !page.hasAttribute("data-landscape")
      || page.querySelector("dialog[open], :popover-open")) return;
    event.preventDefault();
    leaveLandscape();
  });
  setLandscape(true);
  if (navigator.userActivation?.isActive) void requestLandscapeFullscreen();
}
