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

export function sources(obj) {
  const s = new Set();
  for (const srcs of Object.values(obj ?? {})) {
    for (const k of Object.keys(srcs)) {
      s.add(k);
    }
  }
  return [...s].sort(bySrc);
}

// 期間統計：無紀錄不補零
export function periodStats(series, start, end) {
  let n = 0, sum = 0, max = null;
  for (let d = start; d <= end; d++) {
    const x = series.get(d);
    if (x) {
      n++;
      sum += x.v;
      if (!max || x.v > max.v) {
        max = { d, v: x.v };
      }
    }
  }
  const days = end - start + 1;
  return { days, valid: n, total: sum, mean: n ? sum / n : null, max, low: n < days / 2 };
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
      cur = { k, from: d, to: d, n: 0, sum: 0, days: 0 };
      out.push(cur);
    }
    cur.to = d;
    cur.days++;
    const x = series.get(d);
    if (x) {
      cur.n++;
      cur.sum += x.v;
    }
  }
  for (const b of out) {
    b.v = b.n ? b.sum / b.n : null;
    const full = gran === 'week' ? 7 : gran === 'month' ? new Date(Date.UTC(+b.k.slice(0, 4), +b.k.slice(5, 7), 0)).getUTCDate() : 1;
    b.partial = b.days < full;
  }
  return out;
}
