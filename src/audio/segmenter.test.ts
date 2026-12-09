/**
 * Tutor mode cuts the microphone into sentences.
 *
 * The boundary has to come from the audio. A timer splits sentences in half
 * and Mia then answers half a question, which is worse than staying quiet.
 */
import { describe, expect, it } from 'vitest';
import { IDLE, UtteranceSegmenter, segmentStep } from './segmenter';

const RATE = 16_000;
const CHUNK_MS = 64;

/** One ScriptProcessor-sized chunk at a fixed level. */
function chunk(level: number): Float32Array {
  return new Float32Array(Math.round((CHUNK_MS / 1000) * RATE)).fill(level);
}

const LOUD = chunk(0.3);   // about -10 dBFS
const QUIET = chunk(0.0001); // about -80 dBFS

const OPTS = { threshold: -45, tailMs: 300, maxMs: 5_000 };

describe('the sentence boundary', () => {
  it('does nothing while the room is quiet', () => {
    const step = segmentStep(IDLE, -80, CHUNK_MS, OPTS);
    expect(step.action).toBe('none');
    expect(step.state.speaking).toBe(false);
  });

  it('starts on the first voiced chunk', () => {
    const step = segmentStep(IDLE, -10, CHUNK_MS, OPTS);
    expect(step.action).toBe('start');
    expect(step.state.speaking).toBe(true);
  });

  it('does not end on a pause shorter than the tail', () => {
    let state = { speaking: true, silentMs: 0, durationMs: 500 };
    const step = segmentStep(state, -80, CHUNK_MS, OPTS);
    expect(step.action).toBe('continue');
    state = step.state;
    // 64 ms of silence is a comma, not the end of a sentence.
    expect(state.silentMs).toBe(CHUNK_MS);
  });

  it('ends after a pause as long as the tail', () => {
    const state = { speaking: true, silentMs: 250, durationMs: 900 };
    expect(segmentStep(state, -80, CHUNK_MS, OPTS).action).toBe('end');
  });

  it('cuts a monologue at the maximum length', () => {
    const state = { speaking: true, silentMs: 0, durationMs: 4_990 };
    expect(segmentStep(state, -10, CHUNK_MS, OPTS).action).toBe('end');
  });

  it('returns to idle after an end', () => {
    const state = { speaking: true, silentMs: 300, durationMs: 900 };
    const step = segmentStep(state, -80, CHUNK_MS, OPTS);
    expect(step.state).toEqual(IDLE);
  });
});

describe('the segmenter', () => {
  function build(options: Partial<ConstructorParameters<typeof UtteranceSegmenter>[0]> = {}) {
    const heard: Float32Array[] = [];
    const segmenter = new UtteranceSegmenter({
      threshold: -45,
      tailMs: 300,
      prerollMs: 200,
      minMs: 200,
      maxMs: 5_000,
      onUtterance: s => heard.push(s),
      ...options,
    });
    return { segmenter, heard };
  }

  it('hands over nothing when nobody speaks', () => {
    const { segmenter, heard } = build();
    for (let i = 0; i < 40; i++) segmenter.push(QUIET);
    expect(heard).toHaveLength(0);
  });

  it('hands over one utterance for one sentence', () => {
    const { segmenter, heard } = build();
    segmenter.push(LOUD);
    for (let i = 0; i < 3; i++) segmenter.push(LOUD);
    // Four chunks of speech (256 ms), then enough silence to end it.
    for (let i = 0; i < 6; i++) segmenter.push(QUIET);
    expect(heard).toHaveLength(1);
  });

  it('drops a click or a cough', () => {
    const { segmenter, heard } = build();
    segmenter.push(LOUD);
    for (let i = 0; i < 6; i++) segmenter.push(QUIET);
    // 64 ms of sound is below the 200 ms floor.
    expect(heard).toHaveLength(0);
  });

  it('splits two sentences said with a pause between them', () => {
    const { segmenter, heard } = build();
    for (let i = 0; i < 4; i++) segmenter.push(LOUD);
    for (let i = 0; i < 6; i++) segmenter.push(QUIET);
    for (let i = 0; i < 4; i++) segmenter.push(LOUD);
    for (let i = 0; i < 6; i++) segmenter.push(QUIET);
    expect(heard).toHaveLength(2);
  });

  it('reaches back before the first voiced chunk, so the first syllable survives', () => {
    const { segmenter, heard } = build();
    // 200 ms of room tone first, then speech.
    for (let i = 0; i < 4; i++) segmenter.push(QUIET);
    for (let i = 0; i < 4; i++) segmenter.push(LOUD);
    for (let i = 0; i < 6; i++) segmenter.push(QUIET);

    expect(heard).toHaveLength(1);
    const speechOnly = 4 * LOUD.length;
    expect(heard[0].length).toBeGreaterThan(speechOnly);
  });

  it('hands over what is in flight when it is closed mid-sentence', () => {
    const { segmenter, heard } = build();
    for (let i = 0; i < 6; i++) segmenter.push(LOUD);
    segmenter.close();
    expect(heard).toHaveLength(1);
  });
});
