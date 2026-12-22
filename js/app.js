// 主執行緒：畫面、期間比較、圖表。所有資料以 textContent 呈現，不使用 innerHTML。
import { CATALOG, workoutName } from './core.js';
import * as S from './stats.js';
import { buildStories, recentStories, versus, PLAIN, baselineSentence } from './story.js';
import { fitWindow, trendBuckets } from './trend.js';
import { $, h, sv, table, tint } from './dom.js';
import { nf, dur, fmt, fmtDiff, fmtDay, fmtDayW, fmtRange, clock, fromNoon, localTime, md, wd } from './format.js';
import { padOf, niceMax, gauge, meter, hbars, donut, hoursCenter, clockRing, pointLine, ringsChart } from './charts.js';
import { bindWorkouts, workoutsPanel } from './workouts.js';
import { buildYear, openYear } from './year.js';

// ---------- 指標與頁籤 ----------
const Q = 'HKQuantityTypeIdentifier', C = 'HKCategoryTypeIdentifier', SLEEP_TYPE = C + 'SleepAnalysis';
// 群組：指標的分類，決定顏色與明細內容；一個頁籤可放多個群組，頁內以小標題分段
const GROUPS = [
  ['activity', '每日活動', ['StepCount', 'DistanceWalkingRunning', 'DistanceCycling', 'FlightsClimbed', 'ActiveEnergyBurned', 'BasalEnergyBurned', 'AppleExerciseTime', 'AppleStandTime'].map((x) => Q + x)],
  ['rings', '活動圓圈', []], // 不是單一指標，由 ringsPanel() 繪製
  ['sleep', '睡眠', ['sleep']],
  ['heart', '心臟', [...['HeartRate', 'RestingHeartRate', 'WalkingHeartRateAverage', 'HeartRateRecoveryOneMinute', 'HeartRateVariabilitySDNN', 'AtrialFibrillationBurden'].map((x) => Q + x), ...['HighHeartRateEvent', 'LowHeartRateEvent', 'IrregularHeartRhythmEvent'].map((x) => C + x)]],
  ['resp', '呼吸與體能', [...['OxygenSaturation', 'RespiratoryRate', 'VO2Max', 'AppleSleepingBreathingDisturbances', 'AppleSleepingWristTemperature', 'SixMinuteWalkTestDistance'].map((x) => Q + x), C + 'LowCardioFitnessEvent']],
  ['body', '身體組成', ['Height', 'BodyMass', 'BodyMassIndex', 'BodyFatPercentage', 'LeanBodyMass'].map((x) => Q + x)],
  ['gait', '步態與跑姿', ['WalkingSpeed', 'WalkingStepLength', 'WalkingDoubleSupportPercentage', 'WalkingAsymmetryPercentage', 'AppleWalkingSteadiness', 'StairAscentSpeed', 'StairDescentSpeed', 'RunningSpeed', 'RunningStrideLength', 'RunningVerticalOscillation', 'RunningGroundContactTime', 'RunningPower'].map((x) => Q + x)],
  ['life', '生活與環境', [Q + 'DietaryWater', C + 'MindfulSession', Q + 'TimeInDaylight', Q + 'EnvironmentalAudioExposure', Q + 'HeadphoneAudioExposure', C + 'AudioExposureEvent', C + 'EnvironmentalAudioExposureEvent', C + 'HeadphoneAudioExposureEvent']],
];
const TABS = [
  ['story', '重點故事'],
  ['overview', '總覽'],
  ['explore', '趨勢與比較'],
  ['calendar', '健康日曆'],
  ['activity', '活動', ['activity', 'rings']],
  ['workouts', '運動'],
  ['sleep', '睡眠', ['sleep']],
  ['heart', '心肺', ['heart', 'resp']],
  ['body', '身體與生活', ['body', 'gait', 'life']],
  ['all', '所有指標'],
];
// 指標顏色（顏色跟著指標，不依排名）。總覽八項各自固定，其餘在同一群組內依序輪流。
const SLOTS = ['s1', 's3', 's2', 's7', 's6', 's5', 's4', 's8'];
const COLOR_FIX = {
  [Q + 'StepCount']: 's1', [Q + 'ActiveEnergyBurned']: 's8', [Q + 'AppleExerciseTime']: 's6', sleep: 's7',
  [Q + 'RestingHeartRate']: 's5', [Q + 'HeartRateVariabilitySDNN']: 's2', [Q + 'BodyMass']: 's4', [Q + 'VO2Max']: 's3', [Q + 'HeartRate']: 's8',
};
const METRICS = new Map();
for (const [group, , types] of GROUPS) {
  const tab = TABS.find((t) => t[2]?.includes(group))[0];
  for (const [i, type] of types.entries()) {
    const def = type === 'sleep' ? { name: '睡眠', kind: 'sleep', unit: '', digits: 0 } : CATALOG[type];
    const k = def.kind;
    const label = k === 'sleep' ? '每晚睡眠' : k === 'sum' || k === 'dur' ? '日均' + def.name : k === 'event' ? def.name + '（次數）' : k === 'max' ? def.name + '（每日最高）' : def.name;
    METRICS.set(type, { ...def, key: type, type, tab, group, label, color: `var(--${COLOR_FIX[type] ?? SLOTS[i % SLOTS.length]})` });
  }
}
const OVERVIEW = [Q + 'StepCount', Q + 'ActiveEnergyBurned', Q + 'AppleExerciseTime', 'sleep', Q + 'RestingHeartRate', Q + 'HeartRateVariabilitySDNN', Q + 'BodyMass', Q + 'VO2Max'].map((k) => METRICS.get(k));
const hasSrc = (m) => m.kind === 'sum' || m.kind === 'dur' || m.kind === 'sleep';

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
const SAVE_V = 6; // 分析結果格式變更時加一，舊的保存會被忽略並刪除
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
// 睡眠目標功能已移除：清掉舊版留在瀏覽器裡的值
try {
  localStorage.removeItem('health-report-sleep-goal');
} catch { /* 儲存被禁用 */ }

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
  // 有效天數不到一半的是哪一期（沒有則為空字串）
  const short = [isLow(m, cur) && '本期', prev && isLow(m, prev) && cmpName().slice(1)].filter(Boolean).join('與');
  return { m, ser, cur, prev, cr, c: S.compare(pval(m, cur), prev ? pval(m, prev) : null, m.percent), low: short && `⚠ ${short}資料不足` };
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
  $('yearBtn').hidden = !yearReviews().length;
  const avail = [...METRICS.values()].filter(hasData);
  $('tMetric').append(...avail.map((m) => h('option', { value: m.key }, m.label)));
  if (!avail.some((m) => m.key === st.metric)) {
    st.metric = avail[0]?.key;
  }
  // 依檔案內容啟用頁籤
  const tabOn = { story: true, overview: true, explore: Number.isFinite(first), calendar: Number.isFinite(first), all: true, activity: Object.keys(data.rings).length > 0, workouts: data.workouts.length > 0 };
  $('tabs').append(...TABS.filter(([k]) => tabOn[k] || [...METRICS.values()].some((m) => m.tab === k && hasData(m))).map(([k, label]) =>
    h('button', { type: 'button', role: 'tab', id: 'tab-' + k, 'data-tab': k, class: k === 'all' ? 'pro' : null, onclick: () => openTab(k) }, label)));
  if (!$('tab-' + st.tab)) {
    st.tab = 'story';
  }
  if (!st.range || !Number.isFinite(first)) {
    setQuick(st.rangeKey === 'custom' ? DEFAULTS.rangeKey : st.rangeKey, true);
  }
  render();
}

