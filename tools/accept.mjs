// 瀏覽器驗收（規格 §7.6、§8）：以 DevTools 協定驅動無頭 Edge／Chrome，只輸出計時、記憶體與通過與否，不輸出健康內容。
// 用法：node tools/accept.mjs <edge|chrome> <網站網址> <大檔.zip>
// 例：node tools/accept.mjs edge http://localhost:8080/ C:\temp\synthetic.zip
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildZip, xmlDoc, rec } from './synth.mjs';

const [browser, url, bigZip] = process.argv.slice(2);
const EXE = {
  edge: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  chrome: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
};
if (!EXE[browser] || !url || !bigZip) {
  console.error('用法：node tools/accept.mjs <edge|chrome> <網站網址> <大檔.zip>');
  process.exit(1);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'health-accept-'));

// 小型合成檔：步數值已知，用來確認換檔後顯示的是哪一份
const small = (name, steps) => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, buildZip([['apple_health_export/export.xml', xmlDoc(rec('StepCount', 'iPhone', '2026-06-27 08:00:00 +0800', '2026-06-27 09:00:00 +0800', steps))]]));
  return p;
};
const fileA = small('a.zip', 1111), fileB = small('b.zip', 2222);
const corrupt = path.join(tmp, 'corrupt.zip');
fs.writeFileSync(corrupt, Buffer.from('PK not really a zip file at all'));
const htmlSrc = path.join(tmp, 'html.zip');
fs.writeFileSync(htmlSrc, buildZip([['x/export.xml', xmlDoc(' <Record type="HKQuantityTypeIdentifierStepCount" sourceName="&lt;img src=x onerror=&quot;window.__pwned=1&quot;&gt;" unit="count" startDate="2026-06-27 08:00:00 +0800" endDate="2026-06-27 08:00:00 +0800" value="5"/>')]]));

// ---------- 啟動瀏覽器與 CDP ----------
const port = 9300 + Math.floor(Math.random() * 500);
const profile = path.join(tmp, 'profile');
const proc = spawn(EXE[browser], ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  await sleep(200);
  wsUrl = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).then((j) => j.webSocketDebuggerUrl, () => null);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const pending = new Map(), listeners = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(m.error.message)) : res(m.result);
  } else if (m.method) {
    listeners.forEach((f) => f(m));
  }
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});
const version = (await send('Browser.getVersion')).product;

const requests = [], errors = [];
let workerSessions = 0;
listeners.push((m) => {
  if (m.method === 'Runtime.exceptionThrown') {
    errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  } else if (m.method === 'Network.requestWillBeSent') {
    requests.push({ url: m.params.request.url, method: m.params.request.method });
  } else if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'worker') {
    // 背景工作執行緒也監聽網路（健康資料在這裡解析）
    workerSessions++;
    send('Network.enable', {}, m.params.sessionId).catch(() => {});
  }
});
async function openTab() {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
  await send('Network.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Page.navigate', { url }, sessionId);
  const tab = {
    sessionId,
    eval: async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result.value,
    async waitFor(expr, ms = 600000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await tab.eval(expr)) {
          return Date.now() - t0;
        }
        await sleep(50);
      }
      throw new Error('逾時：' + expr);
    },
    async setFile(p) {
      const { root } = await send('DOM.getDocument', {}, sessionId);
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' }, sessionId);
      await send('DOM.setFileInputFiles', { nodeId, files: [p] }, sessionId);
    },
  };
  await tab.waitFor(`document.readyState === 'complete' && !!document.getElementById('file')`, 15000);
  return tab;
}

