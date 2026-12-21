// 主執行緒：畫面、期間比較、圖表。所有資料以 textContent 呈現，不使用 innerHTML。
import { CATALOG, workoutName } from './core.js';
import * as S from './stats.js';
import { buildStories, versus, PLAIN, baselineSentence } from './story.js';
import { fitWindow, trendBuckets } from './trend.js';

const $ = (id) => document.getElementById(id);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) {
      continue;
    }
    if (k.startsWith('on')) {
      el.addEventListener(k.slice(2), v);
    } else if (k === 'class') {
      el.className = v;
    } else {
      el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of kids.flat()) {
    if (c != null && c !== false) {
      el.append(c instanceof Node ? c : String(c));
    }
  }
  return el;
}
const NS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  if (text != null) {
    el.textContent = text;
  }
  return el;
}
const table = (cols, rows) =>
  h('div', { class: 'scroll' }, h('table', { class: 'data' },
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', typeof c === 'string' && c.length > 14 ? { class: 'text' } : {}, c)))))),
  ));

// ---------- 指標與頁籤 ----------
const Q = 'HKQuantityTypeIdentifier', C = 'HKCategoryTypeIdentifier', SLEEP_TYPE = C + 'SleepAnalysis';
const TABS = [
  ['story', '重點故事'],
  ['overview', '總覽'],
  ['explore', '趨勢與比較'],
  ['calendar', '健康日曆'],
  ['activity', '活動', ['StepCount', 'DistanceWalkingRunning', 'DistanceCycling', 'FlightsClimbed', 'ActiveEnergyBurned', 'BasalEnergyBurned', 'AppleExerciseTime', 'AppleStandTime'].map((x) => Q + x)],
  ['rings', '活動圓圈'],
  ['workouts', '運動'],
  ['sleep', '睡眠', ['sleep']],
  ['heart', '心臟', [...['HeartRate', 'RestingHeartRate', 'WalkingHeartRateAverage', 'HeartRateRecoveryOneMinute', 'HeartRateVariabilitySDNN', 'AtrialFibrillationBurden'].map((x) => Q + x), ...['HighHeartRateEvent', 'LowHeartRateEvent', 'IrregularHeartRhythmEvent'].map((x) => C + x)]],
  ['resp', '呼吸與體能', [...['OxygenSaturation', 'RespiratoryRate', 'VO2Max', 'AppleSleepingBreathingDisturbances', 'AppleSleepingWristTemperature', 'SixMinuteWalkTestDistance'].map((x) => Q + x), C + 'LowCardioFitnessEvent']],
  ['body', '身體組成', ['Height', 'BodyMass', 'BodyMassIndex', 'BodyFatPercentage', 'LeanBodyMass'].map((x) => Q + x)],
  ['gait', '步態與跑姿', ['WalkingSpeed', 'WalkingStepLength', 'WalkingDoubleSupportPercentage', 'WalkingAsymmetryPercentage', 'AppleWalkingSteadiness', 'StairAscentSpeed', 'StairDescentSpeed', 'RunningSpeed', 'RunningStrideLength', 'RunningVerticalOscillation', 'RunningGroundContactTime', 'RunningPower'].map((x) => Q + x)],
  ['life', '生活與環境', [Q + 'DietaryWater', C + 'MindfulSession', Q + 'TimeInDaylight', Q + 'EnvironmentalAudioExposure', Q + 'HeadphoneAudioExposure', C + 'AudioExposureEvent', C + 'EnvironmentalAudioExposureEvent', C + 'HeadphoneAudioExposureEvent']],
  ['all', '所有指標'],
];
// 指標顏色（顏色跟著指標，不依排名）。總覽八項各自固定，其餘在同一頁籤內依序輪流。
const SLOTS = ['s1', 's3', 's2', 's7', 's6', 's5', 's4', 's8'];
const COLOR_FIX = {
  [Q + 'StepCount']: 's1', [Q + 'ActiveEnergyBurned']: 's8', [Q + 'AppleExerciseTime']: 's6', sleep: 's7',
  [Q + 'RestingHeartRate']: 's5', [Q + 'HeartRateVariabilitySDNN']: 's2', [Q + 'BodyMass']: 's4', [Q + 'VO2Max']: 's3', [Q + 'HeartRate']: 's8',
};
const tint = (el, color) => {
  if (color) {
    el.style.setProperty('--c', color);
  } else {
    el.style.removeProperty('--c');
  }
  return el;
};
const METRICS = new Map();
for (const [tab, , types = []] of TABS) {
  for (const [i, type] of types.entries()) {
    const def = type === 'sleep' ? { name: '睡眠', kind: 'sleep', unit: '', digits: 0 } : CATALOG[type];
    const k = def.kind;
    const label = k === 'sleep' ? '每晚睡眠' : k === 'sum' || k === 'dur' ? '日均' + def.name : k === 'event' ? def.name + '（次數）' : k === 'max' ? def.name + '（每日最高）' : def.name;
    METRICS.set(type, { ...def, key: type, type, tab, label, color: `var(--${COLOR_FIX[type] ?? SLOTS[i % SLOTS.length]})` });
  }
}
const OVERVIEW = [Q + 'StepCount', Q + 'ActiveEnergyBurned', Q + 'AppleExerciseTime', 'sleep', Q + 'RestingHeartRate', Q + 'HeartRateVariabilitySDNN', Q + 'BodyMass', Q + 'VO2Max'].map((k) => METRICS.get(k));
const hasSrc = (m) => m.kind === 'sum' || m.kind === 'dur' || m.kind === 'sleep';

// ---------- 格式 ----------
const nfs = {};
const nf = (d) => (nfs[d] ??= new Intl.NumberFormat('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }));
function dur(min) {
  const r = Math.round(min);
  return r < 60 ? `${r} 分` : `${Math.floor(r / 60)} 小時 ${String(r % 60).padStart(2, '0')} 分`;
}
const fmt = (m, v) => (v == null ? '無紀錄' : m.kind === 'sleep' ? dur(v) : m.kind === 'event' ? `${nf(0).format(v)} 次` : `${nf(m.digits ?? 2).format(v)}${m.unit ? ' ' + m.unit : ''}`);
function fmtDiff(m, c) {
  if (c.diff == null) {
    return '無法比較';
  }
  const r = m.kind === 'sleep' ? Math.round(c.diff) : Number(c.diff.toFixed(m.digits));
  if (r === 0) {
    return '→ 持平';
  }
  const abs = m.percent ? `${nf(m.digits).format(Math.abs(c.diff))} 個百分點` : fmt(m, Math.abs(c.diff));
  const rel = c.rel == null ? '' : `（${c.rel > 0 ? '+' : ''}${c.rel.toFixed(1)}%）`;
  return `${r > 0 ? '↑' : '↓'} ${abs}${rel}`;
}
const fmtDay = (d) => S.dayStr(d).replace(/-/g, '/');
const fmtDayW = (d) => `${fmtDay(d)}（${'一二三四五六日'[S.weekday(d)]}）`;
const fmtRange = (r) => `${fmtDay(r[0])}–${fmtDay(r[1])}`;
const clock = (minFromNoon) => {
  const m = Math.round(minFromNoon + 720) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const fromNoon = S.fromNoon;
const localTime = (t, off) => new Date((t + off) * 1000).toISOString().slice(5, 19).replace('T', ' ').replace('-', '/');

// ---------- 狀態 ----------
let worker = null, job = 0, file = null, data = null;
// 預設今年、對比去年同期；granAuto 表示使用者尚未自選圖表粒度
const DEFAULTS = { src: {}, range: null, rangeKey: 'year', cmp: 'year', cmpStart: null, gran: 'day', granAuto: true, tab: 'story', wType: 'all', maxHr: null, wPick: null };
const st = { tz: 'record', metric: OVERVIEW[0].key, ...structuredClone(DEFAULTS) };
const say = (msg) => ($('live').textContent = msg);

function show(id) {
  for (const s of ['home', 'importing', 'report']) {
    $(s).hidden = s !== id;
  }
  $('bar').hidden = id !== 'report';
}
// ---------- 本機保存（瀏覽器 IndexedDB，只存分析後的統計結果，不存 ZIP、不上傳） ----------
const SAVE_V = 3; // 分析結果格式變更時加一，舊的保存會被忽略並刪除
function store(mode, fn) {
  return new Promise((ok, no) => {
    const open = indexedDB.open('health-report', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction('kv', mode), req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => {
        db.close();
        ok(req.result);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        no(tx.error);
      };
    };
  });
}
const saveLast = (rec) => store('readwrite', (s) => s.put(rec, 'last'));
const loadLast = () => store('readonly', (s) => s.get('last'));
const forgetLast = () => store('readwrite', (s) => s.delete('last')).catch(() => {});

function stopWorker() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  job++;
}
function clearReport() {
  stopScan();
  if ($('dayDlg').open) {
    $('dayDlg').close();
  }
  for (const id of ['notes', 'cmpTable', 'cards', 'dash', 'trend', 'heat', 'panel', 'barInfo', 'quick', 'tMetric', 'tabs', 'dayBody']) {
    $(id).replaceChildren();
  }
}
function setStep(step) {
  const order = ['zip', 'xml', 'agg', 'done'];
  for (const li of $('steps').children) {
    const i = order.indexOf(li.dataset.step), j = order.indexOf(step);
    li.className = i < j ? 'done' : i === j ? 'active' : '';
    li.toggleAttribute('aria-current', i === j);
  }
}

function start(f, keepSettings = false) {
  stopWorker();
  data = null;
  clearReport();
  forgetLast(); // 換檔中途重新整理或失敗時，不得再出現前一份資料
  file = f;
  if (!keepSettings) {
    Object.assign(st, structuredClone(DEFAULTS));
  }
  $('homeError').hidden = true;
  show('importing');
  setStep('zip');
  $('prog').removeAttribute('value');
  $('progText').textContent = '';
  say('開始檢查壓縮檔');
  const my = job;
  let lastSaid = -1;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data: m }) => {
    if (m.job !== my) {
      return; // 已取消或換檔的舊工作
    }
    if (m.type === 'progress') {
      setStep(m.phase);
      if (m.phase === 'xml' && m.total) {
        const pct = Math.floor((m.bytes / m.total) * 100);
        $('prog').value = pct;
        $('progText').textContent = `已讀 ${nf(0).format(m.records)} 筆，${pct}%（已解壓 ${nf(0).format(m.bytes / 2 ** 20)} / ${nf(0).format(m.total / 2 ** 20)} MB）`;
        if (Math.floor(pct / 10) !== lastSaid) {
          lastSaid = Math.floor(pct / 10);
          say(`讀取主檔 ${pct}%`);
        }
      } else if (m.phase === 'agg') {
        say('整理統計中');
      }
    } else if (m.type === 'done') {
      stopWorker();
      data = m.result;
      setStep('done');
      initReport();
      show('report');
      say('匯入完成，已顯示總覽');
      saveLast({ v: SAVE_V, tz: st.tz, result: data }).catch(() => say('匯入完成；瀏覽器空間不足，這次結果無法保存，重新整理後需重新選檔'));
    } else {
      fail(m.message);
    }
  };
  worker.onerror = (e) => {
    e.preventDefault();
    if (my === job) {
      fail('分析工作意外中止（可能是記憶體不足），請重試。');
    }
  };
  worker.postMessage({ job: my, file: f, tz: st.tz });
}
function fail(msg) {
  clearAll(msg);
  $('homeError').textContent = msg + ' 未顯示任何部分結果。';
  $('homeError').hidden = false;
}
function clearAll(msg) {
  stopWorker();
  data = null;
  file = null;
  forgetLast();
  $('file').value = '';
  clearReport();
  show('home');
  $('homeError').hidden = true;
  say(msg);
}

// ---------- 序列與期間 ----------
const dayOf = (x) => Math.floor((x.t + (st.tz === 'taipei' ? 480 : x.off) * 60) / S.D);
const seriesCache = new Map();
function series(m) {
  const k = m.key + '|' + (st.src[m.key] ?? 'auto');
  if (!seriesCache.has(k)) {
    const t = m.type;
    seriesCache.set(k,
      m.kind === 'sleep' ? S.sleepSeries(data.sleep, st.src[m.key])
      : m.kind === 'sum' || m.kind === 'dur' ? S.cumSeries(data.cum[t], st.src[m.key])
      : m.kind === 'event' ? S.eventSeries(data.events[t])
      : S.measSeries(data.meas[t], m.kind === 'max'));
  }
  return seriesCache.get(k);
}
const srcList = (m) => (hasSrc(m) ? S.sources(m.kind === 'sleep' ? data.sleep : data.cum[m.type]) : []);
const hasData = (m) => series(m).size > 0;
// 睡眠取中位數：手錶半夜沒電、拔下等中斷夜會把平均拉偏（其餘維持有效日平均，日均×天數＝合計）
const pval = (m, p) => (m.kind === 'event' ? (p.valid ? p.total : null) : m.kind === 'max' ? p.max?.v ?? null : m.kind === 'sleep' ? p.med : p.mean);
const bval = (m, b) => (m.kind === 'sleep' ? b.med : b.v);
const isLow = (m, p) => m.kind !== 'event' && !m.lowFreq && p.low;
const cmpRange = () => S.compareRange(st.cmp, st.range[0], st.range[1], st.cmpStart);
function rowStats(m) {
  const ser = series(m), [s, e] = st.range, cr = cmpRange();
  const cur = S.periodStats(ser, s, e), prev = cr ? S.periodStats(ser, cr[0], cr[1]) : null;
  return { m, ser, cur, prev, cr, c: S.compare(pval(m, cur), prev ? pval(m, prev) : null, m.percent), low: isLow(m, cur) || (prev && isLow(m, prev)) };
}

function initReport() {
  seriesCache.clear();
  let first = Infinity, last = -Infinity;
  for (const days of [...Object.values(data.cum), ...Object.values(data.meas), ...Object.values(data.events), data.sleep, data.rings]) {
    for (const d of Object.keys(days)) {
      first = Math.min(first, +d);
      last = Math.max(last, +d);
    }
  }
  for (const w of data.workouts) {
    first = Math.min(first, w.day);
    last = Math.max(last, w.day);
  }
  data.first = first;
  data.last = last;
  data.exportDay = data.exportT ? dayOf(data.exportT) : null;
  data.end = data.exportDay != null ? data.exportDay - 1 : Number.isFinite(last) ? last : Math.floor(Date.now() / 1000 / S.D);
  $('tz').value = st.tz;
  const srcAll = new Set([...METRICS.values()].flatMap(srcList));
  $('barInfo').textContent = [
    Number.isFinite(first) ? `資料 ${fmtDay(first)}～${fmtDay(last)}` : '無可統計資料',
    `輸出 ${data.exportDay != null ? fmtDay(data.exportDay) : '日期不明'}`,
    `時區 ${st.tz === 'taipei' ? 'Asia/Taipei' : '依紀錄'}`,
    `來源 ${srcAll.size} 個`,
  ].join('｜');
  $('quick').append(
    ...[['7', '7 天'], ['28', '28 天'], ['90', '90 天'], ['365', '365 天'], ['month', '本月'], ['year', '今年'], ['all', '全部']].map(([k, label]) =>
      h('button', { type: 'button', 'data-k': k, onclick: () => setQuick(k) }, label),
    ),
  );
  const avail = [...METRICS.values()].filter(hasData);
  $('tMetric').append(...avail.map((m) => h('option', { value: m.key }, m.label)));
  if (!avail.some((m) => m.key === st.metric)) {
    st.metric = avail[0]?.key;
  }
  // 依檔案內容啟用頁籤
  const tabOn = { story: true, overview: true, explore: Number.isFinite(first), calendar: Number.isFinite(first), all: true, rings: Object.keys(data.rings).length > 0, workouts: data.workouts.length > 0 };
  $('tabs').append(...TABS.filter(([k, , types]) => tabOn[k] || types?.some((t) => hasData(METRICS.get(t)))).map(([k, label]) =>
    h('button', { type: 'button', role: 'tab', id: 'tab-' + k, 'data-tab': k, class: k === 'all' ? 'pro' : null, onclick: () => openTab(k) }, label)));
  if (!$('tab-' + st.tab)) {
    st.tab = 'story';
  }
  if (!st.range || !Number.isFinite(first)) {
    setQuick(st.rangeKey === 'custom' ? DEFAULTS.rangeKey : st.rangeKey, true);
  }
  render();
}

function setQuick(k, silent) {
  st.rangeKey = k;
  st.range = Number.isFinite(data.first) ? S.quickRange(k, data.end, data.first) : [data.end, data.end];
  if (k === 'all') {
    st.cmp = 'off';
  } else if (st.cmp === 'off' && !silent) {
    st.cmp = 'prev';
  }
  if (st.granAuto) {
    st.gran = st.range[1] - st.range[0] > 90 ? 'week' : 'day'; // 長期間的每日折線太密
  }
  if (!silent) {
    render();
  }
}
function openTab(k, focusKey) {
  st.tab = k;
  render();
  const target = focusKey ? document.getElementById('m-' + focusKey) : $('tab-' + k);
  target?.scrollIntoView({ behavior: 'smooth' });
  (focusKey ? target?.querySelector('h3') : $('tab-' + k))?.focus();
}

// ---------- 主繪製 ----------
function render() {
  if (!data) {
    return;
  }
  const [s, e] = st.range;
  $('pStart').value = S.dayStr(s);
  $('pEnd').value = S.dayStr(e);
  $('cmp').value = st.cmp;
  $('tGran').value = st.gran;
  $('cmpCustomWrap').hidden = st.cmp !== 'custom';
  if (st.cmp === 'custom') {
    $('cmpStart').value = st.cmpStart != null ? S.dayStr(st.cmpStart) : '';
  }
  for (const b of $('quick').children) {
    b.setAttribute('aria-pressed', String(b.dataset.k === st.rangeKey));
  }
  for (const b of $('tabs').children) {
    b.setAttribute('aria-selected', String(b.dataset.tab === st.tab));
  }
  renderNotes();
  $('overview').hidden = st.tab !== 'overview';
  $('panel').hidden = st.tab === 'overview';
  $('panel').setAttribute('aria-labelledby', 'tab-' + st.tab);
  if (st.tab === 'overview') {
    renderOverview();
  } else {
    const fn = { story: storyPanel, explore: explorePanel, calendar: calendarPanel, rings: ringsPanel, workouts: workoutsPanel, all: allPanel }[st.tab];
    $('panel').replaceChildren(...(fn ? fn() : metricsPanel(st.tab)));
  }
}

function renderNotes() {
  const [s, e] = st.range;
  const notes = [];
  if (data.exportDay == null) {
    notes.push('檔案缺少輸出日期，期間以最後有效紀錄日為準，可能不完整。');
  } else if (e >= data.exportDay) {
    notes.push(`期間包含 ${fmtDay(data.exportDay)}（輸出當日）或之後，當日資料未完結。`);
  }
  if (data.quality.noTz) {
    notes.push(`${nf(0).format(data.quality.noTz)} 筆紀錄缺時區，暫以 +08:00 分日。`);
  }
  $('notes').replaceChildren(...notes.map((n) => h('p', { class: 'note' }, n)));
  const avail = [...METRICS.values()].filter(hasData);
  if (avail.length && avail.every((m) => S.periodStats(series(m), s, e).valid === 0) && Number.isFinite(data.last)) {
    $('notes').append(h('p', { class: 'note' }, '此期間沒有任何紀錄。 ', h('button', { type: 'button', onclick: () => {
      const len = e - s + 1;
      st.rangeKey = 'custom';
      st.range = [data.last - len + 1, data.last];
      render();
    } }, `跳至最後有紀錄的日期（${fmtDay(data.last)}）`)));
  }
  if (!avail.length) {
    $('notes').append(h('p', { class: 'note' }, '檔案中沒有可統計的支援項目。已辨識的類型請見「所有指標」。'));
  }
}

