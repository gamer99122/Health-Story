import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDay } from '../js/stats.js';
import { fitWindow, trendBuckets } from '../js/trend.js';

test('縮放和平移維持期間長度，邊界與單日範圍有效', () => {
  assert.deepEqual(fitWindow([10, 19], 0, 4), [10, 13]);
  assert.deepEqual(fitWindow([10, 19], 18, 4), [16, 19]);
  assert.deepEqual(fitWindow([10, 19], 11, 20), [10, 19]);
  assert.deepEqual(fitWindow([10, 19], 13, 0), [13, 13]);
});

test('圖表區間保留缺值、零、量測範圍及指標各自的彙總方式', () => {
  const day = parseDay('2026-06-01');
  const ser = new Map([[day, { v: 0, min: -2, max: 4 }], [day + 2, { v: 3 }], [day + 3, { v: 9, min: 8, max: 14 }]]);
  assert.deepEqual(trendBuckets(ser, day, day + 3, 'day', 'event').map((b) => b.v), [0, null, 3, 9]);
  const [row] = trendBuckets(ser, day, day + 3, 'week', 'avg');
  assert.deepEqual([row.v, row.low, row.high, row.n, row.days], [4, -2, 14, 3, 4]);
  for (const [kind, value] of [['event', 12], ['sleep', 3], ['clock', 3], ['max', 9]]) {
    assert.equal(trendBuckets(ser, day, day + 3, 'week', kind)[0].v, value);
  }
});
