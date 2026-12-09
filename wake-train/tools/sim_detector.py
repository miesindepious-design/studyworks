#!/usr/bin/env python3
"""Faithful simulation of the shipped detector, for measuring wake quality.

`score_clip` in common.py answers a different question — max over all windows of
a trimmed clip. The device does none of that:

    ring buffer 3 s, scored every 100 ms
    take the newest 1.7 s
    if its RMS is below -45 dBFS, do nothing          <- the gate
    build one 960-vector from the LAST 10 windows
    fire if phrase >= th1 and voice >= th2, with a 1.5 s refractory

Those differences decide the answer, so measure with this, not with score_clip.

    python tools/sim_detector.py --bench bench --model model/classifier.json
    python tools/sim_detector.py --bench bench --model X --stream   # one row per clip
"""
import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

RATE = 16000
RING = RATE * 3
ANALYSE = round(1.7 * RATE)
TICK = 1600                 # 100 ms
SILENCE_DB = -45.0
REFRACTORY = 1.5            # s

ORDER = ["bare", "punct", "request", "leading", "near", "neg"]


def room_tone(seconds, floor_db, rng):
    n = rng.normal(0, 1, int(seconds * RATE)).astype(np.float32)
    n = np.convolve(n, np.ones(4, dtype=np.float32) / 4, mode="same")
    return n * (10 ** (floor_db / 20.0) / (np.sqrt(np.mean(n ** 2)) + 1e-9))


def analyse(fz, clf, audio):
    """One detector pass on the newest 1.7 s -> (phrase, voice, db)."""
    db = 20 * np.log10(np.sqrt(np.mean(audio ** 2)) + 1e-9)
    if db < SILENCE_DB:
        return 0.0, 0.0, db
    w = fz.windows(fz.embed(audio))
    if not len(w):
        return 0.0, 0.0, db
    mu, sd = np.array(clf["mu"]), np.array(clf["sd"])
    Z = (w[-1:] - mu) / np.where(sd == 0, 1, sd)
    s1 = C.predict(C.ps_from(clf["stage1"]), Z, 0, 1)[0]
    s2 = C.predict(C.ps_from(clf["stage2"]), Z, 0, 1)[0]
    return float(s1), float(s2), db


def stream_fires(fz, clf, clip, rng, before=1.0, after=1.0, floor_db=-52.0):
    """Feed a clip through a 3 s ring at 100 ms cadence. -> list of (t, s1, s2)."""
    s = np.concatenate([room_tone(before, floor_db, rng), clip,
                        room_tone(after, floor_db, rng)]).astype(np.float32)
    ring = np.zeros(RING, dtype=np.float32)
    written = 0
    at = 0
    last_fire = -1e9
    th1, th2 = clf["stage1"]["threshold"], clf["stage2"]["threshold"]
    out = []
    while at < len(s):
        chunk = s[at:at + TICK]
        at += len(chunk)
        n = len(chunk)
        pos = written % RING
        first = min(n, RING - pos)
        ring[pos:pos + first] = chunk[:first]
        if n > first:
            ring[:n - first] = chunk[first:]
        written += n
        if written < ANALYSE:
            continue
        # newest ANALYSE samples, oldest first
        start = written % RING
        audio = np.concatenate([ring[start:], ring[:start]])[-ANALYSE:]
        s1, s2, _ = analyse(fz, clf, audio)
        t = written / RATE
        if s1 >= th1 and s2 >= th2 and t - last_fire >= REFRACTORY:
            last_fire = t
            out.append((t, s1, s2))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench", default="bench")
    ap.add_argument("--model", default=None)
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    fz = C.Featurizer(cfg)
    path = args.model or os.path.join(cfg["_out"], "classifier.json")
    clf = C.load_classifier(path)
    rng = np.random.default_rng(11)

    with open(os.path.join(args.bench, "labels.json"), encoding="utf-8") as f:
        labels = json.load(f)

    print(f"model {os.path.basename(path)}  phrase={clf.get('phrase')!r}  "
          f"th1={clf['stage1']['threshold']:.2f}  starter={clf.get('starter')}\n")
    print(f"{'category':<10}{'fired':>8}{'mean peak':>11}   expectation")
    want = {"bare": "wake", "punct": "wake", "request": "wake",
            "leading": "wake", "near": "borderline", "neg": "stay quiet"}
    buckets = {}
    for name, meta in sorted(labels.items()):
        p = os.path.join(args.bench, name)
        if not os.path.exists(p):
            continue
        fires = stream_fires(fz, clf, C.read_wav(p), rng)
        buckets.setdefault(meta["label"], []).append((name, fires))

    for cat in ORDER:
        rows = buckets.get(cat, [])
        if not rows:
            continue
        fired = sum(1 for _, f in rows if f)
        peaks = [max([s for _, s, _ in f], default=0.0) for _, f in rows]
        print(f"{cat:<10}{fired:>4}/{len(rows):<3}{np.mean(peaks):>11.3f}   {want[cat]}")

    print("\nmisses / false wakes:")
    for cat in ("request", "bare", "neg"):
        for name, f in buckets.get(cat, []):
            if bool(f) != (cat != "neg"):
                print(f"  {'FIRED' if f else 'quiet':<6} {name}")


if __name__ == "__main__":
    main()