function renderOverview() {
  const [s, e] = st.range;
  const rows = OVERVIEW.filter(hasData).map(rowStats);
  const cr = cmpRange();
  const head = ['最近期間', `本期 ${fmtRange([s, e])}`, ...(cr ? [`前期 ${fmtRange(cr)}`, '變化', '本期／前期有資料天數'] : ['有資料天數'])];
  $('cmpTable').replaceChildren(
    h('thead', {}, h('tr', {}, head.map((x) => h('th', { scope: 'col' }, x)))),
    h('tbody', {}, rows.map(({ m, cur, prev, c, low }) => {
      const warn = low ? ' ⚠ 資料不足' : '';
      return h('tr', {},
        h('th', { scope: 'row' }, m.label),
        h('td', {}, fmt(m, pval(m, cur))),
        cr ? [h('td', {}, fmt(m, pval(m, prev))), h('td', {}, fmtDiff(m, c) + warn), h('td', {}, `${cur.valid}／${prev.valid}`)] : h('td', {}, `${cur.valid}／${cur.days}${warn}`),
      );
    })),
  );
  $('cards').replaceChildren(...rows.map(({ m, ser, cur, prev, c, low }) => {
    const fl = m.lowFreq ? S.firstLast(ser, s, e) : null;
    const n = fl ? (fl.n ? `${fl.n} 筆，最近 ${fmtDay(fl.last.d)}` : '本期無量測') : `有資料 ${cur.valid}／${cur.days} 天${hasSrc(m) && m.kind !== 'sleep' && cur.valid ? `，合計 ${fmt(m, cur.total)}` : ''}`;
    return tint(h('button', { type: 'button', class: 'card', 'aria-label': `${m.label}，前往${TABS.find((t) => t[0] === m.tab)[1]}頁籤`, onclick: () => openTab(m.tab, m.key) },
      h('div', { class: 'head' },
        h('div', {}, h('div', { class: 'k' }, h('span', { class: 'pro' }, m.label), h('span', { class: 'simple-only' }, plainLabel(m))), h('div', { class: 'v' }, fmt(m, pval(m, cur)))),
        fl || !cur.days ? null : gauge((cur.valid / cur.days) * 100)),
      h('div', { class: 'd pro' }, cr ? `${cmpName()} ${fmtDiff(m, c)}` : '未比較'),
      cr ? h('div', { class: 'd simple-only' }, plainVersus(m, pval(m, cur), prev?.valid ? pval(m, prev) : null)) : null,
      spark(m, ser, s, e),
      h('div', { class: 'n muted' }, n + (low ? '，⚠ 資料不足' : '')),
    ), m.color);
  }));
  if (!rows.length) {
    $('cards').replaceChildren(h('p', {}, '優先指標都沒有資料，其他項目請見各頁籤或「所有指標」。'));
  }
  // 自動摘要：依卡片順序取前三項資料足夠且有變化者
  const picks = cr ? rows.filter((r) => !r.low && r.c.diff != null && fmtDiff(r.m, r.c) !== '→ 持平').slice(0, 3) : [];
  const summary = h('ul', { id: 'summary' },
    ...(picks.length
      ? picks.map(({ m, cur, prev, c }) => h('li', {},
        h('span', { class: 'pro' }, `${m.label}：本期 ${fmt(m, pval(m, cur))}，${cmpName().slice(1)} ${fmt(m, pval(m, prev))}，${fmtDiff(m, c)}。`),
        h('span', { class: 'simple-only' }, `${plainLabel(m)} ${fmt(m, pval(m, cur))}，${plainVersus(m, pval(m, cur), pval(m, prev))}。`)))
      : [h('li', {}, cr ? '沒有資料足夠且有變化的指標。' : '目前未設定比較期間。')]));
  $('dash').replaceChildren(...dashTiles(s, e, cr), h('section', { class: 'tile' }, h('h3', {}, '重點變化'), summary), ...[baselineTile()].filter(Boolean));
  const m = METRICS.get(st.metric);
  $('tMetric').value = st.metric ?? '';
  $('trend').replaceChildren(...(m ? metricBody(m) : []));
  $('heat').replaceChildren(...(m ? heatBlock(m) : []));
  tint($('trend'), m?.color);
  tint($('heat'), m?.color);
}

// 小圖縱軸留白：至少涵蓋數值 ±5%，避免小變化被放大成大起伏（走勢小圖與點線圖共用）
const padOf = (lo, hi) => Math.max((hi - lo) * 0.25, Math.abs(hi) * 0.05, 0.1);
// 標籤靠左右邊緣時改為向內對齊，手機上字較大也不會被裁掉
const edgeAnchor = (cx, W, left, right) => (cx < W * 0.25 ? { x: left, 'text-anchor': 'start' } : cx > W * 0.75 ? { x: right, 'text-anchor': 'end' } : { x: cx, 'text-anchor': 'middle' });
const cmpName = () => ({ prev: '較前期', year: '較去年同期', custom: '較比較期' })[st.cmp] ?? '';

// 卡片內的走勢小圖：期間長於 45 天時取週平均。純裝飾，數值已在卡片文字中
function spark(m, ser, s, e) {
  const b = S.buckets(ser, s, e, e - s > 45 ? 'week' : 'day');
  const pts = b.map((x, i) => [i, bval(m, x)]).filter(([, v]) => v != null);
  if (pts.length < 2) {
    return null;
  }
  const W = 200, H = 36, vals = pts.map(([, v]) => v), lo = Math.min(...vals), hi = Math.max(...vals), pad = padOf(lo, hi);
  // 跨過沒資料的週直接相連（體重等不定期量測才不會斷成好幾截）
  const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${((i / (b.length - 1)) * W).toFixed(1)} ${(H - 3 - ((v - lo + pad) / (hi - lo + 2 * pad)) * (H - 6)).toFixed(1)}`).join('');
  const svg = sv('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(sv('path', { d }));
  return svg;
}

// 單圈綠→紫漸層儀表（總覽卡片）：圈長＝有資料天數占期間的比例，純描述資料完整度，文字已寫出天數
function gauge(p) {
  const id = `gg${ringUid++}`;
  const svg = sv('svg', { viewBox: '0 0 72 72', class: 'gauge', 'aria-hidden': 'true', focusable: 'false' });
  const grad = sv('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 });
  grad.append(sv('stop', { class: 'gg-a', offset: 0 }), sv('stop', { class: 'gg-b', offset: 1 }));
  svg.append(sv('defs'), sv('circle', { class: 'track', cx: 36, cy: 36, r: 30 }));
  svg.firstChild.append(grad);
  if (p > 0) {
    svg.append(sv('circle', { class: 'arc', cx: 36, cy: 36, r: 30, pathLength: 100, stroke: `url(#${id})`, 'stroke-dasharray': `${p.toFixed(1)} 100`, transform: 'rotate(-90 36 36)' }));
  }
  svg.append(sv('text', { class: 'center', x: 36, y: 36, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, `${Math.round(p)}%`));
  return svg;
}

// 達標率長條：文字已寫出比例，長條只輔助
const meter = (label, [a, b], color) => {
  const ring = tint(sv('svg', { viewBox: '0 0 36 36', class: 'mini', 'aria-hidden': 'true', focusable: 'false' }), color);
  ring.append(sv('circle', { class: 'track', cx: 18, cy: 18, r: 14 }));
  if (b && a > 0) {
    ring.append(sv('circle', { class: 'arc', cx: 18, cy: 18, r: 14, pathLength: 100, 'stroke-dasharray': `${((a / b) * 100).toFixed(1)} 100`, transform: 'rotate(-90 18 18)' }));
  }
  return h('div', { class: 'meter-row' }, ring, h('span', {}, label), h('span', { class: 'num' }, b ? `${Math.round((a / b) * 100)}%` : '—'));
};

const wd = (d) => `${md(d)}（${'一二三四五六日'[S.weekday(d)]}）`;

// 睡眠頁簡單模式：作息範圍、最近每晚的睡眠時段、一晚的組成、平日與週末
function sleepSimple(ser, s, e) {
  const all = S.sleepClock(ser, s, e);
  if (!all.n) {
    return [];
  }
  const out = [];
  const [b0, b1] = all.bedRange, [w0, w1] = all.wakeRange;
  // 範圍窄到 10 分鐘內就直接說「左右」，避免「06:30～06:30 之間」
  const span = (lo, hi) => (hi - lo < 10 ? `${clock((lo + hi) / 2)} 左右` : `${clock(lo)}～${clock(hi)} 之間`);
  out.push(h('p', { class: 'lead' }, `一半的夜晚，你在 ${span(b0, b1)}睡著、${span(w0, w1)}醒來。`));

  // 最近 14 晚的睡眠時段（18:00 到隔天 12:00）
  const nights = [];
  for (let d = e; d >= s && nights.length < 14; d--) {
    if (ser.get(d)?.start != null) {
      nights.unshift([d, ser.get(d)]);
    }
  }
  // 用 HTML 排版而非 SVG：手機上字不會跟著縮小
  const pct = (v) => ((Math.min(Math.max(v, 480), 1320) - 480) / 840) * 100; // 20:00～隔天 10:00，超出的貼邊
  const ticks = h('div', { class: 'drow' }, h('span'), h('div', { class: 'dtick' }, [[720, '00:00'], [1080, '06:00']].map(([v, t]) => {
    const el = h('span', {}, t);
    el.style.left = `${pct(v)}%`;
    return el;
  })), h('span'));
  const rows = nights.map(([d, n]) => {
    const a = fromNoon(n.start, n.off), b = fromNoon(n.end, n.off), bar = h('i', { title: `${clock(a)}–${clock(b)}` });
    bar.style.left = `${pct(a)}%`;
    bar.style.width = `${Math.max(1, pct(b) - pct(a))}%`;
    return h('div', { class: 'drow', role: 'listitem', 'aria-label': `${wd(d)}，${clock(a)} 睡到 ${clock(b)}，睡著 ${dur(n.asleep)}` },
      h('span', { class: 'dlab' }, wd(d)), h('div', { class: 'dtrack', 'aria-hidden': 'true' }, bar), h('span', { class: 'dval' }, dur(n.asleep)));
  });
  out.push(h('p', { class: 'chart-title' }, `最近 ${nights.length} 晚：幾點睡到幾點（晚上 8 點到早上 10 點；右邊是睡著的時數）`),
    h('div', { class: 'diary story-chart', role: 'list' }, rows, ticks));

  // 一晚的組成（各階段取中位數）
  const list = [];
  for (let d = s; d <= e; d++) {
    if (ser.get(d)) {
      list.push(ser.get(d));
    }
  }
  const stageColor = { deep: 'var(--s7)', core: 'var(--s1)', rem: 'var(--s5)', awake: 'var(--s2)' }; // 與堆疊圖相同
  const stages = [['deep', '深睡'], ['core', '核心'], ['rem', 'REM'], ['awake', '夜裡醒來']].map(([k, n]) => ({ label: n, v: S.median(list.map((x) => x[k])), color: stageColor[k] }));
  if (stages.some((x) => x.v > 0)) {
    out.push(h('p', { class: 'chart-title' }, '一般一晚的組成'),
      h('p', { class: 'about' }, '手錶把睡著的時間分成幾種階段：深睡、核心（較淺的睡眠）、REM（多半在作夢的階段）；「夜裡醒來」是中途短暫醒著的時間。'),
      hbars(stages.map((x) => ({ ...x, text: dur(x.v) })), '一般一晚各睡眠階段的時數'));
  }

  return out;
}

// 睡眠頁（簡單、專業模式都顯示）：平日與週末、每晚入睡與醒來時刻、睡眠時數分布、每週深睡與 REM 占比
function sleepRhythm(ser, s, e) {
  const out = [];
  // 平日與週末（以結束日判斷：週六、週日早上醒來的那晚算週末）
  const wkEnd = (d) => S.weekday(d) >= 5;
  const a = S.sleepClock(ser, s, e, (d) => !wkEnd(d)), b = S.sleepClock(ser, s, e, wkEnd);
  if (a.n >= 3 && b.n >= 3) {
    out.push(h('p', { class: 'chart-title' }, '平日和週末（週末＝週五、週六晚上）'),
      table(['', '平日', '週末'], [
        ['通常幾點睡', clock(a.bed), clock(b.bed)],
        ['通常幾點起床', clock(a.wake), clock(b.wake)],
        ['一般睡多久', dur(a.asleep), dur(b.asleep)],
        ['紀錄晚數', `${a.n} 晚`, `${b.n} 晚`],
      ]));
  }
  const nights = [];
  for (let d = s; d <= e; d++) {
    if (ser.get(d)?.start != null) {
      nights.push([d, ser.get(d)]);
    }
  }
  if (nights.length < 14) {
    return out;
  }
  // 每週的入睡與醒來時刻（該週各晚的中位數，單一異常夜不會拉出尖峰）；兩張圖各自縮放，看起伏而不是比高低
  for (const [field, name] of [['start', '入睡'], ['end', '醒來']]) {
    const w = S.weeklyMedian(ser, s, e, (x) => (x.start == null ? null : fromNoon(x[field], x.off)));
    if (w.length >= 3) {
      out.push(h('p', { class: 'chart-title' }, `每週${name}時刻（該週各晚的中位數）`),
        pointLine(w.map((x) => ({ d: x.d, v: x.v, tip: `${md(x.d)} 起的一週` })), w[0].d, w[w.length - 1].d, clock, `每週${name}時刻`, '最晚'));
    }
  }
  // 一晚睡多久的分布：每個區段有幾晚
  const edges = [300, 360, 420, 480, 540];
  const counts = S.histCounts(nights.map(([, x]) => x.asleep), edges);
  const names = ['少於 5 小時', '5～6 小時', '6～7 小時', '7～8 小時', '8～9 小時', '9 小時以上'];
  out.push(h('p', { class: 'chart-title' }, '一晚睡多久的分布（各區間的晚數）'),
    hbars(counts.map((n, i) => ({ label: names[i], v: n, text: `${n} 晚（${Math.round((n / nights.length) * 100)}%）` })), '一晚實睡時數的分布'));
  // 每週深睡與 REM 占實睡的比例（該週至少 3 晚才列）
  for (const [field, name] of [['deep', '深睡'], ['rem', 'REM']]) {
    const w = S.weeklyShare(ser, s, e, field);
    if (w.length >= 3) {
      out.push(h('p', { class: 'chart-title' }, `每週${name}占實睡的比例`),
        pointLine(w.map((x) => ({ d: x.d, v: x.v, tip: `${md(x.d)} 起的一週` })), w[0].d, w[w.length - 1].d, (v) => `${v.toFixed(1)}%`, `每週${name}占實睡的比例`));
    }
  }
  return out;
}

// 心臟頁每日平均類指標：每月的中位數、中間一半與最低最高（月份有資料少於 5 天不列）
function heartMonthly(m, ser, s, e) {
  const rows = S.monthlyMedians(ser, s, e);
  if (rows.length < 2) {
    return [];
  }
  const f = (v) => nf(m.digits ?? 0).format(v);
  return [h('p', { class: 'chart-title' }, `每月${plainLabel(m)}（日值的中位數，單位 ${m.unit}）`),
    table(['月份', '中位數', '中間一半', '最低～最高', '有資料天數'], rows.map((r) => [r.ym.replace('-', '/'), f(r.med), `${f(r.q1)}～${f(r.q3)}`, `${f(r.min)}～${f(r.max)}`, String(r.days)]))];
}

// 身體組成：低頻量測的期間最低最高、每週平均變化與每月首末（身高不列）
function bodyExtras(m, ser, s, e) {
  const fl = S.firstLast(ser, s, e), { min, max } = S.extremeDays(ser, s, e);
  const months = S.monthlyFirstLast(ser, s, e).filter((r) => r.days >= 2);
  if (!min || fl.n < 2) {
    return [];
  }
  const span = fl.last.d - fl.first.d;
  const rate = span >= 14 ? ((fl.last.v - fl.first.v) / span) * 7 : null;
  const sign = (v) => (Number(v.toFixed(m.digits)) === 0 ? '持平' : `${v > 0 ? '+' : '−'}${fmt(m, Math.abs(v))}`);
  const stat = (k, v) => h('div', {}, h('span', {}, k), v);
  const out = [h('div', { class: 'stats' }, [
    stat('期間最低', `${fmtDay(min.d)} ${fmt(m, min.v)}`),
    stat('期間最高', `${fmtDay(max.d)} ${fmt(m, max.v)}`),
    rate == null ? null : stat('首末平均每週', sign(rate)),
  ].filter(Boolean))];
  if (months.length) {
    out.push(h('p', { class: 'chart-title' }, '每月首末（該月至少 2 個量測日）'),
      table(['月份', '月初量測', '月底量測', '變化', '量測日數'], months.map((r) => [r.ym.replace('-', '/'), fmt(m, r.first), fmt(m, r.last), fmtDiff(m, S.compare(r.last, r.first, m.percent)), String(r.days)])));
  }
  return out;
}

// 活動、心臟頁簡單模式的細節：一般範圍、最近 14 天、星期幾、最多的幾天；
// 「一般」一律取中位數／中間一半，少數只戴半天或異常的日子不會把數字拉走
function metricDetails(m, ser, s, e) {
  const days = [];
  for (let d = s; d <= e; d++) {
    if (ser.get(d)) {
      days.push([d, ser.get(d)]);
    }
  }
  if (!days.length) {
    return [];
  }
  const out = [], f = (v) => fmt(m, v), recent = days.slice(-14);
  if (m.kind === 'event') {
    out.push(h('p', { class: 'chart-title' }, '最近有紀錄的日子'),
      h('ul', { class: 'facts' }, days.slice(-5).reverse().map(([d, x]) => h('li', {}, `${wd(d)}　${x.v} 次`))));
    return out;
  }
  if (days.length >= 4) {
    const vals = days.map(([, x]) => x.v), lo = S.quantile(vals, 0.25), hi = S.quantile(vals, 0.75);
    out.push(h('p', { class: 'lead' }, f(lo) === f(hi) ? `大多數日子都在 ${f(lo)} 左右。` : `一半的日子在 ${f(lo)}～${f(hi)} 之間。`));
  }
  // 一天量很多次的（例如心跳）：最近 14 天每天的最低～最高，點是當天平均
  if (m.kind === 'avg' && S.median(days.map(([, x]) => x.n)) > 1) {
    const lo = Math.min(...recent.map(([, x]) => x.min)), hi = Math.max(...recent.map(([, x]) => x.max)), pct = (v) => ((v - lo) / (hi - lo || 1)) * 100;
    const rows = recent.map(([d, x]) => {
      const bar = h('i'), dot = h('b');
      bar.style.left = `${pct(x.min)}%`;
      bar.style.width = `${Math.max(1, pct(x.max) - pct(x.min))}%`;
      dot.style.left = `${pct(x.v)}%`;
      return h('div', { class: 'drow', role: 'listitem', 'aria-label': `${wd(d)}，最低 ${f(x.min)}、最高 ${f(x.max)}、平均 ${f(x.v)}` },
        h('span', { class: 'dlab' }, wd(d)), h('div', { class: 'dtrack range', 'aria-hidden': 'true' }, bar, dot), h('span', { class: 'dval' }, `${nf(m.digits).format(x.min)}–${nf(m.digits).format(x.max)}`));
    });
    out.push(h('p', { class: 'chart-title' }, `最近 ${recent.length} 天：每天最低到最高（圓點是當天平均，單位 ${m.unit}）`),
      h('div', { class: 'diary story-chart', role: 'list' }, rows));
    out.push(h('p', { class: 'about' }, `一般一天最低大約 ${f(S.median(days.map(([, x]) => x.min)))}、最高大約 ${f(S.median(days.map(([, x]) => x.max)))}。${m.key === Q + 'HeartRate' ? '運動時心跳會上升，最高值多半出現在運動或走動的時候。' : ''}`));
  } else {
    out.push(h('p', { class: 'chart-title' }, `最近 ${recent.length} 天`),
      ['sum', 'dur'].includes(m.kind)
        ? barChart(recent.map(([d, x]) => ({ label: md(d), v: x.v, text: f(x.v) })), `${plainLabel(m)}，最近每天`)
        : pointLine(recent.map(([d, x]) => ({ d, v: x.v })), recent[0][0], recent[recent.length - 1][0], f, `${plainLabel(m)}，最近每天`));
  }
  if ((['sum', 'dur'].includes(m.kind) || (m.kind === 'avg' && !m.lowFreq)) && days.length >= 14) {
    const byWd = [...'一二三四五六日'].map((c, i) => {
      const v = S.median(days.filter(([d]) => S.weekday(d) === i).map(([, x]) => x.v));
      return { label: `週${c}`, v, text: v == null ? '' : f(v) };
    });
    out.push(h('p', { class: 'chart-title' }, '星期幾的一般值（中位數）'), hbars(byWd, `${plainLabel(m)}，星期幾的一般值`));
    const top = [...days].sort((a, b) => b[1].v - a[1].v).slice(0, 3);
    out.push(h('p', { class: 'chart-title' }, '最多的 3 天'), h('ul', { class: 'facts' }, top.map(([d, x]) => h('li', {}, `${wd(d)}　${f(x.v)}`))));
  }
  return out;
}

// 一晚的時間軸（18:00 到隔天 12:00），標出平均入睡到起床的區段；bed、wake 為「從中午起算的分鐘」
function sleepBar(bed, wake) {
  const W = 300, H = 50, x = (v) => ((v - 360) / 1080) * W; // 360 = 18:00，1440 = 隔天 12:00
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sleepbar', role: 'img', 'aria-label': `通常 ${clock(bed)} 睡、${clock(wake)} 起床` });
  svg.append(sv('rect', { class: 'track', x: 0, y: 12, width: W, height: 14, rx: 7 }));
  svg.append(sv('rect', { class: 'span', x: x(bed), y: 12, width: Math.max(4, x(wake) - x(bed)), height: 14, rx: 7 }));
  for (const [v, t] of [[360, '18:00'], [720, '00:00'], [1080, '06:00'], [1440, '12:00']]) {
    svg.append(sv('text', { class: 'axis', x: x(v), y: H - 4, 'text-anchor': v === 360 ? 'start' : v === 1440 ? 'end' : 'middle' }, t));
  }
  return tint(svg, METRICS.get('sleep').color);
}

function dashTiles(s, e, cr) {
  const out = [];
  const go = (tab, text) => h('button', { type: 'button', class: 'link', onclick: () => openTab(tab) }, text);
  if (Object.keys(data.rings).length) {
    const r = S.ringStats(data.rings, s, e);
    out.push(h('section', { class: 'tile' }, h('h3', {}, '活動圓圈達標'),
      h('div', { class: 'big' }, r.all[1] ? `${r.all[0]} 天` : '無完整資料', h('small', {}, r.all[1] ? ` 三圈全達／${r.all[1]} 天` : '')),
      meter('活動', r.move, 'var(--s8)'), meter('運動', r.exercise, 'var(--s3)'), meter('站立', r.stand, 'var(--s1)'),
      go('rings', '看活動圓圈 →')));
  }
  if (data.workouts.length) {
    const inR = (a, b) => data.workouts.filter((w) => w.day >= a && w.day <= b);
    const a = S.workoutStats(inR(s, e)), p = cr ? S.workoutStats(inR(cr[0], cr[1])) : null;
    out.push(h('section', { class: 'tile' }, h('h3', {}, '運動'),
      h('div', { class: 'big' }, `${a.count} 次`, h('small', {}, p ? ` ${cmpName()} ${p.count} 次` : '')),
      h('dl', { class: 'kv' },
        h('dt', {}, '總時間'), h('dd', {}, dur(a.dur)),
        h('dt', {}, '總距離'), h('dd', {}, `${nf(1).format(a.km)} km`),
        h('dt', {}, '活動熱量'), h('dd', {}, `${nf(0).format(a.kcal)} kcal`),
        h('dt', {}, '每週'), h('dd', {}, `${nf(1).format(a.count / ((e - s + 1) / 7))} 次`)),
      go('workouts', '看運動 →')));
  }
  const sm = METRICS.get('sleep');
  const nights = [];
  for (let d = s; d <= e; d++) {
    const x = series(sm).get(d);
    if (x) {
      nights.push(x);
    }
  }
  if (nights.length) {
    const avg = (f) => nights.reduce((t, x) => t + f(x), 0) / nights.length;
    const asleep = avg((x) => x.asleep); // 分期占比用平均（專業模式）
    const { bed, wake } = S.sleepClock(series(sm), s, e);
    out.push(h('section', { class: 'tile' }, h('h3', {}, '睡眠作息'),
      h('div', { class: 'big' }, `一晚約 ${dur(S.median(nights.map((x) => x.asleep)))}`),
      sleepBar(bed, wake),
      h('dl', { class: 'kv' },
        h('dt', {}, '通常幾點睡'), h('dd', {}, clock(bed)),
        h('dt', {}, '通常幾點起床'), h('dd', {}, clock(wake)),
        h('dt', { class: 'pro' }, '深睡'), h('dd', { class: 'pro' }, asleep ? `${((avg((x) => x.deep) / asleep) * 100).toFixed(0)}%` : '—'),
        h('dt', { class: 'pro' }, 'REM'), h('dd', { class: 'pro' }, asleep ? `${((avg((x) => x.rem) / asleep) * 100).toFixed(0)}%` : '—'),
        h('dt', {}, '有紀錄'), h('dd', {}, `${nights.length}／${e - s + 1} 晚`)),
      go('sleep', '看睡眠 →')));
  }
  return out;
}

// ---------- 重點故事（白話描述，給不想看細節的人） ----------
const whenText = () => ({ year: '今年', month: '這個月', all: '所有紀錄期間', custom: '這段期間' })[st.rangeKey] ?? `最近 ${st.rangeKey} 天`;
const cmpLabel = () => (cmpRange() ? ({ prev: '前一段期間', year: '去年同期', custom: '比較期間' })[st.cmp] : null);
const md = (d) => {
  const [, m, dd] = S.dayStr(d).split('-');
  return `${+m}/${+dd}`;
};

// 單一序列長條圖：不需圖例，最高的一根直接標數值
// 類別少、每項都要標數值時用的橫條清單（HTML 排版，手機上數值不會互相重疊）
function hbars(items, aria) {
  const max = Math.max(0, ...items.map((x) => x.v ?? 0)) || 1;
  return h('div', { class: 'diary hb story-chart', role: 'list', 'aria-label': aria }, items.map((x) => {
    const bar = h('i');
    bar.style.left = '0';
    bar.style.width = `${((x.v ?? 0) / max) * 100}%`;
    if (x.color) {
      bar.style.setProperty('--bar', x.color);
    }
    return h('div', { class: 'drow', role: 'listitem', 'aria-label': `${x.label}：${x.text || '無紀錄'}` },
      h('span', { class: 'dlab', title: x.label }, x.label), h('div', { class: 'dtrack bar', 'aria-hidden': 'true' }, bar), h('span', { class: 'dval' }, x.text));
  }));
}

function barChart(items, aria) {
  const W = 600, H = 170, T = 24, B = 22, n = items.length;
  const max = Math.max(0, ...items.map((x) => x.v ?? 0)) || 1;
  const bw = W / n, gap = Math.min(10, bw * 0.3);
  const hi = items.reduce((a, x, i) => (x.v != null && (a < 0 || x.v > items[a].v) ? i : a), -1);
  const every = Math.ceil(n / 12);
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bars', role: 'img', 'aria-label': aria });
  items.forEach((x, i) => {
    const bx = i * bw + gap / 2, w = bw - gap, cx = bx + w / 2;
    if (x.v != null) {
      const hgt = Math.max(1, ((H - T - B) * x.v) / max);
      const r = sv('rect', { class: i === hi ? 'bar hi' : 'bar', x: bx, y: H - B - hgt, width: w, height: hgt, rx: Math.min(4, w / 2) });
      r.append(sv('title', {}, `${x.label}：${x.text}`));
      svg.append(r);
      if (i === hi) {
        svg.append(sv('text', { class: 'axis val', y: H - B - hgt - 7, ...edgeAnchor(cx, W, bx, bx + w) }, `最高 ${x.text}`));
      }
    }
    if (i % every === 0) {
      svg.append(sv('text', { class: 'axis', x: cx, y: H - 5, 'text-anchor': 'middle' }, x.label));
    }
  });
  return h('div', { class: 'chartbox story-chart' }, svg);
}

// 依日期位置連接各點，不因中間沒資料而斷線；上下留白避免放大小變化；標出第一點與最後一點
// pts：[{ d, v, tip? }]，tip 為滑鼠提示文字（預設為日期）
function pointLine(pts, s, e, txt, aria, hiName = '最高') {
  const W = 600, H = 150, L = 16, R = 16, T = 26, B = 34;
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const pad = padOf(lo, hi);
  const x = (d) => (e === s ? W / 2 : L + ((d - s) / (e - s)) * (W - L - R));
  const y = (v) => T + (H - T - B) * (1 - (v - (lo - pad)) / (hi - lo + 2 * pad));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'points', role: 'img', 'aria-label': aria });
  svg.append(sv('path', { class: 'cur', d: pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)} ${y(p.v).toFixed(1)}`).join(''), pathLength: 1 }));
  pts.forEach((p, i) => {
    const end = i === 0 || i === pts.length - 1;
    const c = sv('circle', { class: end ? 'dot' : 'dot sm', cx: x(p.d), cy: y(p.v), r: end ? 5 : 2.5 });
    c.append(sv('title', {}, `${p.tip ?? md(p.d)}：${txt(p.v)}`));
    svg.append(c);
  });
  // 頭尾的日期與數值放在圖下方那一列，永遠不會被線壓到
  const label = (p, anchor) => {
    const t = sv('text', { class: 'axis', x: x(p.d), y: H - 8, 'text-anchor': anchor });
    t.append(sv('tspan', {}, `${p.tip ?? md(p.d)}　`), sv('tspan', { class: 'val' }, txt(p.v)));
    svg.append(t);
  };
  label(pts[0], 'start');
  if (pts.length > 1) {
    label(pts[pts.length - 1], 'end');
  }
  // 最高點（不是頭尾時）在點的正上方標「最高」：它是最上面的點，標籤不會壓到線
  const top = pts.reduce((a, p) => (p.v > a.v ? p : a), pts[0]);
  if (pts.length > 2 && top !== pts[0] && top !== pts[pts.length - 1] && top.v > Math.max(pts[0].v, pts[pts.length - 1].v)) {
    svg.append(sv('circle', { class: 'dot', cx: x(top.d), cy: y(top.v), r: 5 }));
    svg.append(sv('text', { class: 'axis val', y: y(top.v) - 10, ...edgeAnchor(x(top.d), W, x(top.d) - 6, x(top.d) + 6) }, `${hiName} ${txt(top.v)}`));
  }
  return h('div', { class: 'chartbox story-chart' }, svg);
}

// 同心圓環：每圈長度 = 完成比例；旁邊直接列出名稱與數字，不只靠顏色辨識
let ringUid = 0; // 每張圖的漸層 id 必須唯一
function ringsChart(items, center) {
  const S0 = 200, c = S0 / 2, sw = 16, uid = ringUid++;
  const svg = sv('svg', { viewBox: `0 0 ${S0} ${S0}`, class: 'rings', 'aria-hidden': 'true', focusable: 'false' });
  const defs = sv('defs');
  svg.append(defs);
  items.forEach(([, [a, b], cls], i) => {
    const r = c - sw / 2 - 2 - i * (sw + 4);
    const p = b ? (a / b) * 100 : 0;
    svg.append(sv('circle', { class: 'track', cx: c, cy: c, r }));
    if (p > 0) {
      // 弧線由淡到濃的同色系漸層；圈的身分仍靠顏色與右側清單對應
      const id = `rg${uid}-${i}`;
      const grad = sv('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 });
      grad.append(sv('stop', { class: `g-a ${cls}`, offset: 0 }), sv('stop', { class: `g-b ${cls}`, offset: 1 }));
      defs.append(grad);
      svg.append(sv('circle', { class: 'arc', cx: c, cy: c, r, pathLength: 100, stroke: `url(#${id})`, 'stroke-dasharray': `${p.toFixed(1)} 100`, transform: `rotate(-90 ${c} ${c})` }));
    }
  });
  if (center) {
    svg.append(sv('text', { class: 'center', x: c, y: c - 2, 'text-anchor': 'middle' }, center[0]), sv('text', { class: 'center-sub', x: c, y: c + 18, 'text-anchor': 'middle' }, center[1]));
  }
  const list = h('ul', { class: 'ring-list' }, items.map(([name, [a, b], cls]) =>
    h('li', {}, h('i', { class: cls }), h('span', {}, `${name}圈`), h('b', {}, b ? `${Math.round((a / b) * 100)}%` : '—'), h('small', {}, b ? `${a}／${b} 天完成` : '無紀錄'))));
  return h('div', { class: 'ring-wrap' }, svg, list);
}

