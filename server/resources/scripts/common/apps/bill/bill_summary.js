/** 合并后的收支方向，内部转账和中性流水均保留原分类。 */
export const DIRECTION = Object.freeze({
  /** 实际收入。 */
  INCOME: '收入',
  /** 购入商品或服务等支出。 */
  EXPENSE: '支出',
  /** 不参与结余计算的流水。 */
  NEUTRAL: '不计收支',
  /** 内部账户之间的资金转移。 */
  INTERNAL: '内部转账',
});

const REFUNDED = '退款成功';
const VOID_STATUS = /关闭|失败|已取消|已撤销/;
const MISSING_ID = /^(?:-+|\/+|无)$/;
const DATE_LENGTH = 10;
const MONTH_LENGTH = 7;

/** 按主来源、有效的商家订单号和同一交易对方关联原单。 */
function merchantKey(row) {
  if (!row.merchantOrderId || MISSING_ID.test(row.merchantOrderId) || !row.counterparty) return null;
  return JSON.stringify([row.counterparty, row.merchantOrderId, row.origins?.[0]?.kind]);
}

/** 金额全程以分计算，超出安全整数范围时报错，避免输出近似值。 */
function addCents(left, right) {
  const result = left + right;
  if (!Number.isSafeInteger(result)) throw new RangeError('金额超出精确计算范围');
  return result;
}

/**
 * 在筛选前一次性关联整份账单的退款。仅当原单唯一、退款不早于原单且合计不超额才抵扣。
 * @returns {Array} 明细副本。netCents 为计入对应收支组的分值，refundCents 为原支出已退分值，
 * unmatchedRefund 表示无法可靠关联的退款。原始 amountCents 和交易顺序保持不变。
 */
export function prepareBill(rows) {
  const entries = rows.map(row => ({
    ...row, netCents: row.amountCents, refundCents: 0,
    unmatchedRefund: row.direction === DIRECTION.NEUTRAL && row.status === REFUNDED,
  }));
  const expenses = new Map();
  const refunds = new Map();
  for (const row of entries) {
    if (row.direction !== DIRECTION.NEUTRAL && VOID_STATUS.test(row.status)) row.netCents = 0;
    const key = merchantKey(row);
    if (!key) continue;
    if (row.direction === DIRECTION.EXPENSE) {
      // 重复的商家订单号不能用于判断某一笔退款属于哪笔支出。
      expenses.set(key, expenses.has(key) ? null : row);
    } else if (row.unmatchedRefund) {
      if (!refunds.has(key)) refunds.set(key, []);
      refunds.get(key).push(row);
    }
  }
  for (const [key, group] of refunds) {
    const expense = expenses.get(key);
    if (!expense || group.some(row => row.time < expense.time)) continue;
    const total = group.reduce((sum, row) => addCents(sum, row.amountCents), 0);
    if (total > expense.amountCents) continue;
    expense.refundCents = total;
    expense.netCents = Math.max(0, expense.netCents - total);
    for (const row of group) row.unmatchedRefund = false;
  }
  return entries;
}

/** 新建汇总。笔数按原始交易行统计，金额以分为单位。 */
function emptyTotals() {
  return {
    /** 全部流水笔数。 */
    count: 0,
    /** 收入笔数。 */
    incomeCount: 0,
    /** 支出笔数。 */
    expenseCount: 0,
    /** 中性流水笔数。 */
    neutralCount: 0,
    /** 内部转账笔数。 */
    internalCount: 0,
    /** 收入合计。 */
    incomeCents: 0,
    /** 扣除关联退款后的支出。 */
    expenseCents: 0,
    /** 不计收支的原始流水合计。 */
    neutralCents: 0,
    /** 内部转账原始流水合计。 */
    internalCents: 0,
    /** 收入减去支出。 */
    balanceCents: 0,
    /** 关联到筛选范围内原单的退款总额。 */
    refundCents: 0,
  };
}

/** 将一条已关联退款的明细累加到指定汇总。 */
function accumulate(totals, row) {
  totals.count++;
  if (row.direction === DIRECTION.EXPENSE) {
    totals.expenseCount++;
    totals.expenseCents = addCents(totals.expenseCents, row.netCents);
    totals.refundCents = addCents(totals.refundCents, row.refundCents);
  } else if (row.direction === DIRECTION.INCOME) {
    totals.incomeCount++;
    totals.incomeCents = addCents(totals.incomeCents, row.netCents);
  } else if (row.direction === DIRECTION.INTERNAL) {
    totals.internalCount++;
    totals.internalCents = addCents(totals.internalCents, row.netCents);
  } else {
    totals.neutralCount++;
    totals.neutralCents = addCents(totals.neutralCents, row.netCents);
  }
  totals.balanceCents = totals.incomeCents - totals.expenseCents;
}

/** 分组结果用 key 标记分类名或所在的自然月 / 日。 */
function groupFor(groups, key) {
  if (!groups.has(key)) groups.set(key, { key, ...emptyTotals() });
  return groups.get(key);
}