// 記憶體：本次啟動的瀏覽器所有行程的工作集，分別記錄最大單一行程（分頁 renderer 含 worker）與合計
const ptype = new Map();
async function pids() {
  const info = (await send('SystemInfo.getProcessInfo')).processInfo;
  info.forEach((p) => ptype.set(p.id, p.type));
  return info.map((p) => p.id);
}
const peakByType = {};
let tabPid = null, tabPidKB = 0; // 工作集最大的 renderer，視為本分頁
function memSample(ids) {
  const out = execFileSync('tasklist', ['/fo', 'csv', '/nh', '/fi', `imagename eq ${path.basename(EXE[browser])}`], { encoding: 'utf8' });
  let total = 0, max = 0;
  for (const line of out.trim().split(/\r?\n/)) {
    const c = line.split('","').map((x) => x.replace(/"/g, ''));
    if (ids.has(Number(c[1]))) {
      const kb = Number(c[4].replace(/[^\d]/g, ''));
      total += kb;
      max = Math.max(max, kb);
      const t = ptype.get(Number(c[1])) ?? 'other';
      peakByType[t] = Math.max(peakByType[t] ?? 0, Math.round(kb / 1024));
      if (t === 'renderer' && kb > tabPidKB) {
        tabPid = Number(c[1]);
        tabPidKB = kb;
      }
    }
  }
  return { total, max };
}
async function cpuOfPid(pid) {
  const info = (await send('SystemInfo.getProcessInfo')).processInfo;
  return info.find((p) => p.id === pid)?.cpuTime ?? 0;
}
// 從現在起 3 秒，每 250 ms 記錄該行程累計 CPU 秒數
async function cpuTimeline(pid) {
  const c0 = await cpuOfPid(pid), out = [];
  for (let i = 0; i < 12; i++) {
    await sleep(250);
    out.push(Number(((await cpuOfPid(pid)) - c0).toFixed(2)));
  }
  return out;
}
// Windows 記錄的行程真實工作集峰值（不受取樣間隔影響）
function peakWorkingSetMB(pid) {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).PeakWorkingSet64`], { encoding: 'utf8' });
  return Math.round(Number(out.trim()) / 2 ** 20);
}

const R = { browser: version, results: {} };
const ok = (name, pass, detail = {}) => {
  R.results[name] = { pass, ...detail };
  console.log(`${pass ? '✔' : '✖'} ${name} ${JSON.stringify(detail)}`);
};
// 預設頁籤是「故事」，讀比較表前先切到總覽
const firstRow = `(document.getElementById('tab-overview')?.click(), document.querySelector('#cmpTable tbody tr td')?.textContent ?? '')`;
const reportShown = `!document.getElementById('report').hidden`;
const homeShown = `!document.getElementById('home').hidden`;

try {
  // 1. 大檔匯入：總覽呈現時間與記憶體峰值
  let tab = await openTab();
  const ids = new Set(await pids());
  const base = memSample(ids);
  let peak = { total: 0, max: 0 }, sampling = true;
  (async () => {
    while (sampling) {
      for (const id of await pids()) {
        ids.add(id);
      }
      const s = memSample(ids);
      peak = { total: Math.max(peak.total, s.total), max: Math.max(peak.max, s.max) };
      await sleep(500);
    }
  })();
  await tab.setFile(bigZip);
  const tBig = await tab.waitFor(`${reportShown} || !document.getElementById('homeError').hidden`);
  sampling = false;
  await sleep(600);
  const bigOk = await tab.eval(reportShown);
  const truePeak = peakWorkingSetMB(tabPid);
  ok('大檔匯入至總覽', bigOk, { seconds: tBig / 1000, zipMB: Math.round(fs.statSync(bigZip).size / 2 ** 20) });
  ok('分頁記憶體峰值低於 1 GB', truePeak < 1024, { tabPeakWorkingSetMB: truePeak, sampledTabMB: Math.round(tabPidKB / 1024), sampledAllProcessesMB: Math.round(peak.total / 1024), baselineAllMB: Math.round(base.total / 1024) });

  // 1b. 大檔單日查詢：從總覽趨勢資料表點第一個日期，重掃主檔
  await tab.eval(`(() => { document.getElementById('tab-overview').click(); const d = document.querySelector('#trend details:last-of-type'); d.open = true; d.dispatchEvent(new Event('toggle')); })()`);
  await sleep(300);
  const tq = Date.now();
  await tab.eval(`document.querySelector('#trend details:last-of-type button.link').click()`);
  await tab.waitFor(`document.getElementById('dayProg').hidden && (document.querySelectorAll('#dayBody tbody tr').length > 0 || !document.getElementById('dayError').hidden)`, 300000);
  const dayRows = await tab.eval(`document.getElementById('dayError').hidden ? document.querySelector('#dayBody p').textContent.match(/共 (\\d+) 筆/)?.[1] : null`);
  ok('大檔單日查詢（重掃主檔）', dayRows != null, { seconds: (Date.now() - tq) / 1000, rawRecords: Number(dayRows) });
  await tab.eval(`document.getElementById('dayDlg').close()`);

  // 2. 取消：匯入 5 秒後按取消。量測畫面回到首頁的時間，以及本分頁行程累計 CPU 何時停止增加
  await tab.eval(`document.getElementById('clearBtn').click()`);
  const idle = await cpuTimeline(tabPid); // 對照組：未匯入時
  await tab.setFile(bigZip);
  await sleep(Number(process.env.CANCEL_AFTER_MS ?? 5000));
  const t0 = Date.now();
  await tab.eval(`document.getElementById('cancelBtn').click()`);
  await tab.waitFor(homeShown, 5000);
  const tCancel = Date.now() - t0;
  const after = await cpuTimeline(tabPid);
  // 累計 CPU 最後一次明顯增加（> 0.05 秒）的時間點
  let stopMs = 0;
  after.forEach((v, i) => {
    if (v - (after[i - 1] ?? 0) > 0.05) {
      stopMs = (i + 1) * 250;
    }
  });
  const stayedHome = await tab.eval(`${homeShown} && document.getElementById('report').hidden`);
  ok('取消 2 秒內生效', tCancel < 2000 && stopMs <= 2000 && stayedHome, { uiMs: tCancel, cpuStoppedWithinMs: stopMs, cumulativeCpuEvery250ms: after, idleControl: idle, stayedHome });

  // 3. A 檔分析中換 B 檔：只顯示 B
  await tab.setFile(bigZip);
  await sleep(3000);
  await tab.setFile(fileB);
  await tab.waitFor(reportShown, 30000);
  await sleep(1500);
  const shownB = await tab.eval(firstRow);
  ok('分析中換檔只顯示新檔', shownB.startsWith('2,222'), { shown: shownB });

  // 4. 清除：報表清空、回首頁
  await tab.eval(`document.getElementById('clearBtn').click()`);
  const cleared = await tab.eval(`${homeShown} && document.getElementById('cmpTable').childElementCount === 0 && document.getElementById('panel').childElementCount === 0`);
  ok('清除後無殘留', cleared);

  // 5. 重整：自動載入保存的結果；清除後再重整則回首頁、無資料
  await tab.setFile(fileA);
  await tab.waitFor(reportShown, 30000);
  await sleep(1000);
  const reload = async () => {
    await send('Page.reload', {}, tab.sessionId);
    await sleep(1000);
    await tab.waitFor(`document.readyState === 'complete' && !!document.getElementById('file')`, 15000);
    await sleep(1500);
  };
  await reload();
  const restored = await tab.eval(`${reportShown} ? (${firstRow}) : ''`);
  await tab.eval(`document.getElementById('clearBtn').click()`);
  await sleep(500);
  await reload();
  const afterClear = await tab.eval(`${homeShown} && document.getElementById('report').hidden && document.getElementById('cmpTable').childElementCount === 0`);
  ok('重新整理自動載入保存結果，清除後不再出現', restored.startsWith('1,111') && afterClear, { restored, afterClear });

  // 6. 兩分頁各開一檔：互不混用
  const tab2 = await openTab();
  await tab.setFile(fileA);
  await tab2.setFile(fileB);
  await tab.waitFor(reportShown, 30000);
  await tab2.waitFor(reportShown, 30000);
  const a = await tab.eval(firstRow), b = await tab2.eval(firstRow);
  ok('兩分頁各開一檔不混用', a.startsWith('1,111') && b.startsWith('2,222'), { tab1: a, tab2: b });

  // 7. 損毀 ZIP 安全拒絕、不顯示前一份資料
  await tab.setFile(corrupt);
  await tab.waitFor(`!document.getElementById('homeError').hidden`, 10000);
  const rejected = await tab.eval(`${homeShown} && document.getElementById('cmpTable').childElementCount === 0`);
  ok('損毀 ZIP 拒絕且不留前一份資料', rejected);

  // 8. 來源含 HTML：純文字顯示、腳本不執行
  await tab.setFile(htmlSrc);
  await tab.waitFor(reportShown, 30000);
  await tab.eval(`document.getElementById('tab-all').click()`);
  await sleep(500);
  const safe = await tab.eval(`!window.__pwned && !document.querySelector('#report img') && document.getElementById('panel').textContent.includes('<img src=x')`);
  ok('來源含 HTML 以純文字顯示', safe);

  // 9. 虛構展示資料：手機與桌面寬度、簡單與專業模式逐一打開每個頁籤，不得出錯、空白、出現 NaN 等字樣或橫向跑版
  const demo = path.join(tmp, 'demo.zip');
  execFileSync(process.execPath, [fileURLToPath(new URL('./demo.mjs', import.meta.url)), demo]);
  await tab.setFile(demo);
  await tab.waitFor(`${reportShown} && document.querySelectorAll('#tabs button').length > 5`, 30000);
  errors.length = 0;
  const bad = [];
  let opened = 0;
  for (const width of [390, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: width < 600 }, tab.sessionId);
    for (const mode of ['簡單', '專業']) {
      for (const id of await tab.eval(`[...document.querySelectorAll('#tabs button')].map((b) => b.id)`)) {
        const problem = await tab.eval(`(() => {
          document.getElementById('${id}').click();
          const box = document.getElementById('${id}' === 'tab-overview' ? 'overview' : 'panel');
          return [box.innerText.trim().length < 20 && '空白', /NaN|undefined|Infinity|\\[object/.test(box.innerText) && '異常字樣', document.documentElement.scrollWidth > innerWidth && '橫向跑版'].filter(Boolean).join('、');
        })()`);
        opened++;
        if (problem !== '') {
          bad.push(`${width} ${mode} ${id}：${problem ?? '執行失敗'}`);
        }
      }
      await tab.eval(`document.getElementById('modeBtn').click()`);
    }
  }
  ok('每個頁籤都能正常顯示', opened >= 40 && !bad.length && !errors.length, { opened, bad, errors });

  // 10. 逐字輸入年份途中的 0202 年不採用，期間維持不變
  const kept = await tab.eval(`(() => {
    // 採用自訂期間時，「今年」等期間按鈕會取消選取
    const p = document.getElementById('pStart'), pressed = () => document.querySelector('#quick [aria-pressed="true"]')?.textContent, before = pressed();
    p.value = '0202-01-01';
    p.dispatchEvent(new Event('change'));
    return !!before && pressed() === before;
  })()`);
  ok('輸入年份途中不重畫', kept);

  // 11. 保存格式改版後重新整理：回首頁並說明要重新選檔
  await tab.eval(`new Promise((done) => {
    const open = indexedDB.open('health-report', 1);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put({ v: -1 }, 'last');
      tx.oncomplete = () => { open.result.close(); done(); };
    };
  })`);
  await reload();
  ok('保存格式改版時提示重新選檔', await tab.eval(`${homeShown} && !document.getElementById('homeError').hidden && document.getElementById('homeError').textContent.includes('重新選擇')`));

  // 12. 網路：除了網站本身的靜態檔，沒有其他請求
  const origin = new URL(url).origin;
  const foreign = requests.filter((r) => !r.url.startsWith(origin) && r.url !== 'about:blank' && !r.url.startsWith('data:'));
  const nonGet = requests.filter((r) => r.method !== 'GET');
  ok('無健康資料對外傳送', foreign.length === 0 && nonGet.length === 0 && workerSessions > 0, { requests: requests.length, foreign: foreign.map((r) => r.url), nonGet: nonGet.length, workerSessionsMonitored: workerSessions });
} catch (e) {
  ok('執行', false, { error: e.message });
} finally {
  R.cpu = os.cpus()[0].model.trim() + ` ×${os.cpus().length}`;
  R.ramGB = Math.round(os.totalmem() / 2 ** 30);
  R.os = `${os.type()} ${os.release()}`;
  console.log(JSON.stringify(R));
  ws.close();
  proc.kill();
  await sleep(1000);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
