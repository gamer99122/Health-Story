// 執行：node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, scanDay, createScanner, parseAttrs, UserError, LIMITS } from '../js/core.js';
import { cumSeries, hourly, wakeMin, sleepSeries, measSeries, eventSeries, workoutStats, ringStats, weekdayStats, firstLast, periodStats, compare, lastYear, parseDay, dayStr, movingAvg7, buckets, median, quantile, typicalRange, personalBests, sleepClock, hrZones, defaultMaxHr, paceStr, workoutStreaks, weeklyPace, weeklyHr, thirds,splitMedians, rankHigh, histCounts, weeklyShare, weeklyMedian, ringHabits, monthlyMedians, monthlyFirstLast, daysIn, sleepWeekSplit, extremeDays, weekdayMedians, sleepWeekday, weekdayWorkouts, pickWeekday } from '../js/stats.js';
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

test('每小時步數：依重疊秒數分到各小時，重複只計一次，相加等於當日步數', async () => {
  const a = rec('StepCount', 'W', '2026-06-01 08:30:00 +0800', '2026-06-01 10:00:00 +0800', 300);
  const r = await one([a, a, rec('StepCount', 'W', '2026-06-01 18:00:00 +0800', '2026-06-01 18:00:00 +0800', 50),
    rec('StepCount', 'W', '2026-06-01 23:50:00 +0800', '2026-06-02 00:10:00 +0800', 200)].join('\n'));
  const s = cumSeries(r.cum[STEP]), d = parseDay('2026-06-01'), x = s.get(d);
  assert.deepEqual([x.hours[8], x.hours[9], x.hours[10], x.hours[18], x.hours[23]].map(Math.round), [100, 200, 0, 50, 100]);
  assert.equal(Math.round(x.hours.reduce((p, v) => p + v, 0)), x.v);
  assert.equal(Math.round(s.get(d + 1).hours[0]), 100);
  const h = hourly(s, d, d + 1); // 兩天平均
  assert.equal(h.n, 2);
  assert.equal(Math.round(h.hours[9]), 100);
  assert.deepEqual(h.grid, Array(7).fill(null)); // 每個星期幾都不到 3 天
  assert.equal(Math.round(hourly(s, d, d, 1).grid[0][9]), 200); // 2026-06-01 是週一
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

test('睡眠入睡／醒來時刻：一般夜晚算對，少數中斷夜不影響中位數', async () => {
  const W = 'W', c = (m) => `${String(Math.floor(((m + 720) % 1440) / 60)).padStart(2, '0')}:${String(Math.round(m + 720) % 60).padStart(2, '0')}`;
  const night = (d1, d2, a, b) => sleepRec(W, `2026-06-${d1} ${a}:00 +0800`, `2026-06-${d2} ${b}:00 +0800`, 'AsleepCore');
  const r = await one([
    night('01', '02', '23:00', '07:30'),
    night('02', '03', '23:00', '07:30'),
    night('03', '04', '23:00', '03:00'), // 手錶半夜沒電
    night('04', '05', '23:00', '07:30'),
    night('05', '06', '23:00', '07:30'),
  ].join('\n'));
  const s = sleepSeries(r.sleep), d = (x) => parseDay(`2026-06-${x}`);
  const one1 = sleepClock(s, d('02'), d('02'));
  assert.equal(c(one1.bed), '23:00');
  assert.equal(c(one1.wake), '07:30');
  const all = sleepClock(s, d('02'), d('06'));
  assert.equal(all.n, 5);
  assert.equal(c(all.wake), '07:30');
  assert.equal(c(all.wakeRange[0]), '07:30'); // 中斷夜落在最低的 1/4 以外
  assert.equal(all.asleep, 510);
  assert.equal(sleepClock(s, d('02'), d('06'), (x) => x === d('04')).n, 1);
  // 睡到中午 12:00 是最晚起床，不是最早
  const noon = sleepSeries((await one([night('10', '11', '23:00', '12:00'), night('11', '12', '23:00', '07:00'), night('12', '13', '23:00', '08:00')].join('\n'))).sleep);
  assert.equal(c(sleepClock(noon, d('11'), d('13')).wake), '08:00');
  assert.equal(median([1, 3, 2, 10]), 2.5);
  assert.equal(median([]), null);
  assert.equal(quantile([0, 10, 20, 30, 40], 0.25), 10);
});

test('睡過中午仍算同一晚；起床超過 30 分鐘後的午睡不併入；單日明細用同一範圍', async () => {
  const W = 'W', S = (a, b, v = 'AsleepCore') => sleepRec(W, `2026-06-${a}:00 +0800`, `2026-06-${b}:00 +0800`, v);
  const zip = new Blob([buildZip([['a/export.xml', xmlDoc([
    S('01 23:00', '02 13:10', 'InBed'), S('02 01:00', '02 12:20'), S('02 12:20', '02 12:30', 'Awake'), S('02 12:30', '02 13:00', 'AsleepREM'),
    S('02 15:00', '02 15:30'), S('03 00:00', '03 11:20'), // 隔晚：下午小睡與正常夜晚
    S('03 12:00', '03 12:40'), // 11:20 起床，40 分鐘後的午睡
    S('04 00:00', '04 07:00'),
  ].join('\n'))]])]);
  const r = await analyze(zip), s = sleepSeries(r.sleep), d = (x) => parseDay(`2026-06-${x}`), a = s.get(d('02')), b = s.get(d('03')), c = s.get(d('04'));
  assert.deepEqual([a.asleep, a.rem, a.awake, a.inBed, a.other], [710, 30, 10, 850, 0]);
  assert.equal(wakeMin(a), 1500); // 13:00
  assert.deepEqual([b.asleep, b.other, b.inBed, wakeMin(b)], [680, 30, 0, 1400]);
  assert.deepEqual([c.asleep, c.other], [420, 40]);
  const scan = async (x, n) => (await scanDay(zip, { type: 'HKCategoryTypeIdentifierSleepAnalysis', day: n, pick: 'W', since: x.since, until: x.until })).rows.length;
  assert.equal(await scan(a, d('02')), 4);
  assert.equal(await scan(c, d('04')), 2);
});

test('睡眠分期重疊只計一次並標記衝突、跨中午的午睡另列', async () => {
  const W = 'W';
  const r = await one([
    sleepRec(W, '2026-06-02 01:00:00 +0800', '2026-06-02 02:00:00 +0800', 'AsleepDeep'),
    sleepRec(W, '2026-06-02 01:30:00 +0800', '2026-06-02 03:00:00 +0800', 'AsleepREM'),
    sleepRec(W, '2026-06-02 11:00:00 +0800', '2026-06-02 13:00:00 +0800', 'AsleepCore'),
  ].join('\n'));
  const s = sleepSeries(r.sleep);
  const a = s.get(parseDay('2026-06-02'));
  assert.equal(a.asleep, 120); // 01:00–03:00 是最長的一段；11:00–13:00 另列
  assert.equal(a.other, 120);
  assert.equal(a.deep + a.rem + a.unspec + a.core, 120);
  assert.equal(a.unspec, 30);
  assert.equal(a.conflict, true);
  assert.equal(s.get(parseDay('2026-06-03')), undefined); // 12:00–13:00 已併回前一天
});

test('睡眠只算最長的一段：午睡不當成入睡，夜裡醒來再睡仍算同一段', async () => {
  const W = 'W', S = (a, b, v = 'AsleepCore') => sleepRec(W, `2026-06-${a}:00 +0800`, `2026-06-${b}:00 +0800`, v);
  const r = await one([
    S('01 12:40', '01 13:15'), S('01 13:15', '01 13:20', 'Awake'), // 午睡
    S('01 23:30', '02 07:00', 'InBed'), S('02 00:00', '02 03:00'), S('02 03:00', '02 04:30', 'Awake'), S('02 04:30', '02 07:00', 'AsleepDeep'),
    S('02 13:00', '02 13:30'), // 晚上沒戴錶
    S('03 13:00', '03 17:00'), // 白天睡 4 小時（例如輪班）仍算一晚
    S('04 20:00', '04 21:00'), S('05 01:00', '05 07:00'), // 傍晚睡著，隔 4 小時才再睡
  ].join('\n'));
  const s = sleepSeries(r.sleep), d = (x) => parseDay(`2026-06-${x}`), a = s.get(d('02'));
  assert.deepEqual([a.asleep, a.deep, a.awake, a.inBed, a.other], [330, 150, 90, 450, 35]);
  assert.deepEqual([sleepClock(s, d('02'), d('02')).bed, sleepClock(s, d('02'), d('02')).wake], [720, 1140]); // 00:00、07:00
  assert.equal(s.has(d('03')), false);
  assert.equal(s.get(d('04')).asleep, 240);
  assert.deepEqual([s.get(d('05')).asleep, s.get(d('05')).other], [360, 60]);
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
  // 中央目錄的檔名長度超出目錄範圍：要回報壞檔（UserError），不能是 DataView 的 RangeError（會被誤報成記憶體不足）
  const cut = buildZip([['a/export.xml', xmlDoc('')]]);
  cut.writeUInt16LE(60000, cut.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 28);
  bad.push(new Blob([cut]));
  for (const b of bad) {
    await assert.rejects(analyze(b), UserError);
  }
});

test('超限與不信任檔頭：宣告大小造假、加密、項目數、ZIP 大小', async () => {
  const fresh = () => buildZip([['a/export.xml', xmlDoc(rec('StepCount', 'X', '2026-06-01 08:00:00 +0800', '2026-06-01 08:00:00 +0800', 1))]]);
  const cd = (z) => z.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  const eocd = (z) => z.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  // 中央目錄宣告的解壓大小比實際小：實際解壓量超過宣告即停止
  const lie = fresh();
  lie.writeUInt32LE(lie.readUInt32LE(cd(lie) + 24) - 10, cd(lie) + 24);
  await assert.rejects(analyze(new Blob([lie])), /實際解壓量超過/);
  // 加密旗標
  const enc = fresh();
  enc[cd(enc) + 8] |= 1;
  await assert.rejects(analyze(new Blob([enc])), /加密/);
  // 項目數超過 20,000
  const many = fresh();
  many.writeUInt16LE(20001, eocd(many) + 10);
  await assert.rejects(analyze(new Blob([many])), /項目超過/);
  // ZIP 大小上限（暫時調低上限以免產生 500 MiB 檔）
  const saved = LIMITS.zip;
  LIMITS.zip = 100;
  try {
    await assert.rejects(analyze(new Blob([fresh()])), /大小超過/);
  } finally {
    LIMITS.zip = saved;
  }
  // 主檔解壓上限（同樣暫時調低）
  const savedXml = LIMITS.xml;
  LIMITS.xml = 100;
  try {
    await assert.rejects(analyze(new Blob([fresh()])), /GiB 上限/);
  } finally {
    LIMITS.xml = savedXml;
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

// ---------- 第二階段 ----------
const Q = 'HKQuantityTypeIdentifier';
const t = (d, hm) => `${d} ${hm}:00 +0800`;

test('體脂率 22% 到 20%：以小數輸出換成百分數，差 2 個百分點', async () => {
  const r = await one([
    rec('BodyFatPercentage', 'Scale', t('2026-05-10', '08:00'), t('2026-05-10', '08:00'), 0.22, '%'),
    rec('BodyFatPercentage', 'Scale', t('2026-06-10', '08:00'), t('2026-06-10', '08:00'), 0.2, '%'),
  ].join('\n'));
  const s = measSeries(r.meas[Q + 'BodyFatPercentage']);
  const a = s.get(parseDay('2026-05-10')).v, b = s.get(parseDay('2026-06-10')).v;
  assert.ok(Math.abs(a - 22) < 1e-9 && Math.abs(b - 20) < 1e-9);
  const c = compare(b, a, true);
  assert.ok(Math.abs(c.diff + 2) < 1e-9);
  assert.equal(c.rel, null);
  const fl = firstLast(s, parseDay('2026-05-01'), parseDay('2026-06-30'));
  assert.deepEqual([fl.first.v.toFixed(0), fl.last.v.toFixed(0), fl.n], ['22', '20', 2]);
});

test('跑步 2 km/10 分 與 1 km/8 分：配速 6 分/km，距離不加入日常距離', async () => {
  const r = await one([
    ` <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="10" durationUnit="min" sourceName="W" startDate="${t('2026-06-01', '07:00')}" endDate="${t('2026-06-01', '07:10')}">`,
    '  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" sum="2" unit="km"/>',
    '  <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" sum="120" unit="kcal"/>',
    ' </Workout>',
    ` <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="480" durationUnit="s" totalDistance="1000" totalDistanceUnit="m" sourceName="W" startDate="${t('2026-06-02', '07:00')}" endDate="${t('2026-06-02', '07:08')}"/>`,
    ` <Workout workoutActivityType="HKWorkoutActivityTypeYoga" duration="30" durationUnit="min" sourceName="W" startDate="${t('2026-06-02', '20:00')}" endDate="${t('2026-06-02', '20:30')}"/>`,
  ].join('\n'));
  assert.equal(r.workouts.length, 3);
  const runs = r.workouts.filter((w) => w.type === 'Running');
  const s = workoutStats(runs);
  assert.equal(s.pace, 6);
  assert.equal(s.km, 3);
  assert.equal(runs[0].kcal, 120);
  assert.equal(r.cum[Q + 'DistanceWalkingRunning'], undefined);
  assert.equal(workoutStats(r.workouts).pace, 6); // 無距離的瑜伽不影響配速
});

test('一般量測：同日先平均再等權、重複只計一次、lb 換 kg、華氏換攝氏', async () => {
  const hr = (d, hm, v) => rec('HeartRate', 'W', t(d, hm), t(d, hm), v, 'count/min');
  const r = await one([
    hr('2026-06-01', '08:00', 60), hr('2026-06-01', '09:00', 80), hr('2026-06-01', '09:00', 80),
    hr('2026-06-02', '08:00', 100),
    rec('BodyMass', 'S', t('2026-06-01', '07:00'), t('2026-06-01', '07:00'), 100, 'lb'),
    rec('AppleSleepingWristTemperature', 'W', t('2026-06-01', '03:00'), t('2026-06-01', '06:00'), 98.6, 'degF'),
  ].join('\n'));
  const s = measSeries(r.meas[Q + 'HeartRate']);
  const d1 = s.get(parseDay('2026-06-01'));
  assert.deepEqual([d1.v, d1.n, d1.min, d1.max], [70, 2, 60, 80]);
  assert.equal(periodStats(s, parseDay('2026-06-01'), parseDay('2026-06-02')).mean, 85);
  assert.equal(r.quality.dup, 1);
  assert.ok(Math.abs(measSeries(r.meas[Q + 'BodyMass']).get(parseDay('2026-06-01')).v - 45.359237) < 1e-9);
  assert.ok(Math.abs(measSeries(r.meas[Q + 'AppleSleepingWristTemperature']).get(parseDay('2026-06-01')).v - 37) < 1e-9);
});

test('事件、正念分鐘、音量取最高值', async () => {
  const r = await one([
    ` <Record type="HKCategoryTypeIdentifierHighHeartRateEvent" sourceName="W" startDate="${t('2026-06-01', '10:00')}" endDate="${t('2026-06-01', '10:10')}" value="HKCategoryValueNotApplicable"/>`,
    ` <Record type="HKCategoryTypeIdentifierMindfulSession" sourceName="W" startDate="${t('2026-06-01', '21:00')}" endDate="${t('2026-06-01', '21:05')}" value="HKCategoryValueNotApplicable"/>`,
    rec('HeadphoneAudioExposure', 'W', t('2026-06-01', '10:00'), t('2026-06-01', '10:30'), 70, 'dBASPL'),
    rec('HeadphoneAudioExposure', 'W', t('2026-06-01', '11:00'), t('2026-06-01', '11:30'), 85, 'dBASPL'),
  ].join('\n'));
  assert.equal(eventSeries(r.events['HKCategoryTypeIdentifierHighHeartRateEvent']).get(parseDay('2026-06-01')).v, 1);
  assert.equal(cumSeries(r.cum['HKCategoryTypeIdentifierMindfulSession']).get(parseDay('2026-06-01')).v, 5);
  assert.equal(measSeries(r.meas[Q + 'HeadphoneAudioExposure'], true).get(parseDay('2026-06-01')).v, 85);
});

test('活動圓圈：分母限實績與正目標完整的日子', async () => {
  const a = (d, m, mg, e, eg, s, sg) => ` <ActivitySummary dateComponents="${d}" activeEnergyBurned="${m}" activeEnergyBurnedGoal="${mg}" activeEnergyBurnedUnit="kcal" appleExerciseTime="${e}" appleExerciseTimeGoal="${eg}" appleStandHours="${s}" appleStandHoursGoal="${sg}"/>`;
  const r = await one([a('2026-06-01', 500, 400, 40, 30, 12, 12), a('2026-06-02', 300, 400, 40, 30, 12, 12), a('2026-06-03', 300, 0, 10, 30, 13, 12)].join('\n'));
  const s = ringStats(r.rings, parseDay('2026-06-01'), parseDay('2026-06-03'));
  assert.deepEqual([s.move, s.exercise, s.stand, s.all], [[1, 2], [2, 3], [3, 3], [1, 2]]);
});

test('個人紀錄：最長、最遠、最快配速，次數太少不列，短距離與異常配速不計', () => {
  const w = (type, day, dur, km) => ({ type, day, dur, km });
  const list = [
    w('Running', 1, 30, 5), w('Running', 2, 60, 9), w('Running', 3, 20, 5), // 配速 6:00、6:40、4:00
    w('Running', 4, 3, 0.5), // 太短：不計配速，但計最長、最遠的比較
    w('Running', 5, 5, 3), // 1:40／km 超出合理範圍：不計配速
    w('Yoga', 6, 50, null), w('Yoga', 7, 70, null), w('Yoga', 8, 40, null),
    w('Cycling', 9, 100, 40), w('Cycling', 10, 90, 30), // 只有 2 次：不列
  ];
  const r = personalBests(list, ['Running', 'Walking']);
  assert.deepEqual(r.map((x) => x.type), ['Running', 'Yoga']);
  const run = r[0];
  assert.deepEqual(run.longest, { dur: 60, day: 2 });
  assert.deepEqual(run.farthest, { km: 9, day: 2 });
  assert.equal(run.fastest.pace, 240); // 20 分鐘 5 公里
  assert.equal(run.fastest.day, 3);
  const yoga = r[1];
  assert.deepEqual(yoga.longest, { dur: 70, day: 7 });
  assert.equal(yoga.farthest, null); // 沒有距離
  assert.equal(yoga.fastest, null); // 非配速類型
});

test('平常的範圍：中間一半，缺值略過，點太少不給', () => {
  assert.deepEqual(typicalRange([1, 2, 3, 4, 5, 6, 7, 8, 9]), [3, 7]);
  assert.deepEqual(typicalRange([null, 1, 2, 3, 4, 5, 6, 7, 8, 9, null]), [3, 7]); // 缺值不算
  assert.equal(typicalRange([1, 2, 3, 4, 5, 6, 7]), null); // 少於 8 個
  assert.equal(typicalRange([]), null);
  assert.deepEqual(typicalRange([1, 2, 3], 3), [1.5, 2.5]); // 可調門檻
});

test('星期分布：平日與週末', () => {
  const s = new Map([[parseDay('2026-06-01'), { v: 10 }], [parseDay('2026-06-06'), { v: 30 }]]); // 週一、週六
  const w = weekdayStats(s, parseDay('2026-06-01'), parseDay('2026-06-07'));
  assert.deepEqual([w.days[0], w.days[5], w.weekday, w.weekend], [10, 30, 10, 30]);
  // 同一個星期幾有多天：平均與中位數分開，平日／週末以全部有效日等權平均
  const m = new Map([['2026-06-01', 10], ['2026-06-08', 10], ['2026-06-15', 40], ['2026-06-02', 20]].map(([d, v]) => [parseDay(d), { v }]));
  const x = weekdayStats(m, parseDay('2026-06-01'), parseDay('2026-06-21'));
  assert.deepEqual([x.days[0], x.meds[0], x.counts[0], x.meds[1], x.meds[2]], [20, 10, 3, 20, null]);
  assert.equal(x.weekday, 80 / 4);
  assert.equal(x.weekend, null);
});

test('單日重掃：列出分攤、重複與非採用來源', async () => {
  const w = rec('StepCount', 'Watch', t('2026-06-01', '08:00'), t('2026-06-01', '11:00'), 4000);
  const zip = new Blob([buildZip([['a/export.xml', xmlDoc([
    rec('StepCount', 'Phone', t('2026-06-01', '08:00'), t('2026-06-01', '10:00'), 3000), w, w,
    rec('StepCount', 'Phone', t('2026-06-01', '23:50'), t('2026-06-02', '00:10'), 200),
    rec('StepCount', 'Phone', t('2026-06-03', '08:00'), t('2026-06-03', '09:00'), 1),
  ].join('\n'))]])]);
  const { rows } = await scanDay(zip, { type: Q + 'StepCount', day: parseDay('2026-06-01'), pick: 'Watch' });
  assert.deepEqual(rows.map((r) => [r.src, r.status, Math.round(r.part)]), [
    ['Phone', '非採用來源', 3000], ['Watch', '納入', 4000], ['Watch', '重複', 4000], ['Phone', '非採用來源', 100],
  ]);
  const n = await scanDay(zip, { type: Q + 'StepCount', day: parseDay('2026-06-02') });
  assert.equal(n.rows.length, 1);
});

test('運動心率：只取時間窗內與同來源樣本，算平均、最高與區間秒數；年齡只留不含生日', async () => {
  const hr = (src, hm, v) => rec('HeartRate', src, t('2026-06-01', hm), t('2026-06-01', hm), v, 'count/min');
  const body = [
    ` <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="4" durationUnit="min" sourceName="W" startDate="${t('2026-06-01', '07:00')}" endDate="${t('2026-06-01', '07:04')}"/>`,
    hr('W', '06:59', 200), // 窗外
    hr('W', '07:00', 100), hr('W', '07:01', 130), hr('W', '07:02', 150), hr('W', '07:03', 170),
    hr('P', '07:02', 60), // 窗內但不同來源，有同來源樣本時不採用
    hr('W', '07:05', 200), // 窗外
  ].join('\n');
  const r = await run([['apple_health_export/export.xml', xmlDoc(body).replace('HKBiologicalSexNotSet"', 'HKBiologicalSexNotSet" HKCharacteristicTypeIdentifierDateOfBirth="1986-06-30"')]]);
  assert.equal(r.age, 39);
  const h = r.workouts[0].hr;
  assert.equal(h.n, 4);
  assert.deepEqual([h.min, h.max], [100, 170]);
  assert.equal(h.avg, 137.5); // (100 + 130 + 150 + 170 × 1) 以 60 秒為權重，最後一筆到運動結束 60 秒
  assert.deepEqual(h.hist, [100, 60, 130, 60, 150, 60, 170, 60]);
  assert.deepEqual(hrZones(h.hist, 200), [0, 60, 60, 60, 60, 0]); // 100→50%、130→65%、150→75%、170→85%
  assert.equal(defaultMaxHr(39, r.workouts).v, 181);
  assert.equal(defaultMaxHr(null, r.workouts).v, 170);
  assert.ok(!JSON.stringify(r).includes('1986'));
});

test('運動沒有心率樣本時用 WorkoutStatistics，兩者都沒有則為 null', async () => {
  const r = await one([
    ` <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="10" durationUnit="min" sourceName="W" startDate="${t('2026-06-01', '07:00')}" endDate="${t('2026-06-01', '07:10')}">`,
    '  <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" average="140" minimum="100" maximum="170" unit="count/min"/>',
    ' </Workout>',
    ` <Workout workoutActivityType="HKWorkoutActivityTypeYoga" duration="30" durationUnit="min" sourceName="W" startDate="${t('2026-06-02', '20:00')}" endDate="${t('2026-06-02', '20:30')}"/>`,
  ].join('\n'));
  assert.deepEqual(r.workouts[0].hr, { avg: 140, min: 100, max: 170, n: 0, hist: null, curve: null });
  assert.equal(r.workouts[1].hr, null);
});

test('運動規律與每週配速', () => {
  assert.equal(paceStr(330), '5:30');
  assert.equal(paceStr(359.7), '6:00');
  // 第 1、2、3 天連續，第 7 天單獨；期間 1–10 天
  const r = workoutStreaks([1, 2, 3, 3, 7], 1, 10);
  assert.deepEqual(r, { active: 4, days: 10, longestRun: 3, runEnd: 3, longestGap: 3 });
  assert.equal(workoutStreaks([], 1, 5).longestGap, 5);
  const w = (day, dur, km) => ({ day, dur, km });
  // 同一週兩次：總 50 分鐘 ÷ 10 公里 = 300 秒／km；不足 1 公里與異常慢的不計
  const p = weeklyPace([w(100, 20, 4), w(101, 30, 6), w(102, 5, 0.5), w(103, 60, 1)]);
  assert.equal(p.length, 1);
  assert.equal(p[0].v, 300);
  assert.equal(p[0].n, 2);
});

test('高低分組、運動日分組中位數與名次', () => {
  const line = Array.from({ length: 15 }, (_, i) => [i, 2 * i]);
  assert.deepEqual(thirds(line), [{ lo: 0, hi: 4, n: 5, med: 4 }, { lo: 5, hi: 9, n: 5, med: 14 }, { lo: 10, hi: 14, n: 5, med: 24 }]);
  assert.equal(thirds(line.slice(0, 14)), null); // 有一組不到 5 天
  assert.equal(thirds([]), null);
  assert.equal(thirds(line.map(([, y]) => [3, y])), null); // 第一項完全沒變化
  assert.deepEqual(thirds(line.map(([x, y]) => [x < 6 ? 1 : 2, y])).map((g) => [g.lo, g.hi, g.n]), [[1, 1, 6], [2, 2, 9]]); // 相同的值不拆開
  const ser = new Map([[1, { v: 10 }], [2, { v: 20 }], [3, { v: 30 }], [4, { v: 50 }]]);
  // 集合＝第 1、3 天，取隔天的值：第 1 天→20、第 3 天→50 歸 a；第 2 天→30 歸 b
  const g = splitMedians(ser, 1, 3, (d) => d === 1 || d === 3, 1);
  assert.deepEqual(g, { a: { n: 2, med: 35 }, b: { n: 1, med: 30 } });
  assert.equal(rankHigh([5, 9, 9, 1], 9), 1);
  assert.equal(rankHigh([5, 9, 9, 1], 5), 3);
});

test('睡眠直方圖、每週階段占比與低頻量測月變化', () => {
  assert.deepEqual(histCounts([1, 5, 5, 9, 12], [5, 10]), [1, 3, 1]); // <5、5–10、≥10；邊界值歸右格
  // 第 4 天是星期一：第 4–6 夜同一週 3 晚；第 11、12 夜只有 2 晚，不列
  const n = (asleep, deep) => ({ asleep, deep });
  const ser = new Map([[4, n(100, 20)], [5, n(100, 10)], [6, n(200, 60)], [11, n(100, 50)], [12, n(100, 50)]]);
  const w = weeklyShare(ser, 4, 12, 'deep');
  assert.equal(w.length, 1);
  assert.equal(w[0].d, 4);
  assert.equal(w[0].v, 22.5); // (20 + 10 + 60) ÷ 400
  // 每週中位數：同一週 3 晚取中間值（單一異常夜不影響），2 晚的週不列
  const t = new Map([[4, { x: 10 }], [5, { x: 12 }], [6, { x: 900 }], [11, { x: 1 }], [12, { x: 2 }]]);
  assert.deepEqual(weeklyMedian(t, 4, 12, (o) => o.x), [{ d: 4, v: 12, n: 3 }]);
  // 低頻量測：同月取第一個量測日的第一筆與最後量測日的最後一筆
  const d1 = parseDay('2026-01-05'), d2 = parseDay('2026-01-20'), d3 = parseDay('2026-02-03');
  const body = new Map([[d1, { v: 70.5, first: { v: 71 }, last: { v: 70 } }], [d2, { v: 69, first: { v: 69 }, last: { v: 69 } }], [d3, { v: 68, n: 1 }]]);
  assert.deepEqual(monthlyFirstLast(body, d1, d3), [{ ym: '2026-01', first: 71, last: 69, days: 2 }, { ym: '2026-02', first: 68, last: 68, days: 1 }]);
  assert.deepEqual(extremeDays(body, d1, d3), { min: { d: d3, v: 68 }, max: { d: d1, v: 70.5 } });
  assert.deepEqual(extremeDays(new Map(), 0, 5), { min: null, max: null });
});

test('三圈達標習慣', () => {
  const ok = { move: 500, moveGoal: 400, exercise: 30, exerciseGoal: 30, stand: 12, standGoal: 12 };
  // 第 4 天是星期一：4、5、6 全達；7 運動與站立沒達成；8 全達；9 沒資料；10 全達；11 缺站立目標（不完整）
  const rings = {
    4: ok, 5: ok, 6: ok, 7: { ...ok, exercise: 10, stand: 8 }, 8: ok, 10: ok, 11: { ...ok, standGoal: 0 },
  };
  const h = ringHabits(rings, 4, 11);
  assert.deepEqual(h.longest, { n: 3, end: 6 });
  assert.deepEqual(h.cur, { n: 1, end: 10 }); // 最後完整日是第 10 天；第 11 天不完整不計
  assert.deepEqual(h.wd[3], [0, 1]); // 第 7 天是星期四，未全達
  assert.deepEqual(h.wd[0], [1, 1]);
  assert.deepEqual(h.miss, { move: 0, exercise: 1, stand: 1, days: 1 });
  // 沒有活動熱量目標時改用活動時間
  assert.equal(ringHabits({ 4: { moveTime: 40, moveTimeGoal: 30, exercise: 30, exerciseGoal: 30, stand: 12, standGoal: 12 } }, 4, 4).longest.n, 1);
});

test('期間內有紀錄的日子與平日週末睡眠分組', () => {
  assert.deepEqual(daysIn(new Map([[5, 'b'], [3, 'a'], [9, 'z']]), 3, 6), [[3, 'a'], [5, 'b']]); // 範圍外不取，依日期排序
  // 第 4 天是星期一；第 4～17 天裡，週六日（醒來日）是 9、10、16、17 共 4 晚，其餘 10 晚為平日
  const ser = new Map(Array.from({ length: 14 }, (_, i) => [4 + i, { start: 0, end: 3600, off: 0, asleep: 400 }]));
  const sp = sleepWeekSplit(ser, 4, 17);
  assert.equal(sp.weekday.n, 10);
  assert.equal(sp.weekend.n, 4);
  // 只取第 4～10 天：週末只有 2 晚，兩邊都要至少 3 晚才給，所以回傳 null
  assert.equal(sleepWeekSplit(ser, 4, 10), null);
});

test('星期幾睡眠：中位數抗中斷夜，沒有分期的夜晚不算進深睡', () => {
  const d0 = parseDay('2026-01-07'); // 星期三
  const night = (asleep, deep) => ({ asleep, deep, core: deep ? asleep - deep : 0, rem: 0 });
  // 四個週三：一晚中斷只有 60 分、一晚沒有分期；週四只有 2 晚
  const ser = new Map([[0, night(480, 60)], [7, night(470, 50)], [14, night(60, 0)], [21, night(480.4, 70)], [1, night(400, 40)], [8, night(400, 40)]].map(([i, x]) => [d0 + i, x]));
  const a = sleepWeekday(ser, d0, d0 + 27, 'asleep'), b = sleepWeekday(ser, d0, d0 + 27, 'deep');
  assert.deepEqual([a.meds[2], a.counts[2]], [475, 4]);
  assert.deepEqual([b.meds[2], b.counts[2]], [60, 3]);
  assert.deepEqual([a.meds[3], a.counts[3]], [null, 2]); // 少於 3 晚不給值
});

test('星期幾總覽：中位數、運動平均與標示的星期幾', () => {
  const d0 = parseDay('2026-01-05'); // 星期一
  // 第 1～14 天：每個星期幾各 2 天；再加第 15～16 天（週一、週二）讓這兩天各有 3 天
  const ser = new Map(Array.from({ length: 16 }, (_, i) => [d0 + i, { v: i % 7 === 0 ? 100 : 10 }]));
  const m = weekdayMedians(ser, d0, d0 + 15);
  assert.deepEqual(m.counts, [3, 3, 2, 2, 2, 2, 2]);
  assert.equal(m.meds[0], 100); // 週一有 3 天
  assert.equal(m.meds[2], null); // 週三只有 2 天，少於 3 天不給
  // 運動：期間 4 週（28 天），每個星期幾各 4 天；週六 3 次共 150 分，週日 1 次 30 分
  const ws = [{ day: d0 + 5, dur: 60 }, { day: d0 + 12, dur: 60 }, { day: d0 + 19, dur: 30 }, { day: d0 + 6, dur: 30 }, { day: d0 - 3, dur: 999 }];
  const w = weekdayWorkouts(ws, d0, d0 + 27);
  assert.deepEqual(w.days, [4, 4, 4, 4, 4, 4, 4]);
  assert.equal(w.count[5], 3);
  assert.equal(w.perDayCount[5], 0.75); // 3 次 ÷ 4 個週六
  assert.equal(w.perDayMin[5], 37.5); // 150 分 ÷ 4
  assert.equal(w.perDayCount[0], 0); // 沒運動的星期幾算 0，不是 null；範圍外的紀錄不算
  assert.equal(weekdayWorkouts(ws, d0, d0 + 13).perDayCount[0], null); // 14 天：每個星期幾只出現 2 次，少於 3 不給值
  assert.equal(weekdayWorkouts(ws, d0, d0 + 13).perDayMin[5], null);
  // 標示：取最大／最小；少於 2 個有值或並列都不標
  assert.equal(pickWeekday([3, 9, null, 5, 1, 2, 4], 'max'), 1);
  assert.equal(pickWeekday([3, 9, null, 5, 1, 2, 4], 'min'), 4);
  assert.equal(pickWeekday([5, 5, 1], 'max'), -1);
  assert.equal(pickWeekday([null, 7, null], 'max'), -1);
  assert.equal(pickWeekday([5, 5, 1], 'min'), 2); // 並列的是最大值，最小值只有一個
});

test('每月日值中位數', () => {
  const d0 = parseDay('2026-01-01');
  // 1 月 5 天（50、52、54、56、100）、2 月只有 2 天（不列）
  const ser = new Map([50, 52, 54, 56, 100].map((v, i) => [d0 + i, { v }]));
  ser.set(parseDay('2026-02-01'), { v: 60 });
  ser.set(parseDay('2026-02-02'), { v: 61 });
  assert.deepEqual(monthlyMedians(ser, d0, parseDay('2026-02-28')), [{ ym: '2026-01', days: 5, med: 54, q1: 52, q3: 56, min: 50, max: 100 }]);
});

test('每週平均心率', () => {
  const w = (day, dur, avg) => ({ day, dur, hr: avg == null ? null : { avg } });
  // 同週：20 分 × 150、30 分 × 130 → (3000 + 3900) ÷ 50 = 138；沒有心率的不計
  const h = weeklyHr([w(100, 20, 150), w(101, 30, 130), w(102, 10, null)]);
  assert.equal(h.length, 1);
  assert.equal(h[0].v, 138);
  assert.equal(h[0].n, 2);
});
