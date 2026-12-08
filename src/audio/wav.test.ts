/**
 * The transcriber is handed a WAV built by hand, so the header has to be
 * right. A malformed one does not fail loudly — the model just hears nothing,
 * which is indistinguishable from "the student did not speak".
 */
import { describe, expect, it } from 'vitest';
import { encodeWav, toPcm16 } from './wav';

async function read(blob: Blob) {
  return new DataView(await blob.arrayBuffer());
}

function text(view: DataView, offset: number, length: number) {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

describe('encodeWav', () => {
  it('writes a RIFF/WAVE header with the documented field order', async () => {
    const view = await read(encodeWav(new Float32Array(800)));
    expect(text(view, 0, 4)).toBe('RIFF');
    expect(text(view, 8, 4)).toBe('WAVE');
    expect(text(view, 12, 4)).toBe('fmt ');
    expect(text(view, 36, 4)).toBe('data');
  });

  it('describes 16-bit mono at the sample rate it was given', async () => {
    const view = await read(encodeWav(new Float32Array(160), 16000));
    expect(view.getUint16(20, true)).toBe(1);      // PCM
    expect(view.getUint16(22, true)).toBe(1);      // mono
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);  // bytes per second
    expect(view.getUint16(32, true)).toBe(2);      // block align
    expect(view.getUint16(34, true)).toBe(16);     // bits per sample
  });

  it('sizes the chunks to the sample count', async () => {
    const samples = 1000;
    const view = await read(encodeWav(new Float32Array(samples)));
    const dataBytes = samples * 2;
    expect(view.getUint32(40, true)).toBe(dataBytes);
    expect(view.getUint32(4, true)).toBe(36 + dataBytes);
    expect(view.byteLength).toBe(44 + dataBytes);
  });

  it('carries the samples through as signed 16-bit', async () => {
    const view = await read(encodeWav(Float32Array.from([0, 0.5, -0.5])));
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(Math.round(0.5 * 0x7fff));
    expect(view.getInt16(48, true)).toBe(Math.round(-0.5 * 0x8000));
  });

  it('labels itself as WAV so the server passes the right type to the model', () => {
    expect(encodeWav(new Float32Array(10)).type).toBe('audio/wav');
  });
});

describe('toPcm16', () => {
  it('clamps instead of wrapping when the audio is too loud', () => {
    expect(toPcm16(2)).toBe(32767);
    expect(toPcm16(-2)).toBe(-32768);
  });

  it('maps the extremes exactly', () => {
    expect(toPcm16(1)).toBe(32767);
    expect(toPcm16(-1)).toBe(-32768);
    expect(toPcm16(0)).toBe(0);
  });
});
