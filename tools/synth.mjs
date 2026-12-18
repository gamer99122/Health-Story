// 合成測試資料：小檔 ZIP 建構工具（供測試）與大檔產生器（CLI）。全部為虛構資料。
// 用法：node tools/synth.mjs <輸出.zip> [目標MB，預設 1200]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const DTD = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE HealthData [
<!-- Synthetic DTD: it's here to test skipping; contains > and ] in comment -->
<!ELEMENT HealthData (ExportDate,Me,(Record|Correlation|Workout|ActivitySummary)*)>
<!ATTLIST HealthData locale CDATA #REQUIRED>
<!ENTITY ext SYSTEM "http://example.invalid/evil">
<!ENTITY boom "&boom;&boom;">
]>
<HealthData locale="ja_JP">
`;
export const xmlDoc = (body, exportDate = '2026-06-29 09:00:00 +0800') =>
  `${DTD} <ExportDate value="${exportDate}"/>\n <Me HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexNotSet"/>\n${body}\n</HealthData>\n`;

export const rec = (type, src, start, end, value, unit = 'count', extra = '') =>
  ` <Record type="HKQuantityTypeIdentifier${type}" sourceName="${src}" sourceVersion="1" device="&lt;&lt;HKDevice: 0x0&gt;, name:${src}&gt;" unit="${unit}" creationDate="${end}" startDate="${start}" endDate="${end}" value="${value}"${extra}/>`;
export const sleepRec = (src, start, end, stage) =>
  ` <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="${src}" sourceVersion="1" creationDate="${end}" startDate="${start}" endDate="${end}" value="HKCategoryValueSleepAnalysis${stage}"/>`;

function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}
function localHeader(name, flags, crc, cs, us) {
  return Buffer.concat([u32(0x04034b50), u16(20), u16(flags | 0x800), u16(8), u16(0), u16(0), u32(crc), u32(cs), u32(us), u16(name.length), u16(0), name]);
}
function centralDir(list, start) {
  const parts = list.map((f) =>
    Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(f.flags | 0x800), u16(8), u16(0), u16(0), u32(f.crc), u32(f.cs), u32(f.us), u16(f.name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(f.lo), f.name]),
  );
  const cd = Buffer.concat(parts);
  return Buffer.concat([cd, u32(0x06054b50), u16(0), u16(0), u16(list.length), u16(list.length), u32(cd.length), u32(start), u16(0)]);
}

// 小檔：files = [[名稱, 字串或 Buffer], ...]
export function buildZip(files) {
  const out = [], list = [];
  let off = 0;
  for (const [n, d] of files) {
    const name = Buffer.from(n), data = Buffer.from(d), comp = zlib.deflateRawSync(data);
    const f = { name, flags: 0, crc: zlib.crc32(data), cs: comp.length, us: data.length, lo: off };
    const h = localHeader(name, 0, f.crc, f.cs, f.us);
    out.push(h, comp);
    off += h.length + comp.length;
    list.push(f);
  }
  out.push(centralDir(list, off));
  return Buffer.concat(out);
}

