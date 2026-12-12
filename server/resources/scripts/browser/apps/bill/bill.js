import {
  DIRECTION, filterBill, sortBillRows, sortCounterparties, summarizeCounterparties, summarizeOverview,
} from '../../../common/apps/bill/bill_summary.js';
import { SERIES, renderBars, renderTrend, money } from './charts.js';
import { bindBillFiles } from './bill_files.js';
import { createFilters, filterOptions, UNKNOWN_PARTY } from './bill_filters.js';

const DETAIL_PAGE_SIZE = 15;
const PARTY_PAGE_SIZE = 8;
const CATEGORY_PREVIEW_SIZE = 3;
const DEFAULT_PERIOD = 'month';
/** 读取页面控件。 */
const get = id => document.getElementById(id);
let entries = [];
let summary;
let granularity = DEFAULT_PERIOD;

/** 仅用文本节点显示外部文件内容。 */
function cell(row, content, className = '') {
  const td = row.insertCell();
  td.className = className;
  td.textContent = content || '—';
  return td;
}

/** 原始数据先整体排序，再截取当前页。两张表分别保存排序和页码。 */
function pagedTable(section, prefix, pageSize, sort, renderRow) {
  const host = get(section);
  const body = host.querySelector('tbody');
  const picker = host.querySelector('select[id$="-sort"]');
  const prev = get(prefix + 'prev');
  const next = get(prefix + 'next');
  let source = [];
  let ordered = [];
  let page = 1;

  /** 局部重绘表格，切页时不重新计算或排序。 */
  function render() {
    const start = (page - 1) * pageSize;
    const pages = Math.ceil(ordered.length / pageSize);
    body.replaceChildren();
    for (const item of ordered.slice(start, start + pageSize)) renderRow(body.insertRow(), item);
    get(prefix + 'empty').hidden = ordered.length > 0;
    get(prefix + 'count').textContent = `共 ${ordered.length} ${prefix ? '个' : '笔'}`;
    get(prefix + 'page').textContent = `${page} / ${pages}`;
    host.querySelector('.pagination').hidden = pages <= 1;
    prev.disabled = page <= 1;
    next.disabled = page >= pages;
  }

  /** 切换条件或排序后一律回到第一页。 */
  function update(rows) {
    source = rows;
    const [field, order] = picker.value.split('-');
    ordered = sort(source, field, order);
    page = 1;
    render();
  }
  picker.onchange = () => update(source);
  for (const button of [prev, next]) {
    button.onclick = () => {
      page += button === next ? 1 : -1;
      render();
      host.scrollIntoView({ block: 'start' });
    };
  }
  return update;
}

/** 仅展示本次参与合并的原始记录，文件名、交易对象等始终作为文本插入。 */
function showOrigins({ origins, category, direction, transferFeeCents }) {
  const list = get('origins');
  list.replaceChildren();
  const crossPlatform = new Set(origins.map(origin => origin.kind)).size > 1;
  get('origin-note').textContent = crossPlatform
    ? `合并为一笔「${category}」，计入「${direction}」。` +
      (transferFeeCents ? `微信原额含服务费 ${money(transferFeeCents)}，按扣费后到账额匹配。` : '')
    : origins.length > 1 ? '多份账单有相同交易，已去重。' : '此交易来自以下账单。';
  for (const { kind, name, fileIndex, row } of origins) {
    const card = document.createElement('article');
    const title = document.createElement('h3');
    title.textContent = kind + (row.pageNumber ? ` · 第 ${row.pageNumber} 页` : '');
    const file = document.createElement('p');
    file.textContent = `${fileIndex}. ${name}`;
    const data = document.createElement('dl');
    for (const [label, value] of [
      ['交易时间', row.time], ['原始金额', row.direction + ' ' + money(row.amountCents)],
      ['原始分类', row.category], ['交易对方', row.counterparty || UNKNOWN_PARTY],
      ['收付款方式', row.paymentMethod], ['交易状态', row.status],
    ]) {
      const key = document.createElement('dt');
      key.textContent = label;
      const content = document.createElement('dd');
      content.textContent = value || '—';
      data.append(key, content);
    }
    card.append(title, file, data);
    list.append(card);
  }
  get('origin-dialog').showModal();
  get('origin-dialog').scrollTop = 0;
}

