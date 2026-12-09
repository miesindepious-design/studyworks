#!/usr/bin/env python3
"""Score a labelled benchmark the way the device actually scores it.

Getting this right took three attempts, so the traps are written down:

1. `trim()` cuts a clip to its speech, so window 0 is always [0, 1.48 s]. The
   device never sees that shape — its ring buffer holds 3 s of history, so the
   window that ends just after the phrase starts *before* the phrase, in quiet.
   Score trimmed clips and you under-report every phrase that runs into speech.

2. Padding with digital zeros is invalid. The mel spectrogram of true silence is
   degenerate, and this model answers ~0.93 to it. Same for room tone alone: it
   is out of distribution and scores high, so a padded negative looks like a
   wake. That is not the model recognising anything.

3. So: pad with room tone, then score only the windows that contain speech, and
   keep the max over those. That is what the -45 dBFS gate in the app does.

    python tools/bench_score.py --bench bench --model model/classifier.json
    python tools/bench_score.py --bench bench --model X --raw     # no padding
"""
import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

ORDER = ["bare", "punct", "request", "leading", "near", "neg"]
WANT = {"bare": "wake", "punct": "wake", "request": "wake",
        "leading": "wake", "near": "borderline", "neg": "stay quiet"}


def window_db(x, nwin):
    """RMS in dBFS for the audio under each 1.48 s window."""
    out = np.full(nwin, -120.0, dtype=np.float32)
    for i in range(nwin):
        # window i = mel frames [8i, 8i+76); one mel frame is 160 samples at 16 kHz
        a, b = i * 8 * 160, (i * 8 + 76) * 160
        seg = x[a:b]
        if len(seg):
            out[i] = 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-9)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench", default="bench")
    ap.add_argument("--model", default=None)
    ap.add_argument("--th1", type=float, default=None)
    ap.add_argument("--pad", type=float, default=1.2,
                    help="seconds of room tone before the clip")
    ap.add_argument("--floor", type=float, default=-52.0)
    ap.add_argument("--gate", type=float, default=-45.0,
                    help="dBFS below which a window is not scored, like the app")
    ap.add_argument("--raw", action="store_true",
                    help="no padding, no gate: the trimmed-clip view")
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    fz = C.Featurizer(cfg)
    path = args.model or os.path.join(cfg["_out"], "classifier.json")
    clf = C.load_classifier(path)
    th = args.th1 if args.th1 is not None else clf["stage1"]["threshold"]

    with open(os.path.join(args.bench, "labels.json"), encoding="utf-8") as f:
        labels = json.load(f)

    mu, sd = np.array(clf["mu"]), np.array(clf["sd"])
    rng = np.random.default_rng(7)
    pad = 0 if args.raw else int(args.pad * C.SR)

    def score(x):
        w = fz.windows(fz.embed(x))
        if not len(w):
            return 0.0, 0
        Z = (w - mu) / np.where(sd == 0, 1, sd)
        s1 = C.predict(C.ps_from(clf["stage1"]), Z, 0, 1)
        if pad:
            db = window_db(x, len(s1))
            keep = db >= args.gate
            if keep.any():
                s1 = s1[keep]
        return float(s1.max()), len(s1)

    rows = []
    for name, meta in sorted(labels.items()):
        p = os.path.join(args.bench, name)
        if not os.path.exists(p):
            continue
        x = C.read_wav(p)
        if pad:
            n = rng.normal(0, 1, pad).astype(np.float32)
            n = np.convolve(n, np.ones(4, dtype=np.float32) / 4, mode="same")
            n *= 10 ** (args.floor / 20.0) / (np.sqrt(np.mean(n ** 2)) + 1e-9)
            x = np.concatenate([n, x])
        s1, nw = score(x)
        rows.append((meta["label"], name, s1, nw))

    mode = "trimmed, no gate" if args.raw else f"ring buffer {args.pad:.1f}s, gate {args.gate:.0f} dBFS"
    print(f"model {os.path.basename(path)}  phrase={clf.get('phrase')!r}  "
          f"th1={th:.2f}   [{mode}]\n")
    print(f"{'category':<10}{'fires':>8}{'mean':>8}{'min':>7}{'max':>7}   expectation")
    for cat in ORDER:
        sel = [r for r in rows if r[0] == cat]
        if not sel:
            continue
        sc = np.array([r[2] for r in sel])
        print(f"{cat:<10}{int((sc >= th).sum()):>4}/{len(sel):<3}{sc.mean():>8.3f}"
              f"{sc.min():>7.3f}{sc.max():>7.3f}   {WANT[cat]}")

    pos = [r for r in rows if r[0] in ("bare", "punct", "request", "leading")]
    neg = [r for r in rows if r[0] == "neg"]
    print(f"\n{'th':>5}{'recall':>9}{'false-wake':>13}")
    for t in (0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9):
        rec = sum(1 for r in pos if r[2] >= t) / max(1, len(pos))
        fw = sum(1 for r in neg if r[2] >= t) / max(1, len(neg))
        print(f"{t:>5.2f}{rec*100:>8.0f}%{fw*100:>12.0f}%")

    print("\nworst misses (should have woken):")
    for r in sorted([r for r in pos if r[2] < th], key=lambda r: r[2])[:6]:
        print(f"  {r[2]:.3f}  {r[1]}")
    print("\nclosest negatives:")
    for r in sorted(neg, key=lambda r: -r[2])[:4]:
        print(f"  {r[2]:.3f}  {r[1]}")


if __name__ == "__main__":
    main()
