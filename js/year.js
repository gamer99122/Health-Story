// 年度回顧：一頁只講一件事的全螢幕翻頁。buildYear() 整理內容（不碰 DOM，可在 Node 測試），openYear() 負責畫面。
// 規格限制：只描述資料，不判斷好壞、不給稱號、不和其他人比較。
import * as S from './stats.js';
import { workoutName } from './core.js';
import { h, tint } from './dom.js';
import { nf, dur, clock, fmtDay, wd } from './format.js';
import { versus } from './story.js';
import { hbars, pointLine, clockRing, ringsChart } from './charts.js';
import { typeDonut } from './workouts.js';

// shortcut: 「最多、最長」只用固定上限排除明顯的記錄錯誤（忘了按結束等），上限內的錯誤值仍會列出；要更準需逐類型訂合理範圍
const CAPS = { steps: 100000, sleep: 16 * 60, workout: 12 * 60 };
const MIN_DAYS = 5; // 一個月有紀錄的天數少於此值，不拿來比較月份
const dayNo = (y, m, d) => Date.UTC(y, m, d) / 1000 / S.D;
const int = (v) => nf(0).format(v);
const topOf = (list, f) => list.reduce((a, x) => (a == null || f(x) > f(a) ? x : a), null);

// steps／sleep／rhr 為每日序列（Map），rings 為 { 日: 圓圈 }，end 為資料最後一個完整日。
// 回傳頁面陣列，沒有資料的頁略過；該年完全沒有可呈現的內容時回傳 null
export function buildYear({ year, first, end, steps, sleep, rhr, rings, workouts }) {
  const s = Math.max(dayNo(year, 0, 1), first), dec31 = dayNo(year, 11, 31), e = Math.min(dec31, end);
  if (s > e) {
    return null;
  }
  const [ps, pe] = S.compareRange('year', dayNo(year, 0, 1), e);
  const cmp = e === dec31 ? '前一年' : '前一年同期';
  const pages = [], facts = [], rows = [];
  // 前一年有紀錄的天數不到一半就不比較
  const row = (label, cur, prev, f, words) => {
    if (cur != null && prev != null) {
      rows.push([label, f(cur), f(prev), versus(cur, prev, cmp, f, words)]);
    }
  };
  const before = (ser, key) => {
    const p = S.periodStats(ser, ps, pe);
    return p.low ? null : p[key];
  };

  const st = S.periodStats(steps, s, e);
  if (st.valid) {
    const f = (v) => `${int(v)} 步`;
    const days = S.daysIn(steps, s, e), best = topOf(days.filter(([, x]) => x.v <= CAPS.steps), ([, x]) => x.v);
    pages.push({ key: 'steps', title: '這一年走的路', big: int(st.total), unit: '步', lines: [
      `平均每天 ${f(st.mean)}（有紀錄的 ${st.valid} 天）。`,
      best && `走最多的一天是 ${wd(best[0])}，共 ${f(best[1].v)}。`,
    ] });
    facts.push([int(st.total), '總步數']);
    row('步數（平均每天）', st.mean, before(steps, 'mean'), f);

    const months = S.buckets(steps, s, e, 'month').map((b) => ({ ...b, name: `${+b.k.slice(5)} 月` }));
    const ok = months.filter((b) => b.n >= MIN_DAYS);
    if (ok.length > 1) {
      const top = topOf(ok, (b) => b.v);
      pages.push({ key: 'months', title: '走最多的月份', big: top.name, unit: `平均每天 ${f(top.v)}`, lines: [],
        bars: months.map((b) => ({ label: b.name, v: b.n >= MIN_DAYS ? b.v : null, text: b.n >= MIN_DAYS ? f(b.v) : `資料太少（${b.n} 天）` })) });
    }
  }

  const sl = S.periodStats(sleep, s, e);
  if (sl.valid) {
    const sc = S.sleepClock(sleep, s, e);
    const longest = topOf(S.daysIn(sleep, s, e).filter(([, x]) => x.v <= CAPS.sleep), ([, x]) => x.v);
    // 合計含其他時段的睡眠（例如午睡）；一般一晚、時刻與最久的一晚只看主要睡眠
    const others = S.daysIn(sleep, s, e).map(([, x]) => x.other ?? 0).filter((v) => v > 0), other = others.reduce((a, v) => a + v, 0);
    pages.push({ key: 'sleep', title: '這一年睡了多久', big: int((sl.total + other) / 60), unit: '小時', lines: [
      `有紀錄的 ${sl.valid} 晚合計${other ? `，含午睡等其他時段 ${dur(other)}（${others.length} 天）` : ''}。`,
      `一般一晚睡 ${dur(sl.med)}（中位數）。`,
      sc.n && `通常 ${clock(sc.bed)} 左右睡、${clock(sc.wake)} 左右起床。`,
      longest && `睡最久的一晚是 ${wd(longest[0])}醒來那晚，${dur(longest[1].v)}。`,
    ], clock: sc.n ? { bed: sc.bed, wake: sc.wake } : null });
    facts.push([dur(sl.med), '一般一晚睡眠（中位數）']);
    row('睡眠（一般一晚）', sl.med, before(sleep, 'med'), dur);
  }

  const hr = S.periodStats(rhr, s, e);
  if (hr.valid) {
    const f = (v) => `${int(v)} 下`;
    const pts = S.monthlyMedians(rhr, s, e, MIN_DAYS).map((m) => {
      const month = +m.ym.slice(5);
      return { d: Math.max(s, Math.min(e, dayNo(year, month - 1, 15))), v: m.med, tip: `${month} 月` };
    });
    const a = pts[0], b = pts.at(-1);
    pages.push({ key: 'heart', title: '安靜時的心跳', big: int(hr.med), unit: '下／分鐘（中位數）', lines: [
      pts.length > 1 && `${a.tip}一般是 ${f(a.v)}，${b.tip}一般是 ${f(b.v)}。`,
    ], points: pts.length > 1 ? { pts, s, e, f } : null });
    facts.push([f(hr.med), '安靜時每分鐘心跳（中位數）']);
    row('安靜時心跳（一般）', hr.med, before(rhr, 'med'), f, ['高', '低']);
  }

  const inRange = (a, b) => workouts.filter((w) => w.day >= a && w.day <= b);
  const wos = inRange(s, e), run = S.workoutStreaks(wos.map((w) => w.day), s, e);
  if (wos.length) {
    const f = (v) => `${int(v)} 次`, total = S.workoutStats(wos), by = new Map();
    for (const w of wos) {
      by.set(w.type, (by.get(w.type) ?? 0) + 1);
    }
    const types = [...by].sort((x, y) => y[1] - x[1]);
    pages.push({ key: 'workouts', title: '這一年的運動', big: int(total.count), unit: '次', lines: [
      `加起來 ${dur(total.dur)}，有運動的日子共 ${run.active} 天。`,
      `最常做的是${workoutName(types[0][0])}（${f(types[0][1])}）。`,
    ], types: { names: types.map(([t]) => t), byType: Object.fromEntries(types), total: total.count, f } });
    facts.push([f(total.count), '運動'], [`${run.active} 天`, '有運動的日子']);

    const valid = wos.filter((w) => w.dur <= CAPS.workout), longest = topOf(valid, (w) => w.dur), far = topOf(valid.filter((w) => w.km > 0), (w) => w.km);
    if (longest) {
      pages.push({ key: 'records', title: '時間最長的一次運動', big: dur(longest.dur), unit: `${workoutName(longest.type)}，${wd(longest.day)}`, lines: [
        far && `距離最遠的一次是 ${wd(far.day)}的${workoutName(far.type)}，${nf(1).format(far.km)} 公里。`,
      ] });
    }
    // 運動沒有「無紀錄」的日子可判斷，改看前一年年初是否已開始記錄，避免拿半年和全年比次數
    const prev = inRange(ps, pe);
    if (prev.length && workouts.some((w) => w.day < ps + 31)) {
      row('運動次數', total.count, prev.length, f);
      row('運動時間', total.dur, S.workoutStats(prev).dur, dur);
    }
  }

  const rs = S.ringStats(rings, s, e), [full, recorded] = rs.all;
  if (recorded) {
    const pct = `${Math.round((full / recorded) * 100)}%`;
    pages.push({ key: 'rings', title: '三個圓圈都完成的日子', big: int(full), unit: '天', lines: [
      `三圈都有紀錄的 ${recorded} 天裡，占 ${pct}。`,
    ], rings: { ...rs, pct } });
  }

  const ring = S.ringHabits(rings, s, e).longest;
  const streaks = [
    { n: run.longestRun, end: run.runEnd, name: '連續運動' },
    { n: ring.n, end: ring.end, name: '連續三圈全達' },
  ].filter((x) => x.n > 1); // 只有一天談不上連續
  if (streaks.length || st.valid) {
    const span = (x) => `${wd(x.end - x.n + 1)}到 ${wd(x.end)}`;
    // 點陣圖以步數深淺呈現；沒有步數時只標有運動的日子
    const cuts = [0.2, 0.4, 0.6, 0.8].map((p) => S.quantile(S.daysIn(steps, s, e).map(([, x]) => x.v), p));
    const active = new Set(wos.map((w) => w.day));
    const level = (d) => {
      if (!st.valid) {
        return active.has(d) ? 4 : null;
      }
      const x = steps.get(d);
      return x ? cuts.filter((c) => x.v >= c).length : null;
    };
    const [a, b] = streaks;
    pages.push({ key: 'days', title: a ? `最長${a.name}` : '有步數紀錄的日子', big: int(a?.n ?? st.valid), unit: '天', lines: [
      a && `${span(a)}。`,
      b && `最長${b.name} ${b.n} 天，${span(b)}。`,
    ], grid: { year, s, e, level, bySteps: st.valid > 0 } });
    if (a) {
      facts.push([`${a.n} 天`, `最長${a.name}`]);
    }
  }

  if (!pages.length) {
    return null;
  }
  if (rows.length) {
    pages.push({ key: 'compare', title: `和${cmp}比`, lines: [], rows, cmp });
  }
  const range = `${fmtDay(s)}～${fmtDay(e)}`;
  if (facts.length > 1) {
    pages.push({ key: 'summary', title: `${year} 年總結`, lines: [], facts, more: range });
  }
  return [{ key: 'intro', title: '年度回顧', big: String(year), unit: range, lines: [e < dec31 && `這一年的資料還沒完整，內容截至 ${fmtDay(e)}。`] }, ...pages]
    .map((p) => ({ ...p, lines: p.lines.filter(Boolean) }));
}