/** 按共用的账单筛选条件提取明细，数组条件内为 OR、不同字段之间为 AND。 */
export function filterBill(entries, filters = {}) {
  const {
    startDate, endDate, category, categories, counterparties, direction,
  } = filters;
  if (startDate && endDate && startDate > endDate) throw new RangeError('开始日期不能晚于结束日期');
  const selectedCategories = new Set(Array.isArray(categories) ? categories : []);
  const selectedCounterparties = new Set(Array.isArray(counterparties) ? counterparties : []);
  if (category) selectedCategories.add(category);
  return entries.filter(row => {
    const date = row.time.slice(0, DATE_LENGTH);
    return (!startDate || date >= startDate) && (!endDate || date <= endDate) &&
      (!direction || direction === row.direction) &&
      (!selectedCategories.size || selectedCategories.has(row.category)) &&
      (!selectedCounterparties.size || selectedCounterparties.has(row.counterparty ?? ''));
  });
}

/** 返回指定字段的稳定排序副本。 */
function sortRows(rows, field, order, allowedFields) {
  if (!allowedFields.includes(field)) throw new RangeError(`不支持的排序字段: ${field}`);
  if (order !== 'asc' && order !== 'desc') throw new RangeError(`不支持的排序顺序: ${order}`);
  const direction = order === 'asc' ? 1 : -1;
  return [...rows].sort((left, right) => {
    const leftValue = left[field];
    const rightValue = right[field];
    const comparison = leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
    return comparison * direction;
  });
}

/** 按时间、原始金额或退款后的净金额稳定排序明细副本。 */
export function sortBillRows(rows, field = 'time', order = 'desc') {
  return sortRows(rows, field, order, ['time', 'amountCents', 'netCents']);
}

/** 按指定金额或最近交易时间稳定排序对方汇总副本。 */
export function sortCounterparties(groups, field = 'totalCents', order = 'desc') {
  return sortRows(groups, field, order, ['totalCents', 'incomeCents', 'expenseCents', 'lastTime']);
}

/** 对已筛选的明细按交易对象汇总，分类金额使用与对象交易额相同的口径。 */
export function summarizeCounterparties(rows) {
  const groups = new Map();
  for (const row of rows) {
    const group = groupFor(groups, row.counterparty ?? '');
    accumulate(group, row);
    // 最近交易时间包含内部转账和不计收支流水，其分类也保留在列表中。
    if (!group.lastTime || row.time > group.lastTime) group.lastTime = row.time;
    group.categoryAmounts ??= new Map();
    const amount = row.direction === DIRECTION.INCOME || row.direction === DIRECTION.EXPENSE ? row.netCents : 0;
    const previous = group.categoryAmounts.get(row.category) ?? 0;
    group.categoryAmounts.set(row.category, addCents(previous, amount));
  }
  return [...groups.values()].map(({ categoryAmounts, ...group }) => ({
    ...group,
    /** 收入与抵扣关联退款后的支出之和，不包含内部转账和中性流水。 */
    totalCents: addCents(group.incomeCents, group.expenseCents),
    /** 分类名和交易额（分），金额相同按分类名排序。 */
    byCategory: Array.from(categoryAmounts, ([key, totalCents]) => ({ key, totalCents }))
      .sort((a, b) => b.totalCents - a.totalCents || a.key.localeCompare(b.key, 'zh-CN')),
  }));
}

/**
 * 多维筛选 prepareBill 的结果。所有条件取交集，日期使用账单本地日期，含首尾两天。
 * @param {Array} entries 已关联退款的明细。
 * @param {object} [filters] 留空的条件不限。
 * @param {string} [filters.startDate] 起始日 YYYY-MM-DD。
 * @param {string} [filters.endDate] 终止日 YYYY-MM-DD。
 * @param {string} [filters.category] 交易分类。
 * @param {string[]} [filters.categories] 多选交易分类。
 * @param {string[]} [filters.counterparties] 多选交易对方，空字符串匹配空名。
 * @param {string} [filters.direction] 收入、支出、不计收支或内部转账。
 * @param {'month'|'day'} [filters.granularity] 趋势分组粒度。
 * @returns {object} rows 为筛选明细，totals 为合计，byCategory / byCounterparty 为分组汇总，trend 按时间升序。
 */
export function summarizeBill(entries, filters = {}) {
  const overview = summarizeOverview(entries, filters);
  return { ...overview, byCounterparty: summarizeCounterparties(overview.rows) };
}

/** 单独计算概览和图表，避免重算使用独立条件的交易对象列表。 */
export function summarizeOverview(entries, filters = {}) {
  const { granularity = 'month' } = filters;
  const rows = filterBill(entries, filters);
  const totals = emptyTotals();
  const categories = new Map();
  const periods = new Map();
  for (const row of rows) {
    const date = row.time.slice(0, DATE_LENGTH);
    accumulate(totals, row);
    accumulate(groupFor(categories, row.category), row);
    accumulate(groupFor(periods, granularity === 'day' ? date : date.slice(0, MONTH_LENGTH)), row);
  }
  const trend = [...periods.values()].sort((a, b) => a.key.localeCompare(b.key));
  return { rows, totals, byCategory: [...categories.values()], trend };
}
