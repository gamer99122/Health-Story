// 期間、每日序列與比較計算。無 DOM，主執行緒與 Node 測試共用。
export const D = 86400;
export const dayStr = (d) => new Date(d * D * 1000).toISOString().slice(0, 10);
export const parseDay = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / 1000 / D);
export const weekday = (d) => (d + 3) % 7; // 0=週一（1970-01-01 為週四）

const bySrc = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// 累計型：每日擇一來源。choice='auto' 取有效區間聯集最長者，同長依來源名稱排序。
export function cumSeries(days, choice = 'auto') {
  const out = new Map();
  for (const [d, srcs] of Object.entries(days ?? {})) {
    const names = Object.keys(srcs).sort(bySrc);
    let pick;
    if (choice === 'auto') {
      pick = names.reduce((p, n) => (p === undefined || srcs[n].union > srcs[p].union ? n : p), undefined);
    } else {
      pick = srcs[choice] ? choice : undefined; // 手選來源缺日留空
    }
    if (pick === undefined) {
      continue;
    }
    const excluded = names.filter((n) => n !== pick).reduce((s, n) => s + srcs[n].n, 0);
    out.set(+d, { v: srcs[pick].sum, src: pick, excluded, dup: srcs[pick].dup, est: srcs[pick].est });
  }
  return out;
}

// 睡眠：每晚擇實睡最長來源
export function sleepSeries(nights, choice = 'auto') {
  const out = new Map();
  for (const [n, srcs] of Object.entries(nights ?? {})) {
    const names = Object.keys(srcs).sort(bySrc).filter((k) => srcs[k].asleep > 0);
    const pick = choice === 'auto' ? names.reduce((p, k) => (p === undefined || srcs[k].asleep > srcs[p].asleep ? k : p), undefined) : names.includes(choice) ? choice : undefined;
    if (pick !== undefined) {
      out.set(+n, { ...srcs[pick], v: srcs[pick].asleep, src: pick, excluded: names.length - 1 });
    }
  }
  return out;
}

// 一般量測：同日先算樣本平均（max 型取最高值），期間再以有效日等權平均
export function measSeries(days, useMax = false) {
  const out = new Map();
  for (const [d, [n, sum, min, max, ft, fv, lt, lv]] of Object.entries(days ?? {})) {
    out.set(+d, { v: useMax ? max : sum / n, n, min, max, first: { t: ft, v: fv }, last: { t: lt, v: lv } });
  }
  return out;
}

export function eventSeries(days) {
  return new Map(Object.entries(days ?? {}).map(([d, c]) => [+d, { v: c, n: c }]));
}

// 期間首末值與筆數（低頻量測用）
export function firstLast(series, start, end) {
  let first = null, last = null, n = 0;
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      n += x.n ?? 1;
      first ??= { d, ...(x.first ?? { v: x.v }) };
      last = { d, ...(x.last ?? { v: x.v }) };
    }
  }
  return { first, last, n };
}

// 運動：配速只用距離為正的場次，總分鐘除以總公里
export function workoutStats(list) {
  let dur = 0, km = 0, kcal = 0, paceMin = 0, paceKm = 0;
  for (const w of list) {
    dur += w.dur;
    km += w.km ?? 0;
    kcal += w.kcal ?? 0;
    if (w.km > 0) {
      paceMin += w.dur;
      paceKm += w.km;
    }
  }
  return { count: list.length, dur, km, kcal, pace: paceKm > 0 ? paceMin / paceKm : null };
}

// 活動圓圈：分母限實績存在且目標為正的日子
// 歷來個人紀錄（依運動類型）：最長一次、最遠一次、最快配速。
// 次數少於 minCount 的類型不列（只有一兩次談不上紀錄）；配速只計距離 ≥ minKm 的場次，
// 且排除 2:30–30:00 分／km 以外的（定位異常、停頓），與 core.js 的區間配速同一範圍。
export function personalBests(list, paceTypes, { minCount = 3, minKm = 1 } = {}) {
  const by = new Map();
  for (const w of list) {
    let r = by.get(w.type);
    if (!r) {
      by.set(w.type, r = { type: w.type, count: 0, longest: null, farthest: null, fastest: null });
    }
    r.count++;
    if (!r.longest || w.dur > r.longest.dur) {
      r.longest = { dur: w.dur, day: w.day };
    }
    if (w.km > 0 && (!r.farthest || w.km > r.farthest.km)) {
      r.farthest = { km: w.km, day: w.day };
    }
    if (paceTypes.includes(w.type) && w.km >= minKm && w.dur > 0) {
      const pace = (w.dur * 60) / w.km;
      if (pace >= 150 && pace <= 1800 && (!r.fastest || pace < r.fastest.pace)) {
        r.fastest = { pace, km: w.km, day: w.day };
      }
    }
  }
  return [...by.values()].filter((r) => r.count >= minCount).sort((a, b) => b.count - a.count);
}

