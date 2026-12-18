// 以 Node 跑完整解析流程並記錄耗時與記憶體峰值（只輸出統計數字，不輸出健康內容）。
// 用法：node tools/bench.mjs <檔案.zip>
import fs from 'node:fs';
import { analyze } from '../js/core.js';

const t0 = Date.now();
let peak = 0;
const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 200);
const blob = await fs.openAsBlob(process.argv[2]);
const r = await analyze(blob, {
  onProgress: (p) => {
    if (p.phase === 'xml' && p.total) {
      process.stdout.write(`\r${((p.bytes / p.total) * 100).toFixed(0)}%  ${p.records} 筆  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  },
});
clearInterval(timer);
console.log('\n' + JSON.stringify({ seconds: (Date.now() - t0) / 1000, peakRssMB: Math.round(peak / 2 ** 20), quality: r.quality, types: r.types.length, xmlBytes: r.mainBytes }));
