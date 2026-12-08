/**
 * Copy the ONNX Runtime WebAssembly build into public/ort.
 *
 * The detector needs the runtime's .wasm next to the page, and
 * onnxruntime-web's package `exports` map hides dist/, so the file cannot be
 * imported through the bundler. Copying is the supported route.
 *
 * Only the SIMD build ships. Every WebView2 and every browser that can run
 * this app supports WebAssembly SIMD; the non-SIMD build would add another
 * 9.7 MB to the installer to serve a browser that cannot render the app
 * anyway. If the runtime ever fails to start, the voice code falls back to
 * transcribing clips — the wake word keeps working, it just costs a call.
 *
 * public/ort is generated, not committed: it is rewritten from node_modules
 * on every install, build and dev start.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const from = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const to = join(root, 'public', 'ort');

const FILES = ['ort-wasm-simd.wasm'];

if (!existsSync(from)) {
  console.warn('[copy-ort] onnxruntime-web is not installed — skipping');
  process.exit(0);
}

mkdirSync(to, { recursive: true });
for (const file of FILES) {
  const source = join(from, file);
  if (!existsSync(source)) {
    console.warn(`[copy-ort] ${file} missing from onnxruntime-web`);
    continue;
  }
  copyFileSync(source, join(to, file));
}
console.log(`[copy-ort] ${FILES.length} runtime file(s) → public/ort`);