// 當日各圈的 [實績, 目標]；沒有活動熱量目標時，活動圈改用活動時間
function ringPairs(x) {
  const useTime = !(x.moveGoal > 0) && x.moveTimeGoal > 0;
  return {
    move: useTime ? [x.moveTime, x.moveTimeGoal] : [x.move, x.moveGoal],
    exercise: [x.exercise, x.exerciseGoal],
    stand: [x.stand, x.standGoal],
  };
}

export function ringStats(rings, start, end) {
  const r = { move: [0, 0], exercise: [0, 0], stand: [0, 0], all: [0, 0], days: 0 };
  for (let d = start; d <= end; d++) {
    const x = rings?.[d];
    if (!x) {
      continue;
    }
    r.days++;
    const pairs = ringPairs(x);
    let full = true, allMet = true;
    for (const [k, [v, g]] of Object.entries(pairs)) {
      if (v == null || !(g > 0)) {
        full = false;
        continue;
      }
      r[k][1]++;
      if (v >= g) {
        r[k][0]++;
      } else {
        allMet = false;
      }
    }
    if (full) {
      r.all[1]++;
      if (allMet) {
        r.all[0]++;
      }
    }
  }
  return r;
}

// 三圈達標的習慣，只算三圈都有實績與目標的日子（與 ringStats 的 all 同一分母）：
// longest＝最長連續三圈全達（n 天、結束日）；cur＝最後一個完整紀錄日往前連續全達的天數；
// wd＝星期一至日各 [全達天數, 完整紀錄天數]；miss＝沒全達標的日子裡各圈沒達成的天數（一天可同時沒達成多圈）。
// 沒有完整紀錄的日子會中斷連續。
export function ringHabits(rings, start, end) {
  const wd = Array.from({ length: 7 }, () => [0, 0]);
  const miss = { move: 0, exercise: 0, stand: 0, days: 0 };
  let run = 0, longest = { n: 0, end: null }, cur = { n: 0, end: null };
  for (let d = start; d <= end; d++) {
    const x = rings?.[d];
    const pairs = x ? ringPairs(x) : null;
    const keys = pairs ? Object.keys(pairs) : [];
    if (!pairs || !keys.every((k) => pairs[k][0] != null && pairs[k][1] > 0)) {
      run = 0;
      continue;
    }
    const unmet = keys.filter((k) => pairs[k][0] < pairs[k][1]);
    wd[weekday(d)][1]++;
    if (unmet.length) {
      run = 0;
      miss.days++;
      for (const k of unmet) {
        miss[k]++;
      }
    } else {
      wd[weekday(d)][0]++;
      run++;
      if (run > longest.n) {
        longest = { n: run, end: d };
      }
    }
    cur = { n: run, end: d };
  }
  return { longest, cur, wd, miss };
}

// 每日值達到自訂目標的天數：valid＝有紀錄的天數，longest＝最長連續達標天數（沒紀錄的日子會中斷連續）
export function goalDays(series, start, end, goal) {
  let met = 0, valid = 0, run = 0, longest = 0;
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (!x) {
      run = 0;
      continue;
    }
    valid++;
    if (x.v >= goal) {
      met++;
      run++;
      longest = Math.max(longest, run);
    } else {
      run = 0;
    }
  }
  return { met, valid, longest };
}

// 星期一至日平均、平日與週末平均（以有效日計）
export function weekdayStats(series, start, end) {
  const w = Array.from({ length: 7 }, () => []);
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      w[weekday(d)].push(x.v);
    }
  }
  const mean = (arr) => (arr.length ? arr.reduce((a, v) => a + v, 0) / arr.length : null);
  // days 為平均、meds 為中位數（簡單模式的星期幾橫條用中位數，專業表格兩者都列）
  return { days: w.map(mean), meds: w.map(median), counts: w.map((x) => x.length), weekday: mean(w.slice(0, 5).flat()), weekend: mean(w.slice(5).flat()) };
}

