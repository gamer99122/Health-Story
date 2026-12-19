// Local-only static server for start.bat. Opens the default browser; close the cmd window (or Ctrl+C) to stop.
// Usage: node tools/local-server.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const port = Number(process.argv[2]) || 8080;
const url = `http://localhost:${port}/`;
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const csp = "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const allowed = /^(?:index\.html|js\/[\w-]+\.js|css\/[\w-]+\.css)$/;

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
  if (!allowed.test(file)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL('../' + file, import.meta.url));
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
  console.log(`Serving ${url}  (close this window or press Ctrl+C to stop)`);
  if (!process.argv.includes('--no-open')) {
    spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' }).unref(); // default browser, no special flags
  }
});
