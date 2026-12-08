/**
 * The point of the on-device detector is that idle listening costs nothing.
 *
 * That is a claim about how many times the transcriber is called, so these
 * tests count calls rather than assert on state: no wake, no transcription.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { transcribe, state, created } = vi.hoisted(() => ({
  transcribe: vi.fn(),
  state: { fail: false, failTutor: false, speech: true },
  created: [] as any[],
}));

vi.mock('../api/ai', () => ({ transcribeAudio: (blob: Blob) => transcribe(blob) }));

vi.mock('../audio/wakeWord', () => ({
  wakeWordSupported: () => true,
  createWakeDetector: async (options: any) => {
    if (state.fail) throw new Error('models are missing');
    // A build that shipped without the tutor model: the page has to keep
    // working by reading transcripts, exactly as it did before.
    if (state.failTutor && options.model === 'tutor') throw new Error('no tutor model');
    const detector = {
      options,
      attached: null as any,
      resets: 0,
      closed: false,
      attach(stream: any) { this.attached = stream; },
      tail() { return new Float32Array(3 * 16000).fill(0.2); },
      reset() { this.resets += 1; },
      close() { this.closed = true; },
      /** Whether the level meter thinks somebody spoke just now. */
      heardSpeechWithin() { return state.speech; },
      /** Pretend the phrase was just heard. */
      fire() { options.onWake?.({ phrase: 0.99, voice: 0.9, db: -12, fired: true }); },
    };
    created.push(detector);
    return detector;
  },
}));

import { useQuillVoice } from './useQuillVoice';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const recorders: FakeRecorder[] = [];
class FakeRecorder {
  ondataavailable: ((e: any) => Promise<void>) | null = null;
  onstop: (() => void) | null = null;
  state = 'inactive';
  mimeType = 'audio/webm';
  constructor(_stream: any) { recorders.push(this); }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.onstop?.(); }
}

const command = vi.fn();
const wake = vi.fn();
let latest: ReturnType<typeof useQuillVoice> | null = null;
/** Whether the AI Tutor page is on screen for the next render. */
let tutorPage = false;

function Harness() {
  latest = useQuillVoice({ onCommand: command, onWake: wake, tutorActive: tutorPage });
  return null;
}

let container: HTMLDivElement;
let root: Root;

async function mount() {
  await act(async () => { root.render(createElement(Harness)); });
  await act(async () => {});
}

/** The detector that the hook built, if it built one. */
const detector = () => created[created.length - 1];

beforeEach(() => {
  recorders.length = 0;
  created.length = 0;
  latest = null;
  tutorPage = false;
  state.fail = false;
  state.failTutor = false;
  state.speech = true;
  command.mockClear();
  wake.mockClear();
  transcribe.mockReset();
  vi.stubGlobal('SpeechRecognition', undefined);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    configurable: true,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('listening on the device', () => {
  it('listens without transcribing anything', async () => {
    await mount();
    expect(detector()).toBeTruthy();
    expect(latest?.status).toBe('listening');
    // The whole point: a quiet room costs no calls.
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('sends the audio around the wake word, once, as a WAV', async () => {
    transcribe.mockResolvedValue('hi quill');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});

    expect(transcribe).toHaveBeenCalledTimes(1);
    const blob = transcribe.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('audio/wav');
    expect(wake).toHaveBeenCalledWith('assistant', false);
  });

  it('clears the buffer so the same wake cannot fire twice', async () => {
    transcribe.mockResolvedValue('hi quill');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});
    expect(detector().resets).toBe(1);
  });

  it('records the question when the wake word came alone', async () => {
    transcribe.mockResolvedValue('hi quill');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});
    // Armed, so the next thing said has to be picked up.
    expect(recorders).toHaveLength(1);
  });

  it('takes a same-breath question without recording anything', async () => {
    transcribe.mockResolvedValue('Hi Quill, open my notes');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});
    expect(command).toHaveBeenCalledWith('open my notes', 'assistant');
    expect(recorders).toHaveLength(0);
  });
});

describe('when the models cannot load', () => {
  it('still hears, by transcribing clips', async () => {
    state.fail = true;
    transcribe.mockResolvedValue('hi quill');
    await mount();

    expect(latest?.status).toBe('listening');
    expect(recorders).toHaveLength(1);
    expect(transcribe).not.toHaveBeenCalled();

    await act(async () => { await recorders[0].ondataavailable!({ data: new Blob([new Uint8Array(2000)]) }); });
    expect(wake).toHaveBeenCalledWith('assistant', false);
  });
});

/**
 * The detector fires on a sound; the transcript decides whether anybody was
 * actually speaking to the assistant. These are the transcripts a transcriber
 * really returns for "Hi Quill" — and the ones it returns for a false wake.
 */
describe('what the transcriber wrote', () => {
  it('answers a wake word the transcriber spelled differently', async () => {
    transcribe.mockResolvedValue('High Quill, open my notes');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});

    expect(command).toHaveBeenCalledWith('open my notes', 'assistant');
  });

  it('accepts a two-letter rendering of the name', async () => {
    transcribe.mockResolvedValue('Hi Q');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});
    expect(wake).toHaveBeenCalledWith('assistant', false);
  });

  it('steps over a false start before the greeting', async () => {
    transcribe.mockResolvedValue('um, so, hi quill');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});
    expect(wake).toHaveBeenCalledWith('assistant', false);
  });

  it('stays silent when the sound was not an address', async () => {
    // A door, a cough, or somebody talking to someone else. The detector
    // proposed; the words decline. Nothing is said, nothing is opened.
    transcribe.mockResolvedValue('can you pass me the salt');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});

    expect(wake).not.toHaveBeenCalled();
    expect(command).not.toHaveBeenCalled();
    expect(recorders).toHaveLength(0);
  });

  it('shows what it heard, so a missed wake word can be diagnosed', async () => {
    transcribe.mockResolvedValue('Hi Quill');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});
    // The transcript is cleared by the wake itself; the diagnosis survives.
    expect(latest?.lastHeard).toBe('Hi Quill');
  });
});

