// 趨勢圖：各指標共用的可縮放趨勢圖，以及「趨勢與比較」頁（兩項指標的關係、最近一週的名次）。
// 需要 app.js 的畫面狀態與共用函式，由 bindTrend() 在啟動時傳入（不反向匯入 app.js，避免循環）；
// 分析結果 data 會被重新指派，所以每次繪製以參數傳入。
import * as S from './stats.js';
import { fitWindow, trendBuckets } from './trend.js';
import { h, sv, table, tint } from './dom.js';
import { nf, fmtDayW, fmtRange, clock, md } from './format.js';
import { hbars } from './charts.js';

const Q = 'HKQuantityTypeIdentifier';
let st, say, action, simpleGran, plainLabel, pval, explorerMetrics, trendSeries, trendValue, optionList, dailySummary;
export function bindTrend(ctx) {
  ({ st, say, action, simpleGran, plainLabel, pval, explorerMetrics, trendSeries, trendValue, optionList, dailySummary } = ctx);
}

export function explorePanel(data) {
  const metrics = explorerMetrics();
  return [h('section', { class: 'metric' }, h('h3', {}, '趨勢與比較'),
    metrics.length ? trendExplorer(data, [metrics.find((m) => m.key === Q + 'StepCount') ?? metrics[0]], metrics)
      : h('p', {}, '沒有可繪製趨勢的紀錄。')),
  ...(metrics.length > 1 ? [relationSection(data, metrics), rankSection(data, metrics)].filter(Boolean) : [])];
}

// 兩項指標的關係：依第一項的高低把日子分組，比較第二項的一般值；另列運動日與休息日。只描述數字，不推論原因
function relationSection(data, metrics) {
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
function rankSection(data, metrics) {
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

export function trendExplorer(data, initial, choices = null) {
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
