import { DIRECTION } from './bill_summary.js';

/** 文件类型同时用作分类和来源标签。 */
export const BILL_SOURCE = Object.freeze({
  /** 支付宝交易明细 CSV。 */
  ALIPAY: '支付宝',
  /** 微信支付交易明细 XLSX。 */
  WECHAT: '微信',
  /** 招商银行交易流水 PDF。 */
  CMB: '招商银行',
});

const INVALID_ORDER_ID_VALUES = new Set(['', '/', '-', '--', '---', '无', '暂无', '无订单号', 'null', 'undefined', 'n/a', 'na']);
const DATE_LENGTH = 10;
const CARD_PATTERN = /([\u4e00-\u9fa5]+银行|招行)(?:储蓄卡|借记卡|信用卡|银行卡)?\s*[（(]?\s*(?:尾号)?\s*(\d{4})(?!\d)/g;
const INACTIVE_STATUS = /失败|关闭|撤销|取消|处理中/;
const WITHDRAWAL_FEE = /^服务费\s*[:：]?\s*[¥￥]?\s*(\d+)(?:\.(\d{1,2}))?\s*元?$/;
const CENTS_PER_YUAN = 100;

/** 同一文件类型内部去重时忽略首尾空白和 Unicode 表示差异。 */
function normalizeField(value) {
  return String(value ?? '').trim().normalize('NFC');
}

/** 有效订单号按收支方向区分。银行流水用完整交易字段匹配，跨账期页码可能变化。 */
function getMergeKey(row, kind) {
  const orderId = normalizeField(row.orderId);
  if (!INVALID_ORDER_ID_VALUES.has(orderId.toLowerCase())) {
    return JSON.stringify([kind, 'order', orderId, normalizeField(row.direction)]);
  }
  const fields = Object.keys(row).filter(key => key !== 'pageNumber' && key !== 'orderId').sort();
  return JSON.stringify([kind, 'details', fields.map(key => [key, normalizeField(row[key])])]);
}

/** 本方银行卡按银行名和尾号匹配，不从对手账号、备注或订单号推断。 */
function cardKey(kind, row) {
  if (kind === BILL_SOURCE.CMB) {
    return /^\d{4}$/.test(row.accountLast4) ? BILL_SOURCE.CMB + row.accountLast4 : '';
  }
  const cards = [...(row.paymentMethod ?? '').matchAll(CARD_PATTERN)];
  if (cards.length !== 1) return '';
  const [, bank, tail] = cards[0];
  return (bank === '招行' ? BILL_SOURCE.CMB : bank) + tail;
}

/** 明确的钱包存取才可判为内部转账，返回预期的银行卡方向。普通转账、消费和还款沿用原方向。 */
function transferDirection({ kind, row }) {
  const { category, description, status } = row;
  if (/退款/.test(status)) return '';
  if (kind === BILL_SOURCE.WECHAT) {
    if (/^(零钱提现|零钱通转出(?:到银行卡)?)$/.test(category)) return DIRECTION.INCOME;
    if (/^(零钱充值|零钱通转入)$/.test(category)) return DIRECTION.EXPENSE;
  }
  if (kind === BILL_SOURCE.ALIPAY) {
    if (/^(余额提现|支付宝提现|提现)$/.test(category) ||
        (category === '账户存取' && /提现|转出到银行卡/.test(description)) ||
        /^余额宝[-－]?转出到银行卡/.test(description)) return DIRECTION.INCOME;
    if (/^(余额充值|支付宝充值|充值)$/.test(category) ||
        (category === '账户存取' && /充值|转入/.test(description)) ||
        /^(余额宝[-－]?转入|支付宝余额充值|银行卡转入余额)/.test(description)) return DIRECTION.EXPENSE;
  }
  return '';
}

/** 微信部分提现的账面金额含手续费，银行实际入账为扣费后的金额。 */
function withdrawalFee({ kind, row }) {
  if (kind !== BILL_SOURCE.WECHAT || row.category !== '零钱提现' || /退款/.test(row.status)) return 0;
  const match = WITHDRAWAL_FEE.exec(row.note);
  if (!match) return 0;
  const cents = Number(match[1]) * CENTS_PER_YUAN + Number((match[2] ?? '').padEnd(2, '0'));
  return cents < row.amountCents ? cents : 0;
}

/** 每一侧只记录唯一候选，遇到第二个候选后标为歧义。 */
function remember(matches, entry, candidate) {
  matches.set(entry, matches.has(entry) ? null : candidate);
}

/** 同卡同日同额内，逐对校验时间和方向，双方互为唯一候选才合并。 */
function pairUnique(left, right, bank, exact) {
  const matches = new Map();
  for (const primary of left) {
    if (primary.absorbed || primary.matched) continue;
    for (const other of right) {
      if (other.absorbed) continue;
      const a = primary.row;
      const b = other.row;
      const timed = a.time.length > DATE_LENGTH && b.time.length > DATE_LENGTH;
      if (timed !== exact || (timed && a.time !== b.time)) continue;
      if (!bank && primary.transfer && other.transfer && primary.transfer !== other.transfer) continue;
      const direction = bank && primary.transfer ? primary.transfer : a.direction;
      if (direction !== b.direction && direction !== DIRECTION.NEUTRAL && b.direction !== DIRECTION.NEUTRAL) continue;
      remember(matches, primary, other);
      remember(matches, other, primary);
    }
  }
  for (const primary of left) {
    const other = matches.get(primary);
    if (!other || matches.get(other) !== primary) continue;
    const direction = bank && primary.transfer ? DIRECTION.INTERNAL :
      primary.row.direction === DIRECTION.NEUTRAL ? other.row.direction : primary.row.direction;
    primary.row = { ...primary.row, direction };
    if (!bank) {
      primary.transfer ||= other.transfer;
      primary.fee ||= other.fee;
    } else if (primary.fee) {
      primary.row.transferFeeCents = primary.fee;
    }
    primary.origins.push(...other.origins);
    primary.matched = true;
    other.absorbed = true;
  }
}

/** 先合并支付宝与微信，再由两种钱包共同参与银行匹配，避免按导入顺序抢占银行流水。 */
function matchSources(entries) {
  for (const entry of entries) {
    entry.transfer = transferDirection(entry);
    entry.fee = withdrawalFee(entry);
  }
  for (const bank of [false, true]) {
    const groups = new Map();
    for (const entry of entries) {
      const { row, kind } = entry;
      if (entry.absorbed || !kind || (row.currency && row.currency !== 'CNY')) continue;
      if (INACTIVE_STATUS.test(row.status) || (!bank && kind === BILL_SOURCE.CMB)) continue;
      const card = cardKey(kind, row);
      if (!card) continue;
      const amount = row.amountCents - (bank ? entry.fee : 0);
      const key = JSON.stringify([row.time.slice(0, DATE_LENGTH), amount, card]);
      if (!groups.has(key)) groups.set(key, { left: [], right: [] });
      const group = groups.get(key);
      entry.matched = false;
      if (kind === (bank ? BILL_SOURCE.CMB : BILL_SOURCE.WECHAT)) group.right.push(entry);
      else group.left.push(entry);
    }
    for (const { left, right } of groups.values()) {
      if (!left.length || !right.length) continue;
      pairUnique(left, right, bank, true);
      pairUnique(left, right, bank, false);
    }
  }
}

/**
 * 先合并同来源重叠文件，再按支付宝、微信、招行的优先级跨平台匹配。文件内相同记录按出现序号一一对应。
 * @param {Array} sources 已勾选文件，name 为文件名，kind 为 BILL_SOURCE，fileIndex 为导入序号，
 * rows 为原始明细。省略 kind 时沿用单一来源的原始行格式。
 * @returns {object} rows 为合并结果，duplicateCount 为减少的交易数。带来源的行中
 * origins 保存各个文件的 kind、name、fileIndex、原始 row，分类附带来源以隔离同名分类。
 */
export function mergeBills(sources) {
  const groups = new Map();
  const entries = [];
  let totalInputCount = 0;
  for (const [index, source] of sources.entries()) {
    const { name, kind, fileIndex = index + 1 } = source;
    const counts = new Map();
    totalInputCount += source.rows.length;
    for (const row of source.rows) {
      const key = getMergeKey(row, kind);
      const occurrence = counts.get(key) ?? 0;
      counts.set(key, occurrence + 1);
      if (!groups.has(key)) groups.set(key, []);
      const group = groups.get(key);
      if (!group[occurrence]) {
        const entry = { kind, row, origins: [], absorbed: false };
        group.push(entry);
        entries.push(entry);
      }
      // 同一平台的最新导入版本优先，但所有来源均可追溯。
      const entry = group[occurrence];
      entry.row = row;
      if (kind) entry.origins.push({ kind, name, fileIndex, row });
    }
  }
  matchSources(entries);
  const rows = [];
  for (const { row, kind, origins, absorbed } of entries) {
    if (absorbed) continue;
    rows.push(kind ? { ...row, category: `${row.category} · ${kind}`, origins } : row);
  }
  return { rows, duplicateCount: totalInputCount - rows.length };
}