// 活動圓圈的簡單圖：同心圓環＋各時段三圈全完成天數；ctx 供故事句使用
function ringsSimple(s, e) {
  const gran = simpleGran(s, e);
  const r = S.ringStats(data.rings, s, e);
  const pct = ([a, b]) => (b ? Math.round((a / b) * 100) : 0);
  const months = S.buckets(new Map(), s, e, gran).map((b) => ({ label: granLbl(b, gran), n: S.ringStats(data.rings, b.from, b.to).all[0] }));
  const best = months.reduce((a, x) => (x.n > (a?.n ?? 0) ? x : a), null);
  return {
    ctx: { all: r.all[0], total: r.all[1], rates: { move: pct(r.move), exercise: pct(r.exercise), stand: pct(r.stand) }, best },
    chart: h('div', {},
      ringsChart([['活動', r.move, 'r1'], ['運動', r.exercise, 'r2'], ['站立', r.stand, 'r3']], r.all[1] ? [`${pct(r.all)}%`, '三圈全達'] : null),
      h('p', { class: 'chart-title' }, gran === 'month' ? '每月三圈全完成的天數' : gran === 'week' ? '每週三圈全完成的天數' : '每天是否三圈全完成'),
      tint(barChart(months.map((x) => ({ label: x.label, v: x.n, text: `${x.n} 天` })), '各時段三圈全完成的天數'), 'var(--s3)')),
  };
}

function storyPanel() {
  const [s, e] = st.range;
  const gran = e - s > 92 ? 'month' : e - s > 31 ? 'week' : 'day';
  const lbl = (b) => (gran === 'month' ? `${+b.k.slice(5)}月` : md(b.from));
  const bars = (ser, txt, key = 'v') => S.buckets(ser, s, e, gran).map((b) => ({ label: lbl(b), v: b.n ? b[key] : null, text: b.n ? txt(b[key]) : '' }));
  const stat = (key) => {
    const m = METRICS.get(key);
    if (!m || !hasData(m)) {
      return null;
    }
    const r = rowStats(m);
    return r.cur.valid ? { ...r, prevV: r.prev?.valid ? pval(m, r.prev) : null } : null;
  };
  const ctx = { when: whenText(), cmp: cmpLabel(), days: e - s + 1 };
  const charts = {}, links = {};

  const stp = stat(Q + 'StepCount');
  if (stp) {
    const w = S.weekdayStats(stp.ser, s, e);
    ctx.steps = { valid: stp.cur.valid, mean: stp.cur.mean, prev: stp.prevV, best: stp.cur.max && { date: md(stp.cur.max.d), v: stp.cur.max.v }, weekday: w.weekday, weekend: w.weekend };
    charts.steps = tint(barChart(bars(stp.ser, (v) => `${nf(0).format(v)} 步`), '各時段平均每天步數'), METRICS.get(Q + 'StepCount').color);
    links.steps = 'activity';
  }
  const eng = stat(Q + 'ActiveEnergyBurned');
  if (eng) {
    const w = S.weekdayStats(eng.ser, s, e);
    ctx.energy = { valid: eng.cur.valid, mean: eng.cur.mean, prev: eng.prevV, weekday: w.weekday, weekend: w.weekend };
    charts.energy = tint(barChart(bars(eng.ser, (v) => `${nf(0).format(v)} kcal`), '各時段平均每天活動消耗熱量'), METRICS.get(Q + 'ActiveEnergyBurned').color);
    links.energy = 'activity';
  }
  const slp = stat('sleep');
  if (slp) {
    const sc = S.sleepClock(slp.ser, s, e);
    // 週末＝週五、週六晚上（以醒來那天判斷，同睡眠頁）；兩邊都至少 3 晚才比較
    const wkEnd = (d) => S.weekday(d) >= 5;
    const sa = S.sleepClock(slp.ser, s, e, (d) => !wkEnd(d)), sb = S.sleepClock(slp.ser, s, e, wkEnd);
    const wk = sa.n >= 3 && sb.n >= 3;
    ctx.sleep = { valid: slp.cur.valid, med: slp.cur.med, prev: slp.prevV, bed: clock(sc.bed), wake: clock(sc.wake), weekday: wk ? sa.asleep : null, weekend: wk ? sb.asleep : null };
    charts.sleep = tint(barChart(bars(slp.ser, dur, 'med'), '各時段一般一晚睡多久（中位數）'), METRICS.get('sleep').color);
    links.sleep = 'sleep';
  }
  const inR = (a, b) => data.workouts.filter((w) => w.day >= a && w.day <= b);
  const wos = inR(s, e);
  if (wos.length) {
    const cr = cmpRange(), counts = {}, perDay = new Map();
    for (const w of wos) {
      counts[w.type] = (counts[w.type] ?? 0) + 1;
      perDay.set(w.day, { v: (perDay.get(w.day)?.v ?? 0) + 1 });
    }
    const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    // 每個日曆天平均幾次：週末（六、日）對平日；期間短於 14 天不比較
    const nDays = [0, 0], nWo = [0, 0];
    for (let d = s; d <= e; d++) {
      nDays[+(S.weekday(d) >= 5)]++;
    }
    for (const w of wos) {
      nWo[+(S.weekday(w.day) >= 5)]++;
    }
    const wkRate = e - s + 1 >= 14;
    ctx.workouts = { weekday: wkRate ? nWo[0] / nDays[0] : null, weekend: wkRate ? nWo[1] / nDays[1] : null, count: wos.length, prev: cr && data.workouts.some((w) => w.day >= cr[0] && w.day <= cr[1]) ? inR(cr[0], cr[1]).length : null, dur: S.workoutStats(wos).dur, topName: workoutName(top), topCount: counts[top] };
    charts.workouts = tint(barChart(S.buckets(perDay, s, e, gran).map((b) => ({ label: lbl(b), v: b.n ? b.sum : 0, text: `${b.n ? b.sum : 0} 次` })), '各時段運動次數'), 'var(--s2)');
    links.workouts = 'workouts';
  }
  const rhr = stat(Q + 'RestingHeartRate');
  if (rhr) {
    ctx.rhr = { valid: rhr.cur.valid, mean: rhr.cur.mean, prev: rhr.prevV };
    // 每天都有，點太密；改取每週平均
    const wk = S.buckets(rhr.ser, s, e, 'week').filter((b) => b.n).map((b) => ({ d: b.from, v: b.v, tip: `${md(b.from)} 那週平均` }));
    charts.rhr = tint(pointLine(wk, s, e, (v) => `${nf(0).format(v)} 下`, '每週平均安靜時心跳'), METRICS.get(Q + 'RestingHeartRate').color);
    links.rhr = 'heart';
  }
  const wt = METRICS.get(Q + 'BodyMass');
  if (hasData(wt)) {
    const fl = S.firstLast(series(wt), s, e);
    if (fl.n) {
      ctx.weight = { n: fl.n, first: fl.first.v, last: fl.last.v, firstDate: md(fl.first.d), lastDate: md(fl.last.d), unit: wt.unit };
      const pts = [];
      for (let d = s; d <= e; d++) {
        if (series(wt).get(d)) {
          pts.push({ d, v: series(wt).get(d).v });
        }
      }
      charts.weight = tint(pointLine(pts, s, e, (v) => fmt(wt, v), '每次量測的體重'), wt.color);
      links.weight = 'body';
    }
  }
  if (Object.keys(data.rings).length) {
    const rs = ringsSimple(s, e);
    ctx.rings = rs.ctx;
    charts.rings = rs.chart;
    links.rings = 'rings';
  }

  const stories = buildStories(ctx);
  return [
    h('p', { class: 'story-intro' }, `${ctx.when}（${fmtRange([s, e])}）的重點整理。內容只描述你的紀錄，不是醫療判斷。`),
    stories.length
      ? h('div', { class: 'stories' }, stories.map((x) => h('section', { class: 'story' },
        h('h3', {}, x.title),
        h('p', { class: 'story-text' }, x.text),
        charts[x.key],
        links[x.key] ? h('button', { type: 'button', class: 'link', onclick: () => openTab(links[x.key]) }, '看更多 →') : null)))
      : h('p', {}, '這段期間沒有可整理的紀錄，可以換個期間看看。'),
  ];
}

// ---------- 白話名稱、比較措辭與簡單圖（簡單模式用） ----------
const plainOf = (m) => PLAIN[(m.type ?? '').replace(/^HK(Quantity|Category)TypeIdentifier/, '')];
const plainLabel = (m) => (plainOf(m) ? m.label.replace(m.name, plainOf(m).name) : m.label).replace(/^日均/, '平均每天').replace('（每日最高）', '');
function plainVersus(m, cur, prev, label = cmpLabel()) {
  const words = ['sum', 'dur', 'event', 'sleep'].includes(m.kind) ? ['多', '少'] : /BodyMass$/.test(m.type ?? '') ? ['重', '輕'] : ['高', '低'];
  const temp = (m.type ?? '').endsWith('WristTemperature');
  const f = m.percent ? (x) => `${nf(m.digits).format(x)} 個百分點` : (x) => fmt(m, x);
  // 百分比型以 0.5 個百分點、手腕溫度偏差以 0.1 °C 判斷「差不多」，其餘用相對 3%
  return versus(cur, prev, label, f, words, m.percent ? 0.5 : temp ? 0.1 : null);
}

// 固定視窗：截至資料最後一天，近 90 天對近 365 天（含前者）的平均；不跟期間選擇器走。
// 只收平均或中位數類指標（總和、最大值會隨期間長度變大，低頻量測也沒有每日值可比）
function baselineTile() {
  const end = data.end, a = [end - 89, end], b = [end - 364, end];
  const items = OVERVIEW.filter((m) => hasData(m) && !m.lowFreq && ['sum', 'dur', 'avg', 'sleep'].includes(m.kind)).map((m) => {
    const ser = series(m), c = S.periodStats(ser, ...a), p = S.periodStats(ser, ...b);
    if (!c.valid || !p.valid || isLow(m, c) || isLow(m, p)) {
      return h('li', {}, `${plainLabel(m)}：資料不足，暫不比較`);
    }
    return h('li', {}, baselineSentence(plainLabel(m), fmt(m, pval(m, c)), plainVersus(m, pval(m, c), pval(m, p), '過去一年平均')));
  });
  return items.length ? h('section', { class: 'tile wide' },
    h('h3', {}, `近 90 天和過去一年平均比（${fmtRange(a)} 對 ${fmtRange(b)}）`), h('ul', {}, items)) : null;
}
const simpleGran = (s, e) => (e - s > 92 ? 'month' : e - s > 31 ? 'week' : 'day');
const granLbl = (b, gran) => (gran === 'month' ? `${+b.k.slice(5)}月` : md(b.from));

