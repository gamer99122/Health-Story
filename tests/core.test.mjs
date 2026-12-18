// 執行：node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, createScanner, parseAttrs, UserError } from '../js/core.js';
import { cumSeries, sleepSeries, periodStats, compare, lastYear, parseDay, dayStr, movingAvg7, buckets } from '../js/stats.js';
import { buildZip, xmlDoc, rec, sleepRec } from '../tools/synth.mjs';

const run = (files, opts) => analyze(new Blob([buildZip(files)]), opts);
const one = (body, name = 'apple_health_export/export.xml') => run([[name, xmlDoc(body)]]);
const STEP = 'HKQuantityTypeIdentifierStepCount';
const day = (s) => String(parseDay(s));

test('中英日檔名、內嵌 DTD、CDA 不重計', async () => {
  const body = rec('StepCount', 'iPhone', '2026-06-01 08:00:00 +0800', '2026-06-01 09:00:00 +0800', 1234);
  const cda = '<ClinicalDocument>' + rec('StepCount', 'iPhone', '2026-06-01 08:00:00 +0800', '2026-06-01 09:00:00 +0800', 999) + '</ClinicalDocument>';
  const results = [];
  for (const dir of ['apple_health_export', '書き出したデータ', '健康輸出', 'Health Export']) {
    const r = await run([[`${dir}/export_cda.xml`, cda], [`${dir}/export.xml`, xmlDoc(body)]]);
    results.push(JSON.stringify(r.cum));
  }
  assert.equal(new Set(results).size, 1);
  assert.equal(JSON.parse(results[0])[STEP][day('2026-06-01')].iPhone.sum, 1234);
});

test('三日步數 6000、缺值、8000，前期日均 5000', () => {
  const s = new Map([[1, { v: 6000 }], [3, { v: 8000 }]]);
  const p = periodStats(s, 1, 3);
  assert.equal(p.mean, 7000);
  assert.equal(p.valid, 2);
  assert.equal(p.days, 3);
  const c = compare(p.mean, 5000);
  assert.equal(c.diff, 2000);
  assert.equal(c.rel, 40);
});

test('前期為 0 或缺值、百分比指標顯示百分點', () => {
  assert.deepEqual([compare(5, 0).diff, compare(5, 0).rel], [5, null]);
  assert.deepEqual(compare(5, null), { diff: null, rel: null });
  const c = compare(20, 22, true);
  assert.equal(c.diff, -2);
  assert.equal(c.rel, null);
});

test('手機與手錶步數：自動選聯集最長、手選、重複只計一次', async () => {
  const w = rec('StepCount', 'Apple Watch', '2026-06-01 08:00:00 +0800', '2026-06-01 11:00:00 +0800', 4000);
  const r = await one([rec('StepCount', 'iPhone', '2026-06-01 08:00:00 +0800', '2026-06-01 10:00:00 +0800', 3000), w, w].join('\n'));
  const d = parseDay('2026-06-01');
  assert.equal(cumSeries(r.cum[STEP]).get(d).v, 4000);
  assert.equal(cumSeries(r.cum[STEP]).get(d).excluded, 1);
  assert.equal(cumSeries(r.cum[STEP], 'iPhone').get(d).v, 3000);
  assert.equal(r.quality.dup, 1);
  assert.equal(cumSeries(r.cum[STEP], 'iPhone').get(d + 1), undefined);
});

test('23:50 至 00:10 共 200 步，兩日各 100 並標記分攤', async () => {
  const r = await one(rec('StepCount', 'iPhone', '2026-06-01 23:50:00 +0800', '2026-06-02 00:10:00 +0800', 200));
  const s = cumSeries(r.cum[STEP]);
  for (const x of ['2026-06-01', '2026-06-02']) {
    assert.equal(s.get(parseDay(x)).v, 100);
    assert.equal(s.get(parseDay(x)).est, true);
  }
});

