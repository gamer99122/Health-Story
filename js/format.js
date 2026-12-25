// 數字、時間與日期的顯示格式：不碰 DOM，也不依賴應用程式狀態。
import * as S from './stats.js';

const nfs = {};
export const nf = (d) => (nfs[d] ??= new Intl.NumberFormat('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }));
export function dur(min) {
  const r = Math.round(min), h = Math.floor(r / 60), m = r % 60;
  return h ? (m ? `${h} 小時 ${m} 分` : `${h} 小時`) : `${m} 分`;
}
export const fmt = (m, v) => (v == null ? '無紀錄' : m.kind === 'sleep' ? dur(v) : m.kind === 'event' ? `${nf(0).format(v)} 次` : `${nf(m.digits ?? 2).format(v)}${m.unit ? ' ' + m.unit : ''}`);
export function fmtDiff(m, c) {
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
export const fmtDay = (d) => S.dayStr(d).replace(/-/g, '/');
export const fmtDayW = (d) => `${fmtDay(d)}（${'一二三四五六日'[S.weekday(d)]}）`;
export const fmtRange = (r) => `${fmtDay(r[0])}–${fmtDay(r[1])}`;
export const clock = (minFromNoon) => {
  const m = Math.round(minFromNoon + 720) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
export const fromNoon = S.fromNoon;
export const localTime = (t, off) => new Date((t + off) * 1000).toISOString().slice(5, 19).replace('T', ' ').replace('-', '/');
// range 為文字所屬的期間：頭尾相差 12 個月以上時，同一個月日可能指不同年，要加年份
export const md = (d, range) => {
  const [y, m, dd] = S.dayStr(d).split('-');
  const [a, b] = (range ?? [d, d]).map((x) => S.dayStr(x).split('-'));
  return `${(b[0] - a[0]) * 12 + (b[1] - a[1]) >= 12 ? `${y}/` : ''}${+m}/${+dd}`;
};
export const wd = (d, range) => `${md(d, range)}（${'一二三四五六日'[S.weekday(d)]}）`;