// 每個指標區塊開頭的一句白話
function leadText(m) {
  const { cur, prev } = rowStats(m);
  const v = pval(m, cur);
  if (v == null) {
    return `${whenText()}沒有${plainOf(m)?.name ?? m.name}的紀錄。`;
  }
  const vs = plainVersus(m, v, prev?.valid ? pval(m, prev) : null);
  if (m.kind === 'max') {
    return `${whenText()}${plainLabel(m)}最大的一次是 ${fmt(m, v)}（${md(cur.max.d)}）${vs ? '，' + vs : ''}。`;
  }
  return `${whenText()}${plainLabel(m)}是 ${fmt(m, v)}${vs ? '，' + vs : ''}。`;
}

// ---------- 指標區塊（總覽趨勢與各頁籤共用） ----------
function metricsPanel(tab) {
  const ms = TABS.find((t) => t[0] === tab)[2].map((k) => METRICS.get(k)).filter(hasData);
  return ms.map((m) => tint(h('section', { class: 'metric', id: 'm-' + m.key, 'aria-labelledby': 'h-' + m.key },
    h('h3', { id: 'h-' + m.key, tabindex: '-1' }, h('span', { class: 'pro' }, m.label), h('span', { class: 'simple-only' }, plainLabel(m))),
    plainOf(m) ? h('p', { class: 'about simple-only' }, plainOf(m).about) : null,
    h('p', { class: 'lead' }, leadText(m)), ...metricBody(m)), m.color));
}

function metricBody(m) {
  const { ser, cur, prev, cr, c, low } = rowStats(m);
  const [s, e] = st.range;
  const out = [];
  if (hasSrc(m)) {
    const sel = h('select', { onchange: () => {
      st.src[m.key] = sel.value;
      render();
    } },
    h('option', { value: 'auto' }, m.kind === 'sleep' ? '自動（每晚實睡最長）' : '自動（每日有效區間最長）'),
    ...srcList(m).map((x) => h('option', { value: x }, x)));
    sel.value = st.src[m.key] ?? 'auto';
    out.push(h('div', { class: 'controls pro' }, h('label', {}, '來源 ', sel)));
  }
  // 統計列
  const stat = (k, v) => h('div', {}, h('span', {}, k), v);
  const items = [];
  if (m.lowFreq) {
    const fl = S.firstLast(ser, s, e);
    let last = null;
    for (const [d, x] of ser) {
      if (!last || d > last.d) {
        last = { d, v: x.last?.v ?? x.v };
      }
    }
    items.push(stat('最近量測', last ? `${fmt(m, last.v)}（${fmtDay(last.d)}）` : '無'));
    items.push(stat('本期首末', fl.n ? `${fmt(m, fl.first.v)} → ${fmt(m, fl.last.v)}（${fmtDiff(m, S.compare(fl.last.v, fl.first.v, m.percent))}）` : '本期無量測'));
    items.push(stat('本期筆數／量測日', `${fl.n}／${cur.valid}`));
    items.push(stat('本期日平均', fmt(m, cur.mean)));
  } else {
    items.push(stat(m.kind === 'event' ? '本期合計' : m.kind === 'max' ? '本期最高' : m.kind === 'sleep' ? '每晚中位數' : '本期日均', fmt(m, pval(m, cur))));
    if (hasSrc(m) && m.kind !== 'sleep') {
      items.push(stat('合計', fmt(m, cur.total)));
    }
    items.push(stat('有資料天數', `${cur.valid}／${cur.days}`));
    if (cur.max && m.kind !== 'event') {
      items.push(stat('最高日', `${fmtDay(cur.max.d)} ${fmt(m, cur.max.v)}`));
    }
  }
  if (m.kind === 'avg' || m.kind === 'max') {
    let n = 0, lo = Infinity, hi = -Infinity;
    for (let d = s; d <= e; d++) {
      const x = ser.get(d);
      if (x) {
        n += x.n;
        lo = Math.min(lo, x.min);
        hi = Math.max(hi, x.max);
      }
    }
    items.push(stat('原始筆數', nf(0).format(n)));
    if (n) {
      items.push(stat('極值', `${fmt(m, lo)}～${fmt(m, hi)}`));
    }
  }
  if (cr) {
    items.push(stat(`前期 ${fmtRange(cr)}`, `${fmt(m, pval(m, prev))}，${fmtDiff(m, c)}${low ? '，⚠ 資料不足' : ''}`));
  }
  out.push(h('div', { class: 'stats pro' }, items));

  out.push(trendExplorer([m]));
  out.push(h('div', { class: 'simple-only' },
    ...(m.kind === 'sleep' ? sleepSimple(ser, s, e) : ['activity', 'heart', 'resp', 'gait', 'life'].includes(m.tab) ? metricDetails(m, ser, s, e) : [])));
  if (m.kind === 'sleep') {
    out.push(h('div', { class: 'pro' }, ...sleepExtras(ser, s, e)), ...sleepRhythm(ser, s, e));
  }
  if (m.tab === 'heart' && m.kind === 'avg' && !m.lowFreq && m.key !== Q + 'HeartRate') {
    out.push(h('div', { class: 'pro' }, ...heartMonthly(m, ser, s, e)));
  }
  if (m.lowFreq && !/Height$/.test(m.type ?? '')) {
    out.push(h('div', { class: 'pro' }, ...bodyExtras(m, ser, s, e)));
  }
  if (m.kind === 'sum' || m.kind === 'dur') {
    const w = S.weekdayStats(ser, s, e);
    out.push(h('details', { class: 'pro' }, h('summary', {}, '每週分布（星期一至日）'),
      table(['', ...'一二三四五六日'.split('').map((x) => '週' + x), '平日', '週末'], [['日均', ...w.days.map((v) => fmt(m, v)), fmt(m, w.weekday), fmt(m, w.weekend)], ['中位數', ...w.meds.map((v) => fmt(m, v)), '', ''], ['有資料天數', ...w.counts.map(String), '', '']])));
  }
  out.push(h('p', { class: 'muted pro' }, formula(m)));
  // 資料表（展開時才繪製）
  const det = h('details', { class: 'pro' }, h('summary', {}, '資料表（點日期看單日明細）'));
  det.addEventListener('toggle', () => {
    if (det.open && det.children.length === 1) {
      det.append(dayTable(m, ser, s, e));
    }
  }, { once: false });
  out.push(det);
  return out;
}

function formula(m) {
  const common = '期間值以有紀錄日計算，無紀錄不補零；週／月為該區間有紀錄日的平均。';
  switch (m.kind) {
    case 'sleep':
      return '口徑：一晚＝當地中午至隔日中午，以結束日標示。實睡＝核心、深睡、REM、未分類睡眠區間聯集扣除清醒；在床不另加。分期重疊只計一次並列未分類，分期占比以實睡為分母。每晚採用實睡最長的來源。每晚時數與入睡／醒來時間取中位數（各晚排序後的中間值），避免手錶沒電等中斷夜拉偏；分期時數為平均。檔案無睡眠目標，不顯示達成率。';
    case 'sum':
    case 'dur':
      return `口徑：單位 ${m.unit}。每日值＝當日採用來源的${m.kind === 'dur' ? '紀錄時長' : '紀錄'}合計（重複只計一次，跨日紀錄依重疊秒數分攤並標記估算）。${common}7 日移動平均取含當日最近 7 個日曆日，至少 4 天有值。結果可能與 Apple「健康」不同（例如交替配戴多個裝置）。`;
    case 'avg':
      return `口徑：單位 ${m.unit || '無'}。同日多筆先取樣本算術平均，期間再以有效日等權平均；量測歸開始日。${m.percent ? '百分比以 0–1 小數輸出者換成百分數，差異以百分點表示。' : ''}${m.lowFreq ? '低頻量測另列首末值與筆數。' : ''}${common}`;
    case 'max':
      return `口徑：單位 ${m.unit}。分貝不做算術平均，每日只取最高量測值；期間值為期間內最高值。`;
    default:
      return '口徑：按已記錄事件計數，歸開始日；不推論原因。';
  }
}

function dayTable(m, ser, s, e) {
  const days = [...Array(e - s + 1).keys()].map((i) => e - i);
  const isSleep = m.kind === 'sleep', isSum = m.kind === 'sum' || m.kind === 'dur', isMeas = m.kind === 'avg' || m.kind === 'max';
  const cols = isSleep
    ? ['夜（結束日）', '實睡', '在床', '清醒', '核心', '深睡', 'REM', '未分類', '入睡', '醒來', '採用來源', '其他來源數', '備註']
    : isSum ? ['日期', '值', '採用來源', '其他來源排除筆數', '重複筆數', '備註']
    : isMeas ? ['日期', m.kind === 'max' ? '最高' : '平均', '最低', '最高', '筆數'] : ['日期', '次數'];
  const rows = days.map((d) => {
    const x = ser.get(d);
    const label = h('button', { type: 'button', class: 'link', onclick: () => openDay(m, d) }, fmtDayW(d));
    if (!x) {
      return [label, '無紀錄', ...Array(cols.length - 2).fill('')];
    }
    if (isSleep) {
      return [label, ...[x.asleep, x.inBed, x.awake, x.core, x.deep, x.rem, x.unspec].map(dur), clock(fromNoon(x.start, x.off)), clock(fromNoon(x.end, x.off)), x.src, String(x.excluded), x.conflict ? '分期重疊，重疊部分列未分類' : ''];
    }
    if (isSum) {
      return [label, fmt(m, x.v), x.src, String(x.excluded), String(x.dup), x.est ? '含跨日分攤（估算）' : ''];
    }
    return isMeas ? [label, fmt(m, x.v), fmt(m, x.min), fmt(m, x.max), String(x.n)] : [label, fmt(m, x.v)];
  });
  return table(cols, rows);
}

// 座標軸上限取「好看的數字」（1、2、2.5、5、10 乘以 10 的次方）；12cad54 誤刪，睡眠頁分期堆疊圖需要
function niceMax(v) {
  if (!(v > 0)) {
    return 1;
  }
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].find((k) => k * p >= v) * p;
}
function sleepExtras(ser, s, e) {
  const nights = [];
  for (let d = s; d <= e; d++) {
    if (ser.get(d)) {
      nights.push(ser.get(d));
    }
  }
  if (!nights.length) {
    return [];
  }
  const avg = (f) => nights.reduce((a, x) => a + f(x), 0) / nights.length;
  const asleep = avg((x) => x.asleep);
  const stages = [['deep', '深睡'], ['core', '核心'], ['rem', 'REM'], ['unspec', '未分類']];
  const conflicts = nights.filter((x) => x.conflict).length;
  const sc = S.sleepClock(ser, s, e);
  const out = [h('div', { class: 'stats' },
    h('div', {}, h('span', {}, '入睡（中位數）'), clock(sc.bed)),
    h('div', {}, h('span', {}, '醒來（中位數）'), clock(sc.wake)),
    h('div', {}, h('span', {}, '平均在床'), dur(avg((x) => x.inBed))),
    h('div', {}, h('span', {}, '平均清醒'), dur(avg((x) => x.awake))),
    ...stages.map(([k, n]) => h('div', {}, h('span', {}, n), `${dur(avg((x) => x[k]))}（${asleep ? ((avg((x) => x[k]) / asleep) * 100).toFixed(1) : '0.0'}%）`)),
  )];
  if (conflicts) {
    out.push(h('p', { class: 'note' }, `${conflicts} 晚有分期重疊，重疊部分已列為未分類。`));
  }
  if (data.quality.splitNight) {
    out.push(h('p', { class: 'muted' }, '部分睡眠紀錄跨越中午被切分到兩晚，輪班或午睡可能分散。'));
  }
  // 分期堆疊柱狀圖
  const W = 720, H = 200, L = 64, R = 12, T = 8, B = 24;
  const days = e - s + 1;
  const max = niceMax(Math.max(...nights.map((x) => x.asleep)) / 60) * 60;
  const bw = (W - L - R) / days;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '每晚睡眠分期堆疊圖，數值見資料表' });
  for (let k = 0; k <= 4; k++) {
    const y = T + (H - T - B) * (1 - k / 4);
    svg.append(sv('line', { class: 'grid', x1: L, x2: W - R, y1: y, y2: y }), sv('text', { class: 'axis', x: L - 6, y: y + 4, 'text-anchor': 'end' }, `${nf(1).format((max * k) / 4 / 60)} 時`));
  }
  for (let i = 0; i < days; i++) {
    const x = ser.get(s + i);
    if (!x) {
      continue;
    }
    let y0 = H - B;
    const g = sv('g');
    g.append(sv('title', {}, `${fmtDay(s + i)}：實睡 ${dur(x.asleep)}，` + stages.map(([k, n]) => `${n} ${dur(x[k])}`).join('、')));
    for (const [k] of stages) {
      const hgt = ((H - T - B) * x[k]) / max;
      if (hgt > 0) {
        g.append(sv('rect', { class: 'st-' + k, x: L + i * bw + 0.5, y: y0 - hgt, width: Math.max(1, bw - 1), height: hgt }));
        y0 -= hgt;
      }
    }
    svg.append(g);
  }
  const step = Math.max(1, Math.ceil(days / 6));
  for (let i = 0; i < days; i += step) {
    svg.append(sv('text', { class: 'axis', x: L + i * bw + bw / 2, y: H - 6, 'text-anchor': 'middle' }, fmtDay(s + i).slice(5)));
  }
  out.push(h('figure', { class: 'chart' },
    h('div', { class: 'legend' }, stages.map(([k, n]) => h('span', {}, h('i', { class: 'st st-' + k }), n))),
    h('div', { class: 'chartbox' }, svg),
    h('figcaption', {}, '分期堆疊（由下而上：深睡、核心、REM、未分類），滑鼠停留可看當晚數值。')));
  return out;
}

function explorerMetrics() {
  const metrics = [...METRICS.values()].filter(hasData);
  if (data.workouts.length) {
    const counts = new Map(), minutes = new Map();
    for (const w of data.workouts) {
      counts.set(w.day, { v: (counts.get(w.day)?.v ?? 0) + 1 });
      minutes.set(w.day, { v: (minutes.get(w.day)?.v ?? 0) + w.dur });
    }
    metrics.push({ key: 'workouts', label: '運動次數', kind: 'event', trendSeries: counts },
      { key: 'workoutMinutes', label: '運動時間', kind: 'dur', unit: '分', digits: 0, trendSeries: minutes });
  }
  const sleep = metrics.find((m) => m.key === 'sleep');
  if (sleep) {
    for (const [key, label, field] of [['bed', '入睡時間', 'start'], ['wake', '起床時間', 'end']]) {
      const trendSeries = new Map([...series(sleep)].filter(([, x]) => x[field] != null)
        .map(([d, x]) => [d, { v: fromNoon(x[field], x.off) }]));
      if (trendSeries.size) metrics.push({ key, label, kind: 'clock', trendSeries, dayMetric: sleep });
    }
  }
  const rings = new Map();
  for (const key of Object.keys(data.rings)) {
    const [done, valid] = S.ringStats(data.rings, +key, +key).all;
    if (valid) rings.set(+key, { v: done });
  }
  if (rings.size) metrics.push({ key: 'rings', label: '三圈全達標', kind: 'event', unit: '天', trendSeries: rings });
  return metrics;
}
const trendSeries = (m) => m.trendSeries ?? series(m);
const trendValue = (m, v) => v == null ? '無紀錄' : m.kind === 'clock' ? clock(v) : m.key === 'rings' ? v + ' 天' : fmt(m, v);
const action = (label, fn, attrs = {}) => h('button', { type: 'button', onclick: fn, ...attrs }, label);
const optionList = (metrics) => metrics.map((m) => h('option', { value: m.key }, plainLabel(m)));

function dailySummary(day, metrics) {
  const preferred = [...new Map([...metrics, ...OVERVIEW.filter(hasData)].map((m) => [m.key, m])).values()];
  const workouts = data.workouts.filter((w) => w.day === day);
  return h('section', { class: 'day-summary', 'aria-label': '單日摘要' },
    h('strong', {}, fmtDayW(day)),
    h('ul', {}, preferred.map((m) => {
      const value = trendSeries(m).get(day)?.v;
      const detail = m.dayMetric ?? METRICS.get(m.key);
      const label = plainLabel(m);
      return h('li', {}, h('span', {}, label),
        h('span', {}, trendValue(m, value)),
        detail && value != null ? action('查看紀錄', () => openDay(detail, day), { 'aria-label': label + '，查看單日紀錄' }) : null);
    })),
    workouts.length ? h('ul', { class: 'facts', 'aria-label': '當日運動' },
      workouts.map((w) => h('li', {}, [localTime(w.start, w.off).slice(6, 11), workoutName(w.type), dur(w.dur),
        w.km > 0 ? `${nf(2).format(w.km)} km` : null, w.kcal > 0 ? `${nf(0).format(w.kcal)} kcal` : null,
        w.hr?.avg != null ? `平均心率 ${nf(0).format(w.hr.avg)}` : null].filter(Boolean).join('　')))) : null);
}

function explorePanel() {
  const metrics = explorerMetrics();
  return [h('section', { class: 'metric' }, h('h3', {}, '趨勢與比較'),
    metrics.length ? trendExplorer([metrics.find((m) => m.key === Q + 'StepCount') ?? metrics[0]], metrics)
      : h('p', {}, '沒有可繪製趨勢的紀錄。')),
  ...(metrics.length > 1 ? [relationSection(metrics), rankSection(metrics)].filter(Boolean) : [])];
}

// 散布圖：每個點是一天的（X, Y）；座標範圍用兩軸最小到最大並留白
function scatter(pairs, mx, my) {
  const W = 600, H = 260, L = 12, R = 12, T = 12, B = 34;
  const xs = pairs.map((p) => p[0]), ys = pairs.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const px = padOf(x0, x1), py = padOf(y0, y1);
  const x = (v) => L + ((v - (x0 - px)) / (x1 - x0 + 2 * px)) * (W - L - R), y = (v) => T + (H - T - B) * (1 - (v - (y0 - py)) / (y1 - y0 + 2 * py));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'points', role: 'img', 'aria-label': `${plainLabel(mx)}與${plainLabel(my)}的散布圖` });
  svg.append(sv('line', { class: 'grid', x1: L, x2: W - R, y1: H - B, y2: H - B }), sv('line', { class: 'grid', x1: L, x2: L, y1: T, y2: H - B }));
  for (const [a, b] of pairs) {
    svg.append(sv('circle', { class: 'dot sm', cx: x(a), cy: y(b), r: 3.5, opacity: 0.65 }));
  }
  svg.append(sv('text', { class: 'axis', x: L, y: H - 18, 'text-anchor': 'start' }, trendValue(mx, x0)), sv('text', { class: 'axis', x: W - R, y: H - 18, 'text-anchor': 'end' }, trendValue(mx, x1)),
    sv('text', { class: 'axis', x: W / 2, y: H - 4, 'text-anchor': 'middle' }, `→ ${plainLabel(mx)}`),
    sv('text', { class: 'axis', x: L + 4, y: T + 10, 'text-anchor': 'start' }, `↑ ${plainLabel(my)} ${trendValue(my, y1)}`),
    sv('text', { class: 'axis', x: L + 4, y: H - B - 4, 'text-anchor': 'start' }, trendValue(my, y0)));
  return h('div', { class: 'chartbox' }, svg);
}