get('close-origin').onclick = () => get('origin-dialog').close();
get('origin-dialog').onclose = () => get('origins').replaceChildren();

/** 保留原始金额，并列展示本次计入该组的数值。 */
function renderTransaction(row, item) {
  cell(row, item.time);
  const merchant = cell(row, item.counterparty || UNKNOWN_PARTY, 'merchant');
  const description = document.createElement('small');
  description.textContent = item.description;
  merchant.append(description);
  merchant.title = [item.counterparty, item.description, item.note].filter(Boolean).join('\n');
  cell(row, item.category).title = item.category;
  const tone = SERIES[item.direction];
  cell(row, item.direction, tone);
  cell(row, item.paymentMethod);
  cell(row, item.status);
  cell(row, money(item.amountCents));
  cell(row, money(item.netCents), tone);
  const source = row.insertCell();
  if (item.origins) {
    const button = document.createElement('button');
    button.className = 'text-button';
    button.textContent = '交易来源' + (item.origins.length > 1 ? ` (${item.origins.length})` : '');
    button.onclick = () => showOrigins(item);
    source.append(button);
  } else {
    source.textContent = '—';
  }
}

/** 默认简列交易额最高的分类，展开可查看全部分类及金额。 */
function renderCategories(host, categories) {
  const details = document.createElement('details');
  details.className = 'party-categories';
  const preview = document.createElement('summary');
  preview.textContent = categories.slice(0, CATEGORY_PREVIEW_SIZE).map(item => item.key).join('、');
  if (categories.length > CATEGORY_PREVIEW_SIZE) preview.textContent += ` 等 ${categories.length} 类`;
  details.append(preview);
  for (const category of categories) {
    const line = document.createElement('div');
    const amount = document.createElement('span');
    amount.textContent = money(category.totalCents);
    line.append(category.key, amount);
    details.append(line);
  }
  host.append(details);
}

/** 查看明细时仅复制对象列表的条件及所点选的交易对象。 */
function renderParty(row, item) {
  const name = item.key || UNKNOWN_PARTY;
  const party = cell(row, name, 'party-name');
  if (item.internalCount) {
    const transfers = document.createElement('small');
    transfers.className = 'internal';
    transfers.textContent = `内部转账 ${item.internalCount} 笔 · ${money(item.internalCents)}`;
    party.append(transfers);
  }
  renderCategories(party, item.byCategory);
  cell(row, String(item.count));
  cell(row, money(item.incomeCents), 'income');
  cell(row, money(item.expenseCents), 'expense');
  cell(row, money(item.totalCents), 'total');
  cell(row, item.lastTime);
  const button = document.createElement('button');
  button.className = 'text-button';
  button.textContent = '查看明细';
  button.setAttribute('aria-label', '查看明细 · ' + name);
  button.onclick = () => {
    detailFilters.apply({ ...partyFilters.read(), counterparties: [item.key] });
    get('details').scrollIntoView({ block: 'start' });
  };
  row.insertCell().append(button);
}

const updateDetails = pagedTable('details', '', DETAIL_PAGE_SIZE, sortBillRows, renderTransaction);
const updateParties = pagedTable('parties', 'party-', PARTY_PAGE_SIZE, sortCounterparties, renderParty);
const chartFilters = createFilters('chart-filters', '', refreshCharts);
const partyFilters = createFilters('party-filters', 'party-', refreshParties);
const detailFilters = createFilters('detail-filters', 'detail-', refreshDetails);

