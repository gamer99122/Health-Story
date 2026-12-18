// 主執行緒：畫面、期間比較、圖表。所有資料以 textContent 呈現，不使用 innerHTML。
import { CATALOG } from './core.js';
import * as S from './stats.js';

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

// ---------- 指標 ----------
const Q = 'HKQuantityTypeIdentifier';
const METRICS = [
  ['steps', Q + 'StepCount', '日均步數'],
  ['energy', Q + 'ActiveEnergyBurned', '日均活動熱量'],
  ['exercise', Q + 'AppleExerciseTime', '日均運動時間'],
  ['sleep', 'sleep', '平均每晚睡眠'],
  ['distance', Q + 'DistanceWalkingRunning', '日均步行跑步距離'],
  ['flights', Q + 'FlightsClimbed', '日均爬樓層'],
  ['stand', Q + 'AppleStandTime', '日均站立分鐘'],
  ['basal', Q + 'BasalEnergyBurned', '日均基礎熱量'],
  ['cycling', Q + 'DistanceCycling', '日均騎車距離'],
  ['water', Q + 'DietaryWater', '日均飲水量'],
  ['daylight', Q + 'TimeInDaylight', '日均日照分鐘'],
].map(([key, type, label]) => ({ key, type, label, ...(type === 'sleep' ? { digits: 0, unit: '' } : CATALOG[type]) }));