const COLOR = { steps: 's1', months: 's1', sleep: 's7', heart: 's5', workouts: 's2', records: 's2', rings: 's3', days: 's1' };

// 12 個月 × 31 天
function dayGrid({ year, s, e, level, bySteps }) {
  const cells = [];
  for (let m = 0; m < 12; m++) {
    cells.push(h('span', {}, `${m + 1} 月`));
    const n = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
    for (let i = 1; i <= 31; i++) {
      const d = dayNo(year, m, i), out = i > n || d < s || d > e, v = out ? null : level(d);
      cells.push(h('i', { class: out ? 'out' : v == null ? 'health-empty' : `health-level-${v}` }));
    }
  }
  const what = bySteps ? '顏色越深，那天步數越多；斜線是沒有步數紀錄。' : '實色是有運動的日子。';
  return [
    h('div', { class: 'year-grid', role: 'img', 'aria-label': `全年每日圖，每列一個月。${what}` }, cells),
    h('p', { class: 'muted' }, `每列一個月、每格一天。${what}`),
  ];
}

function pageBody(p) {
  return [
    h('div', { 'aria-live': 'polite' },
      h('h2', {}, p.title),
      p.big && h('p', { class: 'year-big' }, p.big, h('small', {}, p.unit)),
      p.lines.map((t) => h('p', { class: 'story-text' }, t))),
    p.bars && hbars(p.bars, p.title),
    p.points && pointLine(p.points.pts, p.points.s, p.points.e, p.points.f, '每月安靜時心跳（中位數）'),
    p.clock && h('div', { class: 'ring-wrap' }, clockRing(p.clock.bed, p.clock.wake, null, `24 小時鐘面：通常 ${clock(p.clock.bed)} 睡、${clock(p.clock.wake)} 起床`)),
    p.types && typeDonut(p.types.names, p.types.byType, p.types.total, p.types.f, [int(p.types.total), '次']),
    p.rings && ringsChart([['活動', p.rings.move, 'r1'], ['運動', p.rings.exercise, 'r2'], ['站立', p.rings.stand, 'r3']], [p.rings.pct, '三圈全達']),
    p.grid && h('div', {}, dayGrid(p.grid)),
    p.rows && h('dl', { class: 'year-rows' }, p.rows.map(([label, cur, prev, text]) => h('div', {}, h('dt', {}, label), h('dd', {}, h('b', {}, cur), h('span', {}, text), h('small', { class: 'muted' }, `${p.cmp} ${prev}`))))),
    p.facts && h('dl', { class: 'year-facts' }, p.facts.map(([v, label]) => h('div', {}, h('dt', {}, label), h('dd', {}, v)))),
    p.more && h('p', { class: 'muted' }, p.more),
  ];
}