// 星期一至日的中位數與有效日數；某個星期幾的有效日少於 minN 就給 null，避免用幾個點畫出看似可靠的差異
export function weekdayMedians(series, start, end, minN = 3) {
  const w = weekdayStats(series, start, end);
  return { meds: w.meds.map((v, i) => (w.counts[i] >= minN ? v : null)), counts: w.counts };
}

// 星期一至日的一般睡眠分鐘數（field：asleep／deep／rem，四捨五入到分，畫面上相同的數字才算並列）。
// 分期只算有分期的夜晚，否則只記錄「睡著」的夜晚會以 0 分拉低中位數
export function sleepWeekday(series, start, end, field) {
  const ser = new Map(daysIn(series, start, end)
    .filter(([, x]) => field === 'asleep' || x.deep + x.core + x.rem > 0)
    .map(([d, x]) => [d, { v: x[field] }]));
  const { meds, counts } = weekdayMedians(ser, start, end);
  return { meds: meds.map((v) => (v == null ? null : Math.round(v))), counts };
}

// 星期一至日的運動：期間內出現幾次該星期幾（counts）、運動次數與分鐘合計，以及「平均每天」（沒運動的日子算 0，
// 所以不用中位數，否則幾乎全是 0）。該星期幾出現少於 minN 次就給 null
export function weekdayWorkouts(workouts, start, end, minN = 3) {
  const days = Array(7).fill(0), n = Array(7).fill(0), min = Array(7).fill(0);
  for (let d = start; d <= end; d++) {
    days[weekday(d)]++;
  }
  for (const w of workouts) {
    if (w.day >= start && w.day <= end) {
      n[weekday(w.day)]++;
      min[weekday(w.day)] += w.dur;
    }
  }
  const per = (a) => a.map((v, i) => (days[i] >= minN ? v / days[i] : null));
  return { days, count: n, minutes: min, perDayCount: per(n), perDayMin: per(min) };
}

// 要標示的星期幾索引（dir 為 'max' 或 'min'）；有值的星期幾少於 2 個、或極值並列時回傳 -1（沒有「最高」可言）
export function pickWeekday(vals, dir = 'max') {
  const ok = vals.flatMap((v, i) => (v == null ? [] : [[v, i]]));
  if (ok.length < 2) {
    return -1;
  }
  const best = ok.reduce((a, b) => ((dir === 'max' ? b[0] > a[0] : b[0] < a[0]) ? b : a));
  return ok.filter(([v]) => v === best[0]).length > 1 ? -1 : best[1];
}

export function sources(obj) {
  const s = new Set();
  for (const srcs of Object.values(obj ?? {})) {
    for (const k of Object.keys(srcs)) {
      s.add(k);
    }
  }
  return [...s].sort(bySrc);
}

// 中位數：少數異常天（手錶沒電、只戴半天）不會把數字拉走
// 分位數（線性內插），p=0.5 即中位數
export function quantile(vals, p) {
  if (!vals.length) {
    return null;
  }
  const a = [...vals].sort((x, y) => x - y), i = (a.length - 1) * p, lo = Math.floor(i);
  return a[lo] + (a[Math.ceil(i)] - a[lo]) * (i - lo);
}
export const median = (vals) => quantile(vals, 0.5);
// 「平常的範圍」：中間一半（第 25～75 百分位）；有效值少於 minN 個就不給，避免用幾個點畫出看似可靠的範圍
export function typicalRange(vals, minN = 8) {
  const v = vals.filter((x) => x != null);
  return v.length >= minN ? [quantile(v, 0.25), quantile(v, 0.75)] : null;
}

// 期間內每晚入睡、醒來時刻（距當地中午的分鐘數）與實睡時數：中位數與中間一半（25%～75%）的範圍
// keep(d) 可只取部分夜晚（例如週末）
export function sleepClock(series, start, end, keep = () => true) {
  const bed = [], wake = [], asleep = [];
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x?.start != null && keep(d)) {
      bed.push(fromNoon(x.start, x.off));
      wake.push(fromNoon(x.end, x.off));
      asleep.push(x.asleep);
    }
  }
  const q = (a) => [quantile(a, 0.25), quantile(a, 0.75)];
  return { bed: median(bed), wake: median(wake), asleep: median(asleep), bedRange: q(bed), wakeRange: q(wake), n: bed.length };
}
export const fromNoon = (t, off) => ((((t + off) % D) + D - 43200) % D) / 60;