/** 交易对象独立过滤，时间范围无效时只清空本表。 */
function refreshParties() {
  const error = get('party-error');
  try {
    updateParties(summarizeCounterparties(filterBill(entries, partyFilters.read())));
    error.hidden = true;
  } catch (reason) {
    updateParties([]);
    get('party-empty').hidden = true;
    error.textContent = reason.message;
    error.hidden = false;
  }
}

/** 按独立的明细条件筛选，错误只影响明细区。 */
function refreshDetails() {
  const error = get('detail-error');
  try {
    updateDetails(filterBill(entries, detailFilters.read()));
    error.hidden = true;
  } catch (reason) {
    updateDetails([]);
    get('empty').hidden = true;
    error.textContent = reason.message;
    error.hidden = false;
  }
}

/** 分类排行的点击仅切换图表分类。 */
function drawBars() {
  renderBars(summary.byCategory, get('ranking').value, category => {
    chartFilters.apply({ ...chartFilters.read(), categories: [category] });
  });
}

/** 仅更新概览和图表，保留两张表的筛选及页码。 */
function refreshCharts() {
  const filters = chartFilters.read();
  const error = get('chart-error');
  try {
    summary = summarizeOverview(entries, { ...filters, granularity });
    error.hidden = true;
    get('results').hidden = false;
  } catch (reason) {
    error.textContent = reason.message;
    error.hidden = false;
    get('results').hidden = true;
    return;
  }
  const { totals } = summary;
  for (const key of ['expense', 'income', 'neutral', 'internal', 'balance']) {
    get(key).textContent = money(totals[key + 'Cents']);
  }
  const refund = totals.refundCents ? ` · 退款 ${money(totals.refundCents)}` : '';
  get('expense-info').textContent = `${totals.expenseCount} 笔${refund}`;
  get('income-info').textContent = `${totals.incomeCount} 笔`;
  get('internal-info').textContent = `${totals.internalCount} 笔 · 不影响结余`;
  get('neutral-info').textContent = `${totals.neutralCount} 笔 · 不影响结余`;
  const ranking = get('ranking');
  ranking.disabled = Boolean(filters.direction);
  ranking.value = filters.direction || (totals.expenseCount ? DIRECTION.EXPENSE :
    totals.incomeCount ? DIRECTION.INCOME : totals.internalCount ? DIRECTION.INTERNAL : DIRECTION.NEUTRAL);
  drawTrend();
  drawBars();
}

/** 按月和按日切换不重置其他图表或表格。 */
function drawTrend() {
  const { totals, trend } = summary;
  const onlyTransfers = totals.count > 0 && !totals.incomeCount && !totals.expenseCount;
  renderTrend(trend, granularity, get('direction').value || (onlyTransfers ? get('ranking').value : ''));
}

/** 三个视图共享文件范围，各自保留筛选条件。 */
function displayBill(prepared, reset) {
  entries = prepared;
  const missing = entries.filter(row => row.unmatchedRefund).length;
  get('warning').hidden = !missing;
  get('warning').textContent = missing ? `所选账单有 ${missing} 笔退款无法匹配唯一原支出，未抵扣。请核对文件范围。` : '';
  const options = filterOptions(entries);
  chartFilters.populate(options, reset);
  partyFilters.populate(options, reset);
  detailFilters.populate(options, reset);
}

get('ranking').onchange = () => {
  drawBars();
  drawTrend();
};
get('granularity').onclick = event => {
  if (!event.target.value || granularity === event.target.value) return;
  granularity = event.target.value;
  for (const button of get('granularity').children) button.setAttribute('aria-pressed', button.value === granularity);
  summary = summarizeOverview(summary.rows, { granularity });
  drawTrend();
};
get('rules').onclick = event => {
  const rules = get('rules-text');
  rules.hidden = !rules.hidden;
  event.currentTarget.setAttribute('aria-expanded', !rules.hidden);
};
bindBillFiles(displayBill);
