/**
 * The packaged app's content policy has to allow the speech model download.
 *
 * This is a test on `tauri.conf.json` because the failure is invisible
 * everywhere else. `vite dev` sends no CSP at all, so the download works
 * perfectly in development and is blocked only in the installed app — where
 * it degrades to the server without a word, and the feature is simply never
 * local. That is exactly how the first attempt shipped.
 *
 * The hosts below are not guesses. `huggingface.co` serves the small JSON
 * files itself, but the ONNX weights are LFS objects and answer with a 302 to
 * `us.aws.cdn.hf.co`. That is a different registrable domain, so
 * `https://*.huggingface.co` does not cover it — the `*.hf.co` entry is what
 * makes the 10 MB encoder reachable.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const conf = JSON.parse(
  readFileSync(resolve(__dirname, '../../src-tauri/tauri.conf.json'), 'utf8'),
) as { app: { security: { csp: string } } };

const csp = conf.app.security.csp;

/** One directive's source list, or an empty array when it is absent. */
function directive(name: string): string[] {
  const part = csp
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${name} `));
  return part ? part.split(/\s+/).slice(1) : [];
}

/** Does a CSP host-source match a concrete host? */
function allows(source: string, host: string): boolean {
  let s = source;
  if (s.startsWith('https://')) s = s.slice('https://'.length);
  if (s === host) return true;
  // A leading wildcard matches subdomains only, never the bare domain.
  if (s.startsWith('*.')) return host.endsWith(s.slice(1));
  return false;
}

describe('the speech model can be downloaded by the packaged app', () => {
  it('allows the host that serves the model files', () => {
    const list = directive('connect-src');
    expect(list.some((s) => allows(s, 'huggingface.co'))).toBe(true);
  });

  it('allows the CDN the weights redirect to', () => {
    // `us.aws.cdn.hf.co` — reached by a 302 from the resolve endpoint.
    const list = directive('connect-src');
    expect(list.some((s) => allows(s, 'us.aws.cdn.hf.co'))).toBe(true);
  });

  it('allows the other regional CDN hosts Hugging Face may pick', () => {
    const list = directive('connect-src');
    for (const host of ['cdn-lfs.huggingface.co', 'cas-bridge.xethub.hf.co']) {
      expect(list.some((s) => allows(s, host)), host).toBe(true);
    }
  });

  it('allows the worker the runtime starts from a blob', () => {
    // onnxruntime-web builds its worker from a Blob URL.
    expect(directive('worker-src')).toContain('blob:');
  });

  it('does not let a wildcard stand in for the whole internet', () => {
    const list = directive('connect-src');
    expect(list).not.toContain('*');
    expect(list).not.toContain('https:');
  });
});
