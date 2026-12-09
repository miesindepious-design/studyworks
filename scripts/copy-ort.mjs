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

/**
 * The Whisper runtime, which is a different build.
 *
 * The speech model runs through @huggingface/transformers, and that library
 * pins its own onnxruntime-web (a 1.3x dev build) whose npm package ships no
 * wasm at all — it expects to fetch the binary from a CDN at runtime. The
 * desktop app's CSP allows scripts from 'self' only, so that fetch is
 * blocked, and a voice feature that needs the network to load its own
 * runtime is not offline anyway.
 *
 * So the two files are vendored in `vendor/ort-whisper/` — the exact build
 * the library asks for — and copied next to the app. Two runtimes coexist:
 * the wake detector keeps its 1.17 build, and nothing about it changes.
 */
const whisperFrom = join(root, 'vendor', 'ort-whisper');
const whisperTo = join(root, 'public', 'ort', 'whisper');
const WHISPER_FILES = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];

if (existsSync(whisperFrom)) {
  mkdirSync(whisperTo, { recursive: true });
  for (const file of WHISPER_FILES) {
    const source = join(whisperFrom, file);
    if (!existsSync(source)) {
      console.warn(`[copy-ort] ${file} missing from vendor/ort-whisper`);
      continue;
    }
    copyFileSync(source, join(whisperTo, file));
  }
  console.log(`[copy-ort] ${WHISPER_FILES.length} Whisper runtime file(s) → public/ort/whisper`);
} else {
  console.warn('[copy-ort] vendor/ort-whisper is missing — local transcription will be unavailable');
}