describe('the tutor page', () => {
  it('listens for its own phrase on the device', async () => {
    tutorPage = true;
    transcribe.mockResolvedValue('Hi Tutor');
    await mount();

    // The tutor model, not Copilot's and not a level meter.
    expect(created).toHaveLength(1);
    expect(created[0].options.model).toBe('tutor');
    expect(created[0].options.gateOnly).toBeUndefined();
    // Nobody has spoken, so nothing has been transcribed.
    expect(recorders).toHaveLength(0);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('takes a tutor question asked in the same breath', async () => {
    tutorPage = true;
    transcribe.mockResolvedValue('Hi Tutor, explain osmosis');
    await mount();

    await act(async () => { detector().fire(); });
    await act(async () => {});

    expect(command).toHaveBeenCalledWith('explain osmosis', 'tutor');
  });

  it('lights the tutor colour the moment its phrase is caught', async () => {
    tutorPage = true;
    let finish!: (text: string) => void;
    transcribe.mockImplementation(() => new Promise<string>(resolve => { finish = resolve; }));
    await mount();

    await act(async () => { detector().fire(); });
    await act(async () => {});
    // Violet before a single word has been transcribed.
    expect(latest?.cue).toBe('tutor');

    await act(async () => { finish('Hi Tutor'); });
    await act(async () => {});
    expect(latest?.cue).toBeNull();
    expect(latest?.activeTarget).toBe('tutor');
  });

  it('switches to the Copilot model once the student leaves the page', async () => {
    tutorPage = true;
    await mount();
    expect(detector().options.model).toBe('tutor');

    tutorPage = false;
    await act(async () => { root.render(createElement(Harness)); });
    await act(async () => {});

    // "Hi Tutor" must stop answering off its own page.
    expect(detector().options.model).toBeUndefined();
    expect(latest?.status).toBe('listening');
  });
});

describe('the tutor page without its own model', () => {
  beforeEach(() => { state.failTutor = true; });

  it('falls back to the level meter and transcripts', async () => {
    tutorPage = true;
    transcribe.mockResolvedValue('hi tutor');
    await mount();

    // A meter, not a detector: this build has no tutor phrase model.
    expect(detector().options.gateOnly).toBe(true);
    expect(recorders).toHaveLength(1);

    await act(async () => { await recorders[0].ondataavailable!({ data: new Blob([new Uint8Array(2000)]) }); });
    expect(wake).toHaveBeenCalledWith('tutor', false);
  });

  it('does not spend a call on a clip nobody spoke into', async () => {
    tutorPage = true;
    state.speech = false;
    await mount();
    expect(recorders).toHaveLength(1);

    await act(async () => { await recorders[0].ondataavailable!({ data: new Blob([new Uint8Array(2000)]) }); });
    expect(transcribe).not.toHaveBeenCalled();

    // And it keeps listening — silence is not a failure.
    expect(latest?.status).toBe('listening');
  });

  it('transcribes the clip as soon as somebody speaks', async () => {
    tutorPage = true;
    state.speech = false;
    transcribe.mockResolvedValue('hi tutor');
    await mount();

    await act(async () => { await recorders[0].ondataavailable!({ data: new Blob([new Uint8Array(2000)]) }); });
    expect(transcribe).not.toHaveBeenCalled();

    state.speech = true;
    await act(async () => { await recorders[0].ondataavailable!({ data: new Blob([new Uint8Array(2000)]) }); });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledWith('tutor', false);
  });
});

/**
 * The colour is the only feedback an always-on microphone gives. It has to
 * appear when the model matches, not when the transcription comes back, and it
 * has to return to neutral or the next catch is invisible.
 */
describe('the colour answers the moment the phrase is caught', () => {
  it('lights up before the transcript has arrived', async () => {
    let finish!: (text: string) => void;
    transcribe.mockImplementation(() => new Promise<string>(resolve => { finish = resolve; }));
    await mount();

    await act(async () => { detector().fire(); });
    await act(async () => {});

    // The model has matched and nothing has been transcribed yet.
    expect(latest?.cue).toBe('assistant');
    expect(latest?.activeTarget).toBeNull();

    await act(async () => { finish('hi quill'); });
    await act(async () => {});

    // Confirmed: the catch hands over to the steady listening colour.
    expect(latest?.cue).toBeNull();
    expect(latest?.activeTarget).toBe('assistant');
  });

  it('goes back to neutral when the sound was not an address', async () => {
    transcribe.mockResolvedValue('can you pass me the salt');
    await mount();
    await act(async () => { detector().fire(); });
    await act(async () => {});

    expect(latest?.cue).toBeNull();
    expect(latest?.activeTarget).toBeNull();
  });

  it('returns to neutral after the command has been taken', async () => {
    vi.useFakeTimers();
    try {
      transcribe.mockResolvedValue('Hi Quill, open my notes');
      await mount();
      await act(async () => { detector().fire(); });
      await act(async () => {});

      expect(latest?.activeTarget).toBe('assistant');
      await act(async () => { vi.advanceTimersByTime(2_000); });
      expect(latest?.activeTarget).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