// 年度回顧：每個有內容的年份，由新到舊；沿用使用者選的來源
function yearReviews() {
  const of = (key) => series(METRICS.get(key)), out = [];
  const yearOf = (d) => +S.dayStr(d).slice(0, 4);
  for (let year = yearOf(data.end); Number.isFinite(data.first) && year >= yearOf(data.first); year--) {
    const pages = buildYear({ year, first: data.first, end: data.end, steps: of(Q + 'StepCount'), sleep: of('sleep'), rhr: of(Q + 'RestingHeartRate'), rings: data.rings, workouts: data.workouts });
    if (pages) {
      out.push([year, pages]);
    }
  }
  return out;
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
  $('tab-' + k)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // 頁籤列橫向捲到目前頁籤
  if (focusKey) {
    const target = document.getElementById('m-' + focusKey);
    target?.scrollIntoView({ behavior: 'smooth' });
    target?.querySelector('h2, h3')?.focus({ preventScroll: true }); // 否則會打斷上一行的捲動
  } else {
    $('tab-' + k)?.focus({ preventScroll: true });
    scrollTo({ top: 0, behavior: 'smooth' }); // 頁籤置頂後永遠在畫面內，要自己捲回新頁籤的開頭
  }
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
    const fn = { story: storyPanel, explore: explorePanel, calendar: calendarPanel, workouts: () => workoutsPanel(data), all: allPanel }[st.tab];
    $('panel').replaceChildren(...(fn ? fn() : groupsPanel(st.tab)));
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
      const warn = low ? ` ${low}` : '';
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
      h('div', { class: 'n muted' }, n + (low ? `，${low}` : '')),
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
  const nights = S.daysIn(ser, s, e).filter(([, x]) => x.start != null).slice(-14);
  // 用 HTML 排版而非 SVG：手機上字不會跟著縮小
  const pct = (v) => ((Math.min(Math.max(v, 480), 1320) - 480) / 840) * 100; // 20:00～隔天 10:00，超出的貼邊
  const ticks = h('div', { class: 'drow' }, h('span'), h('div', { class: 'dtick' }, [[720, '00:00'], [1080, '06:00']].map(([v, t]) => {
    const el = h('span', {}, t);
    el.style.left = `${pct(v)}%`;
    return el;
  })), h('span'));
  const rows = nights.map(([d, n]) => {
    const a = fromNoon(n.start, n.off), b = S.wakeMin(n), bar = h('i', { title: `${clock(a)}–${clock(b)}` });
    bar.style.left = `${pct(a)}%`;
    bar.style.width = `${Math.max(1, pct(b) - pct(a))}%`;
    return h('div', { class: 'drow', role: 'listitem', 'aria-label': `${wd(d)}，${clock(a)} 睡到 ${clock(b)}，睡著 ${dur(n.asleep)}` },
      h('span', { class: 'dlab' }, wd(d)), h('div', { class: 'dtrack', 'aria-hidden': 'true' }, bar), h('span', { class: 'dval' }, dur(n.asleep)));
  });
  out.push(h('p', { class: 'chart-title' }, `最近 ${nights.length} 晚：幾點睡到幾點（晚上 8 點到早上 10 點；右邊是睡著的時數）`),
    h('div', { class: 'diary story-chart', role: 'list' }, rows, ticks));

  // 一晚的組成（各階段取中位數）
  const list = S.daysIn(ser, s, e).map(([, x]) => x);
  const stageColor = { deep: 'var(--s7)', core: 'var(--s1)', rem: 'var(--s5)', awake: 'var(--s2)' }; // 與堆疊圖相同
  const stages = [['deep', '深睡'], ['core', '核心'], ['rem', 'REM'], ['awake', '夜裡醒來']].map(([k, n]) => ({ label: n, v: S.median(list.map((x) => x[k])), color: stageColor[k] }));
  if (stages.some((x) => x.v > 0)) {
    out.push(h('p', { class: 'chart-title' }, '一般一晚的組成'),
      h('p', { class: 'about' }, '手錶把睡著的時間分成幾種階段：深睡、核心（較淺的睡眠）、REM（多半在作夢的階段）；「夜裡醒來」是中途短暫醒著的時間。'),
      donut(stages.map((x) => ({ ...x, text: dur(x.v) })), hoursCenter(stages.reduce((a, x) => a + x.v, 0))));
  }

  return out;
}

// 睡眠頁（簡單、專業模式都顯示）：星期一至日各睡多久、深睡與 REM 多久；最長的那天用實色並標「最長」，其餘淡色
function sleepWeekdayCharts(ser, s, e) {
  const out = [];
  for (const [field, name, color] of [['asleep', '睡多久', 'var(--c, var(--s7))'], ['deep', '深睡多久', 'var(--s7)'], ['rem', 'REM 多久', 'var(--s5)']]) {
    const { meds, counts } = S.sleepWeekday(ser, s, e, field);
    if (!meds.some((v) => v > 0)) {
      continue;
    }
    const top = S.pickWeekday(meds, 'max');
    out.push(h('p', { class: 'chart-title' }, `星期幾${name}（中位數，算在醒來那天）`),
      hbars([...'一二三四五六日'].map((c, i) => ({
        label: `週${c}`,
        v: meds[i],
        color: top < 0 || i === top ? color : `color-mix(in srgb, ${color} 45%, transparent)`,
        text: meds[i] == null ? `資料不足（${counts[i]} 晚）` : `${i === top ? '最長 ' : ''}${dur(meds[i])}（${counts[i]} 晚）`,
      })), `星期幾${name}`));
  }
  return out;
}

