const API = '/api/agent-lab';
const POLL_MS = 850;
const STATUS = { queued: '排队中', running: '运行中', completed: '已提交', failed: '未完成', interrupted: '已中断' };
const TYPES = {
  queued: '任务已创建', running: 'Agent 已启动', candidate: '保存候选 Bot', 'benchmark-start': '开始对照测试',
  benchmark: '对照结果', submission: '提交 Bot', final: '任务结束', simulation: '模拟结果',
  'simulation-start': '开始模拟', 'simulation-error': '模拟失败', 'tool-error': '工具失败',
  'tool-call': '调用工具', 'tool-result': '工具返回', 'step-start': '开始步骤', 'step-finish': '步骤结束',
  'text-delta': 'Agent 回复', 'reasoning-delta': '模型输出的分析', error: '执行错误',
};
const $ = (id) => document.getElementById(id);
const notice = $('notice');
const aiUser = $('ai-user');
const game = $('game');
const events = $('events');
const sourceDetails = $('source').parentElement;
let selected;
let nextPoll;
let cursor = 0;
let active = false;
let loadingRun = false;
let starting = false;
let simulating = false;
let lastText;
let sourceFor;
let knownRuns = [];
let historyOffset = 0;

/** 读取同源 API，并以登录状态控制页面入口。 */
async function api(path, body) {
  const result = await fetch(`${API}${path}`, body === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (result.status === 401) {
    $('login').hidden = false;
    aiUser.disabled = true;
    game.disabled = true;
    $('start').disabled = true;
  }
  const data = await result.json();
  if (!result.ok) {
    const error = new Error(data.error || '请求失败');
    error.status = result.status;
    throw error;
  }
  return data;
}

/** 更新页面消息区域。 */
function showNotice(message = '') {
  notice.textContent = message;
  notice.hidden = !message;
}

/** 更新开始按钮，阻止同时提交同一个任务。 */
function updateLaunch() {
  $('start').disabled = !aiUser.value || !game.value || aiUser.disabled || starting || active;
}

/** 把不可用的模型配置原因显示在选择器下方。 */
async function loadOptions() {
  const data = await api('/options');
  aiUser.replaceChildren(new Option('选择 AI 用户', ''));
  game.replaceChildren(...data.games.map((entry) => new Option(entry.name, entry.id)));
  for (const user of data.aiUsers) {
    const option = new Option(user.available ? `${user.name} · ${user.model}` : `${user.name}（不可用）`, user.id);
    option.disabled = !user.available;
    aiUser.append(option);
  }
  const available = data.aiUsers.filter((user) => user.available);
  if (available.length === 1) aiUser.value = String(available[0].id);
  aiUser.disabled = available.length === 0;
  game.disabled = data.games.length === 0;
  const warnings = data.aiUsers.filter((user) => !user.available).map((user) => `${user.name}：${user.reason}`);
  const availability = $('availability');
  availability.textContent = warnings.join('。') || (available.length ? '' : '数据库中没有可用的 AI 用户。可从管理员页面创建 AI 角色。');
  availability.hidden = !availability.textContent;
  updateLaunch();
}

/** 读取发起者最近的任务。 */
async function loadRuns(older = false) {
  const { runs, hasMore } = await api(older ? `/runs?offset=${historyOffset}` : '/runs');
  historyOffset = (older ? historyOffset : 0) + runs.length;
  knownRuns = older ? [...new Map([...knownRuns, ...runs].map((run) => [run.id, run])).values()] : runs;
  active = knownRuns.some((run) => run.status === 'running' || run.status === 'queued');
  $('no-runs').hidden = knownRuns.length > 0;
  $('more-runs').hidden = !hasMore;
  $('runs').replaceChildren(...knownRuns.map((run) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${run.ai_name} · ${run.game} · ${STATUS[run.status]}`;
    button.setAttribute('aria-current', String(selected === run.id));
    button.addEventListener('click', () => selectRun(run.id, run.status));
    item.append(button);
    return item;
  }));
  updateLaunch();
  return runs;
}

/** 添加一个服务端事件。连续文本片段在同一条中渲染。 */
function appendEvent(event) {
  const { type, data, created_at: time } = event;
  const label = TYPES[type] || type;
  const text = (type === 'text-delta' || type === 'reasoning-delta') && (data.text ?? data.textDelta);
  if (typeof text === 'string') {
    if (lastText?.type === type) {
      lastText.node.textContent += text;
      return;
    }
  }
  lastText = undefined;
  const row = document.createElement('li');
  const details = document.createElement('details');
  const heading = document.createElement('summary');
  const body = document.createElement('pre');
  const localTime = new Date(`${time.replace(' ', 'T')}Z`).toLocaleTimeString('zh-CN', { hour12: false });
  heading.textContent = `${localTime} · ${label}${data.toolName ? ` · ${data.toolName}` : ''}`;
  body.textContent = typeof text === 'string' ? text : JSON.stringify(data, null, 2);
  if (typeof text === 'string') lastText = { type, node: body };
  if (type === 'simulation' && data.id) {
    const link = document.createElement('a');
    link.href = `${API}/runs/${selected}/tests/${data.id}`;
    link.download = `snake01-${data.id}.json`;
    link.textContent = '下载此对局 JSON';
    row.append(link);
  }
  details.append(heading, body);
  row.prepend(details);
  events.append(row);
}

/** 按游标展示新记录，任务完成后暴露已提交的 Bot。 */
async function refreshRun(id) {
  if (selected !== id || loadingRun) return;
  loadingRun = true;
  try {
    const data = await api(`/runs/${id}?after=${cursor}`);
    if (selected !== id) return;
    for (const event of data.events) {
      appendEvent(event);
      cursor = event.id;
    }
    const { run } = data;
    $('empty').hidden = true;
    $('logs').hidden = false;
    $('run-meta').hidden = false;
    $('run-meta').textContent = `${run.ai_name} · ${run.game} · ${run.model}`;
    const status = $('status');
    status.hidden = false;
    status.dataset.status = run.status;
    status.textContent = STATUS[run.status];
    $('result').textContent = [run.result, run.error].filter(Boolean).join('\n\n');
    $('result').hidden = !$('result').textContent;
    $('deliverable').hidden = run.status !== 'completed';
    const running = run.status === 'queued' || run.status === 'running';
    if (running) active = true;
    else if (active) await loadRuns();
    updateLaunch();
    if (data.hasMore || running || active || simulating) schedule(id, data.hasMore ? 0 : POLL_MS);
  } catch (error) {
    if (selected === id) {
      showNotice(error.message);
      if (error.status !== 401 && error.status !== 404) schedule(id, POLL_MS * 2);
    }
  } finally {
    loadingRun = false;
    if (selected && selected !== id) schedule(selected, 0);
  }
}

/** 安排一次轮询，并兼容快速切换任务。 */
function schedule(id, delay) {
  if (selected !== id) return;
  clearTimeout(nextPoll);
  nextPoll = setTimeout(() => { void refreshRun(id); }, delay);
}

/** 切换任务，同时清空旧任务的源码和结果。 */
function selectRun(id, status) {
  selected = id;
  cursor = 0;
  lastText = undefined;
  sourceFor = undefined;
  sourceDetails.open = false;
  $('source').textContent = '';
  $('match').hidden = true;
  $('deliverable').hidden = true;
  $('result').hidden = true;
  if (status) {
    $('status').hidden = false;
    $('status').dataset.status = status;
    $('status').textContent = STATUS[status];
  }
  events.replaceChildren();
  showNotice();
  schedule(id, 0);
  for (const button of $('runs').querySelectorAll('button[aria-current="true"]')) button.setAttribute('aria-current', 'false');
  document.activeElement?.closest('#runs button')?.setAttribute('aria-current', 'true');
}

aiUser.addEventListener('change', updateLaunch);
game.addEventListener('change', updateLaunch);
$('more-runs').addEventListener('click', async () => {
  const button = $('more-runs');
  button.disabled = true;
  try { await loadRuns(true); }
  catch (error) { showNotice(error.message); }
  finally { button.disabled = false; }
});
$('launch').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (starting || $('start').disabled) return;
  starting = true;
  updateLaunch();
  showNotice();
  try {
    const { id } = await api('/runs', { aiUserId: Number(aiUser.value), game: game.value });
    active = true;
    selectRun(id, 'queued');
    await loadRuns();
  } catch (error) { showNotice(error.message); }
  finally { starting = false; updateLaunch(); }
});

sourceDetails.addEventListener('toggle', async () => {
  const id = selected;
  if (!sourceDetails.open || !id || sourceFor === id) return;
  try {
    const data = await api(`/runs/${id}/source`);
    if (selected === id) {
      sourceFor = id;
      $('source').textContent = data.source;
    }
  } catch (error) { if (selected === id) showNotice(error.message); }
});

$('simulate').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = selected;
  if (!id || simulating) return;
  simulating = true;
  $('simulate-button').disabled = true;
  $('match').hidden = true;
  showNotice('正在模拟对局…');
  const seed = $('seed').value;
  try {
    const data = await api(`/runs/${id}/tests`, { mode: $('mode').value, ...(seed === '' ? {} : { seed: Number(seed) }) });
    if (selected !== id) return;
    $('match-json').textContent = JSON.stringify(data.summary, null, 2);
    const download = $('download');
    download.href = `${API}/runs/${id}/tests/${data.id}`;
    download.download = `snake01-${data.id}.json`;
    $('match').hidden = false;
    showNotice();
  } catch (error) { if (selected === id) showNotice(error.message); }
  finally {
    simulating = false;
    $('simulate-button').disabled = false;
    if (selected) schedule(selected, 0);
  }
});

try {
  const [, runs] = await Promise.all([loadOptions(), loadRuns()]);
  if (runs.length) selectRun(runs[0].id, runs[0].status);
} catch (error) { showNotice(error.message); }