// years：由新到舊的 [年, 頁面陣列]
export function openYear(years) {
  let pages = years[0][1], at = 0;
  const bar = h('div', { class: 'year-bar', 'aria-hidden': 'true' }), stage = h('div', { class: 'year-stage' }), count = h('span', { class: 'muted' });
  const go = (i) => {
    at = Math.max(0, Math.min(pages.length - 1, i));
    const p = pages[at];
    bar.replaceChildren(...pages.map((_, n) => h('i', { class: n <= at ? 'on' : null })));
    stage.replaceChildren(tint(h('section', { class: 'year-page' }, pageBody(p)), COLOR[p.key] && `var(--${COLOR[p.key]})`));
    stage.scrollTop = 0;
    count.textContent = `${at + 1}／${pages.length}`;
    // 停用有焦點的按鈕會讓鍵盤焦點消失，先移到另一顆
    if (at === 0 && document.activeElement === prev) {
      next.focus();
    }
    prev.disabled = at === 0;
    next.textContent = at === pages.length - 1 ? '從頭再看' : '下一頁';
  };
  const forward = () => go(at === pages.length - 1 ? 0 : at + 1);
  const prev = h('button', { type: 'button', onclick: () => go(at - 1) }, '上一頁');
  const next = h('button', { type: 'button', class: 'primary', autofocus: true, onclick: forward }, '下一頁');
  const pick = h('select', { onchange: () => {
    pages = years[pick.selectedIndex][1];
    go(0);
  } }, years.map(([y]) => h('option', {}, `${y} 年`)));
  const dialog = h('dialog', { class: 'trend-dialog year-dialog', 'aria-label': '年度回顧' },
    bar,
    h('div', { class: 'dlg-head' }, h('label', {}, h('span', { class: 'sr-only' }, '年份'), pick), h('button', { type: 'button', onclick: () => dialog.close() }, '關閉')),
    stage,
    h('div', { class: 'year-nav' }, prev, count, next));
  dialog.addEventListener('keydown', (ev) => {
    // 折線圖與年份選單自己會用方向鍵
    if (ev.defaultPrevented || ev.target === pick) {
      return;
    }
    if (ev.key === 'ArrowRight' && at < pages.length - 1) {
      go(at + 1);
    } else if (ev.key === 'ArrowLeft') {
      go(at - 1);
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  go(0);
}
