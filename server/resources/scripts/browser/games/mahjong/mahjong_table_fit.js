const TILE_ASPECT = 4 / 3;
const FIT_PRECISION = 0.1;
const RIVER_PADDING = 4;
const DISCARD_ARROW_PADDING = 2;
const DISCARD_ARROW_HEIGHT = .5;
const ROUNDING_ALLOWANCE = .5;
const RIVER_SPARSE_COUNT = 8;
const RIVER_FULL_COUNT = 22;
const RIVER_SPARSE_BOOST = .25;
const MELD_SCALE = 1.3;
const HUD_CLEARANCE = 4;
const EXPECTED_MELD_GROUPS = [4, 4];

/** 从未旋转的布局尺寸读取牌的首选宽度，避免竖持设备模拟横屏时宽高互换。 */
function preferredTile(area, variable = null) {
  const probe = document.createElement("span");
  probe.className = "mj-tile";
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none";
  if (variable) probe.style.width = `var(${variable})`;
  area.append(probe);
  const width = probe.offsetWidth;
  probe.remove();
  return width;
}

/** 在可用区域内保留尽可能大的统一牌宽。 */
function fittedTile(preferred, fits) {
  if (fits(preferred)) return preferred;
  let low = 0;
  let high = preferred;
  while (high - low > FIT_PRECISION) {
    const width = (low + high) / 2;
    if (fits(width)) low = width;
    else high = width;
  }
  return low;
}

/** 自家和对家按行换行，两侧按列换列，牌河顶部都预留最近弃牌的箭头空间。 */
function riverFits({ count, width, height, gap, side }, tile) {
  const arrowSpace = DISCARD_ARROW_PADDING + tile * DISCARD_ARROW_HEIGHT;
  const availableWidth = width - RIVER_PADDING;
  const availableHeight = height - RIVER_PADDING - arrowSpace;
  const lineLength = side ? availableHeight : availableWidth;
  const crossSize = side ? availableWidth : availableHeight;
  const perLine = Math.floor((lineLength + gap) / (tile + gap));
  if (perLine < 1) return false;
  const lines = Math.ceil(count / perLine);
  return lines * tile * TILE_ASPECT + (lines - 1) * gap <= crossSize;
}

/** 按整组换行或换列，三个旋转后的鸣牌框共用相同的组内占位。 */
function meldFits({ groups, width, height, gap, side }, tile) {
  const lineLength = side ? height : width;
  const crossSize = side ? width : height;
  let lines = 1;
  let used = 0;
  for (const length of groups) {
    const size = length * tile;
    if (size > lineLength) return false;
    if (used && used + gap + size > lineLength) {
      lines++;
      used = size;
    } else used += (used ? gap : 0) + size;
  }
  return lines * tile * TILE_ASPECT + (lines - 1) * gap <= crossSize;
}

/** 读取固定牌区的未旋转宽度、高度和牌间距。 */
function areaSize(area) {
  const style = getComputedStyle(area);
  return {
    width: parseFloat(style.width) - ROUNDING_ALLOWANCE,
    height: parseFloat(style.height) - ROUNDING_ALLOWANCE,
    gap: parseFloat(style.columnGap),
  };
}

/** 检查两个未旋转牌桌区块在横向是否相交。 */
function sharesTableColumns(left, right) {
  return left.offsetLeft < right.offsetLeft + right.offsetWidth
    && right.offsetLeft < left.offsetLeft + left.offsetWidth;
}

/** 只移动右侧与操作区相交的牌区，其他牌区可延伸到手牌上方。 */
function fitRightSeatHud(table, seats) {
  const leftRiver = seats.find(({ zone }) => zone.dataset.position === "self")?.river;
  const rightSeat = seats.find(({ zone }) => zone.dataset.position === "next");
  if (!leftRiver || !rightSeat) return;
  const baseline = leftRiver.offsetTop + leftRiver.offsetHeight;
  const previousLift = parseFloat(table.style.getPropertyValue("--table-right-meld-lift")) || 0;
  const meldBottom = parseFloat(getComputedStyle(rightSeat.melds).top) + rightSeat.melds.offsetHeight / 2 + previousLift;
  let clearance = 0;
  let meldLift = 0;
  for (const hud of table.querySelectorAll(".mj-play-controls, .mj-mini-state")) {
    if (!hud.offsetWidth || !hud.offsetHeight) continue;
    if (sharesTableColumns(rightSeat.river, hud)) clearance = Math.max(clearance, baseline - hud.offsetTop + HUD_CLEARANCE);
    if (sharesTableColumns(rightSeat.melds, hud)) meldLift = Math.max(meldLift, meldBottom - hud.offsetTop + HUD_CLEARANCE);
  }
  table.style.setProperty("--table-right-river-clearance", `${clearance}px`);
  table.style.setProperty("--table-right-meld-lift", `${meldLift}px`);
}

/** 牌区按桌面和操作区定位，同类牌按实际张数共用尺寸。 */
export function fitMahjongSeatTiles(table, seats) {
  const preferred = preferredTile(table, "--river-tile");
  fitRightSeatHud(table, seats);
  const rivers = [];
  const meldAreas = [];
  for (const { zone, river, melds, meldGroups, revealedHand } of seats) {
    const side = zone.dataset.position === "previous" || zone.dataset.position === "next";
    rivers.push({ ...areaSize(river), side, count: river.querySelectorAll(".mj-river-cell").length });
    if (melds.hidden) continue;
    const groups = [...meldGroups.children].map(group => group.childElementCount);
    if (melds.hasAttribute("data-revealed")) {
      if (groups.length) meldAreas.push({ ...areaSize(meldGroups), side, groups });
      if (revealedHand.childElementCount) meldAreas.push({
        ...areaSize(revealedHand), side, groups: Array(revealedHand.childElementCount).fill(1),
      });
    } else meldAreas.push({ ...areaSize(melds), side, groups, expected: true });
  }
  const mostDiscards = Math.max(...rivers.map(area => area.count));
  const sparse = Math.max(0, Math.min(1, (RIVER_FULL_COUNT - mostDiscards) / (RIVER_FULL_COUNT - RIVER_SPARSE_COUNT)));
  const riverTile = fittedTile(preferred * (1 + RIVER_SPARSE_BOOST * sparse),
    size => rivers.every(area => !area.count || riverFits(area, size)));
  const meldTile = fittedTile(preferred * MELD_SCALE, size => meldAreas.every(area =>
    (!area.expected || meldFits({ ...area, groups: EXPECTED_MELD_GROUPS }, size)) && meldFits(area, size)));
  table.style.setProperty("--table-river-fit", `${riverTile}px`);
  table.style.setProperty("--table-meld-fit", `${meldTile}px`);
}

/** 将自己的鸣牌和手牌放进同一行，并扣除摸牌及鸣牌之间的间距。 */
export function fitMahjongHand(hand) {
  hand.style.removeProperty("--tile");
  const count = hand.querySelectorAll(".mj-tile").length;
  if (!count) return;
  const reservedWidth = [...hand.children].reduce((width, child) => {
    const style = getComputedStyle(child);
    return width + parseFloat(style.marginLeft) + parseFloat(style.marginRight)
      + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth);
  }, 2);
  const size = Math.min(preferredTile(hand), (hand.clientWidth - reservedWidth) / count);
  hand.style.setProperty("--tile", `${Math.max(0, size)}px`);
}
