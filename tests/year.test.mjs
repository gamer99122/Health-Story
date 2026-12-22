import test from 'node:test';
import assert from 'node:assert/strict';
import { buildYear } from '../js/year.js';
import { parseDay } from '../js/stats.js';

const fill = (from, to, f) => {
  const m = new Map();
  for (let d = parseDay(from); d <= parseDay(to); d++) {
    m.set(d, f(d));
  }
  return m;
};
const night = (min) => (d) => ({ v: min, asleep: min, start: d * 86400 - 3600, end: d * 86400 + 25200, off: 0 });
const none = { steps: new Map(), sleep: new Map(), rhr: new Map(), rings: {}, workouts: [] };
const day = parseDay;
const build = (o) => buildYear({ year: 2026, first: day('2025-01-01'), end: day('2026-12-21'), ...none, ...o });
const page = (pages, key) => pages.find((p) => p.key === key);

test('年度回顧：沒有資料的年份回傳 null，沒有資料的頁略過', () => {
  assert.equal(build({}), null);
  assert.equal(build({ year: 2027 }), null);
  const pages = build({ steps: fill('2026-03-01', '2026-03-10', () => ({ v: 1000 })) });
  assert.deepEqual(pages.map((p) => p.key), ['intro', 'steps', 'days']); // 只有一個月，不比月份；只有一項，不出總結；沒有運動與圓圈仍有每日圖
  assert.match(pages[0].lines[0], /截至 2026\/12\/21/);
});

test('年度回顧：合計、最多的一天、月份與跨年界線', () => {
  const steps = fill('2025-01-01', '2026-12-21', (d) => ({ v: d < day('2026-01-01') ? 4000 : d < day('2026-02-01') ? 6000 : 5000 }));
  steps.set(day('2026-06-14'), { v: 31204 });
  steps.set(day('2026-07-01'), { v: 900000 }); // 明顯的記錄錯誤：不當成最多的一天
  const pages = build({ steps });
  assert.match(page(pages, 'steps').lines[1], /6\/14（日），共 31,204 步/);
  assert.equal(page(pages, 'months').bars.length, 12);
  assert.equal(page(pages, 'compare').rows[0][2], '4,000 步');
  assert.equal(page(pages, 'compare').title, '和前一年同期比');
  const last = build({ year: 2025, steps });
  assert.equal(last[0].lines.length, 0); // 完整的一年不寫「截至」
  assert.equal(page(last, 'steps').big, '1,460,000');
  assert.equal(page(last, 'compare'), undefined);
});

test('年度回顧：睡眠用中位數，過長的紀錄不當成最久的一晚', () => {
  const sleep = fill('2026-01-01', '2026-01-20', night(450));
  sleep.set(day('2026-01-05'), night(60)(day('2026-01-05')));
  sleep.set(day('2026-01-06'), night(540)(day('2026-01-06')));
  sleep.set(day('2026-01-07'), night(1300)(day('2026-01-07')));
  sleep.set(day('2026-01-08'), { ...night(450)(day('2026-01-08')), other: 90 });
  const p = page(build({ sleep }), 'sleep');
  assert.equal(p.big, '161'); // (17×450 + 60 + 540 + 1300 + 90) ÷ 60，午睡算進合計
  assert.match(p.lines[0], /20 晚合計，含午睡等其他時段 1 小時 30 分（1 天）/);
  assert.match(p.lines[1], /7 小時 30 分（中位數）/);
  assert.match(p.lines[2], /23:00 左右睡、07:00 左右起床/);
  assert.match(p.lines[3], /1\/6（二）醒來那晚，9 小時 00 分/);
  assert.deepEqual(p.clock, { bed: 660, wake: 1140 }); // 從中午起算的分鐘：23:00、07:00
});

test('年度回顧：三圈只算三圈都有紀錄的日子，沒有圓圈資料就略過', () => {
  const x = (move, exercise = 30) => ({ move, moveGoal: 400, exercise, exerciseGoal: 30, stand: 12, standGoal: 12 });
  const rings = { [day('2025-12-31')]: x(500), [day('2026-01-01')]: x(500), [day('2026-01-02')]: x(100), [day('2026-01-03')]: x(500), [day('2026-01-04')]: x(500, null) };
  const p = page(build({ rings }), 'rings');
  assert.equal(p.big, '2');
  assert.match(p.lines[0], /3 天裡，占 67%/);
  assert.deepEqual(p.rings.move, [3, 4]);
  assert.equal(page(build({ steps: fill('2026-03-01', '2026-03-10', () => ({ v: 1000 })) }), 'rings'), undefined);
});

test('年度回顧：運動、紀錄、連續天數，用語不評價', () => {
  const w = (d, type, dur, km = null) => ({ day: day(d), type, dur, km });
  const pages = build({
    workouts: [w('2025-01-10', 'Running', 30, 5), w('2026-05-01', 'Running', 40, 6), w('2026-05-02', 'Running', 50, 8.2), w('2026-05-03', 'Walking', 90, 5), w('2026-05-20', 'Walking', 2000, 3)],
    rhr: fill('2025-01-01', '2026-12-21', (d) => ({ v: d < day('2026-06-01') ? 62 : 58 })),
    steps: fill('2026-01-01', '2026-12-21', (d) => ({ v: 3000 + (d % 7) * 500 })),
  });
  assert.equal(page(pages, 'workouts').big, '4');
  assert.deepEqual(page(pages, 'workouts').types.byType, { Running: 2, Walking: 2 });
  assert.match(page(pages, 'records').unit, /步行，5\/3/); // 2000 分鐘那次是忘了按結束
  assert.match(page(pages, 'records').lines[0], /5\/2（六）的跑步，8.2 公里/);
  assert.equal(page(pages, 'days').big, '3');
  assert.match(page(pages, 'days').lines[0], /5\/1（五）到 5\/3（日）/);
  assert.match(page(pages, 'heart').lines[0], /1 月一般是 62 下，12 月一般是 58 下/);
  assert.equal(pages.at(-1).key, 'summary');
  assert.equal(pages.at(-1).facts.length, 5);
  const words = pages.flatMap((p) => [p.title, p.unit, p.more, ...p.lines, ...(p.rows ?? []).flat(), ...(p.facts ?? []).flat(), ...(p.bars ?? []).map((b) => b.text)]).join('');
  assert.doesNotMatch(words, /undefined|NaN|null/);
  assert.doesNotMatch(words, /好|差(?!不多)|不足|過多|正常|異常|健康|應該|建議|風險|危險|注意|厲害|進步|退步/);
});