// 期間內有紀錄的日子，由早到晚的 [日, 資料] 配對
export function daysIn(series, start, end) {
  const out = [];
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      out.push([d, x]);
    }
  }
  return out;
}

// 平日與週末的睡眠作息；週末＝醒來日是週六、週日（即週五、週六晚上）。兩邊都至少 minN 晚才給，否則回傳 null
export function sleepWeekSplit(series, start, end, minN = 3) {
  const isWeekend = (d) => weekday(d) >= 5;
  const a = sleepClock(series, start, end, (d) => !isWeekend(d)), b = sleepClock(series, start, end, isWeekend);
  return a.n >= minN && b.n >= minN ? { weekday: a, weekend: b } : null;
}

// 直方圖：edges 由小到大；回傳 edges.length + 1 格個數，第 i 格為 [edges[i-1], edges[i])，最後一格為 ≥ 最後邊界
export function histCounts(vals, edges) {
  const c = Array(edges.length + 1).fill(0);
  for (const v of vals) {
    let i = 0;
    while (i < edges.length && v >= edges[i]) {
      i++;
    }
    c[i]++;
  }
  return c;
}

// 每週某睡眠階段占實睡的比例（%）：同週有紀錄夜晚的合計相除；夜晚少於 minN 的週不列。d 為該週星期一
export function weeklyShare(series, start, end, field, minN = 3) {
  const by = new Map();
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x && x.asleep > 0) {
      const w = d - weekday(d);
      const r = by.get(w) ?? { part: 0, all: 0, n: 0 };
      r.part += x[field];
      r.all += x.asleep;
      r.n++;
      by.set(w, r);
    }
  }
  return [...by].filter(([, r]) => r.n >= minN).sort((a, b) => a[0] - b[0]).map(([d, r]) => ({ d, v: (r.part / r.all) * 100, n: r.n }));
}

// 每週中位數：f(x) 取每晚的值（例如入睡時刻）；夜晚少於 minN 的週不列。d 為該週星期一
export function weeklyMedian(series, start, end, f, minN = 3) {
  const by = new Map();
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    const v = x ? f(x) : null;
    if (v != null) {
      const w = d - weekday(d);
      by.set(w, [...(by.get(w) ?? []), v]);
    }
  }
  return [...by].filter(([, a]) => a.length >= minN).sort((a, b) => a[0] - b[0]).map(([d, a]) => ({ d, v: median(a), n: a.length }));
}

// 低頻量測（體重等）每月首末：首＝該月第一個量測日的第一筆，末＝最後量測日的最後一筆；days 為有量測的天數
export function monthlyFirstLast(series, start, end) {
  const by = new Map();
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      const ym = dayStr(d).slice(0, 7);
      const r = by.get(ym) ?? { ym, first: (x.first ?? { v: x.v }).v, last: null, days: 0 };
      r.last = (x.last ?? { v: x.v }).v;
      r.days++;
      by.set(ym, r);
    }
  }
  return [...by.values()];
}

// 每月日值的中位數、中間一半（25%～75%）與最低最高；有資料天數少於 minDays 的月份不列
export function monthlyMedians(series, start, end, minDays = 5) {
  const by = new Map();
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      const ym = dayStr(d).slice(0, 7);
      by.set(ym, [...(by.get(ym) ?? []), x.v]);
    }
  }
  return [...by].filter(([, a]) => a.length >= minDays).map(([ym, a]) => ({
    ym, days: a.length, med: median(a), q1: quantile(a, 0.25), q3: quantile(a, 0.75), min: Math.min(...a), max: Math.max(...a),
  }));
}

// 期間內日值（當日平均）最低與最高的日子
export function extremeDays(series, start, end) {
  let min = null, max = null;
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      if (!min || x.v < min.v) {
        min = { d, v: x.v };
      }
      if (!max || x.v > max.v) {
        max = { d, v: x.v };
      }
    }
  }
  return { min, max };
}

// 期間統計：無紀錄不補零
export function periodStats(series, start, end) {
  let n = 0, sum = 0, max = null;
  const vals = [];
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      n++;
      sum += x.v;
      vals.push(x.v);
      if (!max || x.v > max.v) {
        max = { d, v: x.v };
      }
    }
  }
  const days = end - start + 1;
  return { days, valid: n, total: sum, mean: n ? sum / n : null, med: median(vals), max, low: n < days / 2 };
}

