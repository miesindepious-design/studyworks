/**
 * Does an AudioContext start without a user gesture?
 *
 * Usage: node scripts/probe-autoplay.mjs
 *        EDGE_FLAGS="--autoplay-policy=no-user-gesture-required" node scripts/probe-autoplay.mjs
 *
 * This decides whether the model voice can play at all when the wake word
 * fires — a microphone event is not a gesture, so if the context stays
 * suspended the app schedules audio that never reaches the speakers and
 * reports success, which means no fallback and total silence.
 *
 * Runs headed with a fresh profile, because the autoplay policy is the thing
 * under test and headless is known to be more permissive.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const edge = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find((p) => existsSync(p));
if (!edge) throw new Error('Edge not found');

const profile = join(process.env.TEMP ?? '/tmp', `autoplay-probe-${Date.now()}`);
const child = spawn(edge, [
  '--remote-debugging-port=9334',
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  ...(process.env.EDGE_FLAGS ? process.env.EDGE_FLAGS.split(' ') : []),
  'about:blank',
], { stdio: 'ignore' });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 60; i++) {
  await wait(250);
  try {
    const list = await (await fetch('http://127.0.0.1:9334/json/list')).json();
    target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (target) break;
  } catch {}
}
if (!target) throw new Error('no debuggable page');

const { default: WebSocket } = await import('ws');
const ws = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 16 * 1024 * 1024 });
await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });

let id = 0;
const pending = new Map();
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString());
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) =>
  new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });

const evaluate = async (expression, timeout = 15_000) => {
  const r = await send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, timeout,
  });
  if (r.result?.exceptionDetails) {
    return { error: r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text };
  }
  return { value: r.result?.result?.value };
};

// A page with a real origin, because autoplay policy is per-origin and
// about:blank behaves differently.
await send('Page.navigate', { url: 'data:text/html,<html><body>probe</body></html>' });
await wait(800);

const result = await evaluate(`(async () => {
  const out = {};
  const ctx = new AudioContext();
  out.initialState = ctx.state;

  // What the app does: await resume() and trust it.
  const resumed = await Promise.race([
    ctx.resume().then(() => 'resolved', () => 'rejected'),
    new Promise(r => setTimeout(() => r('still pending after 3s'), 3000)),
  ]);
  out.resumeResult = resumed;
  out.stateAfterResume = ctx.state;

  // And does a scheduled source actually advance the clock? A suspended
  // context reports currentTime that never moves.
  const t0 = ctx.currentTime;
  await new Promise(r => setTimeout(r, 300));
  out.clockAdvanced = ctx.currentTime > t0;

  return JSON.stringify(out);
})()`);

console.log(JSON.stringify(result, null, 2));

ws.close();
child.kill();
process.exit(0);
