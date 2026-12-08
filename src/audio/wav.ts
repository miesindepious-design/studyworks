/**
 * A 16-bit mono WAV, built by hand.
 *
 * The wake detector holds raw samples, not a recording, so there is no
 * MediaRecorder to hand a Blob to. The server's /transcribe route passes the
 * MIME type straight to the model, and every model that listens reads WAV,
 * so 44 bytes of header is all that stands between the ring buffer and a
 * transcript.
 */

const HEADER_BYTES = 44;

/** Clamp and quantise one float sample to signed 16-bit. */
export function toPcm16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  // 0x7fff, not 0x8000: scaling the positive side by 32768 would clip at +1.
  return Math.round(clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff);
}

/** Raw 16 kHz mono float samples → a WAV file the transcription route accepts. */
export function encodeWav(samples: Float32Array, sampleRate = 16_000): Blob {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);

  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);   // size of everything after this field
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);              // PCM fmt chunk length
  view.setUint16(20, 1, true);               // format 1 = uncompressed PCM
  view.setUint16(22, 1, true);               // one channel
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);  // byte rate: 1 channel × 2 bytes
  view.setUint16(32, 2, true);               // block align
  view.setUint16(34, 16, true);              // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(HEADER_BYTES + i * 2, toPcm16(samples[i]), true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}
