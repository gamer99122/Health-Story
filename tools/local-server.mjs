// Local-only static server for start.bat. Opens the default browser and exits when every page is closed.
// Usage: node tools/local-server.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const port = Number(process.argv[2]) || 8080;
const url = `http://localhost:${port}/`;
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const csp = "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const allowed = /^(?:index\.html|js\/[\w-]+\.js|css\/[\w-]+\.css)$/;
const GRACE_MS = 5000; // lets a page reload reconnect before we stop
const FIRST_MS = 120000; // browser never showed up

// Each open page keeps one never-ending image request; the browser drops it when the page closes.
// Uses img-src so connect-src can stay 'none'.
const aliveJs = "(function hold(){var i=new Image();i.onload=i.onerror=function(){setTimeout(hold,1000)};i.src='/__alive?'+Date.now()})();";
let pages = 0;
let stopTimer = setTimeout(stop, FIRST_MS);

function stop() {
  console.log('Page closed, server stopped.');
  process.exit(0);
}

function send(res, type, body, head) {
  res.writeHead(200, {
    'Content-Type': type + '; charset=utf-8',
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
  });
  res.end(head ? undefined : body);
}

const server = createServer(async (req, res) => {
  const file = req.url.split('?')[0].slice(1) || 'index.html';
  if (req.headers.host !== `localhost:${port}` || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  if (file === '__alive') {
    pages++;
    clearTimeout(stopTimer);
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    res.flushHeaders();
    req.on('close', () => {
      if (--pages === 0) {
        stopTimer = setTimeout(stop, GRACE_MS);
      }
    });
    return;
  }
  if (file === '__alive.js') {
    send(res, 'text/javascript', aliveJs, req.method === 'HEAD');
    return;
  }
  if (!allowed.test(file)) {
    res.writeHead(404).end();
    return;
  }
  try {
    let body = await readFile(new URL('../' + file, import.meta.url));
    if (file === 'index.html') {
      body = body.toString('utf8').replace('</body>', '<script src="__alive.js"></script></body>');
    }
    send(res, types[file.split('.').at(-1)], body, req.method === 'HEAD');
  } catch {
    res.writeHead(404).end();
  }
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is in use. Close the other server or pick another port.` : err.message);
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Serving ${url}  (close the page or press Ctrl+C to stop)`);
  if (!process.argv.includes('--no-open')) {
    spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' }).unref(); // default browser, no special flags
  }
});
