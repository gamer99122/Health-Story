import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../tools/local-server.mjs', import.meta.url));
const start = (port) => spawn(process.execPath, [script, String(port), '--no-open']);
// 執行到結束，回傳結束碼與輸出
async function run(port) {
  const p = start(port);
  let out = '';
  p.stdout.on('data', (b) => (out += b));
  p.stderr.on('data', (b) => (out += b));
  const [code] = await once(p, 'close');
  return { code, out };
}

test('port 被其他程式佔用：顯示錯誤；已是本網站：視為成功', { timeout: 20000 }, async () => {
  const other = createServer((req, res) => res.end('other'));
  other.listen(0, '127.0.0.1');
  await once(other, 'listening');
  const { port } = other.address();
  const busy = await run(port);
  assert.equal(busy.code, 1);
  assert.match(busy.out, /in use by another program/);
  other.closeAllConnections();
  await new Promise((ok) => other.close(ok));

  const first = start(port);
  try {
    const [line] = await once(first.stdout, 'data');
    assert.match(String(line), /Serving/);
    const again = await run(port);
    assert.equal(again.code, 0);
    assert.match(again.out, /Already running/);
  } finally {
    first.kill();
  }
});
