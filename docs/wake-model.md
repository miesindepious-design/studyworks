# The wake word: "Mia"

`public/wake/classifier.json` is the phrase head. The two ONNX files beside it
(`melspectrogram.onnx`, `embedding_model.onnx`) are generic feature extractors
and are never retrained; a phrase is only ever a new classifier head.

The toolchain that produces it is in [`../wake-train/`](../wake-train/) —
`tools/gen_mia.py` synthesises the clips, `tools/train.py` fits the head,
`tools/gen_bench.py` writes the held-out bench. That README covers how to run
it. This file is the measurements and the reasoning.

**All numbers below come from the real detector in a browser, not from the
Python scorer.** `evaluate.py` trims a clip to its speech and maxes over every
window; the detector gates the newest 1.7 s and scores one vector from the
loudest 1.48 s. The two disagree by a mile, and every number in this project
that was taken from Python has been wrong.

## Where it stands now (v0.2.33)

`padRoomTone: 0.4`, `stage1.threshold: 0.90`, no speaker gate.

| category | example | before | **now** |
| --- | --- | --- | --- |
| `bare` | "Mia" / "Hey Mia" | 10/10 | 10/10 |
| `punct` | "Mia!" / "Mia?" | 15/15 | 13/15 |
| `request` | "Mia, can you help me with fractions?" | 15/15 | 14/15 |
| `leading` | "Okay, um, Mia, what is a fraction?" | 10/10 | 10/10 |
| `near` | "Mia said she would call" | 15/15 | 1/15 |
| `neg` | "Do you want a coffee?" | **11/20** | **1/20** |

False wakes fall tenfold for three clips of recall. Each false wake was one
billed transcription thrown away, so this is the change that matters for a
product where every user runs the microphone.

The three misses are concentrated in two synthetic voices (`usroge` twice,
`usstef` once), not scattered across the set — a coverage gap in the twenty
TTS voices, not a threshold problem. Lowering the threshold does not recover
them: they sit at 0.78, and 0.86 only adds false wakes back.

### Why the room-tone padding

The detector scores a 1.48 s span that is often half quiet, but the model was
trained on trimmed speech — it had never learned what quiet looks like, and
answered about 0.93 to a buffer full of room tone. `padRoomTone` puts room tone
on both sides of every training clip so the training shape matches the runtime
shape. Padding also took the window count from 18,087 to 33,956 and the
cross-validated recall from 0.977 to 0.968.

A second variant at `padRoomTone: 0.7` was also trained and benched. At its own
threshold (0.95) it read 46/50 with 1/20 false wakes; at 0.86 it read 49/50
with 5/20. It was not chosen: its good operating point sits on a slope where
±0.02 costs two recalls, and its own cross-validation picked a threshold 0.05
away from it. The 0.4 model is flat from 0.88 to 0.92, which is what you want
under a threshold you cannot tune per user.

## Why the rename from "Quill"

The previous head was trained on "Hey Quill", at `padRoomTone: 0.0`:

| category | example | "Hey Quill" | "Mia" |
| --- | --- | --- | --- |
| `bare` | "Mia" / "Hey Mia" | 10/10 | 10/10 |
| `punct` | "Mia!" / "Mia?" | 14/15 | 15/15 |
| `request` | "Mia, can you help me with fractions?" | **5/15** | **15/15** |
| `leading` | "Okay, um, Mia, what is a fraction?" | **6/10** | **10/10** |
| `near` | "Mia said she would call" | 5/15 | 15/15 |
| `neg` | "Do you want a coffee?" | 3/20 | 11/20 |

Two consonants at the front of a short, open vowel is the difference between
recognising the name one time in three and recognising it every time.

## Reading the false-wake number

A false wake is survivable because the acoustic stage only *proposes*:
`wakePhrases.ts` then checks the transcript, and a clip that does not contain
her name is discarded without a reply. A false wake costs one transcription; a
miss costs the student saying her name and getting nothing. The threshold
therefore favours recall — but not at any price, since voice is a paid feature
and the transcription is billed to the user's own key.

`near` firing at all is correct behaviour, not a bug: those clips do contain
the name. They are rejected on the transcript, by the reporting-verb and
possessive rules in `wakePhrases.ts`. That the padded model mostly stops firing
on them is a bonus.

Tutor mode never starts the detector at all — every sentence is transcribed by
the segmenter — so this table only governs idle listening, which is itself off
until the student turns it on.

## The threshold curve (pad 0.4)

Measured by sweeping the per-clip peaks from one detector run. Peaks do not
depend on the threshold, so one run gives the whole curve.

| threshold | bare | punct | request | leading | near | neg |
| --- | --- | --- | --- | --- | --- | --- |
| 0.86 | 10/10 | 14/15 | 14/15 | 10/10 | 1/15 | 2/20 |
| 0.88 | 10/10 | 13/15 | 14/15 | 10/10 | 1/15 | 1/20 |
| **0.90** | **10/10** | **13/15** | **14/15** | **10/10** | **1/15** | **1/20** |
| 0.92 | 10/10 | 13/15 | 14/15 | 10/10 | 0/15 | 1/20 |

Flat from 0.88 to 0.92. That is the reason to ship 0.90: the exact value barely
matters, so a future retrain cannot silently land on a cliff.

## Model card

- Starter mode: `stage2.threshold = 0` — **no speaker gate**. Anyone saying
  "Mia" wakes her. This is correct for a shared product; a gate trained on one
  voice would ignore every customer. See "Do not enable the speaker gate".
- Trained on 341 synthetic phrase clips against 759 negatives, 33,956 windows,
  cross-validation recall 0.968.
- The bench voices (5) are unseen. The bench is 85 clips across six categories.

## Do not enable the speaker gate

`stage2` learns "this is the enrolled speaker" from clips in folders listed in
`config.json`'s prefix folders. It is tempting for a demo and wrong for a
product: it would require every customer to record sixty clips, and it would
reject every voice that is not theirs. If per-user personalisation is ever
wanted, the shippable shape is enrolment plus a speaker embedding compared by
cosine similarity, not a retrained classifier per user.

## What to try next

The three remaining misses are a voice-coverage problem, and synthetic TTS is
the wrong tool for it: twenty voices with pitch and rate jitter still share the
same recording conditions and the same front end. Real recorded speech from a
range of speakers would fix it, which needs consent and licensing — a
commercial decision, not a training one.

Cheaper and unmeasured: `neg` is only four sentences across five voices. A
larger negative set would tell us whether 1/20 is real or lucky.