// 兩項指標的關係：散布圖、相關係數，以及運動日與休息日的差異。只描述數字，不推論原因
function relationSection(metrics) {
  const [s, e] = st.range;
  const find = (k) => metrics.find((m) => m.key === k);
  let mx = find('sleep') ?? metrics[0], my = find(Q + 'RestingHeartRate') ?? metrics.find((m) => m !== mx), lag = false;
  const body = h('div');
  const pick = (label, get, set) => {
    const sel = h('select', { 'aria-label': label, onchange: () => {
      set(metrics.find((m) => m.key === sel.value));
      paint();
    } }, optionList(metrics));
    sel.value = get().key;
    return h('label', {}, `${label} `, sel);
  };
  function paint() {
    const sx = trendSeries(mx), sy = trendSeries(my), L = lag ? 1 : 0, pairs = [];
    for (let d = s; d <= e; d++) {
      const a = sx.get(d)?.v, b = sy.get(d + L)?.v;
      if (a != null && b != null) {
        pairs.push([a, b]);
      }
    }
    const out = [];
    const c = S.pearson(pairs);
    if (pairs.length < 3 || mx === my) {
      out.push(h('p', { class: 'muted' }, mx === my ? '請選兩個不同的指標。' : `${fmtRange([s, e])} 內兩項同時有紀錄的天數只有 ${pairs.length} 天，不足以畫圖。`));
    } else {
      const dir = c && Math.abs(c.r) >= 0.3 ? (c.r > 0 ? `${plainLabel(mx)}較高的日子，${plainLabel(my)}也傾向較高` : `${plainLabel(mx)}較高的日子，${plainLabel(my)}傾向較低`) : '看不出明顯一起變動的方向';
      out.push(scatter(pairs, mx, my),
        h('p', {}, c ? `共 ${c.n} 天，相關係數 r = ${c.r.toFixed(2)}：${dir}。` : `共 ${pairs.length} 天（少於 10 天，或其中一項完全沒變化，不計算相關係數）。`),
        h('p', { class: 'muted' }, '相關係數只描述兩項數字是否一起變動（-1 到 1），不代表其中一項造成另一項；兩項也可能都受第三件事影響。'));
    }
    if (data.workouts.length && !['workouts', 'workoutMinutes'].includes(my.key)) {
      const days = new Set(data.workouts.map((w) => w.day));
      const g = S.splitMedians(sy, s, e, (d) => days.has(d), L);
      out.push(h('p', { class: 'chart-title' }, `運動日與休息日的${plainLabel(my)}${lag ? '（取運動日的隔天）' : ''}`),
        g.a.n >= 5 && g.b.n >= 5
          ? table(['', '天數', '中位數'], [['有運動的日子', g.a.n, trendValue(my, g.a.med)], ['沒運動的日子', g.b.n, trendValue(my, g.b.med)]])
          : h('p', { class: 'muted' }, `有運動的日子 ${g.a.n} 天、沒運動的日子 ${g.b.n} 天，其中一組少於 5 天，不列出比較。`));
    }
    body.replaceChildren(...out);
  }
  const lagBox = h('label', {}, h('input', { type: 'checkbox', onchange: (ev) => {
    lag = ev.target.checked;
    paint();
  } }), ' 第二項取隔天的值（例如睡眠對隔天）');
  paint();
  return h('section', { class: 'metric' }, h('h3', {}, '兩項指標的關係'),
    h('p', { class: 'about' }, `依上方期間 ${fmtRange([s, e])}，只用兩項同一天都有紀錄的日子。睡眠記在醒來那天。`),
    h('div', { class: 'controls' }, pick('第一項（橫軸）', () => mx, (m) => (mx = m)), pick('第二項（縱軸）', () => my, (m) => (my = m)), lagBox), body);
}

// 最近一個完整週在近 52 週的名次（由高到低），不受上方期間影響
function rankSection(metrics) {
  const end = data.last, rows = [];
  for (const m of metrics.filter((x) => !x.lowFreq && !['clock', 'max'].includes(x.kind))) {
    const full = trendBuckets(trendSeries(m), end - 7 * 53, end, 'week', m.kind).filter((b) => b.to - b.from === 6);
    const last = full[full.length - 1], vals = full.filter((b) => b.v != null).map((b) => b.v);
    if (last?.v != null && vals.length >= 8) {
      rows.push([plainLabel(m), trendValue(m, last.v), `第 ${S.rankHigh(vals, last.v)} 高／共 ${vals.length} 週`]);
    }
  }
  return rows.length ? h('section', { class: 'metric' }, h('h3', {}, '最近一週的名次'),
    h('p', { class: 'about' }, '每項指標最近一個完整週，在近 52 週（有紀錄的週）中由高到低排第幾；只是排序，不是好壞。'),
    table(['指標', '最近完整一週', '名次'], rows)) : null;
}

function trendExplorer(initial, choices = null) {
  const root = h('div', { class: 'trend-explorer' });
  const plots = h('div'), controls = h('div', { class: 'trend-controls' });
  const readout = h('div', { class: 'trend-readout' }), detail = h('div');
  const dateLabel = h('strong', { class: 'trend-dates' });
  const bounds = [Math.min(data.first, st.range[0]), Math.max(data.last, st.range[1])];
  const latest = data.last;
  const overview = sv('svg', { viewBox: '0 0 300 36', preserveAspectRatio: 'none', class: 'trend-overview', 'aria-hidden': 'true' });
  let [start, end] = st.range, pinned = null, displayed, active = initial, updates = [], rows = [];
  let compare = st.cmp !== 'off', average = false, showBand = true;
  const goals = new Map();
  const grain = h('select', { 'aria-label': '圖表時間粒度', onchange: repaint },
    [['auto', '自動'], ['day', '日'], ['week', '週'], ['month', '月']].map(([value, label]) => h('option', { value }, label)));
  grain.value = st.granAuto ? 'auto' : st.gran;
  const move = (from, length) => {
    [start, end] = fitWindow(bounds, from, length);
    if (pinned != null && (pinned < start || pinned > end)) pinned = null;
    repaint();
  };
  const span = () => end - start + 1;
  const zoom = (ratio, anchor = 0.5) => {
    const rounded = ratio > 1 ? Math.ceil(span() * ratio) : Math.floor(span() * ratio);
    const length = Math.max(1, Math.min(bounds[1] - bounds[0] + 1, rounded));
    move(start + (span() - length) * anchor, length);
  };
  const slider = (label, isStart) => h('input', { type: 'range', 'aria-label': label,
    onchange: (e) => {
      const day = +e.target.value;
      if (isStart) move(day, end - day + 1);
      else move(start, day - start + 1);
    } });
  const from = slider('圖表起日', true), to = slider('圖表迄日', false);
  const presets = h('div', { class: 'trend-controls' });
  if (choices) {
    const groups = [
      ['睡眠與恢復', ['sleep', Q + 'RestingHeartRate', Q + 'HeartRateVariabilitySDNN']],
      ['運動與活動', ['workoutMinutes', Q + 'ActiveEnergyBurned', Q + 'StepCount']],
      ['體重變化', [Q + 'BodyMass', Q + 'BodyFatPercentage', Q + 'ActiveEnergyBurned']],
      ['作息規律', ['bed', 'wake', 'sleep']],
    ];
    presets.append(h('label', {}, '分析主題 ', h('select', { onchange: (e) => {
      const group = groups.find(([name]) => name === e.target.value);
      if (!group) return;
      active = group[1].flatMap((key) => choices.filter((m) => m.key === key));
      refreshChoices();
      repaint();
    } }, h('option', { value: '' }, '自訂'), groups.filter(([, keys]) => choices.some((m) => keys.includes(m.key)))
      .map(([label]) => h('option', { value: label }, label)))));
  }
  const chosen = h('div', { class: 'trend-controls' });
  function refreshChoices() {
    if (!choices) return;
    const remaining = choices.filter((m) => !active.includes(m));
    chosen.replaceChildren(...active.map((m, i) => h('span', { class: 'trend-chip' }, plainLabel(m),
      i > 0 ? action('↑', (e) => {
        [active[i - 1], active[i]] = [active[i], active[i - 1]];
        const label = e.currentTarget.getAttribute('aria-label');
        refreshChoices();
        repaint();
        [...chosen.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label)?.focus();
      }, { 'aria-label': '向上移動' + plainLabel(m) }) : null,
      active.length > 1 ? action('×', () => {
        active = active.filter((item) => item !== m);
        refreshChoices();
        repaint();
        chosen.querySelector('button,select')?.focus();
      }, { 'aria-label': '移除' + plainLabel(m) }) : null)),
    remaining.length ? h('select', { 'aria-label': '新增比較指標', onchange: (e) => {
      const m = remaining.find((item) => item.key === e.target.value);
      if (m) active = [...active, m];
      refreshChoices();
      repaint();
      chosen.querySelector('select,button')?.focus();
    } }, h('option', { value: '' }, '新增指標'), optionList(remaining)) : null);
  }
  function show(day, commit = false) {
    if (!commit && day === displayed) return;
    displayed = day;
    if (commit) pinned = day;
    updates.forEach((update) => update(day));
    if (day == null) {
      readout.textContent = '選取圖上日期以查看數值。';
      detail.replaceChildren();
      return;
    }
    const bucket = rows[0].current.find((b) => b.from <= day && day <= b.to);
    readout.replaceChildren(h('strong', {}, bucket.from === bucket.to ? fmtDayW(day) : fmtRange([bucket.from, bucket.to])),
      ...rows.map(({ m, current, previous }) => {
        const i = current.findIndex((b) => b.from <= day && day <= b.to);
        const b = current[i], p = previous?.[i];
        return h('span', {}, plainLabel(m) + ' ' + trendValue(m, b.v) + (b.days > 1 ? '（' + b.n + '/' + b.days + ' 天）' : ''),
          p ? '｜比較 ' + fmtRange([p.from, p.to]) + ' ' + trendValue(m, p.v) : '');
      }));
    if (!commit) return;
    detail.replaceChildren(h('div', { class: 'trend-controls' },
      bucket.from === bucket.to ? null : action('放大這段期間', () => {
        grain.value = 'day';
        move(bucket.from, bucket.days);
        plots.querySelector('svg')?.focus();
      }),
      action('取消選取', () => {
        show(null, true);
        plots.querySelector('svg')?.focus();
      })),
      ...(bucket.from === bucket.to ? [dailySummary(day, active)] : []));
  }
  function repaint() {
    const g = grain.value === 'auto' ? simpleGran(start, end) : grain.value;
    const cr = compare ? S.compareRange(st.cmp === 'off' ? 'prev' : st.cmp, start, end, st.cmpStart) : null;
    dateLabel.textContent = fmtRange([start, end]);
    for (const [input, min, max, day] of [[from, bounds[0], end, start], [to, start, bounds[1], end]]) {
      input.min = min;
      input.max = max;
      input.value = day;
      input.setAttribute('aria-valuetext', fmtDay(day));
    }
    const width = 300 / (bounds[1] - bounds[0] + 1);
    const window = sv('rect', { class: 'trend-selection', x: (start - bounds[0]) * width, y: 0, width: span() * width, height: 36 });
    const mini = trendBuckets(trendSeries(active[0]), ...bounds, simpleGran(...bounds), active[0].kind);
    const max = Math.max(1, ...mini.map((b) => Math.abs(b.v ?? 0)));
    overview.replaceChildren(window, ...mini.filter((b) => b.v != null).map((b) => {
      const height = Math.max(1, Math.abs(b.v) / max * 30);
      return sv('rect', { class: 'trend-bar', x: (b.from - bounds[0]) * width, y: 34 - height,
        width: (b.to - b.from + 1) * width * 0.8, height });
    }));
    rows = active.map((m) => {
      const ser = trendSeries(m);
      const current = trendBuckets(ser, start, end, g, m.kind);
      const previous = cr ? trendBuckets(ser, ...cr, g, m.kind) : null;
      const smoothing = average && g === 'day' && ['sum', 'dur', 'avg', 'sleep'].includes(m.kind) && !m.lowFreq
        ? current.map((b) => S.movingAvg7(ser, b.from)) : null;
      // 平常的範圍：同一粒度下，截至圖表迄日的過去 365 天各點的中間一半；總和、最大值、時鐘、低頻與心率區間圖不畫
      const band = showBand && ['sum', 'dur', 'avg', 'sleep'].includes(m.kind) && !m.lowFreq && m.key !== Q + 'HeartRate'
        ? S.typicalRange(trendBuckets(ser, Math.max(bounds[0], end - 364), end, g, m.kind).map((b) => b.v)) : null;
      return { m, current, previous, smoothing, band };
    });
    updates = [];
    plots.replaceChildren(...rows.map(({ m, current, previous, smoothing, band }, index) => {
      const goal = goals.get(m.key);
      const { svg, select, fraction } = trendPlot(m, current, previous, smoothing, goal, band);
      const focusPlot = () => plots.querySelectorAll('svg')[index]?.focus({ preventScroll: true });
      trendGestures(svg, fraction, current, {
        preview: (day) => show(day),
        leave: () => show(pinned),
        pick: (day) => show(day, true),
        pan: (delta) => move(start - delta * span(), span()),
        zoom: (ratio, anchor) => zoom(ratio, anchor),
      });
      const valid = current.filter((b) => b.v != null);
      const values = valid.map((b) => b.v);
      const agg = m.kind === 'clock' ? S.median(values) : pval(m, S.periodStats(trendSeries(m), start, end));
      const selection = h('span', { class: 'trend-value' });
      updates.push((day) => {
        select(day);
        const b = day == null ? null : current.find((b) => b.from <= day && day <= b.to);
        selection.textContent = b ? ' · 選取 ' + trendValue(m, b.v) : m.unit ? ' · ' + m.unit : '';
      });
      const caption = h('figcaption', {}, h('strong', {}, plainLabel(m) + ' ' + trendValue(m, agg)), selection,
        values.length ? '｜區間最低 ' + trendValue(m, Math.min(...values)) + '｜最高 ' + trendValue(m, Math.max(...values)) : '',
        h('small', {}, ['日', '週', '月'][['day', 'week', 'month'].indexOf(g)] + '資料 · ' +
          ({ sum: '有紀錄日的日均', dur: '有紀錄日的日均', event: '合計', sleep: '每晚中位數', clock: '中位時間（睡眠結束日）', max: '最高值' }[m.kind] ?? '有紀錄日的日均'),
          cr ? ' · 虛線按區間順序比較 ' + fmtRange(cr) : '', smoothing ? ' · 7 日移動平均' : '',
          band ? ` · 灰色帶是過去一年的中間一半（${trendValue(m, band[0])}～${trendValue(m, band[1])}）` : '',
          m.key === Q + 'HeartRate' ? ' · 直線為最低至最高，圓點為平均' : '',
          m.key === Q + 'HeartRateVariabilitySDNN' ? ' · 橘線為最近七個區間的移動中位數' : ''));
      // 自訂目標的達標天數（逐日值，與圖表粒度無關）；目標是使用者自己填的
      const gd = goal ? S.goalDays(trendSeries(m), start, end, goal) : null;
      const input = ['sum', 'dur'].includes(m.kind) ? h('label', { class: 'trend-goal' }, '每日目標（' + m.unit + '） ',
        h('input', { type: 'number', min: 0, step: 'any', value: goal ?? '', onchange: (e) => {
          const value = e.target.valueAsNumber;
          if (Number.isFinite(value) && value > 0) goals.set(m.key, value);
          else goals.delete(m.key);
          repaint();
          plots.querySelectorAll('figure')[index]?.querySelector('input')?.focus({ preventScroll: true });
        } }), gd?.valid ? h('small', {}, `　達標 ${gd.met}／${gd.valid} 天，最長連續 ${gd.longest} 天`) : null) : null;
      svg.addEventListener('keydown', (e) => {
        const i = current.findIndex((b) => pinned != null && b.from <= pinned && pinned <= b.to);
        if (e.key === 'Escape') {
          show(null, true);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          const next = i < 0 ? current.length - 1 : Math.max(0, Math.min(current.length - 1, i + (e.key === 'ArrowLeft' ? -1 : 1)));
          show(current[next].from, true);
        } else if (e.key === '+' || e.key === '-') {
          zoom(e.key === '+' ? 0.5 : 2);
          focusPlot();
        } else if (e.key === 'Enter' || e.key === ' ') {
          show(current[i < 0 ? current.length - 1 : i].from, true);
        } else return;
        e.preventDefault();
        say(readout.textContent);
      });
      return tint(h('figure', { class: 'trend-plot' }, caption, svg, input), m.color);
    }));
    show(pinned, true);
  }
  const check = (label, checked, changed) => h('label', {}, h('input', { type: 'checkbox', checked,
    onchange: (e) => { changed(e.target.checked); repaint(); } }), ' ' + label);
  controls.append(...[7, 30, 90, 365].map((days) => action(days + ' 天', () => move(end - days + 1, days))),
    action('全部', () => move(data.first, Math.max(1, data.last - data.first + 1))),
    action('最新', () => move(latest - span() + 1, span())),
    action('←', () => move(start - span(), span()), { 'aria-label': '上一段期間' }),
    action('→', () => move(start + span(), span()), { 'aria-label': '下一段期間' }),
    action('＋', () => zoom(0.5), { 'aria-label': '放大時間範圍' }),
    action('－', () => zoom(2), { 'aria-label': '縮小時間範圍' }), grain);
  const dialog = h('dialog', { class: 'trend-dialog', 'aria-label': '放大圖表' });
  const full = action('放大圖表', async () => {
    if (dialog.open) {
      dialog.close();
      return;
    }
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await root.requestFullscreen();
      else throw new Error('Fullscreen unavailable');
    } catch {
      root.before(dialog);
      dialog.append(root);
      dialog.showModal();
      full.textContent = '縮回圖表';
      full.focus();
    }
  });
  dialog.addEventListener('close', () => {
    dialog.before(root);
    dialog.remove();
    full.textContent = '放大圖表';
    full.focus();
  });
  root.addEventListener('fullscreenchange', () => {
    full.textContent = document.fullscreenElement === root ? '離開全螢幕' : '放大圖表';
  });
  overview.addEventListener('click', (e) => {
    const rect = overview.getBoundingClientRect();
    const target = bounds[0] + (e.clientX - rect.left) / rect.width * (bounds[1] - bounds[0] + 1);
    move(target - (span() - 1) / 2, span());
  });
  root.append(presets, chosen, controls,
    h('div', { class: 'trend-controls' }, dateLabel, check('比較期間', compare, (value) => { compare = value; }),
      check('7 日移動平均（日圖）', average, (value) => { average = value; }),
      check('你平常的範圍', showBand, (value) => { showBand = value; }), full),
    overview, h('div', { class: 'trend-navigator' }, h('label', {}, '起日 ', from), h('label', {}, '迄日 ', to)),
    h('small', { class: 'muted' }, '點選固定日期，拖曳平移。按住 Shift 並滾動或用雙指縮放。鍵盤可用方向鍵與 ＋／－。'),
    plots, readout, detail);
  refreshChoices();
  repaint();
  return root;
}

function trendPlot(m, current, previous, smoothing, goal, band = null) {
  const W = 460, H = 172, left = 48, right = 438, top = 12, bottom = 142;
  const n = Math.max(current.length, previous?.length ?? 0);
  const bars = ['sum', 'dur', 'event'].includes(m.kind);
  const range = m.key === Q + 'HeartRate';
  const points = m.lowFreq || m.key === Q + 'HeartRateVariabilitySDNN';
  const values = [...current, ...(previous ?? [])].flatMap((b) => range ? [b.low, b.high] : [b.v])
    .concat(smoothing ?? [], goal ?? []).filter((v) => v != null);
  let lo = Math.min(...values, ...(bars || !values.length ? [0] : []));
  let hi = Math.max(...values, ...(bars || !values.length ? [0] : []));
  if (lo === hi) {
    if (!bars) lo -= 1;
    hi += 1;
  }
  const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const step = (right - left) / n;
  const x = (i) => left + (i + 0.5) * step;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, tabindex: 0, role: 'group',
    'aria-label': plainLabel(m) + '趨勢圖，使用方向鍵選取日期' });
  for (let i = 0; i <= 3; i++) {
    const v = lo + (hi - lo) * i / 3, py = y(v);
    const tick = m.kind === 'clock' ? clock(v) : m.kind === 'sleep' ? nf(1).format(v / 60) + '時' : nf(hi - lo < 20 ? 1 : 0).format(v);
    svg.append(sv('line', { class: 'trend-grid', x1: left, x2: right, y1: py, y2: py }),
      sv('text', { x: left - 5, y: py + 4, 'text-anchor': 'end' }, tick));
  }
  if (band) {
    // 超出縱軸的部分裁掉；完全在可視範圍外就不畫
    const top2 = y(Math.min(hi, band[1])), bottom2 = y(Math.max(lo, band[0]));
    if (bottom2 > top2) svg.append(sv('rect', { class: 'trend-band', x: left, y: top2, width: right - left, height: bottom2 - top2 }));
  }
  const labelEvery = Math.max(1, Math.ceil(current.length / 5));
  current.forEach((b, i) => {
    if (i % labelEvery === 0) {
      const label = typeof b.k === 'string' ? b.k : md(b.from);
      svg.append(sv('text', { x: Math.max(28, Math.min(W - 30, x(i))), y: H - 8, 'text-anchor': 'middle' }, label));
    }
  });
  function drawLine(values, cls, dots = false) {
    let path = '';
    values.forEach((v, i) => {
      if (v == null) return;
      path += (i && values[i - 1] != null ? 'L' : 'M') + x(i).toFixed(2) + ' ' + y(v).toFixed(2);
      if (dots || (values[i - 1] == null && values[i + 1] == null)) {
        svg.append(sv('circle', { class: cls, cx: x(i), cy: y(v), r: 2.3 }));
      }
    });
    if (path && !dots) svg.append(sv('path', { class: cls, d: path }));
  }
  if (bars) {
    const width = Math.min(28, step * 0.74);
    current.forEach(({ v }, i) => {
      if (v == null) return;
      svg.append(sv('rect', { class: 'trend-bar', x: x(i) - width / 2, y: Math.min(y(0), y(v)), width, height: Math.max(1, Math.abs(y(0) - y(v))), rx: 1 }));
    });
  } else {
    if (range) current.forEach(({ low, high }, i) => {
      if (low != null) svg.append(sv('line', { class: 'trend-range', x1: x(i), x2: x(i), y1: y(low), y2: y(high) }));
    });
    const medians = m.key === Q + 'HeartRateVariabilitySDNN' ? current.map((_, i) => {
      const window = current.slice(Math.max(0, i - 6), i + 1).map((b) => b.v).filter((v) => v != null);
      return window.length >= 3 ? S.median(window) : null;
    }) : null;
    if (medians) drawLine(medians, 'trend-average');
    drawLine(current.map((b) => b.v), 'trend-current', points || range);
  }
  if (previous) drawLine(previous.map((b) => b.v), 'trend-previous');
  if (smoothing) drawLine(smoothing, 'trend-average');
  if (goal != null) svg.append(sv('line', { class: 'trend-goal-line', x1: left, x2: right, y1: y(goal), y2: y(goal) }));
  const cursor = sv('line', { class: 'trend-cursor', y1: top, y2: bottom, visibility: 'hidden' });
  svg.append(cursor);
  return { svg, select: (day) => {
    const i = current.findIndex((b) => day != null && b.from <= day && day <= b.to);
    cursor.setAttribute('visibility', i < 0 ? 'hidden' : 'visible');
    if (i >= 0) {
      cursor.setAttribute('x1', x(i));
      cursor.setAttribute('x2', x(i));
    }
  }, fraction: (clientX) => {
    const screen = svg.getScreenCTM();
    const plotX = (clientX - screen.e) / screen.a;
    return Math.max(0, Math.min(1, (plotX - left) / (right - left)));
  } };
}

