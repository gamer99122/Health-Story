import { buckets } from './stats.js';

export function fitWindow(bounds, start, length) {
  const [first, last] = bounds;
  const size = Math.max(1, Math.min(last - first + 1, Math.round(length)));
  const from = Math.max(first, Math.min(last - size + 1, Math.round(start)));
  return [from, from + size - 1];
}

export function trendBuckets(series, start, end, grain, kind) {
  const rows = buckets(series, start, end, grain);
  return rows.map((row) => {
    const samples = [];
    for (let day = row.from; day <= row.to; day++) {
      const sample = series.get(day);
      if (sample) samples.push(sample);
    }
    const low = row.n ? Math.min(...samples.map((x) => x.min ?? x.v)) : null;
    const high = row.n ? Math.max(...samples.map((x) => x.max ?? x.v)) : null;
    const v = !row.n ? null : kind === 'event' ? row.sum : kind === 'sleep' || kind === 'clock' ? row.med : kind === 'max' ? Math.max(...samples.map((x) => x.v)) : row.v;
    return { ...row, v, low, high };
  });
}