test('時區切換為 Asia/Taipei 時依 +08:00 分日', async () => {
  const body = rec('StepCount', 'iPhone', '2026-06-01 23:30:00 +0900', '2026-06-01 23:40:00 +0900', 50);
  assert.ok((await one(body)).cum[STEP][day('2026-06-01')]);
  assert.ok((await analyze(new Blob([buildZip([['a/export.xml', xmlDoc(body)]])]), { tz: 'taipei' })).cum[STEP][day('2026-06-01')]);
  const late = rec('StepCount', 'iPhone', '2026-06-02 00:30:00 +0900', '2026-06-02 00:40:00 +0900', 50);
  const r = await analyze(new Blob([buildZip([['a/export.xml', xmlDoc(late)]])]), { tz: 'taipei' });
  assert.ok(r.cum[STEP][day('2026-06-01')]); // 台北時間 23:30
});

test('睡眠：在床 9h、實睡 7.5h、深睡 1h', async () => {
  const W = 'Apple Watch';
  const r = await one([
    sleepRec(W, '2026-06-01 22:00:00 +0800', '2026-06-02 07:00:00 +0800', 'InBed'),
    sleepRec(W, '2026-06-01 23:00:00 +0800', '2026-06-02 07:00:00 +0800', 'AsleepUnspecified'),
    sleepRec(W, '2026-06-02 01:00:00 +0800', '2026-06-02 02:00:00 +0800', 'AsleepDeep'),
    sleepRec(W, '2026-06-02 03:00:00 +0800', '2026-06-02 03:30:00 +0800', 'Awake'),
  ].join('\n'));
  const n = sleepSeries(r.sleep).get(parseDay('2026-06-02'));
  assert.equal(n.inBed, 540);
  assert.equal(n.asleep, 450);
  assert.equal(n.deep, 60);
  assert.equal(n.unspec, 390);
  assert.equal(n.conflict, false);
});

test('睡眠分期重疊只計一次並標記衝突、跨中午切分', async () => {
  const W = 'W';
  const r = await one([
    sleepRec(W, '2026-06-02 01:00:00 +0800', '2026-06-02 02:00:00 +0800', 'AsleepDeep'),
    sleepRec(W, '2026-06-02 01:30:00 +0800', '2026-06-02 03:00:00 +0800', 'AsleepREM'),
    sleepRec(W, '2026-06-02 11:00:00 +0800', '2026-06-02 13:00:00 +0800', 'AsleepCore'),
  ].join('\n'));
  const s = sleepSeries(r.sleep);
  const a = s.get(parseDay('2026-06-02'));
  assert.equal(a.asleep, 180);
  assert.equal(a.deep + a.rem + a.unspec + a.core, 180);
  assert.equal(a.unspec, 30);
  assert.equal(a.conflict, true);
  assert.equal(s.get(parseDay('2026-06-03')).asleep, 60);
  assert.equal(r.quality.splitNight, 1);
});

test('只有手機步數：不產生睡眠或其他指標零值', async () => {
  const r = await one(rec('StepCount', 'iPhone', '2026-06-01 08:00:00 +0800', '2026-06-01 09:00:00 +0800', 10));
  assert.deepEqual(Object.keys(r.cum), [STEP]);
  assert.deepEqual(r.sleep, {});
});

test('Correlation 子紀錄不重計；未知類型與壞資料列入品質', async () => {
  const r = await one([
    ' <Correlation type="HKCorrelationTypeIdentifierBloodPressure" sourceName="X" startDate="2026-06-01 08:00:00 +0800" endDate="2026-06-01 08:00:00 +0800">',
    rec('StepCount', 'X', '2026-06-01 08:00:00 +0800', '2026-06-01 08:00:00 +0800', 5),
    ' </Correlation>',
    rec('FooBar', 'X', '2026-06-01 08:00:00 +0800', '2026-06-01 08:00:00 +0800', 5),
    rec('StepCount', 'X', '2026-06-01 09:00:00 +0800', '2026-06-01 08:00:00 +0800', 5),
    rec('StepCount', 'X', '2026-06-01 08:00:00 +0800', '2026-06-01 08:00:00 +0800', 'abc'),
    rec('StepCount', 'X', '2026-06-01 08:00:00 +0800', '2026-06-01 08:00:00 +0800', 5, 'furlong'),
    rec('StepCount', 'X', '2026-06-01 08:00:00 +0800', '2026-06-01 08:00:00 +0800', 0),
  ].join('\n'));
  const q = r.quality;
  assert.deepEqual([q.correlationChild, q.unknown, q.badTime, q.badValue, q.badUnit, q.ok], [1, 1, 1, 1, 1, 1]);
  assert.equal(r.cum[STEP][day('2026-06-01')].X.sum, 0); // 合法零值保留
});