const nfs = {};
const nf = (d) => (nfs[d] ??= new Intl.NumberFormat('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }));
function dur(min) {
  const r = Math.round(min);
  return r < 60 ? `${r} 分` : `${Math.floor(r / 60)} 小時 ${String(r % 60).padStart(2, '0')} 分`;
}
const fmt = (m, v) => (v == null ? '無紀錄' : m.type === 'sleep' ? dur(v) : `${nf(m.digits).format(v)} ${m.unit}`);
function fmtDiff(m, c) {
  if (c.diff == null) {
    return '無法比較';
  }
  const r = m.type === 'sleep' ? Math.round(c.diff) : Number(c.diff.toFixed(m.digits));
  if (r === 0) {
    return '→ 持平';
  }
  const rel = c.rel == null ? '' : `（${c.rel > 0 ? '+' : ''}${c.rel.toFixed(1)}%）`;
  return `${r > 0 ? '↑' : '↓'} ${fmt(m, Math.abs(c.diff))}${rel}`;
}
const fmtDay = (d) => S.dayStr(d).replace(/-/g, '/');
const fmtRange = (r) => `${fmtDay(r[0])}–${fmtDay(r[1])}`;
const clock = (minFromNoon) => {
  const m = Math.round(minFromNoon + 720) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const fromNoon = (t, off) => ((((t + off) % S.D) + S.D - 43200) % S.D) / 60;

// ---------- 狀態 ----------
let worker = null, job = 0, file = null, data = null;
const st = { tz: 'record', src: {}, range: null, rangeKey: '28', cmp: 'prev', cmpStart: null, metric: 'steps', gran: 'day' };
const say = (msg) => ($('live').textContent = msg);

function show(id) {
  for (const s of ['home', 'importing', 'report']) {
    $(s).hidden = s !== id;
  }
  $('bar').hidden = id !== 'report';
}
function stopWorker() {
  if (worker) {
    worker.terminate();
    worker = null;
  }
  job++;
}
function clearReport() {
  for (const id of ['notes', 'cmpTable', 'cards', 'summary', 'chart', 'chartCap', 'formula', 'dayTable', 'quality', 'types', 'barInfo', 'quick', 'tMetric', 'tSrc']) {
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
  file = f;
  if (!keepSettings) {
    Object.assign(st, { src: {}, range: null, rangeKey: '28', cmp: 'prev', cmpStart: null });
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
      $('repTitle').focus?.();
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
  stopWorker();
  data = null;
  file = null;
  $('file').value = '';
  clearReport();
  show('home');
  $('homeError').textContent = msg + ' 未顯示任何部分結果。';
  $('homeError').hidden = false;
  say(msg);
}
function clearAll(msg) {
  stopWorker();
  data = null;
  file = null;
  $('file').value = '';
  clearReport();
  show('home');
  $('homeError').hidden = true;
  say(msg);
}

// ---------- 報表 ----------
const dayOf = (x) => Math.floor((x.t + (st.tz === 'taipei' ? 480 : x.off) * 60) / S.D);
const seriesCache = new Map();
function series(m) {
  const k = m.key + '|' + (st.src[m.key] ?? 'auto');
  if (!seriesCache.has(k)) {
    seriesCache.set(k, m.type === 'sleep' ? S.sleepSeries(data.sleep, st.src[m.key]) : S.cumSeries(data.cum[m.type], st.src[m.key]));
  }
  return seriesCache.get(k);
}
const srcList = (m) => S.sources(m.type === 'sleep' ? data.sleep : data.cum[m.type]);
const available = () => METRICS.filter((m) => series(m).size > 0 || srcList(m).length > 0);

function initReport() {
  seriesCache.clear();
  let first = Infinity, last = -Infinity;
  for (const days of [...Object.values(data.cum), data.sleep]) {
    for (const d of Object.keys(days)) {
      first = Math.min(first, +d);
      last = Math.max(last, +d);
    }
  }
  data.first = first;
  data.last = last;
  data.exportDay = data.exportT ? dayOf(data.exportT) : null;
  data.end = data.exportDay != null ? data.exportDay - 1 : Number.isFinite(last) ? last : Math.floor(Date.now() / 1000 / S.D);
  $('tz').value = st.tz;
  const srcAll = new Set(available().flatMap(srcList));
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
  $('tMetric').append(...available().map((m) => h('option', { value: m.key }, m.label.replace(/^(日均|平均每晚)/, ''))));
  if (!available().some((m) => m.key === st.metric)) {
    st.metric = available()[0]?.key;
  }
  if (!st.range || !Number.isFinite(first)) {
    setQuick(st.rangeKey === 'custom' ? '28' : st.rangeKey, true);
  }
  renderTypes();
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
  if (!silent) {
    render();
  }
}

function render() {
  if (!data) {
    return;
  }
  const [s, e] = st.range;
  $('pStart').value = S.dayStr(s);
  $('pEnd').value = S.dayStr(e);
  $('cmp').value = st.cmp;
  $('cmpCustomWrap').hidden = st.cmp !== 'custom';
  for (const b of $('quick').children) {
    b.setAttribute('aria-pressed', String(b.dataset.k === st.rangeKey));
  }
  const cr = S.compareRange(st.cmp, s, e, st.cmpStart);
  if (st.cmp === 'custom') {
    $('cmpStart').value = st.cmpStart != null ? S.dayStr(st.cmpStart) : '';
  }
  const ms = available();
  const rows = ms.map((m) => {
    const ser = series(m);
    const cur = S.periodStats(ser, s, e), prev = cr ? S.periodStats(ser, cr[0], cr[1]) : null;
    return { m, cur, prev, c: S.compare(cur.mean, prev?.mean ?? null) };
  });

  // 提示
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
  if (ms.length && rows.every((r) => r.cur.valid === 0) && Number.isFinite(data.last)) {
    $('notes').append(
      h('p', { class: 'note' }, '此期間沒有任何紀錄。 ', h('button', { type: 'button', onclick: () => {
        const len = e - s + 1;
        st.rangeKey = 'custom';
        st.range = [data.last - len + 1, data.last];
        render();
      } }, `跳至最後有紀錄的日期（${fmtDay(data.last)}）`)),
    );
  }
  if (!ms.length) {
    $('notes').append(h('p', { class: 'note' }, '檔案中沒有第一階段支援的項目（步數、活動、睡眠等）。已辨識的類型請見「所有指標」。'));
  }

  // 比較表
  const head = ['最近期間', `本期 ${fmtRange([s, e])}`, ...(cr ? [`前期 ${fmtRange(cr)}`, '變化', '本期／前期有資料天數'] : ['有資料天數'])];
  $('cmpTable').replaceChildren(
    h('thead', {}, h('tr', {}, head.map((x) => h('th', { scope: 'col' }, x)))),
    h('tbody', {}, rows.map(({ m, cur, prev, c }) => {
      const warn = cur.low || prev?.low ? ' ⚠ 資料不足' : '';
      return h('tr', {},
        h('th', { scope: 'row' }, m.label),
        h('td', {}, fmt(m, cur.mean)),
        cr ? [h('td', {}, fmt(m, prev.mean)), h('td', {}, fmtDiff(m, c) + warn), h('td', {}, `${cur.valid}／${prev.valid}`)] : h('td', {}, `${cur.valid}／${cur.days}${warn}`),
      );
    })),
  );

  // 卡片
  $('cards').replaceChildren(...rows.map(({ m, cur, prev, c }) =>
    h('button', { type: 'button', class: 'card', 'aria-label': `${m.label}，查看趨勢與明細`, onclick: () => {
      st.metric = m.key;
      renderDetail();
      $('detailTitle').scrollIntoView({ behavior: 'smooth' });
      $('tMetric').focus();
    } },
      h('div', { class: 'k' }, m.label),
      h('div', { class: 'v' }, fmt(m, cur.mean)),
      h('div', { class: 'd' }, cr ? `較前期 ${fmtDiff(m, c)}` : '未比較'),
      h('div', { class: 'n muted' }, `有資料 ${cur.valid}／${cur.days} 天${m.type !== 'sleep' && cur.valid ? `，合計 ${fmt(m, cur.total)}` : ''}${cur.low || prev?.low ? '，⚠ 資料不足' : ''}`),
    ),
  ));

  // 自動摘要：依卡片順序取前三項資料足夠且有變化者
  const picks = cr ? rows.filter((r) => !r.cur.low && !r.prev.low && r.c.diff != null && fmtDiff(r.m, r.c) !== '→ 持平').slice(0, 3) : [];
  $('summary').replaceChildren(
    ...(picks.length
      ? picks.map(({ m, cur, prev, c }) => h('li', {}, `${m.label}：本期 ${fmt(m, cur.mean)}，前期 ${fmt(m, prev.mean)}，${fmtDiff(m, c)}。`))
      : [h('li', {}, cr ? '沒有資料足夠且有變化的指標。' : '目前未設定比較期間。')]),
  );
  renderDetail();
  renderQuality();
}

function renderDetail() {
  const m = METRICS.find((x) => x.key === st.metric);
  if (!m) {
    return;
  }
  const [s, e] = st.range;
  const cr = S.compareRange(st.cmp, s, e, st.cmpStart);
  $('tMetric').value = m.key;
  $('tGran').value = st.gran;
  $('tSrc').replaceChildren(
    h('option', { value: 'auto' }, m.type === 'sleep' ? '自動（每晚實睡最長）' : '自動（每日有效區間最長）'),
    ...srcList(m).map((x) => h('option', { value: x }, x)),
  );
  $('tSrc').value = st.src[m.key] ?? 'auto';
  const ser = series(m);
  const curB = S.buckets(ser, s, e, st.gran);
  const prevB = cr ? S.buckets(ser, cr[0], cr[1], st.gran) : null;
  const ma = st.gran === 'day' ? curB.map((b) => S.movingAvg7(ser, b.k)) : null;
  drawChart(curB, prevB, ma, m);

  const cur = S.periodStats(ser, s, e), prev = cr ? S.periodStats(ser, cr[0], cr[1]) : null;
  const nights = [...Array(e - s + 1).keys()].map((i) => ser.get(s + i)).filter(Boolean);
  let sleepLine = '';
  if (m.type === 'sleep' && nights.length) {
    const avg = (f) => nights.reduce((a, x) => a + f(x), 0) / nights.length;
    sleepLine = `平均入睡 ${clock(avg((x) => fromNoon(x.start, x.off)))}、平均醒來 ${clock(avg((x) => fromNoon(x.end, x.off)))}、平均在床 ${dur(avg((x) => x.inBed))}。`;
  }
  $('chartCap').textContent = `${m.label}，本期 ${fmtRange([s, e])}：${fmt(m, cur.mean)}（${cur.valid}／${cur.days} 天有資料）` +
    (prev ? `；前期 ${fmtRange(cr)}：${fmt(m, prev.mean)}（${prev.valid}／${prev.days} 天）` : '') +
    (cur.max ? `；最高 ${fmtDay(cur.max.d)} ${fmt(m, cur.max.v)}。` : '。') + sleepLine;
  $('formula').textContent = m.type === 'sleep'
    ? '口徑：一晚＝當地中午至隔日中午，以結束日標示。實睡＝核心、深睡、REM、未分類睡眠區間聯集扣除清醒；在床不另加。分期重疊只計一次並列未分類。每晚採用實睡最長的來源。期間值＝有紀錄晚數的平均，無紀錄不補零。入睡／醒來時間由中午起算平均。'
    : `口徑：單位 ${m.unit}。每日值＝當日採用來源的紀錄合計（重複紀錄只計一次，跨日紀錄依重疊秒數分攤並標記估算）。期間值＝有紀錄日的平均，無紀錄不補零；週／月為該區間有紀錄日的日均。7 日移動平均取含當日最近 7 個日曆日，至少 4 天有值才畫。結果可能與 Apple「健康」不同（例如交替配戴多個裝置）。`;

  // 資料表
  const days = [...Array(e - s + 1).keys()].map((i) => e - i);
  const isSleep = m.type === 'sleep';
  const cols = isSleep
    ? ['夜（結束日）', '實睡', '在床', '清醒', '核心', '深睡', 'REM', '未分類', '入睡', '醒來', '採用來源', '其他來源數', '備註']
    : ['日期', '值', '採用來源', '其他來源排除筆數', '重複筆數', '備註'];
  $('dayTable').replaceChildren(
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {}, days.map((d) => {
      const x = ser.get(d);
      const label = h('th', { scope: 'row' }, fmtDay(d) + '（' + '一二三四五六日'[S.weekday(d)] + '）');
      if (!x) {
        return h('tr', {}, label, h('td', { colspan: cols.length - 1, class: 'text muted' }, '無紀錄'));
      }
      return isSleep
        ? h('tr', {}, label, [x.asleep, x.inBed, x.awake, x.core, x.deep, x.rem, x.unspec].map((v) => h('td', {}, dur(v))),
            h('td', {}, clock(fromNoon(x.start, x.off))), h('td', {}, clock(fromNoon(x.end, x.off))),
            h('td', { class: 'text' }, x.src), h('td', {}, x.excluded), h('td', { class: 'text' }, x.conflict ? '分期重疊，重疊部分列未分類' : ''))
        : h('tr', {}, label, h('td', {}, fmt(m, x.v)), h('td', { class: 'text' }, x.src), h('td', {}, x.excluded), h('td', {}, x.dup), h('td', { class: 'text' }, x.est ? '含跨日分攤（估算）' : ''));
    })),
  );
}

// ---------- 圖表（SVG，本期實線、前期虛線，依第幾個桶對齊） ----------
function niceMax(v) {
  if (v <= 0) {
    return 1;
  }
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].find((k) => k * p >= v) * p;
}
function bucketLabel(b) {
  const p = b.partial ? '（未滿）' : '';
  return st.gran === 'day' ? fmtDay(b.k) : st.gran === 'week' ? `${fmtRange([b.from, b.to])} 週${p}` : `${b.k}${p}`;
}
function drawChart(curB, prevB, ma, m) {
  const W = 720, H = 260, L = 64, R = 12, T = 12, B = 28;
  const n = Math.max(curB.length, prevB?.length ?? 0);
  const vals = [...curB, ...(prevB ?? [])].map((b) => b.v).concat(ma ?? []).filter((v) => v != null);
  const max = niceMax(Math.max(0, ...vals));
  const x = (i) => L + (n <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: '0', 'aria-label': `${m.label}趨勢圖，以方向鍵逐點查看數值` });
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    svg.append(sv('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    svg.append(sv('text', { class: 'axis', x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, m.type === 'sleep' ? `${nf(1).format(v / 60)} 時` : nf(v < 10 && v % 1 ? 1 : 0).format(v)));
  }
  const step = Math.max(1, Math.ceil(curB.length / 6));
  for (let i = 0; i < curB.length; i += step) {
    const lbl = st.gran === 'month' ? curB[i].k : fmtDay(curB[i].k ?? curB[i].from).slice(5);
    svg.append(sv('text', { class: 'axis', x: x(i), y: H - 8, 'text-anchor': 'middle' }, lbl));
  }
  const line = (arr, cls) => {
    let d = '';
    arr.forEach((v, i) => {
      if (v == null) {
        return;
      }
      d += `${i && arr[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      if ((i === 0 || arr[i - 1] == null) && arr[i + 1] == null && cls === 'cur') {
        svg.append(sv('circle', { class: 'dot', cx: x(i), cy: y(v), r: 4 })); // 孤立點
      }
    });
    if (d) {
      svg.append(sv('path', { class: cls, d }));
    }
  };
  if (prevB) {
    line(prevB.map((b) => b.v), 'prev');
  }
  if (ma) {
    line(ma, 'ma');
  }
  line(curB.map((b) => b.v), 'cur');
  const cross = sv('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
  svg.append(cross);
  const tip = h('div', { class: 'tip', hidden: true });
  let idx = -1;
  const showAt = (i) => {
    idx = Math.max(0, Math.min(n - 1, i));
    cross.setAttribute('x1', x(idx));
    cross.setAttribute('x2', x(idx));
    cross.setAttribute('visibility', 'visible');
    const c = curB[idx], p = prevB?.[idx];
    tip.replaceChildren(
      h('div', {}, c ? `本期 ${bucketLabel(c)}：${fmt(m, c.v)}` : '本期：—'),
      ma?.[idx] != null ? h('div', {}, `7 日平均：${fmt(m, ma[idx])}`) : null,
      prevB ? h('div', {}, p ? `前期 ${bucketLabel(p)}：${fmt(m, p.v)}` : '前期：—') : null,
    );
    tip.hidden = false;
    const r = svg.getBoundingClientRect(), fr = $('chart').getBoundingClientRect();
    const px = (x(idx) / W) * r.width;
    tip.style.left = `${Math.min(px + 12, r.width - 260)}px`;
    tip.style.top = `${r.top - fr.top + 8}px`;
    say(tip.textContent);
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  };
  svg.addEventListener('pointermove', (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    showAt(n <= 1 ? 0 : Math.round(((px - L) / (W - L - R)) * (n - 1)));
  });
  svg.addEventListener('pointerleave', hide);
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
      ev.preventDefault();
      showAt(idx < 0 ? 0 : idx + (ev.key === 'ArrowRight' ? 1 : -1));
    }
  });
  const legend = h('div', { class: 'legend' },
    h('span', {}, h('i'), '本期（實線）'),
    prevB ? h('span', {}, h('i', { class: 'prev' }), '前期（虛線，依第幾個' + { day: '日', week: '週', month: '月' }[st.gran] + '對齊）') : null,
    ma ? h('span', {}, h('i', { class: 'ma' }), '7 日移動平均') : null,
    h('span', {}, '缺值處折線斷開'),
  );
  $('chart').replaceChildren(legend, svg, tip);
}

// ---------- 品質與所有指標 ----------
function renderQuality() {
  const q = data.quality;
  let excluded = 0;
  for (const m of METRICS.filter((x) => x.type !== 'sleep')) {
    for (const x of series(m).values()) {
      excluded += x.excluded;
    }
  }
  const rows = [
    ['已讀取紀錄', q.records],
    ['成功納入（第一階段項目）', q.ok],
    ['重複紀錄（只計一次）', q.dup],
    ['來源排除筆數（依目前來源選擇，累計型）', excluded],
    ['時間錯誤（無法解析或結束早於開始）', q.badTime],
    ['數值錯誤（非有限數或非預期值）', q.badValue],
    ['未支援單位', q.badUnit],
    ['缺必要欄位', q.missing],
    ['未知類型（保留清單，不推測單位）', q.unknown],
    ['已辨識、待第二階段支援', q.later],
    ['缺時區（暫以 +08:00 分日）', q.noTz],
    ['跨日分攤（估算）的紀錄', q.splitDay],
    ['跨中午切分的睡眠紀錄（輪班睡眠可能分散）', q.splitNight],
    ['Correlation 子紀錄（不重計）', q.correlationChild],
    ['運動路線附件（只列數量，不讀座標）', data.attachments.routes],
    ['心電圖附件（只列數量，不判讀）', data.attachments.ecg],
  ];
  $('quality').replaceChildren(
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, '項目'), h('th', { scope: 'col' }, '筆數'))),
    h('tbody', {}, rows.map(([k, v]) => h('tr', {}, h('th', { scope: 'row' }, k), h('td', {}, nf(0).format(v))))),
  );
}

function renderTypes() {
  const off = (data.exportT?.off ?? 480) * 60;
  const status = { supported: '已支援', later: '第二階段', unknown: '未知類型：保留清單，不推測單位或加總' };
  const list = [...data.types].sort((a, b) => b.n - a.n);
  const draw = () => {
    const kw = $('typeSearch').value.trim().toLowerCase();
    const rows = list.filter((t) => !kw || [t.name ?? '', t.type, ...t.sources, ...t.units].some((s) => s.toLowerCase().includes(kw)));
    $('types').replaceChildren(
      h('thead', {}, h('tr', {}, ['名稱', '原始 type', '筆數', '起', '迄', '來源', '單位', '支援狀態'].map((c) => h('th', { scope: 'col' }, c)))),
      h('tbody', {}, rows.map((t) => h('tr', {},
        h('td', { class: 'text' }, t.name ?? '—'), h('td', { class: 'text' }, t.type), h('td', {}, nf(0).format(t.n)),
        h('td', {}, fmtDay(Math.floor((t.first + off) / S.D))), h('td', {}, fmtDay(Math.floor((t.last + off) / S.D))),
        h('td', { class: 'text' }, t.sources.join('、')), h('td', { class: 'text' }, t.units.join('、')), h('td', { class: 'text' }, status[t.status]),
      ))),
    );
  };
  $('typeSearch').oninput = draw;
  draw();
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
  st.tz = $('tz').value;
  if (file) {
    start(file, true); // 時區影響分日，需重掃主檔
  }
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
  renderDetail();
};
$('tGran').onchange = () => {
  st.gran = $('tGran').value;
  renderDetail();
};
$('tSrc').onchange = () => {
  const m = METRICS.find((x) => x.key === st.metric);
  st.src[m.key] = $('tSrc').value;
  render(); // 來源變更影響比較與摘要
};