// 睡眠頁（簡單、專業模式都顯示）：平日與週末、每晚入睡與醒來時刻、睡眠時數分布、每週深睡與 REM 占比
function sleepRhythm(ser, s, e) {
  const out = [];
  const others = S.daysIn(ser, s, e).map(([, x]) => x.other).filter((v) => v > 0);
  if (others.length) {
    out.push(h('p', { class: 'chart-title' }, '其他時段的睡眠（例如午睡）'),
      h('p', { class: 'about' }, `有 ${others.length} 天另外記錄到其他時段的睡眠，這些日子一般 ${dur(S.median(others))}（中位數）。沒有算進一晚睡多久，也不影響入睡與起床時刻。`));
  }
  const wk = S.sleepWeekSplit(ser, s, e);
  if (wk) {
    const { weekday: a, weekend: b } = wk;
    out.push(h('p', { class: 'chart-title' }, '平日和週末（週末＝週五、週六晚上）'),
      table(['', '平日', '週末'], [
        ['通常幾點睡', clock(a.bed), clock(b.bed)],
        ['通常幾點起床', clock(a.wake), clock(b.wake)],
        ['一般睡多久', dur(a.asleep), dur(b.asleep)],
        ['紀錄晚數', `${a.n} 晚`, `${b.n} 晚`],
      ]));
  }
  const nights = S.daysIn(ser, s, e).filter(([, x]) => x.start != null);
  if (nights.length < 14) {
    return out;
  }
  out.push(...sleepSpans(ser, s, e));
  // 每週的入睡與醒來時刻（該週各晚的中位數，單一異常夜不會拉出尖峰）；兩張圖各自縮放，看起伏而不是比高低
  for (const [field, name] of [['start', '入睡'], ['end', '醒來']]) {
    const w = S.weeklyMedian(ser, s, e, (x) => (x.start == null ? null : field === 'end' ? S.wakeMin(x) : fromNoon(x.start, x.off)));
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
    donut(counts.map((n, i) => ({ label: names[i], v: n, text: `${n} 晚`, color: `color-mix(in srgb, var(--s7) ${25 + i * 15}%, var(--surface))` })), [String(nights.length), '晚'])); // 睡越久顏色越亮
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

// 睡眠頁：期間內每晚一條，由上到下是入睡到起床；虛線是一般的入睡與起床時刻
function sleepSpans(ser, start, e) {
  const s = Math.max(start, e - 365); // 再長就密到看不清，只畫最後一年
  const nights = S.daysIn(ser, s, e).filter(([, x]) => x.start != null).map(([d, x]) => ({ d, a: fromNoon(x.start, x.off), b: S.wakeMin(x) }));
  if (nights.length < 14) {
    return [];
  }
  const phone = matchMedia('(max-width: 600px)').matches;
  const W = phone ? 360 : 720, H = 240, L = 48, R = 10, T = 8, B = 26;
  // 縱軸取多數夜晚的範圍（整點），極少數特別早或晚的夜晚貼邊，才不會把其他夜晚壓扁
  const lo = Math.floor(S.quantile(nights.map((x) => x.a), 0.02) / 60) * 60, hi = Math.ceil(S.quantile(nights.map((x) => x.b), 0.98) / 60) * 60;
  const y = (v) => T + ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (H - T - B), step = (W - L - R) / (e - s + 1);
  const bed = S.median(nights.map((x) => x.a)), wake = S.median(nights.map((x) => x.b));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: phone ? 'fit' : '', role: 'img', 'aria-label': `每晚幾點睡到幾點，共 ${nights.length} 晚，一般 ${clock(bed)} 睡、${clock(wake)} 起床` });
  const every = Math.max(1, Math.ceil((hi - lo) / 60 / 6)) * 60;
  for (let v = lo; v <= hi; v += every) {
    svg.append(sv('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }), sv('text', { class: 'axis', x: L - 5, y: y(v) + 4, 'text-anchor': 'end' }, clock(v)));
  }
  for (const { d, a, b } of nights) {
    const r = sv('rect', { class: 'span', x: L + (d - s) * step, y: y(a), width: Math.max(0.6, step * 0.8), height: Math.max(1, y(b) - y(a)) });
    r.append(sv('title', {}, `${fmtDayW(d)}：${clock(a)} 睡到 ${clock(b)}`));
    svg.append(r);
  }
  for (const v of [bed, wake]) {
    svg.append(sv('line', { class: 'usual', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
  }
  const n = phone ? 4 : 6, days = e - s;
  for (let i = 0; i < n; i++) {
    const d = s + Math.round((days * i) / (n - 1));
    svg.append(sv('text', { class: 'axis', x: L + (d - s + 0.5) * step, y: H - 6, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' }, md(d)));
  }
  return [h('p', { class: 'chart-title' }, `每晚幾點睡到幾點（${s > start ? '最後一年的 ' : ''}${nights.length} 晚，每晚一條，由上到下是入睡到起床）`),
    h('div', { class: 'chartbox' }, svg),
    h('p', { class: 'about' }, `虛線是一般的入睡 ${clock(bed)} 和起床 ${clock(wake)}（中位數）；空白是沒有紀錄的晚上。`)];
}

// 步數：一天中幾點走最多（每小時平均，相加等於日均），以及星期幾 × 小時的熱圖
function hourlyCharts(m, ser, s, e) {
  const { n, hours, grid } = S.hourly(ser, s, e), total = hours?.reduce((a, v) => a + v, 0);
  if (n < 7 || !total) {
    return [];
  }
  const span = (i) => `${i}–${i + 1} 點`, steps = (v) => fmt(m, v);
  // 頭尾幾乎沒走路的時段（不到全天 1%）合併說明，不逐列列出
  const busy = hours.flatMap((v, i) => (v >= total * 0.01 ? [i] : [])), from = busy[0], to = busy[busy.length - 1], top = hours.indexOf(Math.max(...hours));
  const rest = total - hours.slice(from, to + 1).reduce((a, v) => a + v, 0);
  const chart = hbars(hours.slice(from, to + 1).map((v, k) => ({
    label: span(from + k), v, text: `${from + k === top ? '最多 ' : ''}${steps(v)}`, color: from + k === top ? m.color : `color-mix(in srgb, ${m.color} 45%, transparent)`,
  })), '一天中每小時平均步數');
  chart.classList.add('compact');
  const out = [h('p', { class: 'chart-title' }, `一天中幾點走最多（${n} 天平均，每小時步數）`), chart];
  if (Math.round(rest) > 0) {
    out.push(h('p', { class: 'about' }, `其他時段加起來平均 ${steps(rest)}。`));
  }
  const cells = grid.flatMap((row, w) => (row ?? []).map((v, i) => ({ v, w, i })));
  if (cells.length) {
    const max = cells.reduce((a, x) => (x.v > a.v ? x : a)), day = (w) => `週${'一二三四五六日'[w]}`;
    // 依名次分五級（與每週熱圖相同），否則單一尖峰會讓其他時段全擠在最暗的一級
    const sorted = cells.map((x) => x.v).sort((a, b) => a - b), cuts = [0.2, 0.4, 0.6, 0.8].map((p) => S.quantile(sorted, p)), level = (v) => cuts.filter((c) => v > c).length;
    out.push(h('p', { class: 'chart-title' }, '星期幾的幾點走最多（依平均步數分五級，越亮越多）'),
      h('div', { class: 'hour-grid', role: 'img', 'aria-label': `星期幾與小時的步數熱圖，最多的是${day(max.w)} ${span(max.i)}，平均 ${steps(max.v)}` },
        grid.flatMap((row, w) => [h('span', {}, day(w)), ...Array.from({ length: 24 }, (_, i) => h('i', row
          ? { class: `health-level-${level(row[i])}`, title: `${day(w)} ${span(i)}：平均 ${steps(row[i])}` }
          : { class: 'health-empty', title: `${day(w)}：資料少於 3 天` }))]),
        h('span'), [0, 6, 12, 18].map((i) => h('span', { class: 'hour' }, `${i} 點`))),
      h('p', { class: 'about' }, `最多的是${day(max.w)} ${span(max.i)}，平均 ${steps(max.v)}。`));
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
  const days = S.daysIn(ser, s, e);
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
        ? hbars(recent.map(([d, x]) => ({ label: wd(d), v: x.v, text: f(x.v) })), `${plainLabel(m)}，最近每天`)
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

function dashTiles(s, e, cr) {
  const out = [];
  const go = (tab, text, focusKey) => h('button', { type: 'button', class: 'link', onclick: () => openTab(tab, focusKey) }, text);
  if (Object.keys(data.rings).length) {
    const r = S.ringStats(data.rings, s, e);
    out.push(h('section', { class: 'tile' }, h('h3', {}, '活動圓圈達標'),
      h('div', { class: 'big' }, r.all[1] ? `${r.all[0]} 天` : '無完整資料', h('small', {}, r.all[1] ? ` 三圈全達／${r.all[1]} 天` : '')),
      meter('活動', r.move, 'var(--s8)'), meter('運動', r.exercise, 'var(--s3)'), meter('站立', r.stand, 'var(--s1)'),
      go('activity', '看活動圓圈 →', 'rings')));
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
  const nights = S.daysIn(series(sm), s, e).map(([, x]) => x);
  if (nights.length) {
    const avg = (f) => nights.reduce((t, x) => t + f(x), 0) / nights.length;
    const asleep = avg((x) => x.asleep); // 分期占比用平均（專業模式）
    const { bed, wake } = S.sleepClock(series(sm), s, e);
    out.push(h('section', { class: 'tile' }, h('h3', {}, '睡眠作息'),
      h('div', { class: 'big' }, `一晚約 ${dur(S.median(nights.map((x) => x.asleep)))}`),
      clockRing(bed, wake, sm.color, `通常 ${clock(bed)} 睡、${clock(wake)} 起床`),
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
      tint(hbars(months.map((x) => ({ label: x.label, v: x.n, text: `${x.n} 天` })), '各時段三圈全完成的天數'), 'var(--s3)')),
  };
}

// 星期一至日並排：睡眠、運動、步數、靜止心率、HRV。每列標出一個星期幾（只描述數字大小，不判斷好壞）；
// 某個星期幾資料少於 3 天就不給值。睡眠算在醒來那天；運動是平均每天（沒運動的日子算 0）
function weekdayOverview(s, e) {
  const rows = [];
  const metricRow = (key, label, dir, word) => {
    const m = METRICS.get(key);
    if (m && hasData(m)) {
      const { meds, counts } = S.weekdayMedians(series(m), s, e);
      rows.push({ label, vals: meds, counts, dir, word, text: (v) => fmt(m, v) });
    }
  };
  metricRow('sleep', '睡眠（一般一晚）', 'max', '睡最久');
  if (data.workouts.some((w) => w.day >= s && w.day <= e)) {
    const w = S.weekdayWorkouts(data.workouts, s, e);
    rows.push({ label: '運動次數（平均每天）', vals: w.perDayCount, counts: w.days, dir: 'max', word: '運動次數最多', text: (v) => `${nf(2).format(v)} 次` },
      { label: '運動時間（平均每天）', vals: w.perDayMin, counts: w.days, dir: 'max', word: '運動時間最長', text: dur });
  }
  metricRow(Q + 'StepCount', '步數（一般每天）', 'max', '步數最多');
  metricRow(Q + 'RestingHeartRate', '靜止心率（一般）', 'min', '靜止心率最低');
  metricRow(Q + 'HeartRateVariabilitySDNN', 'HRV（一般）', 'max', 'HRV 最高');
  const shown = rows.filter((r) => r.vals.some((v) => v != null));
  if (!shown.length) {
    return null;
  }
  const names = [...'一二三四五六日'];
  const picks = shown.map((r) => S.pickWeekday(r.vals, r.dir));
  const box = table(['', ...names.map((c) => `週${c}`)], shown.map((r) => [r.label, ...r.vals.map((v, i) => [v == null ? '—' : r.text(v), h('small', { class: 'muted' }, `${r.counts[i]} 天`)])]));
  box.querySelector('table').classList.add('wk');
  const trs = box.querySelectorAll('tbody tr');
  picks.forEach((p, r) => {
    if (p >= 0) {
      trs[r].children[p + 1].classList.add('pick');
    }
  });
  const facts = shown.flatMap((r, i) => (picks[i] < 0 ? [] : [h('li', {}, `${r.word}：週${names[picks[i]]}（${r.text(r.vals[picks[i]])}）`)]));
  return h('section', { class: 'metric' },
    h('h3', {}, '一週七天'),
    h('p', { class: 'about' }, '依上方期間。步數、靜止心率、HRV 與睡眠取各星期幾的中位數；睡眠算在醒來那天；運動是平均每天（沒運動的日子算 0），含所有運動類型。某個星期幾資料少於 3 天就不給值。'),
    box,
    facts.length ? h('ul', { class: 'facts' }, facts) : h('p', { class: 'muted' }, '資料還不夠，看不出哪一天特別突出（或數字並列）。'),
    h('p', { class: 'muted' }, '表中粗體標的是該列數字最大（靜止心率為最小）的那天，格子下方是該星期幾的資料天數。星期幾之間的差異不一定代表固定規律，天數越少越不可靠。'));
}

// 最近的狀態：固定視窗，截至資料最後一天，不跟期間選擇器走。比較期不含近期，避免自己跟自己比
function recentPanel() {
  const end = data.end;
  const week = (ser) => {
    if (!ser.size) {
      return null;
    }
    const c = S.periodStats(ser, end - 6, end), p = S.periodStats(ser, end - 96, end - 7);
    return { n: c.valid, total: c.total, mean: c.mean, med: c.med, prev: p.low ? null : p };
  };
  const pick = (w, k) => w && { ...w, prev: w.prev?.[k] ?? null };
  const of = (key) => week(series(METRICS.get(Q + key)));

  const slp = series(METRICS.get('sleep'));
  let sleep = null;
  if (slp.size) {
    const c = S.periodStats(slp, end - 27, end), p = S.periodStats(slp, end - 55, end - 28), sc = S.sleepClock(slp, end - 27, end);
    sleep = { n: c.valid, med: c.med, prev: p.low ? null : p.med, range: S.typicalRange(S.daysIn(slp, end - 27, end).map(([, x]) => x.v)), bed: sc.n ? clock(sc.bed) : '—', wake: sc.n ? clock(sc.wake) : '—', bedSpan: sc.n ? { from: clock(sc.bedRange[0]), to: clock(sc.bedRange[1]), min: sc.bedRange[1] - sc.bedRange[0] } : null };
  }
  // 活動圓圈每天都有一筆，沒運動的日子記為 0；AppleExerciseTime 沒運動就沒有紀錄，會把平均拉高，所以只當備援
  const ringEx = new Map(Object.entries(data.rings).filter(([, x]) => x.exercise != null && x.exerciseGoal > 0).map(([d, x]) => [+d, { v: x.exercise }]));
  const exercise = pick(ringEx.size ? week(ringEx) : of('AppleExerciseTime'), 'mean'), steps = pick(of('StepCount'), 'mean');
  const rhr = pick(of('RestingHeartRate'), 'med'), hrv = pick(of('HeartRateVariabilitySDNN'), 'med');
  const items = recentStories({ sleep, activity: exercise || steps ? { exercise, steps } : null, heart: rhr || hrv ? { rhr, hrv } : null });
  if (!items.length) {
    return null;
  }
  return h('section', { 'aria-labelledby': 'h-recent' },
    h('h3', { id: 'h-recent' }, `最近的狀態（資料到 ${fmtDay(end)}）`),
    h('p', { class: 'about' }, '固定看最近幾天，不受上方期間影響。'),
    h('div', { class: 'dash recent' }, items.map((x) => h('section', { class: 'tile' },
      h('h3', {}, x.title),
      h('div', { class: 'big' }, x.big, x.unit ? h('small', {}, x.unit) : null),
      x.key === 'sleep' && sleep.n >= 14 ? sleepRange(sleep) : null,
      x.text.map((t) => h('p', { class: 'story-text' }, t)),
      // 公開參考範圍：只並列數字與出處，不判定使用者的數字
      x.key === 'sleep' ? h('p', { class: 'about' }, '一般建議：18～64 歲 7～9 小時，65 歲以上 7～8 小時（美國國家睡眠基金會）') : null,
      h('p', { class: 'about' }, x.note),
      h('button', { type: 'button', class: 'link', onclick: () => openTab(x.key) }, '看更多 →')))),
    weekTable(end, slp, ringEx.size ? ringEx : series(METRICS.get(Q + 'AppleExerciseTime'))));
}

// 最近 7 天一覽：一天一列，步數、睡眠、運動時間各畫小長條（各欄以 7 天內最大值為滿格），再列出安靜時心跳
function weekTable(end, sleep, exercise) {
  const step = METRICS.get(Q + 'StepCount'), rhr = METRICS.get(Q + 'RestingHeartRate'), days = [0, 1, 2, 3, 4, 5, 6].map((i) => end - i);
  const cols = [
    ['步數', series(step), (v) => nf(0).format(v), step.color],
    ['睡眠', sleep, dur, METRICS.get('sleep').color],
    ['運動', exercise, dur, METRICS.get(Q + 'AppleExerciseTime').color],
    ['安靜時心跳', series(rhr), (v) => `${nf(0).format(v)} 下`, null],
  ].filter(([, ser]) => days.some((d) => ser.get(d)));
  if (!cols.length) {
    return null;
  }
  const cell = ([, ser, text, color]) => {
    const max = Math.max(...days.map((d) => ser.get(d)?.v ?? 0)) || 1;
    return (d) => {
      const v = ser.get(d)?.v;
      if (v == null) {
        return '—';
      }
      const bar = h('i');
      bar.style.width = `${(v / max) * 100}%`;
      return color ? h('div', {}, text(v), tint(h('div', { class: 'dtrack bar', 'aria-hidden': 'true' }, bar), color)) : text(v);
    };
  };
  const cells = cols.map(cell), t = table(['日期', ...cols.map(([n]) => n)], days.map((d) => [wd(d), ...cells.map((f) => f(d))]));
  t.classList.add('week7');
  return h('div', {}, h('p', { class: 'chart-title' }, '最近 7 天一覽（睡眠算在醒來那天；「—」是沒有紀錄）'), t);
}

// 睡眠範圍條：長條是一半的晚上，圓點是中位數；底軌固定 4～10 小時，超出時才放寬
function sleepRange({ med, range: [q1, q3] }) {
  const lo = Math.min(4, Math.floor(q1 / 60)), hi = Math.max(10, Math.ceil(q3 / 60)), pct = (v) => ((v / 60 - lo) / (hi - lo)) * 100;
  const bar = h('i'), dot = h('b');
  bar.style.left = `${pct(q1)}%`;
  bar.style.width = `${Math.max(1, pct(q3) - pct(q1))}%`;
  dot.style.left = `${pct(med)}%`;
  return tint(h('div', { class: 'drow', 'aria-hidden': 'true' }, h('span', {}, `${lo} 小時`), h('div', { class: 'dtrack range' }, bar, dot), h('span', {}, `${hi} 小時`)), METRICS.get('sleep').color);
}

function storyPanel() {
  const [s, e] = st.range;
  const gran = e - s > 92 ? 'month' : e - s > 31 ? 'week' : 'day';
  const bars = (ser, txt, key = 'v') => S.buckets(ser, s, e, gran).map((b) => ({ label: granLbl(b, gran), v: b.n ? b[key] : null, text: b.n ? txt(b[key]) : '無紀錄' }));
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
    charts.steps = tint(hbars(bars(stp.ser, (v) => `${nf(0).format(v)} 步`), '各時段平均每天步數'), METRICS.get(Q + 'StepCount').color);
    links.steps = 'activity';
  }
  const eng = stat(Q + 'ActiveEnergyBurned');
  if (eng) {
    const w = S.weekdayStats(eng.ser, s, e);
    ctx.energy = { valid: eng.cur.valid, mean: eng.cur.mean, prev: eng.prevV, weekday: w.weekday, weekend: w.weekend };
    charts.energy = tint(hbars(bars(eng.ser, (v) => `${nf(0).format(v)} kcal`), '各時段平均每天活動消耗熱量'), METRICS.get(Q + 'ActiveEnergyBurned').color);
    links.energy = 'activity';
  }
  const slp = stat('sleep');
  if (slp) {
    const sc = S.sleepClock(slp.ser, s, e);
    const wk = S.sleepWeekSplit(slp.ser, s, e); // 與睡眠頁同一規則：兩邊都至少 3 晚才比較
    ctx.sleep = { valid: slp.cur.valid, med: slp.cur.med, prev: slp.prevV, bed: clock(sc.bed), wake: clock(sc.wake), weekday: wk?.weekday.asleep ?? null, weekend: wk?.weekend.asleep ?? null, bedShift: wk ? wk.weekend.bed - wk.weekday.bed : null, wakeShift: wk ? wk.weekend.wake - wk.weekday.wake : null };
    charts.sleep = tint(hbars(bars(slp.ser, dur, 'med'), '各時段一般一晚睡多久（中位數）'), METRICS.get('sleep').color);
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
    charts.workouts = tint(hbars(S.buckets(perDay, s, e, gran).filter((b) => gran !== 'day' || b.n).map((b) => ({ label: granLbl(b, gran), v: b.n ? b.sum : 0, text: `${b.n ? b.sum : 0} 次` })), '各時段運動次數'), 'var(--s2)');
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
    links.rings = 'activity';
  }

  const stories = buildStories(ctx);
  return [
    recentPanel(),
    h('p', { class: 'story-intro' }, `${ctx.when}（${fmtRange([s, e])}）的重點整理。內容只描述你的紀錄，不是醫療判斷。`),
    stories.length
      ? h('div', { class: 'stories' }, stories.map((x) => h('section', { class: 'story' },
        h('h3', {}, x.title),
        h('p', { class: 'story-text' }, x.text),
        charts[x.key],
        links[x.key] ? h('button', { type: 'button', class: 'link', onclick: () => openTab(links[x.key], x.key === 'rings' ? 'rings' : null) }, '看更多 →') : null)))
      : h('p', {}, '這段期間沒有可整理的紀錄，可以換個期間看看。'),
    weekdayOverview(s, e),
  ].filter(Boolean);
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
// 期間跨年時月份加上年份，才分得出是哪一年
const granLbl = (b, gran) => (gran !== 'month' ? md(b.from) : fmtDay(st.range[0]).slice(0, 4) === fmtDay(st.range[1]).slice(0, 4) ? `${+b.k.slice(5)}月` : b.k.replace('-', '/'));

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
function groupsPanel(tab) {
  const keys = TABS.find((t) => t[0] === tab)[2];
  return keys.flatMap((k) => {
    const body = k !== 'rings' ? metricsPanel(k) : Object.keys(data.rings).length ? ringsPanel() : [];
    if (!body.length || keys.length === 1) {
      return body;
    }
    return h('section', { class: 'group', id: 'm-' + k, 'aria-labelledby': 'h-' + k },
      h('h2', { id: 'h-' + k, tabindex: '-1' }, GROUPS.find((g) => g[0] === k)[1]), ...body);
  });
}

function metricsPanel(group) {
  const ms = [...METRICS.values()].filter((m) => m.group === group && hasData(m));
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
    items.push(stat(`前期 ${fmtRange(cr)}`, `${fmt(m, pval(m, prev))}，${fmtDiff(m, c)}${low ? `，${low}` : ''}`));
  }
  out.push(h('div', { class: 'stats pro' }, items));

  out.push(trendExplorer([m]));
  if (m.kind === 'sleep') {
    out.push(...sleepWeekdayCharts(ser, s, e));
  }
  if (m.key === Q + 'StepCount') {
    out.push(...hourlyCharts(m, ser, s, e));
  }
  const fat = m.key === Q + 'BodyFatPercentage' ? S.firstLast(ser, s, e).last : null;
  if (fat) {
    out.push(h('p', { class: 'chart-title' }, `最近一次的體脂率（${fmtDay(fat.d)}）`),
      donut([{ label: '體脂', v: fat.v, text: fmt(m, fat.v), color: m.color }, { label: '體脂以外', v: 100 - fat.v, text: fmt(m, 100 - fat.v), color: 'var(--line)' }], [fmt(m, fat.v), '體脂率']));
  }
  out.push(h('div', { class: 'simple-only' },
    ...(m.kind === 'sleep' ? sleepSimple(ser, s, e) : ['activity', 'heart', 'resp', 'gait', 'life'].includes(m.group) ? metricDetails(m, ser, s, e) : [])));
  if (m.kind === 'sleep') {
    out.push(h('div', { class: 'pro' }, ...sleepExtras(ser, s, e)), ...sleepRhythm(ser, s, e));
  }
  if (m.group === 'heart' && m.kind === 'avg' && !m.lowFreq && m.key !== Q + 'HeartRate') {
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
      return '口徑：一晚＝當地中午至隔日中午，以結束日標示，只算其中最長的一段睡眠（中間醒著不超過 3 小時仍算同一段）；其他時段的睡眠（例如午睡）另列，只有不到 3 小時、18:00 前結束的一段時不算一晚。實睡＝核心、深睡、REM、未分類睡眠區間聯集扣除清醒；在床不另加。分期重疊只計一次並列未分類，分期占比以實睡為分母。每晚採用實睡最長的來源。每晚時數與入睡／醒來時間取中位數（各晚排序後的中間值），避免手錶沒電等中斷夜拉偏；分期時數為平均。';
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
    ? ['夜（結束日）', '實睡', '在床', '清醒', '核心', '深睡', 'REM', '未分類', '入睡', '醒來', '其他時段', '採用來源', '其他來源數', '備註']
    : isSum ? ['日期', '值', '採用來源', '其他來源排除筆數', '重複筆數', '備註']
    : isMeas ? ['日期', m.kind === 'max' ? '最高' : '平均', '最低', '最高', '筆數'] : ['日期', '次數'];
  const rows = days.map((d) => {
    const x = ser.get(d);
    const label = h('button', { type: 'button', class: 'link', onclick: () => openDay(m, d) }, fmtDayW(d));
    if (!x) {
      return [label, '無紀錄', ...Array(cols.length - 2).fill('')];
    }
    if (isSleep) {
      return [label, ...[x.asleep, x.inBed, x.awake, x.core, x.deep, x.rem, x.unspec].map(dur), clock(fromNoon(x.start, x.off)), clock(fromNoon(x.end, x.off)), x.other > 0 ? dur(x.other) : '', x.src, String(x.excluded), x.conflict ? '分期重疊，重疊部分列未分類' : ''];
    }
    if (isSum) {
      return [label, fmt(m, x.v), x.src, String(x.excluded), String(x.dup), x.est ? '含跨日分攤（估算）' : ''];
    }
    return isMeas ? [label, fmt(m, x.v), fmt(m, x.min), fmt(m, x.max), String(x.n)] : [label, fmt(m, x.v)];
  });
  return table(cols, rows);
}

function sleepExtras(ser, s, e) {
  const nights = S.daysIn(ser, s, e).map(([, x]) => x);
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
  const W = 720, H = 204, L = 64, R = 12, T = 8, B = 28;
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
        .map(([d, x]) => [d, { v: field === 'end' ? S.wakeMin(x) : fromNoon(x.start, x.off) }]));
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

// 兩項指標的關係：依第一項的高低把日子分組，比較第二項的一般值；另列運動日與休息日。只描述數字，不推論原因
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
    const groups = mx === my ? null : S.thirds(pairs);
    const bars = (rows, aria) => tint(hbars(rows.map(([label, g]) => ({ label, v: g.med, text: `${trendValue(my, g.med)}（${g.n} 天）` })), aria), my.color);
    if (groups) {
      const [low, high] = mx.kind === 'clock' ? ['較早', '較晚'] : ['較低', '較高'], last = groups.length - 1;
      const title = `${plainLabel(mx)}${low}到${high}的日子，${lag ? '隔天的' : ''}${plainLabel(my)}（中位數）`;
      out.push(h('p', { class: 'chart-title' }, title), bars(groups.map((g, i) => [
        i === 0 ? `${low}（≤${trendValue(mx, g.hi)}）` : i === last ? `${high}（≥${trendValue(mx, g.lo)}）` : '中間', g]), title));
    } else {
      out.push(h('p', { class: 'muted' }, mx === my ? '請選兩個不同的指標。' : `兩項同時有紀錄的只有 ${pairs.length} 天，或數字幾乎都一樣，無法分組比較。`));
    }
    if (data.workouts.length && !['workouts', 'workoutMinutes'].includes(my.key)) {
      const days = new Set(data.workouts.map((w) => w.day));
      const g = S.splitMedians(sy, s, e, (d) => days.has(d), L);
      out.push(h('p', { class: 'chart-title' }, `運動日與休息日的${plainLabel(my)}（中位數${lag ? '，取隔天' : ''}）`),
        g.a.n >= 5 && g.b.n >= 5
          ? bars([['有運動的日子', g.a], ['沒運動的日子', g.b]], `運動日與休息日的${plainLabel(my)}`)
          : h('p', { class: 'muted' }, `有運動的日子 ${g.a.n} 天、沒運動的日子 ${g.b.n} 天，其中一組少於 5 天，不列出比較。`));
    }
    body.replaceChildren(...out);
  }
  const lagBox = h('label', {}, h('input', { type: 'checkbox', onchange: (ev) => {
    lag = ev.target.checked;
    paint();
  } }), ' 看隔天的數字');
  paint();
  return h('section', { class: 'metric' }, h('h3', {}, '兩項指標的關係'),
    h('p', { class: 'about' }, `依上方期間 ${fmtRange([s, e])}，把日子依第一項由低到高分成約三等份，看第二項的數字有沒有不同。睡眠記在醒來那天；有差異不代表是第一項造成的。`),
    h('div', { class: 'controls' }, pick('依這項分組', () => mx, (m) => (mx = m)), pick('看這項的數字',() => my, (m) => (my = m)), lagBox), body);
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
  let [start, end] = st.range, pinned = null, displayed, active = initial, updates = [], rows = [];
  let compare = st.cmp !== 'off', showBand = true;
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
    rows = active.map((m) => {
      const ser = trendSeries(m);
      const current = trendBuckets(ser, start, end, g, m.kind);
      const previous = cr ? trendBuckets(ser, ...cr, g, m.kind) : null;
      // 日圖自動畫；HRV 已有自己的移動中位數線，不重複
      const averages = g === 'day' && ['sum', 'dur', 'avg', 'sleep'].includes(m.kind) && !m.lowFreq && m.key !== Q + 'HeartRateVariabilitySDNN'
        ? current.map((b) => S.movingAvg7(ser, b.from)) : [];
      const smoothing = averages.some((v) => v != null) ? averages : null;
      // 平常的範圍：同一粒度下，截至圖表迄日的過去 365 天各點的中間一半；總和、最大值、時鐘、低頻與心率區間圖不畫
      const band = showBand && ['sum', 'dur', 'avg', 'sleep'].includes(m.kind) && !m.lowFreq && m.key !== Q + 'HeartRate'
        ? S.typicalRange(trendBuckets(ser, Math.max(bounds[0], end - 364), end, g, m.kind).map((b) => b.v)) : null;
      return { m, current, previous, smoothing, band };
    });
    updates = [];
    plots.replaceChildren(...rows.map(({ m, current, previous, smoothing, band }, index) => {
      const { svg, select, fraction } = trendPlot(m, current, previous, smoothing, band);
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
          cr ? ' · 虛線按區間順序比較 ' + fmtRange(cr) : '', smoothing ? ' · 較粗的線是最近 7 天平均' : '',
          band ? ` · 灰色帶是過去一年的中間一半（${trendValue(m, band[0])}～${trendValue(m, band[1])}）` : '',
          m.key === Q + 'HeartRate' ? ' · 直線為最低至最高，圓點為平均' : '',
          m.key === Q + 'HeartRateVariabilitySDNN' ? ' · 較粗的線為最近七個區間的移動中位數' : ''));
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
      return tint(h('figure', { class: 'trend-plot' }, caption, svg), m.color);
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
  root.append(presets, chosen, controls,
    h('div', { class: 'trend-controls' }, dateLabel, check('比較期間', compare, (value) => { compare = value; }),
      check('你平常的範圍', showBand, (value) => { showBand = value; }), full),
    h('small', { class: 'muted' }, '點選固定日期，拖曳平移，雙指縮放。', h('span', { class: 'wide-hint' }, '也可按住 Shift 並滾動縮放；鍵盤可用方向鍵與 ＋／－。')),
    plots, readout, detail);
  refreshChoices();
  repaint();
  return root;
}

function trendPlot(m, current, previous, smoothing, band = null) {
  // 手機用較窄的畫布，縮放後軸文字才讀得清楚（寬度與 app.css 的 aspect-ratio 一致）
  const W = matchMedia('(max-width: 600px)').matches ? 330 : 460, H = 172, left = 48, right = W - 22, top = 12, bottom = 142;
  const n = Math.max(current.length, previous?.length ?? 0);
  const bars = ['sum', 'dur', 'event'].includes(m.kind);
  const range = m.key === Q + 'HeartRate';
  const points = m.lowFreq || m.key === Q + 'HeartRateVariabilitySDNN';
  const values = [...current, ...(previous ?? [])].flatMap((b) => range ? [b.low, b.high] : [b.v])
    .concat(smoothing ?? []).filter((v) => v != null);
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
  out.push(h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'hm hm0' }), '低'), h('span', {}, h('i', { class: 'hm hm4' }), '高', h('span', { class: 'pro' }, '（依本期五等分）')), h('span', {}, h('i', { class: 'hm hmx' }), '斜紋＝沒有紀錄'), h('span', {}, '每欄一週，由上到下是週一到週日；點格子看單日明細')));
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
      h('ul', { class: 'wk-rings' }, [...'一二三四五六日'].map((c, i) => {
        const [a, b] = hb.wd[i];
        return h('li', {}, gauge(b ? (a / b) * 100 : 0), h('span', {}, `週${c}`), h('small', {}, b ? `${a}／${b} 天` : '無紀錄'));
      })));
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
      h('h3', {}, '活動圓圈達標'),
      h('p', { class: 'about' }, '活動圈看活動消耗的熱量、運動圈看運動分鐘、站立圈看有幾個小時站起來活動；每天達到自己設定的目標就算完成。'),
      h('p', { class: 'lead' }, buildStories({ when: whenText(), cmp: cmpLabel(), days: e - s + 1, rings: rs.ctx })[0]?.text ?? `${whenText()}沒有活動圓圈的紀錄。`),
      rs.chart),
    ringHabitSection(r, s, e),
    h('section', { class: 'metric pro' },
      h('h3', {}, '活動圓圈達標'),
      table(['項目', `本期 ${fmtRange([s, e])}`, ...(p ? [`前期 ${fmtRange(cr)}`] : [])], rows),
      h('p', { class: 'muted' }, '口徑：取 ActivitySummary 的每日實績與當日目標。各項分母只計實績存在且目標為正的日子；三項同時達標率的分母為三項都完整的日子。無目標時活動改用活動時間（若有）。站立小時與「每日活動」的站立分鐘分開呈現。日期維持摘要原日期。'),
      h('details', {}, h('summary', {}, '每日明細'), table(['日期', '活動（實績／目標）', '運動（分鐘）', '站立（小時）'], days.map((d) => {
        const x = data.rings[d];
        const useTime = !(x.moveGoal > 0) && x.moveTimeGoal > 0;
        return [fmtDayW(d), useTime ? v(x.moveTime, x.moveTimeGoal, '分鐘') : v(x.move, x.moveGoal, 'kcal'), v(x.exercise, x.exerciseGoal, ''), v(x.stand, x.standGoal, '')];
      })))),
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
  const phone = matchMedia('(max-width: 600px)').matches; // 手機用較窄的畫布，整晚一眼看完，不必橫向捲動
  const W = phone ? 360 : 720, L = 84, R = 22, T = 8, lh = 22, H = T + lanes.length * lh + 24;
  const off = rows[0]?.off ?? 0;
  const x = (t) => L + ((W - L - R) * Math.max(0, Math.min(S.D, t - (ws - off)))) / S.D;
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: phone ? 'fit' : '', role: 'img', 'aria-label': '夜間睡眠時間軸，每列一種分期，數值見下方原始紀錄' });
  lanes.forEach((k, i) => svg.append(sv('text', { class: 'axis', x: 0, y: T + i * lh + 15 }, SLEEP_ZH[k])));
  for (let hr = 0; hr <= 24; hr += phone ? 6 : 4) {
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
bindWorkouts({ st, render, action, simpleGran, granLbl, cmpRange, whenText, cmpLabel });
// 頁籤列貼在標題列下方；標題列高度會隨視窗寬度與內容改變
const topBar = document.querySelector('.top');
new ResizeObserver(() => document.documentElement.style.setProperty('--top', getComputedStyle(topBar).position === 'sticky' ? topBar.offsetHeight + 'px' : '0px')).observe(topBar);
// 捲過一個畫面後才出現回到頂端的浮動按鈕
addEventListener('scroll', () => { $('topBtn').hidden = scrollY < innerHeight; }, { passive: true });
$('topBtn').onclick = () => {
  scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  document.querySelector('#tabs [aria-selected="true"]')?.focus({ preventScroll: true }); // 按鈕隨後會隱藏，鍵盤焦點移回頁籤
};
$('pickBtn').onclick = () => $('file').click();
$('yearBtn').onclick = () => openYear(yearReviews());
$('changeBtn').onclick = () => $('file').click();
$('file').onchange = () => {
  if ($('file').files[0]) {
    start($('file').files[0]);
  }
};
$('cancelBtn').onclick = () => clearAll('已取消匯入');
$('clearBtn').onclick = () => {
  clearAll('已清除報表。共用電腦請關閉此分頁。');
};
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
