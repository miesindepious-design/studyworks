# The wake word: "Mia"

`public/wake/classifier.json` is the phrase head. The two ONNX files beside it
(`melspectrogram.onnx`, `embedding_model.onnx`) are generic feature extractors
and are never retrained; a phrase is only ever a new classifier head.

Training lives outside the repo (`/tmp/miawake`): `tools/gen_mia.py` synthesises
the clips, `tools/train.py` fits the head, `tools/gen_bench.py` writes the
held-out bench. Python 3.13 + `edge-tts` + `onnxruntime`.

## Why the rename

The previous head was trained on "Hey Quill". Measured on the same 85 clips,
the same detector, the same seeded room tone:

| category | example | "Hey Quill" | "Mia" |
| --- | --- | --- | --- |
| `bare` | "Mia" / "Hey Mia" | 10/10 | 10/10 |
| `punct` | "Mia!" / "Mia?" | 14/15 | 15/15 |
| `request` | "Mia, can you help me with fractions?" | **5/15** | **15/15** |
| `leading` | "Okay, um, Mia, what is a fraction?" | **6/10** | **10/10** |
| `near` | "Mia said she would call" | 5/15 | 15/15 |
| `neg` | "Do you want a coffee?" | 3/20 | 11/20 |

Two consonants at the front of a short, open vowel is the difference between
recognising the name one time in three and recognising it every time. That was
the whole complaint, and it is now fixed.

## Reading the false-wake number

`neg` at 11/20 is the honest cost: ordinary speech trips the acoustic stage
about half the time. It is survivable because the acoustic stage only *proposes*
— `wakePhrases.ts` then checks the transcript, and a clip that does not contain
her name is discarded without a reply. A false wake costs one transcription; a
miss costs the student saying her name and getting nothing. The threshold is
therefore set to favour recall.

`near` firing 15/15 is correct, not a bug: those clips do contain the name. They
are rejected on the transcript, by the reporting-verb and possessive rules in
`wakePhrases.ts`.

Tutor mode never starts the detector at all — every sentence is transcribed by
the segmenter, so this table only governs idle listening.

## The threshold curve

`stage1.threshold = 0.90`. Measured by sweeping the per-clip peaks from one
detector run (peaks do not depend on the threshold, so one run gives the curve):

| threshold | bare | punct | request | leading | neg |
| --- | --- | --- | --- | --- | --- |
| 0.88 | 10/10 | 15/15 | 15/15 | 10/10 | 16/20 |
| **0.90** | **10/10** | **15/15** | **15/15** | **10/10** | **11/20** |
| 0.91 | 10/10 | 15/15 | 14/15 | 9/10 | 10/20 |
| 0.93 | 10/10 | 15/15 | 13/15 | 7/10 | 7/20 |
| 0.94 | 10/10 | 15/15 | 13/15 | 7/10 | 5/20 |
| 0.95 | 8/10 | 14/15 | 11/15 | 5/10 | 2/20 |
| 0.96 | 7/10 | 9/15 | 9/15 | 4/10 | 1/20 |

Halving the false wakes costs six of fifty real addressings, and the ones lost
are exactly the mid-sentence shapes a student uses. Not worth it.

## Model card

- Starter mode: `stage2.threshold = 0` — **no speaker gate**. Anyone saying
  "Mia", including the TV, wakes her. The transcript still disposes.
- Trained on 341 synthetic phrase clips against 759 negatives, 18 087 windows.
  Cross-validation recall on synthetic voices: 0.977.
- The bench voices (5) are unseen. The bench is the only number that counts —
  `score_clip` in the Python tooling trims a clip to its speech and maxes over
  every window, and the detector does neither.

## What to try next

The remaining false wakes are out-of-distribution: the model was trained on
trimmed speech, but the detector scores a 1.48 s span that is often half room
tone. Training with room tone in the mix, *combined with* the clause negatives
already present, is the untested combination — room tone alone was tried and
made things worse, but it was confounded with other changes at the time.

Re-run the bench before and after.

The harness is `src/wakecheck.ts` + `wakecheck.html` + `wakecheck.run.cjs`. It is
not part of the build (`vite build` only has `index.html` as an input), and the
bench audio is gitignored. To run it:

```sh
python tools/gen_bench.py                       # writes bench/*.wav + labels.json
mkdir -p public/wake-samples && cp bench/*.wav bench/labels.json public/wake-samples/
npm run dev                                     # the page fetches /wake-samples/
node wakecheck.run.cjs                          # ~2.5 min, prints per-category
rm -rf public/wake-samples                      # 7 MB — do not leave it there
```

`wakecheck.run.cjs` needs `playwright-core` and Edge; point `NODE_PATH` at a
throwaway install rather than adding a dev dependency to the project.