function trendGestures(svg, fraction, buckets, actions) {
  const pointers = new Map();
  let origin = null, pinch = null;
  const dayAt = (x) => buckets[Math.min(buckets.length - 1, Math.floor(fraction(x) * buckets.length))].from;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e.clientX);
    if (pointers.size === 1) origin = e.clientX;
    if (pointers.size === 2) {
      const [a, b] = pointers.values();
      const distance = Math.max(8, Math.abs(a - b));
      pinch = { distance, ratio: 1, anchor: fraction((a + b) / 2) };
    }
  });
  svg.addEventListener('pointermove', (e) => {
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, e.clientX);
      if (pointers.size === 2) {
        const [a, b] = pointers.values();
        pinch.ratio = pinch.distance / Math.max(8, Math.abs(a - b));
      }
    } else if (!pointers.size && e.pointerType === 'mouse') actions.preview(dayAt(e.clientX));
  });
  svg.addEventListener('pointerup', (e) => {
    if (!pointers.delete(e.pointerId) || pointers.size) return;
    if (pinch) actions.zoom(pinch.ratio, pinch.anchor);
    else if (Math.abs(e.clientX - origin) > 8) actions.pan((e.clientX - origin) / svg.getBoundingClientRect().width);
    else actions.pick(dayAt(e.clientX));
    pinch = null;
  });
  svg.addEventListener('pointercancel', () => {
    pointers.clear();
    pinch = null;
  });
  svg.addEventListener('pointerleave', () => {
    if (!pointers.size) actions.leave();
  });
  svg.addEventListener('wheel', (e) => {
    if (!e.shiftKey && !e.ctrlKey) return;
    e.preventDefault();
    actions.zoom(e.deltaY > 0 ? 1.25 : 0.8, fraction(e.clientX));
  }, { passive: false });
}

function calendarPanel() {
  const metrics = explorerMetrics();
  if (!metrics.length) return [h('p', {}, '沒有可顯示在日曆的紀錄。')];
  const grid = h('div', { class: 'health-calendar' }), detail = h('div'), title = h('strong');
  const section = h('section', { class: 'metric' });
  let metric = metrics.find((m) => m.key === Q + 'StepCount') ?? metrics[0];
  let [year, month] = S.dayStr(Math.max(data.first, Math.min(data.last, st.range[1]))).split('-').map(Number);
  let yearly = false, selected = null;
  // 有運動的日子，以及連續 3 天以上有運動的日子（整段都標）
  const wDays = new Set(data.workouts.map((w) => w.day)), streak = new Set();
  for (let run = [], days = [...wDays].sort((a, b) => a - b), i = 0; i <= days.length; i++) {
    if (run.length && days[i] !== run[run.length - 1] + 1) {
      if (run.length >= 3) {
        run.forEach((d) => streak.add(d));
      }
      run = [];
    }
    if (i < days.length) {
      run.push(days[i]);
    }
  }
  // 週／月彙總的口徑依指標種類：次數與累計型用合計，最大值用最高，睡眠與時刻用中位數，其餘用平均
  const aggOf = (m) => (['sum', 'dur', 'event'].includes(m.kind) ? ['合計', (v) => v.reduce((a, x) => a + x, 0)]
    : m.kind === 'max' ? ['最高', (v) => Math.max(...v)]
      : ['sleep', 'clock'].includes(m.kind) ? ['中位數', S.median] : ['平均', (v) => v.reduce((a, x) => a + x, 0) / v.length]);
  const summary = h('p', { class: 'about' });
  const metricSelect = h('select', { 'aria-label': '日曆指標', onchange: (e) => {
    metric = metrics.find((m) => m.key === e.target.value);
    tint(section, metric.color);
    refresh();
  } }, optionList(metrics));
  metricSelect.value = metric.key;
  const shift = (dir) => {
    const date = new Date(Date.UTC(year + (yearly ? dir : 0), month - 1 + (yearly ? 0 : dir), 1));
    year = date.getUTCFullYear();
    month = date.getUTCMonth() + 1;
    selected = null;
    refresh();
  };
  const range = h('select', { 'aria-label': '日曆檢視', onchange: (e) => {
    yearly = e.target.value === 'year';
    refresh();
  } }, h('option', { value: 'month' }, '月檢視'), h('option', { value: 'year' }, '年檢視'));
  const previous = action('←', () => shift(-1), { 'aria-label': '往前翻頁' });
  const next = action('→', () => shift(1), { 'aria-label': '往後翻頁' });
  function refresh() {
    const ser = trendSeries(metric);
    const first = Math.floor(Date.UTC(year, yearly ? 0 : month - 1, 1) / (S.D * 1000));
    const last = Math.floor(Date.UTC(year, yearly ? 12 : month, 1) / (S.D * 1000)) - 1;
    const bounds = [...ser].filter(([day]) => day >= first && day <= last).map(([, x]) => x.v).sort((a, b) => a - b);
    const scale = (v) => bounds[0] === bounds.at(-1) ? 2 : [0.2, 0.4, 0.6, 0.8].filter((q) => v > bounds[Math.floor(q * (bounds.length - 1))]).length;
    const monthGrid = (number) => {
      const first = Math.floor(Date.UTC(year, number - 1, 1) / (S.D * 1000));
      const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
      const [aggName, agg] = aggOf(metric), lead = S.weekday(first);
      const dayButton = (i) => {
        const day = first + i, value = ser.get(day)?.v;
        const label = fmtDayW(day) + '，' + trendValue(metric, value) + (wDays.has(day) ? (streak.has(day) ? '，連續運動' : '，有運動') : '');
        return action(i + 1, (e) => {
          selected = day;
          grid.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
          e.currentTarget.setAttribute('aria-pressed', 'true');
          detail.replaceChildren(dailySummary(day, [metric]));
        }, { class: (value == null ? 'health-empty' : 'health-level-' + scale(value)) + (streak.has(day) ? ' has-w streak' : wDays.has(day) ? ' has-w' : ''),
          title: label, 'aria-label': label, 'aria-pressed': String(selected === day) });
      };
      // 月檢視多一欄「每週」彙總（只算該週落在本月的日子）；年檢視格子太小，不加
      const cells = [...'一二三四五六日'].map((d) => h('span', { 'aria-hidden': 'true' }, d));
      if (!yearly) {
        cells.push(h('span', { class: 'wk', 'aria-hidden': 'true' }, `週${aggName}`));
      }
      for (let r = 0; r * 7 < lead + days; r++) {
        const vals = [];
        for (let c = 0; c < 7; c++) {
          const i = r * 7 + c - lead;
          if (i >= 0 && i < days) {
            cells.push(dayButton(i));
            const v = ser.get(first + i)?.v;
            if (v != null) {
              vals.push(v);
            }
          } else {
            cells.push(h('span'));
          }
        }
        if (!yearly) {
          cells.push(h('span', { class: 'wk' }, vals.length ? trendValue(metric, agg(vals)) : '—'));
        }
      }
      return h('section', { class: 'health-month', 'aria-label': number + ' 月' },
        yearly ? h('h4', {}, action(number + ' 月', () => {
          month = number;
          yearly = false;
          range.value = 'month';
          refresh();
          grid.querySelector('button')?.focus();
        })) : null,
        h('div', { class: yearly ? 'health-days' : 'health-days wk8' }, cells));
    };
    // 月摘要：有紀錄天數、月彙總、最高的一天（時刻類不列最高）
    const mFirst = Math.floor(Date.UTC(year, month - 1, 1) / (S.D * 1000)), mDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mVals = Array.from({ length: mDays }, (_, i) => [mFirst + i, ser.get(mFirst + i)?.v]).filter(([, v]) => v != null);
    const [mName, mAgg] = aggOf(metric), top = metric.kind === 'clock' ? null : mVals.reduce((a, p) => (!a || p[1] > a[1] ? p : a), null);
    summary.textContent = yearly ? '' : mVals.length
      ? `${month} 月：有紀錄 ${mVals.length}／${mDays} 天；月${mName} ${trendValue(metric, mAgg(mVals.map(([, v]) => v)))}${top ? `；最高 ${wd(top[0])} ${trendValue(metric, top[1])}` : ''}。`
      : `${month} 月沒有${plainLabel(metric)}的紀錄。`;
    title.textContent = year + ' 年' + (yearly ? '' : ' ' + month + ' 月');
    previous.disabled = first <= data.first;
    next.disabled = last >= data.last;
    grid.replaceChildren(...(yearly ? Array.from({ length: 12 }, (_, i) => monthGrid(i + 1)) : [monthGrid(month)]));
    detail.replaceChildren(...(selected == null ? [] : [dailySummary(selected, [metric])]));
  }
  refresh();
  section.append(h('h3', {}, '健康日曆'),
    h('div', { class: 'trend-controls' }, metricSelect, range, previous, title, next),
    h('div', { class: 'health-legend' }, h('span', {}, '少'), [0, 1, 2, 3, 4].map((i) => h('i', { class: 'health-level-' + i })),
      h('span', {}, '多'), h('i', { class: 'health-empty' }), h('span', {}, '無紀錄'),
      ...(wDays.size ? [h('i', { class: 'health-empty has-w' }), h('span', {}, '有運動'), h('i', { class: 'health-empty has-w streak' }), h('span', {}, '連續 3 天以上有運動')] : [])),
    grid, summary, detail);
  return [tint(section, metric.color)];
}

function heatBlock(m) {
  const ser = series(m);
  let [s, e] = st.range;
  const out = [];
  if (e - s > 370) {
    s = e - 370;
    out.push(h('p', { class: 'muted' }, '熱圖只顯示期間最後 53 週。'));
  }
  const vals = [];
  for (let d = s; d <= e; d++) {
    if (ser.get(d)) {
      vals.push(ser.get(d).v);
    }
  }
  vals.sort((a, b) => a - b);
  const q = [0.2, 0.4, 0.6, 0.8].map((p) => vals[Math.floor(p * (vals.length - 1))]);
  const bin = (v) => (vals[0] === vals[vals.length - 1] ? 2 : q.filter((t) => v > t).length);
  const first = s - S.weekday(s), weeks = Math.ceil((e - first + 1) / 7);
  const cs = 14, L = 28, T = 18;
  const hw = L + weeks * cs + 4, hh = T + 7 * cs + 4;
  const svg = sv('svg', { viewBox: `0 0 ${hw} ${hh}`, width: hw * 1.5, height: hh * 1.5, class: 'fixed', role: 'img', 'aria-label': `${m.label}每週熱圖；數值見資料表` });
  const defs = sv('defs');
  const pat = sv('pattern', { id: 'hatch', width: 4, height: 4, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
  pat.append(sv('line', { class: 'hatch-line', x1: 0, y1: 0, x2: 0, y2: 4 }));
  defs.append(pat);
  svg.append(defs);
  '一二三四五六日'.split('').forEach((w, i) => svg.append(sv('text', { class: 'axis', x: 0, y: T + i * cs + 11 }, w)));
  for (let d = s; d <= e; d++) {
    const col = Math.floor((d - first) / 7), row = S.weekday(d);
    if (row === 0 && (col % 4 === 0 || d === s)) {
      svg.append(sv('text', { class: 'axis', x: L + col * cs, y: 12 }, fmtDay(d).slice(5)));
    }
    const x = ser.get(d);
    const r = sv('rect', { class: 'cell ' + (x ? 'hm' + bin(x.v) : 'hmx'), x: L + col * cs, y: T + row * cs, width: cs, height: cs, rx: 2 });
    r.append(sv('title', {}, `${fmtDayW(d)}：${x ? fmt(m, x.v) : '無紀錄'}`));
    r.addEventListener('click', () => openDay(m, d));
    svg.append(r);
  }
  out.push(h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'hm hm0' }), '低'), h('span', {}, h('i', { class: 'hm hm4' }), '高', h('span', { class: 'pro' }, '（依本期五等分）')), h('span', {}, h('i', { class: 'hm hmx' }), '斜紋＝沒有紀錄'), h('span', {}, '點格子看單日明細')));
  out.push(h('div', { class: 'chartbox' }, svg));
  if (m.kind !== 'event') {
    const w = S.weekdayStats(ser, st.range[0], st.range[1]);
    out.push(table(['', ...'一二三四五六日'.split('').map((x) => '週' + x), '平日', '週末'], [
      ['平均', ...w.days.map((v) => fmt(m, v)), fmt(m, w.weekday), fmt(m, w.weekend)],
      ['中位數', ...w.meds.map((v) => fmt(m, v)), '', ''],
      ['有資料天數', ...w.counts.map(String), '', ''],
    ]));
  }
  return out;
}

// ---------- 活動圓圈 ----------
// 三圈達標習慣（簡單、專業模式都顯示）：連續天數、星期幾、沒全達標時是哪幾圈沒達成；只描述，不評價
function ringHabitSection(r, s, e) {
  if (!r.all[1]) {
    return null;
  }
  const hb = S.ringHabits(data.rings, s, e);
  const span = (x) => `${md(x.end - x.n + 1)}–${md(x.end)}`;
  const facts = [
    h('li', {}, `最長連續三圈全達：${hb.longest.n} 天${hb.longest.n ? `（${span(hb.longest)}）` : ''}`),
    h('li', {}, `最近一個完整紀錄日（${md(hb.cur.end)}）往前連續三圈全達：${hb.cur.n} 天`),
  ];
  if (hb.miss.days) {
    facts.push(h('li', {}, `沒有三圈全達的 ${hb.miss.days} 天裡：活動圈沒達成 ${hb.miss.move} 天、運動圈 ${hb.miss.exercise} 天、站立圈 ${hb.miss.stand} 天（一天可能有多圈沒達成）`));
  }
  const out = [h('h3', {}, '三圈達標習慣'), h('ul', { class: 'facts' }, facts)];
  if (r.all[1] >= 14) {
    out.push(h('p', { class: 'chart-title' }, '星期幾三圈全達的比例'),
      hbars([...'一二三四五六日'].map((c, i) => {
        const [a, b] = hb.wd[i];
        return { label: `週${c}`, v: b ? a / b : 0, text: b ? `${a}／${b} 天（${Math.round((a / b) * 100)}%）` : '無紀錄' };
      }), '星期幾三圈全達的比例'));
  }
  return h('section', { class: 'metric' }, out);
}

function ringsPanel() {
  const [s, e] = st.range, cr = cmpRange();
  const r = S.ringStats(data.rings, s, e), p = cr ? S.ringStats(data.rings, cr[0], cr[1]) : null;
  const rate = ([a, b]) => (b ? `${a}／${b} 天（${((a / b) * 100).toFixed(1)}%）` : '無完整資料');
  const rows = [['活動（Move）達標', 'move'], ['運動達標', 'exercise'], ['站立小時達標', 'stand'], ['三項同時達標', 'all']].map(([n, k]) => [n, rate(r[k]), ...(p ? [rate(p[k])] : [])]);
  const days = [...Array(e - s + 1).keys()].map((i) => e - i).filter((d) => data.rings[d]);
  const v = (a, g, u) => (a == null ? '—' : `${nf(0).format(a)}／${g > 0 ? nf(0).format(g) : '無目標'} ${u}`);
  const rs = ringsSimple(s, e);
  return [
    h('section', { class: 'metric simple-only' },
      h('h3', {}, '活動圓圈'),
      h('p', { class: 'about' }, '活動圈看活動消耗的熱量、運動圈看運動分鐘、站立圈看有幾個小時站起來活動；每天達到自己設定的目標就算完成。'),
      h('p', { class: 'lead' }, buildStories({ when: whenText(), cmp: cmpLabel(), days: e - s + 1, rings: rs.ctx })[0]?.text ?? `${whenText()}沒有活動圓圈的紀錄。`),
      rs.chart),
    ringHabitSection(r, s, e),
    h('section', { class: 'metric pro' },
      h('h3', {}, '活動圓圈達標'),
      table(['項目', `本期 ${fmtRange([s, e])}`, ...(p ? [`前期 ${fmtRange(cr)}`] : [])], rows),
      h('p', { class: 'muted' }, '口徑：取 ActivitySummary 的每日實績與當日目標。各項分母只計實績存在且目標為正的日子；三項同時達標率的分母為三項都完整的日子。無目標時活動改用活動時間（若有）。站立小時與「活動」頁籤的站立分鐘分開呈現。日期維持摘要原日期。'),
      h('details', {}, h('summary', {}, '每日明細'), table(['日期', '活動（實績／目標）', '運動（分鐘）', '站立（小時）'], days.map((d) => {
        const x = data.rings[d];
        const useTime = !(x.moveGoal > 0) && x.moveTimeGoal > 0;
        return [fmtDayW(d), useTime ? v(x.moveTime, x.moveTimeGoal, '分鐘') : v(x.move, x.moveGoal, 'kcal'), v(x.exercise, x.exerciseGoal, ''), v(x.stand, x.standGoal, '')];
      })))),
  ].filter(Boolean);
}

// ---------- 運動 ----------
// 運動頁簡單模式的細節：各類型整理、加起來的時間、星期與時段、亮點、最近幾次
function workoutsSimple(all, types, s, e, gran) {
  const out = [];
  const km = (v) => `${nf(1).format(v)} km`;
  out.push(h('p', { class: 'chart-title' }, '各種運動整理'),
    table(['運動', '次數', '加起來', '一次通常多久', '距離合計'], types.slice(0, 8).map((t) => {
      const ws = all.filter((w) => w.type === t), dist = ws.reduce((a, w) => a + (w.km ?? 0), 0);
      return [workoutName(t), `${ws.length} 次`, dur(ws.reduce((a, w) => a + w.dur, 0)), dur(S.median(ws.map((w) => w.dur))), dist ? km(dist) : '—'];
    })));

  const mins = new Map();
  for (const w of all) {
    mins.set(w.day, { v: (mins.get(w.day)?.v ?? 0) + w.dur });
  }
  out.push(h('p', { class: 'chart-title' }, gran === 'month' ? '每月運動加起來的時間' : gran === 'week' ? '每週運動加起來的時間' : '每天運動加起來的時間'),
    barChart(S.buckets(mins, s, e, gran).map((x) => ({ label: granLbl(x, gran), v: x.sum, text: dur(x.sum) })), '各時段運動加起來的時間'));

  const byWd = Array(7).fill(0);
  const slots = [['清晨', 5, 8], ['上午', 8, 12], ['中午', 12, 14], ['下午', 14, 18], ['傍晚', 18, 21], ['晚上', 21, 29]];
  const bySlot = Array(slots.length).fill(0);
  for (const w of all) {
    byWd[S.weekday(w.day)]++;
    const hr = Math.floor((((w.start + w.off) % S.D) + S.D) % S.D / 3600), hh = hr < 5 ? hr + 24 : hr;
    bySlot[slots.findIndex(([, a, b]) => hh >= a && hh < b)]++;
  }
  out.push(h('p', { class: 'chart-title' }, '星期幾運動'),
    hbars([...'一二三四五六日'].map((c, i) => ({ label: `週${c}`, v: byWd[i], color: i >= 5 ? 'var(--s2)' : null, text: `${byWd[i]} 次` })), '星期幾運動的次數（週六、週日為橘色）'),
    h('p', { class: 'chart-title' }, `幾點開始運動（${slots.map(([n, a, b]) => `${n} ${a % 24}–${b % 24}`).join('、')} 點）`),
    hbars(slots.map(([n], i) => ({ label: n, v: bySlot[i], text: `${bySlot[i]} 次` })), '各時段開始運動的次數'));

  const longest = all.reduce((a, w) => (w.dur > a.dur ? w : a), all[0]);
  const far = all.filter((w) => w.km).reduce((a, w) => (!a || w.km > a.km ? w : a), null);
  out.push(h('p', { class: 'chart-title' }, '紀錄亮點'),
    h('ul', { class: 'facts' },
      h('li', {}, `最長的一次：${wd(longest.day)} ${workoutName(longest.type)}，${dur(longest.dur)}`),
      far ? h('li', {}, `距離最遠的一次：${wd(far.day)} ${workoutName(far.type)}，${km(far.km)}`) : null));

  out.push(h('p', { class: 'chart-title' }, '最近幾次運動'),
    h('ul', { class: 'facts' }, [...all].sort((a, b) => b.start - a.start).slice(0, 5).map((w) =>
      h('li', {}, `${wd(w.day)} ${localTime(w.start, w.off).slice(6, 11)}　${workoutName(w.type)}　${dur(w.dur)}${w.km ? '　' + km(w.km) : ''}`))));
  return out;
}

