# Training the "Mia" wake word

Everything needed to rebuild `public/wake/classifier.json` from scratch. The
model is a product asset, so it has to be reproducible by someone who is not
the person who first trained it — that is why this lives in the repo and not in
a temp directory.

The measurements, the threshold curve and the model card are in
[`../docs/wake-model.md`](../docs/wake-model.md). Read that first; this file is
only how to run it.

## Layout

```
wake-train/
  config.json          phrase, voices, folds, thresholds, augmentations
  tools/
    common.py          config load, WAV IO, mel/embedding featurizer, augment
    gen_mia.py         synthesises the whole dataset in one async pass
    gen_bench.py       writes the held-out bench (unseen voices, labelled)
    train.py           fits both heads, cross-validates, writes the model
    evaluate.py        Python-side scoring (NOT the detector — see below)
    bench_score.py     per-clip table for the bench
    phrase_probe.py    what the phrase head thinks of arbitrary text
  data/                generated, gitignored
  models/              the two ONNX feature extractors, copied in
  model/               classifier.json, written by train.py
  bench/               generated, gitignored
```

## One-time setup

Python 3.13 with `numpy`, `onnxruntime`, `edge-tts`. `ffmpeg` on PATH, or set
`FFMPEG` to its location. The two ONNX files are already in the app; copy them
in rather than committing a second 2.4 MB:

```sh
mkdir -p wake-train/models
cp public/wake/melspectrogram.onnx public/wake/embedding_model.onnx wake-train/models/
```

## The loop

```sh
cd wake-train

python tools/gen_mia.py        # ~1,100 clips, slow (edge-tts, rate-limited)
python tools/gen_bench.py      # 85 clips, 5 unseen voices, labelled
python tools/train.py          # writes model/classifier.json, prints CV recall
```

Then copy `model/classifier.json` over `public/wake/classifier.json` — but only
after the browser harness agrees, not before.

## Measuring: the Python numbers are not the answer

`evaluate.py` and `bench_score.py` trim a clip to its speech and take the max
over every window. The detector does neither: it gates the newest 1.7 s and
scores one vector from the loudest 1.48 s. On identical audio the two disagree
badly, so a good Python number proves nothing about the app.

The number that counts comes from the real detector, in a browser:

```sh
mkdir -p ../public/wake-samples
cp bench/*.wav bench/labels.json ../public/wake-samples/
npm run dev            # from the repo root
node ../wakecheck.run.cjs
rm -rf ../public/wake-samples     # 7 MB, and public/ ships
```

`wakecheck.run.cjs` drives Edge through `playwright-core`; point `NODE_PATH` at
a throwaway install rather than adding it as a dependency.

## What is switched on right now

- `padRoomTone: 0.4` — room tone on both sides of every training clip, so the
  training shape matches the runtime shape. Turning this from 0.0 to 0.4 cut
  false wakes from 11/20 to 1/20 on the bench. Do not lower it back without
  re-running the bench: at 0.0 the model had never seen quiet and answered
  ~0.93 to a buffer full of room tone.
- `stage2` is the speaker gate and is **off** (`threshold 0`). It stays off:
  this is a shared app, so there is no "my voice" class to gate against. Turning
  it on would ship a model that ignores every customer.

## When you change the phrase

`config.json` holds `phrase`, `shortPhrase` and `nearMisses`. The near-misses
must be edited together with the phrase — they are the words that sound close
but are not an address, and they are the only thing stopping the model learning
"any short word at the start of a sentence".