// ---------- 大檔產生器 ----------
function pad(n) {
  return String(n).padStart(2, '0');
}
function ts(t) {
  const d = new Date((t + 8 * 3600) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0800`;
}

async function generateBig(outPath, targetMB) {
  const fd = fs.openSync(outPath, 'w');
  let off = 0;
  const write = (b) => {
    fs.writeSync(fd, b);
    off += b.length;
  };
  const list = [];
  const name = Buffer.from('apple_health_export/export.xml');
  const f = { name, flags: 8, crc: 0, cs: 0, us: 0, lo: 0 };
  write(localHeader(name, 8, 0, 0, 0));
  const deflate = zlib.createDeflateRaw({ level: 6 });
  deflate.on('data', (c) => {
    f.cs += c.length;
    write(c);
  });
  const done = new Promise((r) => deflate.on('end', r));
  const push = (s) => {
    const b = Buffer.from(s);
    f.crc = zlib.crc32(b, f.crc);
    f.us += b.length;
    return deflate.write(b);
  };
  let seed = 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  push(xmlDoc('').replace(/<\/HealthData>\n$/, ''));
  const target = targetMB * 2 ** 20;
  const t0 = Date.UTC(2020, 0, 1) / 1000 - 8 * 3600;
  let day = 0, lines = 0;
  while (f.us < target) {
    const base = t0 + ((day * 7919) % 2400) * 86400; // 日期刻意打亂，測試未排序
    let s = '';
    // 真實手錶輸出以每分鐘的活動／基礎熱量為大宗，走累計型路徑
    for (let m = 6 * 60; m < 23 * 60; m++) {
      const t = base + m * 60;
      s += rec('ActiveEnergyBurned', 'Apple Watch', ts(t), ts(t + 60), (rnd() * 3).toFixed(3), 'kcal') + '\n';
      s += rec('BasalEnergyBurned', 'Apple Watch', ts(t), ts(t + 60), (1 + rnd()).toFixed(3), 'kcal') + '\n';
    }
    for (let i = 0; i < 200; i++) {
      const t = base + Math.floor(rnd() * 86000);
      s += rec('HeartRate', 'Apple Watch', ts(t), ts(t), 60 + Math.floor(rnd() * 60), 'count/min') + '\n';
    }
    const dupLine = rec('DistanceWalkingRunning', 'iPhone', ts(base + 23.9 * 3600), ts(base + 24.2 * 3600), 0.5, 'km') + '\n';
    s += dupLine + dupLine; // 跨日 + 完全重複
    for (let h = 7; h < 22; h++) {
      const t = base + h * 3600;
      s += rec('StepCount', 'iPhone', ts(t), ts(t + 1800), Math.floor(rnd() * 800)) + '\n';
      s += rec('StepCount', 'Apple Watch', ts(t), ts(t + 3000), Math.floor(rnd() * 900)) + '\n';
    }
    s += sleepRec('Apple Watch', ts(base - 3600 * 1.5), ts(base + 6.5 * 3600), 'AsleepCore') + '\n';
    s += sleepRec('Apple Watch', ts(base + 3600), ts(base + 7200), 'AsleepDeep') + '\n';
    s += ` <Correlation type="HKCorrelationTypeIdentifierBloodPressure" sourceName="Omron" startDate="${ts(base + 30000)}" endDate="${ts(base + 30000)}">\n${rec('BloodPressureSystolic', 'Omron', ts(base + 30000), ts(base + 30000), 120, 'mmHg')}\n </Correlation>\n`;
    s += ` <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" sourceName="Apple Watch" startDate="${ts(base + 64800)}" endDate="${ts(base + 66600)}">\n  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" sum="5" unit="km"/>\n </Workout>\n`;
    lines += 2040 + 200 + 2 + 34;
    day++;
    if (!push(s)) {
      await new Promise((r) => deflate.once('drain', r));
    }
  }
  push('</HealthData>\n');
  deflate.end();
  await done;
  write(Buffer.concat([u32(0x08074b50), u32(f.crc), u32(f.cs), u32(f.us)]));
  list.push(f);
  // 其他項目：CDA 與附件（小）
  for (const [n, d] of [['apple_health_export/export_cda.xml', '<ClinicalDocument/>'], ['apple_health_export/workout-routes/route_1.gpx', '<gpx/>'], ['apple_health_export/electrocardiograms/ecg_1.csv', 'x']]) {
    const nb = Buffer.from(n), data = Buffer.from(d), comp = zlib.deflateRawSync(data);
    const e = { name: nb, flags: 0, crc: zlib.crc32(data), cs: comp.length, us: data.length, lo: off };
    write(localHeader(nb, 0, e.crc, e.cs, e.us));
    write(comp);
    list.push(e);
  }
  write(centralDir(list, off));
  fs.closeSync(fd);
  console.log(JSON.stringify({ out: outPath, zipBytes: off, xmlBytes: f.us, lines, days: day }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) {
    console.error('用法：node tools/synth.mjs <輸出.zip> [目標MB]');
    process.exit(1);
  }
  await generateBig(process.argv[2], Number(process.argv[3] ?? 1200));
}
