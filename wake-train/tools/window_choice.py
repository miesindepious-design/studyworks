#!/usr/bin/env python3
"""Compare two ways of choosing which 1.48 s of the buffer to score.

  last   what the app does today: the newest 10 windows. After anybody stops
         talking this is half room tone, and the model answers ~0.93 to a
         window that is mostly quiet — so ordinary speech wakes it.

  loud   the 10 windows over the loudest 1.48 s. When a phrase is spoken that
         span sits on the phrase; for ordinary speech it sits on ordinary
         speech, which the model already scores low.

Same model, same audio, one line of difference. If "loud" separates and "last"
does not, the defect is in the window choice, not in the classifier.
"""
import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

RATE = 16000
ANALYSE = round(1.7 * RATE)
TICK = 1600
SILENCE_DB = -45.0
REFRACTORY = 1.5
WIN, STRIDE, K = 76, 8, 10
SPAN = WIN + STRIDE * (K - 1)          # 148 mel frames = 1.48 s


def span_db(x, i):
    seg = x[i * STRIDE * 160:i * STRIDE * 160 + SPAN * 160]
    if not len(seg):
        return -120.0
    return 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-9)


def score_at(fz, clf, x, row):
    w = fz.windows(fz.embed(x))
    if not len(w) or row >= len(w):
        return 0.0, 0.0
    mu, sd = np.array(clf["mu"]), np.array(clf["sd"])
    Z = (w[row:row + 1] - mu) / np.where(sd == 0, 1, sd)
    s1 = C.predict(C.ps_from(clf["stage1"]), Z, 0, 1)[0]
    s2 = C.predict(C.ps_from(clf["stage2"]), Z, 0, 1)[0]
    return float(s1), float(s2)


def run(fz, clf, clip, rng, mode, before=1.0, after=1.0, floor_db=-52.0):
    n = rng.normal(0, 1, int(before * RATE)).astype(np.float32)
    n = np.convolve(n, np.ones(4, dtype=np.float32) / 4, mode="same")
    n *= 10 ** (floor_db / 20.0) / (np.sqrt(np.mean(n ** 2)) + 1e-9)
    s = np.concatenate([n, clip, n]).astype(np.float32)
    ring = np.zeros(RATE * 3, dtype=np.float32)
    written = 0
    at = 0
    last = -1e9
    th1, th2 = clf["stage1"]["threshold"], clf["stage2"]["threshold"]
    fires = 0
    peak = 0.0
    while at < len(s):
        chunk = s[at:at + TICK]
        at += len(chunk)
        pos = written % len(ring)
        first = min(len(chunk), len(ring) - pos)
        ring[pos:pos + first] = chunk[:first]
        if len(chunk) > first:
            ring[:len(chunk) - first] = chunk[first:]
        written += len(chunk)
        if written < ANALYSE:
            continue
        st = written % len(ring)
        audio = np.concatenate([ring[st:], ring[:st]])[-ANALYSE:]
        if 20 * np.log10(np.sqrt(np.mean(audio ** 2)) + 1e-9) < SILENCE_DB:
            continue
        nwin = (len(audio) // 160 - WIN) // STRIDE + 1
        if nwin < 1:
            continue
        if mode == "last":
            row = nwin - 1
        else:
            dbs = [span_db(audio, i) for i in range(nwin)]
            row = int(np.argmax(dbs))
        s1, s2 = score_at(fz, clf, audio, row)
        peak = max(peak, s1)
        t = written / RATE
        if s1 >= th1 and s2 >= th2 and t - last >= REFRACTORY:
            last = t
            fires += 1
    return fires, peak


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bench", default="bench")
    ap.add_argument("--model", default=None)
    args = ap.parse_args()

    cfg = C.load_config(None)
    fz = C.Featurizer(cfg)
    clf = C.load_classifier(args.model or os.path.join(cfg["_out"], "classifier.json"))
    labels = json.load(open(os.path.join(args.bench, "labels.json"), encoding="utf-8"))

    print(f"{os.path.basename(args.model or 'classifier.json')}  th1={clf['stage1']['threshold']:.2f}\n")
    order = ["bare", "punct", "request", "leading", "near", "neg"]
    res = {}
    for mode in ("last", "loud"):
        rng = np.random.default_rng(11)
        agg = {}
        for name, meta in sorted(labels.items()):
            p = os.path.join(args.bench, name)
            if not os.path.exists(p):
                continue
            f, pk = run(fz, clf, C.read_wav(p), rng, mode)
            agg.setdefault(meta["label"], []).append((f > 0, pk))
        res[mode] = agg

    print(f"{'category':<10}{'last':>10}{'loud':>10}   expectation")
    want = {"bare": "wake", "punct": "wake", "request": "wake",
            "leading": "wake", "near": "borderline", "neg": "quiet"}
    for cat in order:
        if cat not in res["last"]:
            continue
        a = res["last"][cat]
        b = res["loud"][cat]
        fa = sum(1 for x, _ in a if x)
        fb = sum(1 for x, _ in b if x)
        print(f"{cat:<10}{f'{fa}/{len(a)}':>10}{f'{fb}/{len(b)}':>10}   {want[cat]}")


if __name__ == "__main__":
    main()
