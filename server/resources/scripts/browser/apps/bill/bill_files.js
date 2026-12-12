import { parseAlipayCsv } from '../../../common/apps/bill/alipay_csv.js';
import { BILL_SOURCE, mergeBills } from '../../../common/apps/bill/bill_merge.js';
import { prepareBill } from '../../../common/apps/bill/bill_summary.js';

/** 入口与扩展名一致，较大的文件读取模块仅在对应文件首次导入时加载。 */
const READERS = new Map([
  ['csv', { kind: BILL_SOURCE.ALIPAY, parse: parseAlipayCsv }],
  ['xlsx', { kind: BILL_SOURCE.WECHAT, parse: async bytes => (await import('./wechat_xlsx.js')).parseWeChatXlsx(bytes) }],
  ['pdf', { kind: BILL_SOURCE.CMB, parse: async bytes => (await import('./cmb_pdf.js')).parseCmbPdf(bytes) }],
]);

const fileList = document.getElementById('file-list');
const fileHint = document.getElementById('file-name');
const initialHint = fileHint.textContent;
const error = document.getElementById('error');
const overlay = document.getElementById('drop');

/**
 * @typedef {object} BillSource
 * @property {string} name 文件名，同名文件独立勾选。
 * @property {string} kind 账单平台。
 * @property {number} fileIndex 导入序号，不随勾选变化。
 * @property {Array} rows 原始解析行，切换文件范围时重新去重及关联退款。
 * @property {boolean} checked 当前是否纳入合并。
 */

/** 建立页面内存中的账单集合。 */
export function bindBillFiles(onChange) {
  /** @type {BillSource[]} */
  const sources = [];
  let generation = 0;
  let pending = Promise.resolve();

  /** 每次都以勾选的原始文件为准，取消勾选时不丢失另一份文件里的重叠行。 */
  function combine(reset = false) {
    const selected = sources.filter(source => source.checked);
    const { rows, duplicateCount } = mergeBills(selected);
    const kinds = new Set(selected.map(source => source.kind));
    document.getElementById('source').textContent = kinds.size > 1 ? '多来源' : selected[0]?.kind || '未选择';
    const matched = rows.filter(row => row.origins.some(origin => origin.kind !== row.origins[0].kind)).length;
    document.getElementById('file-count').textContent = `已选 ${selected.length} / ${sources.length}`;
    document.getElementById('all-files').disabled = selected.length === sources.length;
    document.getElementById('workspace').hidden = selected.length === 0;
    document.getElementById('merged').textContent = selected.length
      ? `合并后 ${rows.length} 笔 · 已排除 ${duplicateCount} 笔跨文件重复交易` +
        (kinds.size > 1 ? ` · 其中跨平台合并 ${matched} 笔` : '')
      : '请至少勾选一个文件查看账单。';
    if (!selected.length) return;
    try {
      onChange(prepareBill(rows), reset);
    } catch (reason) {
      document.getElementById('workspace').hidden = true;
      document.getElementById('merged').textContent = '账单合并失败，请调整文件选择。' + reason.message;
    }
  }

  /** 显示独立文件开关，同名时通过序号区分。 */
  function appendSource(source) {
    source.fileIndex = sources.length + 1;
    sources.push(source);
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = true;
    input.onchange = () => {
      source.checked = input.checked;
      combine();
    };
    const name = document.createElement('span');
    name.textContent = `${source.fileIndex}. ${source.kind} · ${source.name}`;
    name.title = source.name;
    const count = document.createElement('small');
    count.textContent = source.rows.length + ' 笔';
    label.append(input, name, count);
    fileList.append(label);
  }

  /** 同一批按选择顺序读取，逐一提示失败文件，保留成功的文件及之前的结果。 */
  async function readFiles(files, current, expected) {
    const accepted = [];
    const failures = [];
    for (const file of files) {
      if (current !== generation) return;
      try {
        const extension = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
        const { kind, parse } = READERS.get(extension) ?? {};
        if (!kind || (expected && kind !== expected)) throw new Error('请使用对应入口导入支付宝 CSV、微信 XLSX 或招商银行 PDF。');
        fileHint.textContent = `正在本地读取 ${kind} · ${file.name}`;
        const rows = await parse(await file.arrayBuffer());
        accepted.push({ name: file.name, kind, rows, checked: true });
      } catch (reason) {
        failures.push(`${file.name} — ${reason.message}`);
      }
    }
    if (current !== generation) return;
    error.hidden = !failures.length;
    error.textContent = failures.length ? '以下文件未导入\n' + failures.join('\n') : '';
    fileHint.textContent = sources.length || accepted.length ? '可继续拖入文件，勾选的账单用于全部统计和明细' : initialHint;
    if (!accepted.length) return;
    const reset = !sources.length;
    for (const source of accepted) appendSource(source);
    document.getElementById('files').hidden = false;
    combine(reset);
  }

  /** 快照 FileList 后排队，连续拖放也按用户的导入顺序合并。 */
  function enqueue(inputFiles, expected) {
    const files = [...inputFiles];
    if (!files.length) return;
    const current = generation;
    pending = pending.then(() => readFiles(files, current, expected));
  }

  const dialog = document.getElementById('import-dialog');
  const hint = document.getElementById('guide-hint');
  const defaultHint = hint.textContent;
  document.getElementById('import').onclick = () => {
    hint.textContent = defaultHint;
    dialog.showModal();
  };
  document.getElementById('close-import').onclick = () => dialog.close();
  // 各平台保留独立引导入口，后续按 data-guide 加载对应图文。
  for (const button of dialog.querySelectorAll('[data-guide]')) {
    button.onclick = () => {
      hint.textContent = `「${button.getAttribute('aria-label')}」图文指南暂未开放。`;
    };
  }

  /** 分开绑定选择器，拖放则按扩展名识别来源。 */
  function bindInput(buttonId, inputId, kind) {
    const input = document.getElementById(inputId);
    document.getElementById(buttonId).onclick = () => {
      dialog.close();
      input.click();
    };
    input.onchange = () => {
      enqueue(input.files, kind);
      input.value = '';
    };
  }
  bindInput('import-alipay', 'file', BILL_SOURCE.ALIPAY);
  bindInput('import-wechat', 'wechat-file', BILL_SOURCE.WECHAT);
  bindInput('import-bank', 'bank-file', BILL_SOURCE.CMB);
  document.getElementById('all-files').onclick = () => {
    for (const source of sources) source.checked = true;
    for (const input of fileList.querySelectorAll('input')) input.checked = true;
    combine();
  };
  document.getElementById('clear').onclick = () => {
    generation++;
    sources.length = 0;
    fileList.replaceChildren();
    error.hidden = true;
    error.textContent = '';
    document.getElementById('files').hidden = true;
    document.getElementById('source').textContent = '';
    document.getElementById('workspace').hidden = true;
    fileHint.textContent = initialHint;
    onChange([], true);
  };
  document.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    overlay.hidden = false;
  };
  document.ondragleave = event => {
    if (!event.relatedTarget) overlay.hidden = true;
  };
  document.ondrop = event => {
    event.preventDefault();
    overlay.hidden = true;
    enqueue(event.dataTransfer.files);
  };
}
