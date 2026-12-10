/**
 * Serve dist/ with the packaged app's CSP header, then check from inside the
 * page whether the speech model download is permitted.
 *
 * `vite dev` and `vite preview` send no Content-Security-Policy, so neither
 * can reproduce the one thing that broke the first attempt: the weights are
 * LFS objects and redirect to us.aws.cdn.hf.co, which `*.huggingface.co` does
 * not cover. Here the real policy is applied as a header and the real redirect
 * chain is followed from the page, so a blocked host fails loudly.
 */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

const root = resolve(import.meta.dirname, '..', 'dist');
const conf = JSON.parse(
  await readFile(resolve(import.meta.dirname, '../src-tauri/tauri.conf.json'), 'utf8'),
);
// CSP_OVERRIDE exists for the negative control: run the same probe against a
// policy known to be wrong, to prove the harness actually detects a block
// rather than passing because the header was never enforced.
const CSP = process.env.CSP_OVERRIDE ?? conf.app.security.csp;

const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.json': 'application/json',
  '.onnx': 'application/octet-stream', '.png': 'image/png', '.svg': 'image/svg+xml',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__csp') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end(CSP);
  }
  let file = join(root, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(file)) file = join(root, 'index.html');
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      // The whole point of this server.
      'content-security-policy': CSP,
      'cross-origin-opener-policy': 'same-origin',
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('nope');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const origin = `http://127.0.0.1:${port}`;
console.log(`serving dist/ at ${origin} with the packaged CSP`);
console.log(`connect-src covers: ${/https:\/\/\*\.hf\.co/.test(CSP) ? '*.hf.co yes' : '*.hf.co NO'}`);

// ── Drive Edge over CDP ──────────────────────────────────────────────────────
const edge = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((p) => existsSync(p));
if (!edge) throw new Error('Edge not found');

const profile = join(process.env.TEMP ?? '/tmp', `csp-probe-${Date.now()}`);
const child = spawn(edge, [
  '--headless=new', '--remote-debugging-port=9333',
  `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu',
  `${origin}/`,
], { stdio: 'ignore' });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 40; i++) {
  await wait(250);
  try {
    const list = await (await fetch('http://127.0.0.1:9333/json/list')).json();
    target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (target) break;
  } catch {}
}
if (!target) throw new Error('no debuggable page');

const { default: WebSocket } = await import('ws');
const ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });

let id = 0;
const pending = new Map();
const violations = [];
ws.on('message', (raw) => {
  const msg = JSON.parse(raw.toString());
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  if (msg.method === 'Log.entryAdded') {
    const t = msg.params.entry.text ?? '';
    if (/Content Security Policy|csp/i.test(t)) violations.push(t);
  }
});
const send = (method, params = {}) =>
  new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });

await send('Log.enable');
await send('Runtime.enable');
await send('Page.enable');
await wait(1200);

// The decisive check: fetch the resolve URL and let it redirect.
const probe = `(async () => {
  const base = 'https://huggingface.co/Xenova/whisper-tiny.en/resolve/main/';
  const out = [];
  for (const f of ['config.json', 'onnx/encoder_model_quantized.onnx']) {
    try {
      const res = await fetch(base + f, { redirect: 'follow' });
      const host = new URL(res.url).host;
      if (res.body) { try { await res.body.cancel(); } catch {} }
      out.push({ file: f, ok: res.ok, status: res.status, host });
    } catch (e) {
      out.push({ file: f, ok: false, error: String(e && e.message || e) });
    }
  }
  return JSON.stringify(out);
})()`;

const r = await send('Runtime.evaluate', {
  expression: probe, awaitPromise: true, returnByValue: true,
});
await wait(600);

const results = JSON.parse(r.result?.result?.value ?? 'null');
console.log('\nresults under the packaged CSP:');
for (const row of results ?? []) {
  console.log(' ', row.ok ? 'PASS' : 'FAIL', row.file, row.status ?? '', row.host ?? row.error ?? '');
}
console.log('\nCSP violations logged:', violations.length);
for (const v of violations) console.log('  !', v);

const ok = results?.every((x) => x.ok);
console.log('\nverdict:', ok ? 'the packaged policy permits the download' : 'THE POLICY BLOCKS THE DOWNLOAD');

ws.close();
child.kill();
server.close();
process.exit(ok ? 0 : 1);
