#!/usr/bin/env python3
"""Score a folder of clips with a trained model — the honest second opinion.

Cross-validation says what the model should do. This says what it *does*, on
audio it has never seen, using the same arithmetic as the phone.

    python tools/evaluate.py                      # scores every data/ folder
    python tools/evaluate.py --in test_clips/ --expect wake
    python tools/evaluate.py --model model/classifier.json --th1 0.8 --th2 0.3
"""
import argparse
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="src", default=None, help="folder of wavs")
    ap.add_argument("--expect", choices=["wake", "ignore"], default=None)
    ap.add_argument("--model", default=None)
    ap.add_argument("--th1", type=float, default=None)
    ap.add_argument("--th2", type=float, default=None)
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    fz = C.Featurizer(cfg)
    model_path = args.model or os.path.join(cfg["_out"], "classifier.json")
    if not os.path.exists(model_path):
        print(f"no model at {model_path} — run tools/train.py first")
        sys.exit(1)
    clf = C.load_classifier(model_path)

    th1 = args.th1 if args.th1 is not None else clf["stage1"]["threshold"]
    th2 = args.th2 if args.th2 is not None else clf["stage2"]["threshold"]
    print(f"model {os.path.basename(model_path)}  phrase={clf.get('phrase')}  "
          f"th1={th1:.2f} th2={th2:.2f}\n")

    folders = ([args.src] if args.src else
               [os.path.join(cfg["_data"], d) for d in
                cfg["positives"] + cfg["synth"] + cfg["negatives"]
                if os.path.isdir(os.path.join(cfg["_data"], d))])

    rows = []
    for d in folders:
        label = os.path.basename(d.rstrip("/\\"))
        files = [f for f in sorted(os.listdir(d)) if f.lower().endswith(".wav")]
        hits = 0
        for f in files:
            s1, s2 = C.score_clip(fz, clf, C.read_wav(os.path.join(d, f)))
            fired = s1 >= th1 and s2 >= th2
            hits += 1 if fired else 0
            rows.append((label, f, s1, s2, fired))
        if files:
            print(f"{label:<12} {hits:>4}/{len(files):<4} fire "
                  f"({hits / len(files) * 100:5.1f}%)")

    if args.expect:
        want = args.expect == "wake"
        correct = sum(1 for r in rows if r[4] == want)
        print(f"\n{correct}/{len(rows)} clips behaved as expected "
              f"({'should wake' if want else 'should stay quiet'})")

    rows.sort(key=lambda r: -(r[2] * r[3]))
    print("\nhighest scoring clips:")
    for label, f, s1, s2, fired in rows[:10]:
        print(f"  {'WAKE' if fired else '    '}  {label}/{f:<24} "
              f"phrase={s1:.3f} voice={s2:.3f}")


if __name__ == "__main__":
    main()