// 差異：本期減前期；前期為零只給絕對差；百分比指標給百分點差
export function compare(cur, prev, percent = false) {
  if (cur == null || prev == null) {
    return { diff: null, rel: null };
  }
  const diff = cur - prev;
  return { diff, rel: percent || prev === 0 ? null : (diff / Math.abs(prev)) * 100, pp: percent };
}

// 去年同期：2/29 取 2/28
export function lastYear(d) {
  const t = new Date(d * D * 1000);
  const y = t.getUTCFullYear() - 1, m = t.getUTCMonth();
  let day = t.getUTCDate();
  if (m === 1 && day === 29) {
    day = 28;
  }
  return Date.UTC(y, m, day) / 1000 / D;
}

export function quickRange(key, end, firstDay) {
  const t = new Date(end * D * 1000);
  if (key === 'month') {
    return [Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1) / 1000 / D, end];
  }
  if (key === 'year') {
    return [Date.UTC(t.getUTCFullYear(), 0, 1) / 1000 / D, end];
  }
  if (key === 'all') {
    return [Math.min(firstDay, end), end];
  }
  return [end - Number(key) + 1, end];
}

export function compareRange(mode, start, end, customStart) {
  const len = end - start + 1;
  if (mode === 'prev') {
    return [start - len, start - 1];
  }
  if (mode === 'year') {
    return [lastYear(start), lastYear(end)];
  }
  if (mode === 'custom' && customStart != null) {
    return [customStart, customStart + len - 1];
  }
  return null;
}

// 含當日最近 7 個日曆日，至少 4 天有值
export function movingAvg7(series, d) {
  let n = 0, s = 0;
  for (let i = d - 6; i <= d; i++) {
    const x = series.get(i);
    if (x) {
      n++;
      s += x.v;
    }
  }
  return n >= 4 ? s / n : null;
}

// 依日／週（週一為首）／月分桶，每桶取有效日平均；partial 表示桶未完整落在期間內
export function buckets(series, start, end, gran) {
  const keyOf = (d) => (gran === 'week' ? d - weekday(d) : gran === 'month' ? dayStr(d).slice(0, 7) : d);
  const out = [];
  let cur = null;
  for (let d = start; d <= end; d++) {
    const k = keyOf(d);
    if (!cur || cur.k !== k) {
      cur = { k, from: d, to: d, n: 0, sum: 0, days: 0, vals: [] };
      out.push(cur);
    }
    cur.to = d;
    cur.days++;
    const x = series.get(d);
    if (x) {
      cur.n++;
      cur.sum += x.v;
      cur.vals.push(x.v);
    }
  }
  for (const b of out) {
    b.v = b.n ? b.sum / b.n : null;
    b.med = median(b.vals);
    delete b.vals;
    const full = gran === 'week' ? 7 : gran === 'month' ? new Date(Date.UTC(+b.k.slice(0, 4), +b.k.slice(5, 7), 0)).getUTCDate() : 1;
    b.partial = b.days < full;
  }
  return out;
}

// 心率區間：以最大心率的 50／60／70／80／90% 為界，共 6 段（區間 1 以下、區間 1–5）
export const HR_CUTS = [0.5, 0.6, 0.7, 0.8, 0.9];
// hist 為扁平 [bpm, 秒, ...]；回傳 6 段各自的秒數
export function hrZones(hist, maxHr) {
  const out = Array(HR_CUTS.length + 1).fill(0);
  for (let i = 0; i < (hist?.length ?? 0); i += 2) {
    out[HR_CUTS.filter((c) => hist[i] >= c * maxHr).length] += hist[i + 1];
  }
  return out;
}
// 預設最大心率：有年齡用 220 − 年齡；否則取所有運動中觀察到的最高心率；都沒有則為 null
export function defaultMaxHr(age, workouts) {
  if (age) {
    return { v: 220 - age, basis: `常用估算公式 220 − 年齡（${age} 歲）` };
  }
  const seen = Math.max(0, ...workouts.map((w) => w.hr?.max ?? 0));
  return seen ? { v: seen, basis: '所有運動中記錄到的最高心率' } : null;
}

