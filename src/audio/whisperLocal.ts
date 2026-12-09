/**
 * whisperLocal.ts — speech to text on this device.
 *
 * The wake word has always run locally: a 3 MB classifier that answers one
 * question, "is that her name?". Turning the rest of the audio into words was
 * the part that left the machine, and in tutor mode that is a request per
 * sentence — which is why a free-tier key hit its per-minute limit within a
 * minute of talking.
 *
 * This is the missing half. Whisper runs here, on the same machine, through
 * the ONNX runtime the app already ships; once the weights are cached there
 * is no network call and no limit at all.
 *
 * Three things shape the implementation:
 *
 *   The weights are downloaded once, not bundled. The installer is 8 MB and
 *   the quantised tiny model is 41 MB; growing every future update by that
 *   much to serve a feature most sessions never use is a bad trade. The
 *   library caches them in the Cache API, so the download happens once and
 *   survives restarts.
 *
 *   The runtime is vendored. The library pins its own onnxruntime-web build
 *   whose npm package contains no wasm — it fetches the binary from a CDN,
 *   and the desktop app's CSP allows scripts from 'self' only. The exact
 *   build it wants is in `vendor/ort-whisper/` and copied next to the app.
 *
 *   Nothing here is allowed to throw into the microphone. Every failure —
 *   no network, blocked CSP, a runtime that will not start — returns null so
 *   the caller falls back to the server it was already using. Local
 *   transcription is an upgrade, never a dependency.
 */
import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

/** Whisper's own sample rate; the microphone is already resampled to it. */
export const WHISPER_SAMPLE_RATE = 16_000;

/** Longest audio the model accepts — 30 seconds, padded or truncated. */
export const WHISPER_MAX_SAMPLES = 30 * WHISPER_SAMPLE_RATE;

/**
 * English-only, quantised, ~41 MB.
 *
 * The multilingual tiny model is the same size and worse at English, and the
 * base model is 77 MB — worth it for accented speech, too expensive as the
 * default. Measured on a 4.5 s clip: ~2 s per sentence on one wasm thread,
 * against 7 minutes for the first download and about a second once cached.
 */
export const WHISPER_MODEL = 'Xenova/whisper-tiny.en';

type Transcribe = (audio: Float32Array, options?: Record<string, unknown>) => Promise<{ text: string }>;

let pipelinePromise: Promise<Transcribe | null> | null = null;
let ready: Transcribe | null = null;
/** Why local transcription is unavailable, once we know. */
let failure: string | null = null;

/** Whether a sentence can be transcribed here right now, with no network. */
export function whisperReady(): boolean {
  return ready !== null;
}

/** Why local transcription never became available, or null. */
export function whisperFailure(): string | null {
  return failure;
}

function runtimeUrl(file: string): string {
  // Relative to the document, not the origin: the packaged app serves these
  // from its own root, and a web build can sit under a path prefix. This is
  // the same convention the wake detector uses for `wake/` and `ort/`.
  return new URL(`ort/whisper/${file}`, document.baseURI).href;
}

async function createPipeline(): Promise<Transcribe | null> {
  const { pipeline, env } = await import('@huggingface/transformers');

  // Load the weights from the hub once and keep them; read them from the
  // cache on every run after that.
  env.allowLocalModels = false;
  env.useBrowserCache = true;

  // The vendored runtime. Without this the library asks a CDN for its own
  // wasm, which the desktop CSP refuses — and the app would be shipping a
  // "local" feature that needs the network to start.
  const wasm = env.backends.onnx.wasm;
  if (!wasm) {
    // Nothing to point at the vendored files. Falling back to the server is
    // correct here: the alternative is a CDN fetch the app will block.
    throw new Error('The speech runtime did not expose its wasm backend.');
  }
  wasm.wasmPaths = {
    wasm: runtimeUrl('ort-wasm-simd-threaded.wasm'),
    mjs: runtimeUrl('ort-wasm-simd-threaded.mjs'),
  };
  // Threads need SharedArrayBuffer, which needs COOP/COEP headers this app
  // does not send. One thread is slower and works everywhere.
  wasm.numThreads = 1;

  const pipe = await pipeline('automatic-speech-recognition', WHISPER_MODEL, {
    dtype: 'q8',
    device: 'wasm',
  });
  return pipe as unknown as Transcribe;
}

/**
 * Start loading the model in the background.
 *
 * Called when the student turns the microphone on, so the download overlaps
 * with them reading the page rather than with the first sentence they say.
 */
export function preloadWhisper(): void {
  if (pipelinePromise || failure) return;
  pipelinePromise = createPipeline()
    .then(pipe => {
      ready = pipe;
      if (!pipe) failure = 'The speech model did not load.';
      return pipe;
    })
    .catch((err: unknown) => {
      // Recorded, not thrown: the caller has a server path and should use it.
      failure = err instanceof Error ? err.message : 'The speech model did not load.';
      console.warn('[whisper] local transcription unavailable, using the server:', failure);
      return null;
    });
}

/** Resolve once the model is loaded (or has failed). Exposed for tests. */
export function whenWhisperSettled(): Promise<Transcribe | null> {
  return pipelinePromise ?? Promise.resolve(null);
}

/**
 * Transcribe a finished utterance here, or return null to let the caller use
 * the server.
 *
 * A null result is not an error condition — it is "not my job". The caller
 * has no reason to distinguish "no model yet" from "the model is still
 * downloading"; both mean the sentence goes to the server as before.
 */
export async function transcribeLocally(samples: Float32Array): Promise<string | null> {
  if (!ready) return null;
  if (!samples.length) return '';

  try {
    const audio = samples.length > WHISPER_MAX_SAMPLES
      ? samples.subarray(0, WHISPER_MAX_SAMPLES)
      : samples;

    // No `language`/`task` options: this is the English-only model, so the
    // tokenizer prefix is fixed. Passing them would be ignored at best.
    const result = await ready(audio);
    return String(result?.text ?? '').trim();
  } catch (err) {
    // A single failed sentence is not a reason to abandon the local path —
    // the next one may work. It is a reason not to count it as a server
    // failure either, which is why this returns null rather than throwing.
    console.warn('[whisper] could not transcribe this utterance locally:', err);
    return null;
  }
}

/** Test seam: forget the loaded model and any recorded failure. */
export function resetWhisperForTests(): void {
  pipelinePromise = null;
  ready = null;
  failure = null;
}

export type { AutomaticSpeechRecognitionPipeline };