// 運動類型的固定顏色（依類型，不依排名；沒列出的類型用灰色）
const TYPE_COLOR = {
  Running: 'var(--s1)', Cycling: 'var(--s2)', Walking: 'var(--s3)', TraditionalStrengthTraining: 'var(--s4)', FunctionalStrengthTraining: 'var(--s5)',
  Hiking: 'var(--s6)', Swimming: 'var(--s7)', HighIntensityIntervalTraining: 'var(--s8)',
};
// ---------- 運動心率與區間 ----------
const maxHrInfo = () => (st.maxHr ? { v: st.maxHr, basis: '你自己設定的值' } : S.defaultMaxHr(data.age, data.workouts));
// 標籤只放編號（欄寬有限）；各區間的 bpm 範圍列在 mxNote
const zoneName = (i) => {
  return i === 0 ? '區間 1 以下' : `區間 ${i}`;
};
const hrSec = (sec) => dur(sec / 60);
// 期間內所有有逐筆心率的運動：各區間總秒數、時間加權平均與最高心率
function hrTotals(list, mx) {
  const zones = Array(6).fill(0);
  let n = 0, sum = 0, w8 = 0, max = null;
  for (const w of list) {
    if (w.hr?.avg != null) {
      sum += w.hr.avg * w.dur;
      w8 += w.dur;
      n++;
    }
    if (w.hr?.max != null) {
      max = Math.max(max ?? 0, w.hr.max);
    }
    if (mx && w.hr?.hist) {
      S.hrZones(w.hr.hist, mx).forEach((x, i) => (zones[i] += x));
    }
  }
  return { n, avg: w8 ? sum / w8 : null, max, zones, zoneTotal: zones.reduce((a, x) => a + x, 0) };
}
const timeBars = (items, aria) => {
  const tot = items.reduce((a, x) => a + x.sec, 0) || 1;
  return hbars(items.map((x) => ({ label: x.label, v: x.sec, color: x.color, text: `${hrSec(x.sec)}（${nf(0).format((x.sec / tot) * 100)}%）` })), aria);
};
const zoneBars = (zones, mx, aria) => timeBars(zones.map((sec, i) => ({ label: zoneName(i), sec, color: `var(--z${i})` })), aria);

// ---------- 配速區間 ----------
// 絕對分段（每 30 秒／1 分／2 分一格，依範圍自動選），不需要使用者設定；只處理跑步、步行、健行
const PACE_TYPES = ['Running', 'Walking', 'Hiking'];
function paceBars(list, aria) {
  const hists = list.map((w) => w.pace.hist), width = S.paceWidth(hists);
  const bands = S.paceBands(hists, width);
  return timeBars(bands.map((b, i) => ({ label: `${S.paceStr(b.from)}–${S.paceStr(b.to)}`, sec: b.sec, color: `color-mix(in srgb, var(--ramp-b) ${bands.length > 1 ? Math.round((1 - i / (bands.length - 1)) * 100) : 100}%, var(--ramp-a))` })), aria);
}
const paceNote = '配速區間：以運動時間內的步行跑步距離紀錄逐段計算（時長 ÷ 距離，單位 分:秒／km），只用與該次運動同來源的紀錄；停頓與慢於 30 分／km 的段落不計。每格寬度依配速範圍自動選 30 秒、1 分或 2 分。';
// 簡單模式：每種有資料的類型各一組
function paceSimple(all) {
  return PACE_TYPES.flatMap((t) => {
    const list = all.filter((w) => w.type === t && w.pace);
    return list.length ? [h('p', { class: 'chart-title' }, `${workoutName(t)}的配速區間（${list.length} 次，每格是每公里花的時間）`), paceBars(list, `${workoutName(t)}各配速區間的時間`)] : [];
  });
}
// 專業模式：類型篩選選到跑步／步行／健行時顯示該類型；選「全部類型」時各類型分開顯示
function pacePro(cur) {
  const types = PACE_TYPES.filter((t) => (st.wType === 'all' || st.wType === t) && cur.some((w) => w.type === t && w.pace));
  if (!types.length) {
    return st.wType === 'all' || PACE_TYPES.includes(st.wType) ? [h('p', { class: 'muted' }, '本期沒有可計算配速區間的跑步、步行或健行（需要運動時間內的距離紀錄）。')] : [];
  }
  return [...types.flatMap((t) => {
    const list = cur.filter((w) => w.type === t && w.pace);
    return [h('p', { class: 'chart-title' }, `${workoutName(t)}的配速區間（${list.length} 次）`), paceBars(list, `本期${workoutName(t)}各配速區間的時間`)];
  }), h('p', { class: 'muted' }, paceNote)];
}
// 單次運動的心率曲線（每個點是一小段時間的平均），虛線標出區間界線
function hrCurve(w, mx) {
  const { step, v } = w.hr.curve;
  const W = 720, H = 190, L = 44, R = 12, T = 10, B = 24;
  const vals = v.filter((x) => x != null), lo0 = Math.min(...vals), hi0 = Math.max(...vals);
  const lo = Math.floor((lo0 - 5) / 10) * 10, hi = Math.ceil((hi0 + 5) / 10) * 10;
  const total = step * v.length;
  const x = (t) => L + ((W - L - R) * t) / total, y = (b) => T + (H - T - B) * (1 - (b - lo) / (hi - lo));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '單次運動的心率曲線，各區間時間見下方' });
  for (let b = lo; b <= hi; b += 10) {
    svg.append(sv('line', { class: 'grid', x1: L, x2: W - R, y1: y(b), y2: y(b) }), sv('text', { class: 'axis', x: L - 6, y: y(b) + 4, 'text-anchor': 'end' }, b));
  }
  if (mx) {
    const edges = [-Infinity, ...S.HR_CUTS.map((c) => c * mx), Infinity];
    for (let i = 0; i < 6; i++) {
      const top = Math.min(hi, edges[i + 1]), bottom = Math.max(lo, edges[i]);
      if (top > bottom) {
        svg.append(sv('rect', { class: `zb z${i}`, x: L, width: W - L - R, y: y(top), height: y(bottom) - y(top) }));
      }
    }
    S.HR_CUTS.forEach((c, i) => {
      const b = c * mx;
      if (b > lo && b < hi) {
        svg.append(sv('line', { class: 'grid', x1: L, x2: W - R, y1: y(b), y2: y(b), 'stroke-dasharray': '4 4' }), sv('text', { class: 'axis', x: W - R, y: y(b) - 3, 'text-anchor': 'end' }, `區間 ${i + 1} 起`));
      }
    });
  }
  // 空段（暫停或沒有紀錄）直接跨過去連線
  const d = v.flatMap((b, i) => (b == null ? [] : [[x((i + 0.5) * step), y(b)]])).map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
  svg.append(sv('path', { class: 'cur hrline', d, pathLength: 1 }));
  for (const f of [0, 0.5, 1]) {
    svg.append(sv('text', { class: 'axis', x: x(total * f), y: H - 6, 'text-anchor': f === 0 ? 'start' : f === 1 ? 'end' : 'middle' }, `${Math.round((total * f) / 60)} 分`));
  }
  return h('figure', { class: 'chart' }, h('div', { class: 'chartbox' }, svg), h('figcaption', {}, `心率曲線（次／分），平均 ${nf(0).format(w.hr.avg)}、最低 ${w.hr.min}、最高 ${w.hr.max}；共 ${w.hr.n} 筆心率紀錄。`));
}
const mxNote = (mx) => {
  const c = S.HR_CUTS.map((x) => Math.ceil(x * mx.v));
  return `區間以最大心率 ${mx.v} bpm 計算（${mx.basis}）。區間 1 以下：低於 ${c[0]}；${[1, 2, 3, 4].map((i) => `區間 ${i}：${c[i - 1]}–${c[i] - 1}`).join('；')}；區間 5：${c[4]} 以上（單位 bpm）。`;
};

function hrSimple(all) {
  const mx = maxHrInfo(), list = all.filter((w) => w.hr);
  if (!list.length) {
    return null;
  }
  const t = hrTotals(list, mx?.v);
  return [
    h('p', { class: 'chart-title' }, '運動時的心率'),
    h('p', { class: 'lead' }, `有心率紀錄的運動共 ${list.length} 次${t.avg != null ? `，平均約 ${nf(0).format(t.avg)} 次／分` : ''}${t.max != null ? `，最高到 ${t.max}` : ''}。`),
    ...(mx && t.zoneTotal ? [zoneBars(t.zones, mx.v, '運動時心率落在各區間的時間'), h('p', { class: 'muted' }, mxNote(mx) + '要改最大心率，請切到專業模式。')] : []),
  ];
}

function hrPro(cur) {
  const mx = maxHrInfo(), list = cur.filter((w) => w.hr);
  const input = h('input', { type: 'number', min: 100, max: 230, step: 1, value: mx?.v ?? '', 'aria-label': '最大心率', onchange: (ev) => {
    const n = Math.round(Number(ev.target.value));
    st.maxHr = n >= 100 && n <= 230 ? n : null;
    render();
  } });
  const out = [h('div', { class: 'controls' }, h('label', {}, '最大心率 ', input, ' 次／分'), st.maxHr ? action('改回自動', () => {
    st.maxHr = null;
    render();
  }) : null)];
  if (!list.length) {
    return [...out, h('p', { class: 'muted' }, '本期（含上方類型篩選）的運動沒有心率資料。')];
  }
  const t = hrTotals(list, mx?.v);
  if (mx && t.zoneTotal) {
    out.push(h('p', { class: 'chart-title' }, `本期各心率區間的時間（${list.length} 次運動）`), zoneBars(t.zones, mx.v, '本期運動時心率落在各區間的時間'), h('p', { class: 'muted' }, mxNote(mx) + '每筆心率紀錄算到下一筆為止（最多 60 秒），並截在運動結束前；同一次運動優先使用與運動同來源的紀錄。'));
  }
  return out;
}

// 單次運動：選一次看心率曲線、心率區間與配速區間
function onePro(cur) {
  const pick = cur.filter((w) => w.hr?.curve || w.pace).sort((x, y) => y.start - x.start).slice(0, 100);
  if (!pick.length) {
    return [];
  }
  const mx = maxHrInfo();
  const sel = h('select', { 'aria-label': '選擇一次運動', onchange: () => {
    st.wPick = Number(sel.value);
    render();
  } }, pick.map((w) => h('option', { value: w.start }, `${localTime(w.start, w.off)} ${workoutName(w.type)} ${dur(w.dur)}`)));
  const w = pick.find((x) => x.start === st.wPick) ?? pick[0];
  sel.value = w.start;
  const out = [h('p', { class: 'chart-title' }, '單次運動'), h('div', { class: 'controls' }, h('label', {}, '運動 ', sel))];
  if (w.hr?.curve) {
    out.push(hrCurve(w, mx?.v));
    if (mx && w.hr.hist) {
      out.push(h('p', { class: 'chart-title' }, '這次的心率區間'), zoneBars(S.hrZones(w.hr.hist, mx.v), mx.v, '這次運動心率落在各區間的時間'));
    }
  }
  if (w.pace) {
    out.push(h('p', { class: 'chart-title' }, '這次的配速區間'), paceBars([w], '這次運動各配速區間的時間'));
  }
  return out;
}

// 運動日曆熱圖：週為欄、星期為列，顏色深淺＝當天運動總分鐘；超過 53 週只畫最近 53 週
function workoutHeat(cur, s, e) {
  const from = Math.max(s, e - 7 * 53 + 1), startWk = from - S.weekday(from), cols = Math.floor((e - startWk) / 7) + 1;
  const mins = new Map();
  for (const w of cur) {
    if (w.day >= from && w.day <= e) {
      mins.set(w.day, (mins.get(w.day) ?? 0) + w.dur);
    }
  }
  const max = Math.max(0, ...mins.values()) || 1, C = 14;
  const svg = sv('svg', { viewBox: `0 0 ${cols * C} ${7 * C}`, class: 'fixed', role: 'img', 'aria-label': '每天運動時間的日曆熱圖' });
  for (let d = from; d <= e; d++) {
    const v = mins.get(d), lvl = v ? Math.min(4, Math.ceil((v / max) * 4)) : null;
    const r = sv('rect', { class: lvl ? `hm${lvl}` : 'hme', x: Math.floor((d - startWk) / 7) * C, y: S.weekday(d) * C, width: C - 2, height: C - 2, rx: 3 });
    r.append(sv('title', {}, `${wd(d)}：${v ? dur(v) : '沒有運動'}`));
    svg.append(r);
  }
  return [h('p', { class: 'chart-title' }, `每天運動的日曆（每欄一週，由上到下週一至週日，顏色越深當天運動越久，最深約 ${dur(max)}${from > s ? '；只畫最近 53 週' : ''}）`),
    tint(h('div', { class: 'chartbox' }, svg), 'var(--s3)')];
}

// 各週（月）心率區間占比：每列一條 100% 堆疊橫條，最近 12 列
function zoneTrend(cur, s, e) {
  const mx = maxHrInfo();
  if (!mx) {
    return [];
  }
  const g = e - s > 92 ? 'month' : 'week';
  const rows = S.buckets(new Map(), s, e, g).slice(-12).flatMap((b) => {
    const zones = Array(6).fill(0);
    for (const w of cur) {
      if (w.hr?.hist && w.day >= b.from && w.day <= b.to) {
        S.hrZones(w.hr.hist, mx.v).forEach((x, i) => (zones[i] += x));
      }
    }
    const total = zones.reduce((a, x) => a + x, 0);
    return total ? [{ b, zones, total }] : [];
  });
  if (!rows.length) {
    return [];
  }
  return [h('p', { class: 'chart-title' }, `${g === 'month' ? '每月' : '每週'}心率區間占比（有逐筆心率的運動，最近 ${rows.length} ${g === 'month' ? '個月' : '週'}）`),
    h('div', { class: 'legend' }, [0, 1, 2, 3, 4, 5].map((i) => h('span', {}, h('i', { class: `zs z${i}` }), zoneName(i)))),
    h('div', { class: 'diary', role: 'img', 'aria-label': '各時段心率區間占比' }, rows.map(({ b, zones, total }) =>
      h('div', { class: 'drow' }, h('span', { class: 'dlab' }, g === 'month' ? `${+b.k.slice(5)}月` : md(b.from)),
        h('div', { class: 'zbar' }, zones.map((sec, i) => {
          const el = h('span', { class: `z${i}`, title: `${zoneName(i)}：${hrSec(sec)}（${nf(0).format((sec / total) * 100)}%）` });
          el.style.setProperty('flex-grow', sec);
          return el;
        })),
        h('span', { class: 'dval' }, hrSec(total))))),
    h('p', { class: 'muted' }, mxNote(mx))];
}

// 運動節奏與走勢：有運動的天數與連續天數、每週（月）距離與熱量、各類配速走勢。只描述資料，隨類型篩選變動
function workoutRhythm(cur, s, e) {
  if (!cur.length) {
    return null;
  }
  const gran = simpleGran(s, e), unit = gran === 'month' ? '每月' : gran === 'week' ? '每週' : '每天';
  const r = S.workoutStreaks(cur.map((w) => w.day), s, e);
  const sums = (f) => {
    const m = new Map();
    for (const w of cur) {
      m.set(w.day, { v: (m.get(w.day)?.v ?? 0) + (f(w) ?? 0) });
    }
    return m;
  };
  const bars = (title, f, fmtV) => {
    const m = sums(f);
    return [...m.values()].some((x) => x.v > 0)
      ? [h('p', { class: 'chart-title' }, title), barChart(S.buckets(m, s, e, gran).map((x) => ({ label: granLbl(x, gran), v: x.sum, text: fmtV(x.sum) })), title)]
      : [];
  };
  const out = [
    h('dl', { class: 'kv' },
      h('dt', {}, '有運動的天數'), h('dd', {}, `${r.active}／${r.days} 天`),
      h('dt', {}, '最長連續運動'), h('dd', {}, r.longestRun ? `${r.longestRun} 天（到 ${md(r.runEnd)}）` : '—'),
      h('dt', {}, '最長連續沒運動'), h('dd', {}, `${r.longestGap} 天`)),
    ...bars(`${unit}運動距離`, (w) => w.km, (v) => `${nf(1).format(v)} km`),
    ...bars(`${unit}活動熱量`, (w) => w.kcal, (v) => `${nf(0).format(v)} kcal`),
  ];
  const cum = S.cumulativeKm(cur);
  if (cum.length >= 2) {
    out.push(h('p', { class: 'chart-title' }, `累計運動距離（期間內逐日累加，共 ${nf(1).format(cum[cum.length - 1].v)} km）`),
      pointLine(cum, cum[0].d, cum[cum.length - 1].d, (v) => `${nf(1).format(v)} km`, '累計運動距離'));
  }
  out.push(...workoutHeat(cur, s, e), ...zoneTrend(cur, s, e));
  for (const t of PACE_TYPES) {
    const list = st.wType === 'all' || st.wType === t ? cur.filter((w) => w.type === t) : [];
    const pts = S.weeklyPace(list), hr = S.weeklyHr(list);
    if (pts.length >= 3) {
      out.push(h('p', { class: 'chart-title' }, `${workoutName(t)}每週配速（每公里花的時間，數字越小越快；每點是一週）`),
        pointLine(pts, pts[0].d, pts[pts.length - 1].d, (v) => `${S.paceStr(v)} /km`, `${workoutName(t)}每週配速`));
    }
    if (hr.length >= 3) {
      out.push(h('p', { class: 'chart-title' }, `${workoutName(t)}每週平均心率（次／分；可和上方配速對照）`),
        pointLine(hr, hr[0].d, hr[hr.length - 1].d, (v) => nf(0).format(v), `${workoutName(t)}每週平均心率`));
    }
  }
  return h('section', { class: 'metric' }, h('h3', {}, '運動節奏與走勢'), h('p', { class: 'about' }, '依上方期間；專業模式的類型篩選也會套用。'), ...out);
}