// 配速區間：hist 為扁平 [配速(秒/km), 秒, ...]。每格 width 秒/km，由快到慢，涵蓋有資料的最快到最慢。
export function paceBands(hists, width) {
  const m = new Map();
  let lo = Infinity, hi = -Infinity;
  for (const hist of hists) {
    for (let i = 0; i < (hist?.length ?? 0); i += 2) {
      const k = Math.floor(hist[i] / width) * width;
      m.set(k, (m.get(k) ?? 0) + hist[i + 1]);
      lo = Math.min(lo, k);
      hi = Math.max(hi, k);
    }
  }
  const out = [];
  for (let k = lo; k <= hi; k += width) {
    out.push({ from: k, to: k + width, sec: m.get(k) ?? 0 });
  }
  return out;
}
// 預設 30 秒一格；格數超過 12 就加寬為 60、120 秒
export function paceWidth(hists) {
  for (const w of [30, 60, 120]) {
    if (paceBands(hists, w).length <= 12) {
      return w;
    }
  }
  return 120;
}
export const paceStr = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

// 運動日的規律：有運動的天數、最長連續運動天數（含結束日）、最長連續沒運動天數；days 為各次運動的整數日
export function workoutStreaks(days, start, end) {
  const set = new Set(days);
  let active = 0, run = 0, longestRun = 0, runEnd = null, gap = 0, longestGap = 0;
  for (let d = start; d <= end; d++) {
    if (set.has(d)) {
      active++;
      run++;
      gap = 0;
      if (run > longestRun) {
        longestRun = run;
        runEnd = d;
      }
    } else {
      run = 0;
      gap++;
      longestGap = Math.max(longestGap, gap);
    }
  }
  return { active, days: end - start + 1, longestRun, runEnd, longestGap };
}

// 皮爾森相關係數（只描述兩者是否一起變動，不代表因果）；樣本少於 minN 或任一邊完全沒變化時回傳 null
export function pearson(pairs, minN = 10) {
  const n = pairs.length;
  if (n < minN) {
    return null;
  }
  const mx = pairs.reduce((a, [x]) => a + x, 0) / n, my = pairs.reduce((a, [, y]) => a + y, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? { n, r: sxy / Math.sqrt(sxx * syy) } : null;
}

// 期間內依「該天是否屬於某集合」把序列分兩組（a：屬於、b：不屬於），各回傳筆數與中位數；lag 為取值要往後平移幾天
export function splitMedians(ser, start, end, inSet, lag = 0) {
  const a = [], b = [];
  for (let d = start; d <= end; d++) {
    const v = ser.get(d + lag)?.v;
    if (v != null) {
      (inSet(d) ? a : b).push(v);
    }
  }
  return { a: { n: a.length, med: median(a) }, b: { n: b.length, med: median(b) } };
}

// 由高到低的名次：比 v 大的個數 + 1（同值並列取較前）
export const rankHigh = (vals, v) => 1 + vals.filter((x) => x > v).length;

// 每週平均心率：各次平均心率依運動時間加權；沒有 hr.avg 的場次不計
export function weeklyHr(list) {
  const by = new Map();
  for (const w of list) {
    if (w.hr?.avg != null && w.dur > 0) {
      const k = w.day - weekday(w.day);
      const x = by.get(k) ?? { d: k, sum: 0, dur: 0, n: 0 };
      x.sum += w.hr.avg * w.dur;
      x.dur += w.dur;
      x.n++;
      by.set(k, x);
    }
  }
  return [...by.values()].sort((a, b) => a.d - b.d).map((x) => ({ d: x.d, v: x.sum / x.dur, n: x.n }));
}

// 累計距離：依日期排序逐日累加（同一天合併成一點），沒有距離的場次不計
export function cumulativeKm(list) {
  const byDay = new Map();
  for (const w of list) {
    if (w.km > 0) {
      byDay.set(w.day, (byDay.get(w.day) ?? 0) + w.km);
    }
  }
  let t = 0;
  return [...byDay.keys()].sort((a, b) => a - b).map((d) => ({ d, v: (t += byDay.get(d)) }));
}

// 每週配速（秒／km）：週內總秒數 ÷ 總公里；只計距離 ≥ minKm 且落在 2:30–30:00 分／km 的場次（與個人紀錄同範圍）
export function weeklyPace(list, { minKm = 1 } = {}) {
  const by = new Map();
  for (const w of list) {
    const pace = w.km >= minKm && w.dur > 0 ? (w.dur * 60) / w.km : null;
    if (pace != null && pace >= 150 && pace <= 1800) {
      const k = w.day - weekday(w.day);
      const x = by.get(k) ?? { d: k, sec: 0, km: 0, n: 0 };
      x.sec += w.dur * 60;
      x.km += w.km;
      x.n++;
      by.set(k, x);
    }
  }
  return [...by.values()].sort((a, b) => a.d - b.d).map((x) => ({ d: x.d, v: x.sec / x.km, n: x.n }));
}
