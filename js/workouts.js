// 運動頁：簡單／專業兩套內容、心率區間、配速區間、單次運動、個人紀錄與節奏走勢。
// 需要 app.js 的畫面狀態與少數共用函式，由 bindWorkouts() 在啟動時傳入（不反向匯入 app.js，避免循環）；
// 分析結果 data 會被重新指派，所以每次繪製由 workoutsPanel(data) 傳入。
import { PACE_TYPES, workoutName } from './core.js';
import * as S from './stats.js';
import { buildStories } from './story.js';
import { h, sv, table, tint } from './dom.js';
import { nf, dur, md, wd, localTime, fmtDay, fmtRange } from './format.js';
import { hbars, barChart, pointLine } from './charts.js';

let st, render, action, simpleGran, granLbl, cmpRange, whenText, cmpLabel, data;
export function bindWorkouts(ctx) {
  ({ st, render, action, simpleGran, granLbl, cmpRange, whenText, cmpLabel } = ctx);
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

export function workoutsPanel(d) {
  data = d;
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