function workoutsPanel() {
  const [s, e] = st.range, cr = cmpRange();
  const inRange = (a, b) => data.workouts.filter((w) => w.day >= a && w.day <= b && (st.wType === 'all' || w.type === st.wType));
  const counts = {};
  for (const w of data.workouts) {
    counts[w.type] = (counts[w.type] ?? 0) + 1;
  }
  const sel = h('select', { onchange: () => {
    st.wType = sel.value;
    render();
  } }, h('option', { value: 'all' }, '全部類型'), ...Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map((t) => h('option', { value: t }, `${workoutName(t)}（${counts[t]}）`)));
  sel.value = st.wType;
  const withHr = (list) => {
    const t = hrTotals(list, null);
    return { ...S.workoutStats(list), hrAvg: t.avg, hrMax: t.max };
  };
  const cur = inRange(s, e), a = withHr(cur), b = cr ? withHr(inRange(cr[0], cr[1])) : null;
  const showPace = st.wType === 'Running' || st.wType === 'Walking';
  const pace = (x) => (x?.pace == null ? '無法計算' : `${Math.floor(x.pace)} 分 ${String(Math.round((x.pace % 1) * 60)).padStart(2, '0')} 秒／km`);
  const row = (n, f) => [n, f(a), ...(b ? [f(b)] : [])];
  const rows = [
    row('次數', (x) => `${x.count} 次`),
    row('每週頻率', (x) => `${nf(1).format(x.count / ((e - s + 1) / 7))} 次／週`),
    row('總時間', (x) => dur(x.dur)),
    row('總距離', (x) => `${nf(2).format(x.km)} km`),
    row('活動熱量', (x) => `${nf(0).format(x.kcal)} kcal`),
    ...(showPace ? [row('平均配速', pace)] : []),
    ...(cur.some((w) => w.hr) || b ? [
      row('平均心率', (x) => (x.hrAvg == null ? '無資料' : `${nf(0).format(x.hrAvg)} 次／分`)),
      row('最高心率', (x) => (x.hrMax == null ? '無資料' : `${x.hrMax} 次／分`)),
    ] : []),
  ];
  // 簡單模式：一句話＋各類型次數＋各時段次數（不受上方類型篩選影響）
  const all = data.workouts.filter((w) => w.day >= s && w.day <= e);
  const byType = {}, perDay = new Map();
  for (const w of all) {
    byType[w.type] = (byType[w.type] ?? 0) + 1;
    perDay.set(w.day, { v: (perDay.get(w.day)?.v ?? 0) + 1 });
  }
  const types = Object.keys(byType).sort((x, y) => byType[y] - byType[x]);
  const prevAll = cr && data.workouts.some((w) => w.day >= cr[0] && w.day <= cr[1]) ? data.workouts.filter((w) => w.day >= cr[0] && w.day <= cr[1]).length : null;
  const gran = simpleGran(s, e);
  const simple = h('section', { class: 'metric simple-only' },
    h('h3', {}, '運動'),
    h('p', { class: 'lead' }, buildStories({ when: whenText(), cmp: cmpLabel(), days: e - s + 1, workouts: { count: all.length, prev: prevAll, dur: S.workoutStats(all).dur, topName: types[0] && workoutName(types[0]), topCount: byType[types[0]] } })[0]?.text ?? `${whenText()}沒有運動紀錄。`),
    all.length ? [
      h('p', { class: 'chart-title' }, '各種運動的次數'),
      hbars(types.slice(0, 8).map((t) => ({ label: workoutName(t), v: byType[t], color: TYPE_COLOR[t] ?? 'var(--ink2)', text: `${byType[t]} 次` })), '各種運動的次數'),
      h('p', { class: 'chart-title' }, gran === 'month' ? '每月運動次數' : gran === 'week' ? '每週運動次數' : '每天運動次數'),
      barChart(S.buckets(perDay, s, e, gran).map((x) => ({ label: granLbl(x, gran), v: x.sum, text: `${x.sum} 次` })), '各時段運動次數'),
      ...workoutsSimple(all, types, s, e, gran),
      ...(hrSimple(all) ?? []),
      ...paceSimple(all),
    ] : null);
  const bests = S.personalBests(data.workouts, PACE_TYPES).slice(0, 8);
  const at = (text, d) => `${text}（${fmtDay(d)}）`;
  return [
    simple,
    bests.length ? h('section', { class: 'metric' },
      h('h3', {}, '個人紀錄'),
      h('p', { class: 'about' }, '歷來每種運動各項數字最大（配速最快）的一次，不受上方期間影響。紀錄少於 3 次的運動不列；配速只計 1 公里以上的場次。'),
      table(['運動', '次數', '最長一次', '最遠一次', '最快配速'], bests.map((r) => [
        workoutName(r.type), `${r.count} 次`, at(dur(r.longest.dur), r.longest.day),
        r.farthest ? at(`${nf(2).format(r.farthest.km)} km`, r.farthest.day) : '—',
        r.fastest ? at(`${S.paceStr(r.fastest.pace)} /km`, r.fastest.day) : '—',
      ]))) : null,
    workoutRhythm(cur, s, e),
    h('section', { class: 'metric pro' },
      h('h3', {}, '運動'),
      h('div', { class: 'controls' }, h('label', {}, '類型 ', sel)),
      table(['項目', `本期 ${fmtRange([s, e])}`, ...(b ? [`前期 ${fmtRange(cr)}`] : [])], rows),
      h('p', { class: 'muted' }, '口徑：時間優先使用匯出的 duration；距離與熱量取運動本身的總計或其 WorkoutStatistics，與日常紀錄分開顯示、不加入日常合計。走路與跑步配速＝距離為正的場次總分鐘 ÷ 總公里。運動歸開始日。平均心率為各次平均依運動時間加權；每次的平均、最低、最高優先採用匯出的運動統計，沒有時由時間窗內的心率紀錄計算。'),
      hrPro(cur),
      ...pacePro(cur),
      ...onePro(cur),
      h('details', { open: true }, h('summary', {}, `本期單次清單（${cur.length} 次）`),
        table(['開始', '類型', '時間', '距離', '活動熱量', '平均心率', '最高心率', '平均配速', '來源'], [...cur].sort((x, y) => y.start - x.start).map((w) => [
          localTime(w.start, w.off), workoutName(w.type), dur(w.dur), w.km == null ? '—' : `${nf(2).format(w.km)} km`, w.kcal == null ? '—' : `${nf(0).format(w.kcal)} kcal`, w.hr?.avg == null ? '—' : nf(0).format(w.hr.avg), w.hr?.max == null ? '—' : String(w.hr.max), w.km > 0 && PACE_TYPES.includes(w.type) ? `${S.paceStr((w.dur * 60) / w.km)} /km` : '—', w.src,
        ])))),
  ].filter(Boolean);
}

// ---------- 所有指標與品質 ----------
function allPanel() {
  const q = data.quality;
  let excluded = 0;
  for (const m of METRICS.values()) {
    if (hasSrc(m) && m.kind !== 'sleep') {
      for (const x of series(m).values()) {
        excluded += x.excluded;
      }
    }
  }
  const qrows = [
    ['已讀取紀錄', q.records],
    ['成功納入', q.ok],
    ['重複紀錄（只計一次）', q.dup],
    ['來源排除筆數（依目前來源選擇，累計型）', excluded],
    ['時間錯誤（無法解析或結束早於開始）', q.badTime],
    ['數值錯誤（非有限數或非預期值）', q.badValue],
    ['未支援單位（保留原值、排除統計）', q.badUnit],
    ['缺必要欄位', q.missing],
    ['未知類型（保留清單，不推測單位）', q.unknown],
    ['缺時區（暫以 +08:00 分日）', q.noTz],
    ['跨日分攤（估算）的紀錄', q.splitDay],
    ['跨中午切分的睡眠紀錄', q.splitNight],
    ['Correlation 子紀錄（不重計）', q.correlationChild],
    ['運動路線附件（只列數量，不讀座標）', data.attachments.routes],
    ['心電圖附件（只列數量，不判讀）', data.attachments.ecg],
  ].map(([k, v]) => [k, nf(0).format(v)]);
  const off = (data.exportT?.off ?? 480) * 60;
  const list = [...data.types].sort((a, b) => b.n - a.n);
  const search = h('input', { type: 'search', placeholder: '中文名稱、type、來源、單位' });
  const holder = h('div');
  const draw = () => {
    const kw = search.value.trim().toLowerCase();
    const rows = list.filter((t) => !kw || [t.name ?? '', t.type, ...t.sources, ...t.units].some((x) => x.toLowerCase().includes(kw)));
    holder.replaceChildren(table(['名稱', '原始 type', '筆數', '起', '迄', '來源', '單位', '支援狀態', '原始明細'], rows.map((t) => {
      const lastDay = Math.floor((t.last + off) / S.D);
      const m = METRICS.get(t.type) ?? (t.type === SLEEP_TYPE ? METRICS.get('sleep') : { key: t.type, type: t.type, label: t.type, kind: CATALOG[t.type]?.kind ?? 'unknown', unit: '' });
      const canScan = !['workout', 'rings'].includes(m.kind) && !t.type.startsWith('HKCorrelationType');
      return [t.name ?? '—', t.type, nf(0).format(t.n), fmtDay(Math.floor((t.first + off) / S.D)), fmtDay(lastDay), t.sources.join('、'), t.units.join('、'),
        t.status === 'supported' ? '已支援' : '未知類型：保留清單，不推測單位或加總',
        canScan ? h('button', { type: 'button', class: 'link', onclick: () => openDay(m, lastDay) }, '最後一日') : '—'];
    })));
  };
  search.addEventListener('input', draw);
  draw();
  return [
    h('section', { class: 'metric' }, h('h3', {}, '所有指標'), h('label', {}, '搜尋 ', search), holder),
    h('section', { class: 'metric' }, h('h3', {}, '資料品質'), table(['項目', '筆數'], qrows),
      h('p', { class: 'muted' }, '非有限數、負時長或缺必要欄位者排除並記原因；合法零值保留；不因數值看似異常而刪除。')),
  ];
}

// ---------- 單日明細（重掃主檔） ----------
let scanWorker = null, scanJob = 0;
const dayState = { m: null, d: null, res: null, page: 0 };
function stopScan() {
  if (scanWorker) {
    scanWorker.terminate();
    scanWorker = null;
  }
  scanJob++;
  $('dayProg').hidden = true;
}
function openDay(m, d) {
  dayState.m = m;
  dayState.d = d;
  if (!$('dayDlg').open) {
    $('dayDlg').showModal();
  }
  runScan();
}
function runScan() {
  stopScan();
  const { m, d } = dayState;
  const isSleep = m.kind === 'sleep';
  $('dayTitle').textContent = `${m.label.replace(/^(日均|每晚)/, '')}：${isSleep ? '夜（結束日）' : ''}${fmtDayW(d)}`;
  $('dayDate').value = S.dayStr(d);
  $('dayError').hidden = true;
  $('dayBody').replaceChildren();
  if (!file) {
    // 從保存載入的報表沒有原始 ZIP，單日明細必須重讀主檔
    $('dayError').textContent = '單日明細需要讀取原始 ZIP：請按上方「換檔」重新選擇同一份檔案。';
    $('dayError').hidden = false;
    return;
  }
  $('dayProg').hidden = false;
  $('dayBar').removeAttribute('value');
  $('dayProgText').textContent = '';
  const pick = hasSrc(m) ? series(m).get(d)?.src ?? null : null;
  const my = ++scanJob;
  scanWorker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  scanWorker.onmessage = ({ data: msg }) => {
    if (msg.job !== my) {
      return;
    }
    if (msg.type === 'progress' && msg.total) {
      const pct = Math.floor((msg.bytes / msg.total) * 100);
      $('dayBar').value = pct;
      $('dayProgText').textContent = `${pct}%`;
    } else if (msg.type === 'done') {
      stopScan();
      dayState.res = msg.result;
      dayState.page = 0;
      renderDay();
      say('單日明細已載入');
    } else if (msg.type === 'error') {
      stopScan();
      $('dayError').textContent = msg.message;
      $('dayError').hidden = false;
    }
  };
  scanWorker.onerror = (e) => {
    e.preventDefault();
    if (my === scanJob) {
      stopScan();
      $('dayError').textContent = '重掃失敗，請重試。';
      $('dayError').hidden = false;
    }
  };
  scanWorker.postMessage({ job: my, file, tz: st.tz, scan: { type: m.type === 'sleep' ? SLEEP_TYPE : m.type, day: d, pick } });
}

const SLEEP_ZH = { inBed: '在床', unspec: '未分類睡眠', core: '核心', deep: '深睡', rem: 'REM', awake: '清醒' };
function renderDay() {
  const { m, d, res } = dayState;
  const rows = res.rows;
  const out = [];
  const isSum = m.kind === 'sum' || m.kind === 'dur', isSleep = m.kind === 'sleep', isMeas = m.kind === 'avg' || m.kind === 'max';
  const agg = METRICS.has(m.key) ? series(m).get(d) : null;
  out.push(h('p', {}, `報表採用值：${agg ? fmt(m, agg.v) : '無紀錄'}${agg?.src ? `（採用來源：${agg.src}）` : ''}。共 ${rows.length} 筆原始紀錄。`));
  if (res.truncated) {
    out.push(h('p', { class: 'note' }, '紀錄過多，只列出前 20,000 筆。'));
  }
  if (!rows.length) {
    out.push(h('p', {}, '這一天沒有此類型的紀錄。'));
    $('dayBody').replaceChildren(...out);
    return;
  }
  // 來源小計
  const by = new Map();
  for (const r of rows) {
    const x = by.get(r.src) ?? { n: 0, inc: 0, dup: 0, exc: 0, bad: 0, sum: 0, vs: 0 };
    x.n++;
    if (r.status === '納入') {
      x.inc++;
      x.sum += r.part ?? 0;
      x.vs += typeof r.value === 'number' ? r.value : 0;
    } else if (r.status === '重複') {
      x.dup++;
    } else if (r.status === '非採用來源') {
      x.exc++;
    } else {
      x.bad++;
    }
    by.set(r.src, x);
  }
  out.push(h('h3', {}, '來源小計'), table(['來源', '筆數', '納入', '重複', '非採用來源', '單位或數值錯誤', isSum ? '納入合計（含分攤）' : isMeas ? '納入平均' : ''],
    [...by].map(([src, x]) => [src, String(x.n), String(x.inc), String(x.dup), String(x.exc), String(x.bad), isSum ? fmt(m, x.sum) : isMeas && x.inc ? fmt(m, x.vs / x.inc) : ''])));
  if (isSum) {
    out.push(h('p', { class: 'muted' }, '每日選一個來源（預設有效區間聯集最長者），其他來源列為「非採用來源」；跨日紀錄依重疊秒數分攤。'));
  }
  // 當日圖
  const ws = isSleep ? (d - 1) * S.D + 43200 : d * S.D;
  if (isMeas) {
    out.push(dayCurve(rows.filter((r) => r.status === '納入'), m, ws));
  } else if (isSleep) {
    out.push(sleepTimeline(rows.filter((r) => r.status === '納入'), ws));
  }
  // 明細表（每頁 50 筆）
  const pages = Math.ceil(rows.length / 50);
  const p = Math.min(dayState.page, pages - 1);
  const pager = h('div', { class: 'pager' },
    h('button', { type: 'button', disabled: p === 0, onclick: () => {
      dayState.page = p - 1;
      renderDay();
    } }, '上一頁'),
    `第 ${p + 1}／${pages} 頁（每頁 50 筆，依時間排序）`,
    h('button', { type: 'button', disabled: p >= pages - 1, onclick: () => {
      dayState.page = p + 1;
      renderDay();
    } }, '下一頁'));
  out.push(h('h3', {}, '原始紀錄'), pager, table(['開始', '結束', '來源', '原始值', '原始單位', '換算值', isSum ? '計入當日（分攤後）' : '', '狀態'],
    rows.slice(p * 50, p * 50 + 50).map((r) => [
      localTime(r.start, r.off), localTime(r.end, r.off), r.src, String(r.raw), r.unit,
      isSleep ? SLEEP_ZH[r.value] ?? String(r.value ?? '') : typeof r.value === 'number' ? fmt(m, r.value) : String(r.value ?? '—'),
      isSum && r.part != null ? fmt(m, r.part) + (r.part !== r.value ? '（分攤）' : '') : '',
      r.status,
    ])));
  $('dayBody').replaceChildren(...out);
}

function dayCurve(rows, m, ws) {
  const W = 720, H = 200, L = 64, R = 12, T = 10, B = 24;
  const vs = rows.map((r) => r.value);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const pad = hi === lo ? Math.abs(hi) * 0.1 || 1 : (hi - lo) * 0.1;
  const y = (v) => T + (H - T - B) * (1 - (v - (lo - pad)) / (hi - lo + 2 * pad));
  const off = rows[0]?.off ?? 0;
  const x = (t) => L + ((W - L - R) * (t - (ws - off))) / S.D;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '單日量測值曲線，數值見下方原始紀錄' });
  for (let k = 0; k <= 4; k++) {
    const v = lo - pad + ((hi - lo + 2 * pad) * k) / 4;
    svg.append(sv('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }), sv('text', { class: 'axis', x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, nf(m.digits).format(v)));
  }
  for (let hr = 0; hr <= 24; hr += 6) {
    svg.append(sv('text', { class: 'axis', x: L + ((W - L - R) * hr) / 24, y: H - 6, 'text-anchor': 'middle' }, `${hr}:00`));
  }
  let dpath = '';
  rows.forEach((r, i) => (dpath += `${i ? 'L' : 'M'}${x(r.start).toFixed(1)} ${y(r.value).toFixed(1)}`));
  svg.append(sv('path', { class: 'cur', d: dpath, pathLength: 1 }));
  if (rows.length < 60) {
    for (const r of rows) {
      const c = sv('circle', { class: 'dot', cx: x(r.start), cy: y(r.value), r: 4 });
      c.append(sv('title', {}, `${localTime(r.start, r.off)}：${fmt(m, r.value)}`));
      svg.append(c);
    }
  }
  return tint(h('figure', { class: 'chart' }, h('div', { class: 'chartbox' }, svg), h('figcaption', {}, `當日曲線（依開始時間，${m.unit || '無單位'}），最低 ${fmt(m, lo)}、最高 ${fmt(m, hi)}。`)), m.color);
}

function sleepTimeline(rows, ws) {
  const lanes = ['inBed', 'awake', 'rem', 'core', 'deep', 'unspec'];
  const W = 720, L = 84, R = 12, T = 8, lh = 22, H = T + lanes.length * lh + 24;
  const off = rows[0]?.off ?? 0;
  const x = (t) => L + ((W - L - R) * Math.max(0, Math.min(S.D, t - (ws - off)))) / S.D;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '夜間睡眠時間軸，每列一種分期，數值見下方原始紀錄' });
  lanes.forEach((k, i) => svg.append(sv('text', { class: 'axis', x: 0, y: T + i * lh + 15 }, SLEEP_ZH[k])));
  for (let hr = 0; hr <= 24; hr += 4) {
    const xx = L + ((W - L - R) * hr) / 24;
    svg.append(sv('line', { class: 'grid', x1: xx, x2: xx, y1: T, y2: T + lanes.length * lh }), sv('text', { class: 'axis', x: xx, y: H - 6, 'text-anchor': 'middle' }, `${(12 + hr) % 24}:00`));
  }
  for (const r of rows) {
    const i = lanes.indexOf(r.value);
    if (i < 0) {
      continue;
    }
    const rect = sv('rect', { class: 'st-' + r.value, x: x(r.start), y: T + i * lh + 3, width: Math.max(1, x(r.end) - x(r.start)), height: lh - 6, rx: 2 });
    rect.append(sv('title', {}, `${SLEEP_ZH[r.value]} ${localTime(r.start, r.off)}–${localTime(r.end, r.off)}（${r.src}）`));
    svg.append(rect);
  }
  return h('figure', { class: 'chart' }, h('div', { class: 'chartbox' }, svg), h('figcaption', {}, '夜間時間軸：當地中午至隔日中午；只畫採用來源的紀錄。'));
}

// ---------- 事件 ----------
$('pickBtn').onclick = () => $('file').click();
$('changeBtn').onclick = () => $('file').click();
$('file').onchange = () => {
  if ($('file').files[0]) {
    start($('file').files[0]);
  }
};
$('cancelBtn').onclick = () => clearAll('已取消匯入');
$('clearBtn').onclick = () => clearAll('已清除報表。共用電腦請關閉此分頁。');
$('tz').onchange = () => {
  if (!file) {
    $('tz').value = st.tz;
    say('切換報表時區需要原始 ZIP：請按「換檔」重新選擇同一份檔案');
    return;
  }
  st.tz = $('tz').value;
  start(file, true); // 時區影響分日，需重掃主檔
};
const drop = $('drop');
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const fs = e.dataTransfer.files;
  if (fs.length !== 1) {
    $('homeError').textContent = '每次請只選擇一份 ZIP。';
    $('homeError').hidden = false;
    return;
  }
  start(fs[0]);
});
const dateInput = () => {
  let a = S.parseDay($('pStart').value), b = S.parseDay($('pEnd').value);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return;
  }
  if (a > b) {
    [a, b] = [b, a];
  }
  st.rangeKey = 'custom';
  st.range = [a, b];
  render();
};
$('pStart').onchange = dateInput;
$('pEnd').onchange = dateInput;
$('cmp').onchange = () => {
  st.cmp = $('cmp').value;
  if (st.cmp === 'custom' && st.cmpStart == null) {
    st.cmpStart = S.compareRange('prev', ...st.range)[0];
  }
  render();
};
$('cmpStart').onchange = () => {
  const d = S.parseDay($('cmpStart').value);
  if (Number.isFinite(d)) {
    st.cmpStart = d;
    render();
  }
};
$('tMetric').onchange = () => {
  st.metric = $('tMetric').value;
  render();
};
// 簡單模式（預設）只收起專業內容，不刪除；切換不需重繪
$('modeBtn').onclick = () => {
  const pro = document.body.classList.toggle('simple') === false;
  $('modeBtn').setAttribute('aria-pressed', String(pro));
  say(pro ? '已顯示專業細節' : '已收起專業細節');
};
$('tGran').onchange = () => {
  st.gran = $('tGran').value;
  st.granAuto = false;
  render();
};
$('dayClose').onclick = () => $('dayDlg').close();
$('dayDlg').addEventListener('close', stopScan);
$('dayCancel').onclick = () => {
  stopScan();
  $('dayError').textContent = '已取消重掃。';
  $('dayError').hidden = false;
};
$('dayDate').onchange = () => {
  const d = S.parseDay($('dayDate').value);
  if (Number.isFinite(d)) {
    dayState.d = d;
    runScan();
  }
};
$('dayPrev').onclick = () => {
  dayState.d--;
  runScan();
};
$('dayNext').onclick = () => {
  dayState.d++;
  runScan();
};

// 開啟網站時載入上次保存的分析結果；使用者若已開始選檔則不覆蓋
loadLast().then((rec) => {
  if (!rec || data || worker) {
    return;
  }
  if (rec.v !== SAVE_V) {
    forgetLast();
    return;
  }
  try {
    data = rec.result;
    st.tz = $('tz').value = rec.tz;
    initReport();
    show('report');
    say('已載入上次的分析結果；按「清除」可刪除保存的資料');
  } catch {
    // 保存的格式與目前程式不合（例如改了格式卻忘了加 SAVE_V）：刪掉壞的保存並告知，不然每次開網站都停在空白首頁
    fail('保存的分析結果無法載入，已清除。');
  }
}).catch(() => {});
