import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 隱私承諾：CSP 的 connect-src 必須是 'none'（不得有任何網路請求）。CSP 字串在四處各有一份，這裡確認四份都在且彼此一致。
const FILES = ['index.html', 'web.config', 'serve.ps1', 'tools/local-server.mjs'];
const cspOf = (file) => {
  const m = /default-src 'self'[^"]*/.exec(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
  assert.ok(m, `${file} 找不到 CSP`);
  return m[0];
};
// <meta> 形式的 CSP 不支援 frame-ancestors，所以只有 index.html 沒有這一項；比較時先拿掉
const core = (csp) => csp.replace(/;\s*frame-ancestors 'none'/, '');

test('四處 CSP 都禁止網路連線，且彼此一致', () => {
  const all = FILES.map((f) => [f, cspOf(f)]);
  for (const [f, csp] of all) {
    assert.match(csp, /connect-src 'none'/, `${f} 的 CSP 必須含 connect-src 'none'`);
  }
  const [first, ...rest] = all;
  for (const [f, csp] of rest) {
    assert.equal(core(csp), core(first[1]), `${f} 的 CSP 與 ${first[0]} 不一致`);
  }
});