test('外部／自訂實體不展開、來源含 HTML 保留為純文字', async () => {
  const r = await one(' <Record type="HKQuantityTypeIdentifierStepCount" sourceName="&lt;img src=x onerror=alert(1)&gt;&ext;&boom;&#x41;" unit="count" startDate="2026-06-01 08:00:00 +0800" endDate="2026-06-01 08:00:00 +0800" value="1"/>');
  assert.deepEqual(Object.keys(r.cum[STEP][day('2026-06-01')]), ['<img src=x onerror=alert(1)>&ext;&boom;A']);
});

test('掃描器在任意位置切塊結果一致', () => {
  const xml = xmlDoc(['<!-- c > \' -->', '<![CDATA[ <Record/> ]]>', rec('StepCount', 'a"b', '2026-06-01 08:00:00 +0800', '2026-06-01 08:00:00 +0800', 1, 'count', ' note=\'x>y\'')].join('\n'));
  const collect = (parts) => {
    const out = [];
    const sc = createScanner((n, b, s) => out.push(['o', n, JSON.stringify(parseAttrs(b)), s]), (n) => out.push(['c', n]));
    for (const p of parts) {
      sc.feed(p);
    }
    return JSON.stringify(out);
  };
  const whole = collect([xml]);
  assert.match(whole, /x>y/);
  assert.doesNotMatch(whole, /CDATA|"Record",.*"Record"/);
  for (let i = 1; i < xml.length; i++) {
    assert.equal(collect([xml.slice(0, i), xml.slice(i)]), whole, `split at ${i}`);
  }
});

test('拒絕：非 ZIP、缺主檔、多主檔、路徑穿越、XML 中斷、非 HealthData、CRC 不符', async () => {
  const bad = [
    new Blob(['hello, not a zip at all........']),
    new Blob([buildZip([['a/other.xml', '<x/>']])]),
    new Blob([buildZip([['a/export.xml', xmlDoc('')], ['b/export.xml', xmlDoc('')]])]),
    new Blob([buildZip([['../export.xml', xmlDoc('')]])]),
    new Blob([buildZip([['a/export.xml', xmlDoc('').replace('</HealthData>', '')]])]),
    new Blob([buildZip([['a/export.xml', '<?xml version="1.0"?><Other/>']])]),
  ];
  const z = buildZip([['a/export.xml', xmlDoc('')]]);
  z[z.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 16] ^= 0xff; // 竄改中央目錄 CRC
  bad.push(new Blob([z]));
  for (const b of bad) {
    await assert.rejects(analyze(b), UserError);
  }
});

test('期間工具：去年同期 2/29、7 日移動平均、週桶', () => {
  assert.equal(dayStr(lastYear(parseDay('2024-02-29'))), '2023-02-28');
  const s = new Map([1, 2, 3].map((d) => [d, { v: d }]));
  assert.equal(movingAvg7(s, 3), null);
  s.set(4, { v: 4 });
  assert.equal(movingAvg7(s, 4), 2.5);
  const b = buckets(new Map(), parseDay('2026-06-03'), parseDay('2026-06-14'), 'week');
  assert.deepEqual(b.map((x) => [dayStr(x.k), x.partial]), [['2026-06-01', true], ['2026-06-08', false]]);
});
