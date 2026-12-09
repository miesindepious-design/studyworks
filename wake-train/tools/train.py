#!/usr/bin/env python3
"""Train the two-stage wake model and write ../model/classifier.json.

Two heads, both must fire:

  stage 1  "is this the phrase?"   your clips + synthetic voices
  stage 2  "is this *me*?"         your voice vs every other voice

Stage 1 alone is a generic detector — it trips on the TV. Stage 2 alone fires
whenever you speak. Together they are the product.

Thresholds are chosen by k-fold cross-validation *by clip*, so the printed
recall / false-wake numbers are out-of-fold and mean something.

    python tools/train.py
    python tools/train.py --config my.json
"""
import argparse
import json
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C


def collect(cfg, fz, rng):
    """-> X [windows, k*96], PHR, SPK, CLIP (clip key per window)."""
    groups = {}
    for label in cfg["positives"]:
        for f, clip in C.load(cfg, label):
            groups[f"u|{label}/{f}"] = (clip, 1, 1)
    for label in cfg["synth"]:
        for f, clip in C.load(cfg, label):
            groups[f"s|{label}/{f}"] = (clip, 1, 0)
    prefixes = tuple(cfg["otherVoicePrefixes"])
    for label in cfg["negatives"]:
        for f, clip in C.load(cfg, label):
            own = not f.startswith(prefixes)
            groups[f"n|{label}/{f}"] = (clip, 0, 1 if own else 0)

    kinds = {}
    for k, (_, ph, sp) in groups.items():
        kinds.setdefault((ph, sp), []).append(k)
    print("clips by (phrase, speaker):")
    for (ph, sp), ks in sorted(kinds.items()):
        print(f"  phrase={ph} speaker={sp}: {len(ks)}")
    if not kinds.get((1, 1)) and not kinds.get((1, 0)):
        print("\nNo positives at all. Record some clips, or run")
        print("tools/gen_synth_pos.py for a starter model.")
        sys.exit(1)
    if not kinds.get((0, 0)):
        print("\nNo other-voice negatives. Run tools/gen_negatives.py — the")
        print("speaker head cannot learn 'not me' without them.")
        sys.exit(1)

    noise_pool = [C.trim(c) for k, (c, ph, sp) in groups.items()
                  if ph == 0 and sp == 1 and len(c) > 8000][:40]

    MAXW = int(cfg["maxWindowsPerClip"])
    # Folders whose clips carry the phrase at the very start and then keep
    # talking ("Hi Tutor, can you help me with fractions?"). Only the leading
    # windows contain the phrase; the tail is pure clause, and labelling it
    # positive would teach stage 1 that the clause alone is the phrase — the
    # exact opposite of what the negatives are there to say.
    prefix_folders = tuple(cfg.get("prefixFolders") or [])

    # Train on the distribution the app actually scores. The app feeds a 1.7 s
    # window of a rolling buffer, so a clip is never just speech — there is room
    # tone on both sides of it. Train on trimmed speech and the model never
    # learns what quiet looks like, then answers ~0.93 to a buffer full of it.
    # Measured: without this, both starter models fire on 15/15 ordinary
    # sentences through the real detector.
    pad_s = float(cfg.get("padRoomTone", 0.0))
    gate_db = float(cfg.get("windowGateDb", -45.0))
    floor_db = float(cfg.get("padFloorDb", -52.0))
    pad_frames = int(round(pad_s * C.SR / 160))

    X, PHR, SPK, CLIP = [], [], [], []
    for key, (clip, ph, sp) in groups.items():
        base = C.trim(clip)
        if len(base) < 1600:
            continue
        if pad_s:
            tone = C.room_tone(pad_s, floor_db, rng)
            base = np.concatenate([tone, base, tone])
        reps = 6 if key.startswith("n|") and sp == 1 else 3 if key.startswith("s|") else 5
        leading_only = any(f"/{f}/" in key for f in prefix_folders)
        for v in range(reps):
            sig = base if v == 0 else C.augment(base, rng, noise_pool)
            w = fz.windows(fz.embed(sig))
            if not len(w):
                continue
            idx = np.arange(len(w))
            if pad_s:
                # The app's gate: a window that is only room tone is never
                # scored, so it must not become a training example either.
                mask = C.window_db(sig, len(w)) >= gate_db
                w, idx = w[mask], idx[mask]
                if not len(w):
                    continue
            if leading_only:
                start = max(0, (pad_frames - fz.WIN) // fz.STRIDE + 1)
                sel = (idx >= start) & (idx < start + MAXW)
                w = w[sel]
                if not len(w):
                    continue
            elif len(w) > MAXW:
                w = w[::int(np.ceil(len(w) / MAXW))]
            X.append(w)
            PHR.append(np.full(len(w), ph, dtype=np.float32))
            SPK.append(np.full(len(w), sp, dtype=np.float32))
            CLIP.append(np.full(len(w), key, dtype=object))

    return np.vstack(X), np.concatenate(PHR), np.concatenate(SPK), np.concatenate(CLIP)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    rng = np.random.default_rng(2024)
    fz = C.Featurizer(cfg)

    print(f"phrase: {cfg['phrase']!r}   data: {cfg['_data']}")
    X, PHR, SPK, CLIP = collect(cfg, fz, rng)
    print(f"windows: {len(X)}  phrase+ {int(PHR.sum())}  speaker+ {int(SPK.sum())}")

    # Starter mode: the phrase is trained from synthetic voices only, so there
    # is nothing to learn "you" from. Stage 2 is replaced by a constant 1.0 and
    # the model wakes on *anyone* saying the phrase — good enough to test the
    # whole pipe end to end, not good enough to live with.
    starter = not any(k.startswith("u|") for k in set(CLIP.tolist()))
    if starter:
        print("\n  STARTER MODE — no clips of your own voice.")
        print("  Training the phrase head from synthetic voices only.")
        print("  Stage 2 (speaker) is disabled: it will fire on anyone saying")
        print("  the phrase, including the TV. Record 60 clips and retrain to")
        print("  get the real thing.")

    NFOLD = int(cfg["folds"])
    keys = np.array(sorted(set(CLIP.tolist())), dtype=object)
    fold_of = {k: i % NFOLD for i, k in enumerate(keys)}
    folds = np.array([fold_of[k] for k in CLIP])

    # ---- out-of-fold scoring, one row per clip ----
    oof = {k: [0.0, 0.0] for k in keys}
    for f in range(NFOLD):
        tr, va = folds != f, folds == f
        if not tr.any() or not va.any():
            continue
        Xtr = X[tr]
        mu, sd = Xtr.mean(0), Xtr.std(0) + 1e-6
        Ztr, Zva = (Xtr - mu) / sd, (X[va] - mu) / sd

        p1 = C.fit(rng, Ztr, PHR[tr], C.balance(PHR[tr]), steps=int(cfg["steps"]))
        s1 = C.predict(p1, Zva, np.zeros_like(mu), np.ones_like(sd))
        if starter:
            s2 = np.ones_like(s1)
        else:
            p2 = C.fit(rng, Ztr, SPK[tr], C.balance(SPK[tr]), steps=int(cfg["steps"]))
            s2 = C.predict(p2, Zva, np.zeros_like(mu), np.ones_like(sd))

        for k, a, b in zip(CLIP[va], s1, s2):
            oof[k][0] = max(oof[k][0], float(a))
            oof[k][1] = max(oof[k][1], float(b))

    prefixes = tuple(cfg["otherVoicePrefixes"])
    u_pos = [(k, v[0], v[1]) for k, v in oof.items() if k.startswith("u|")]
    n_own = [(k, v[0], v[1]) for k, v in oof.items()
             if k.startswith("n|") and not k[2:].split("/", 1)[-1].startswith(prefixes)]
    n_oth = [(k, v[0], v[1]) for k, v in oof.items()
             if k.startswith("n|") and k[2:].split("/", 1)[-1].startswith(prefixes)]

    def evaluate(t1, t2):
        rec = np.mean([1.0 if (a >= t1 and b >= t2) else 0.0 for _, a, b in u_pos]) if u_pos else 0
        fwo = np.mean([1.0 if (a >= t1 and b >= t2) else 0.0 for _, a, b in n_own]) if n_own else 0
        fwt = np.mean([1.0 if (a >= t1 and b >= t2) else 0.0 for _, a, b in n_oth]) if n_oth else 0
        return rec, fwo, fwt

    target = float(cfg["targetFalseWake"])
    best = None
    t2_grid = [0.0] if starter else np.arange(0.30, 0.96, 0.05)
    if starter:
        # A starter exists to be heard. There is no speaker gate, so the only
        # thing worth optimising is "does it fire when you say it" — pick the
        # threshold with the best recall-minus-false-wake balance (Youden's J)
        # instead of the strict 2% false-wake rule used for a personal model.
        s_pos_ = [(k, v[0], v[1]) for k, v in oof.items() if k.startswith("s|")]
        for t1 in np.arange(0.30, 0.96, 0.05):
            r_ = np.mean([1.0 if a >= t1 else 0.0 for _, a, _ in s_pos_]) if s_pos_ else 0
            _, _, fwt_ = evaluate(t1, 0.0)
            j = r_ - fwt_
            if best is None or j > best[0]:
                best = (j, t1, 0.0, 0.0, fwt_)
    else:
        for t1 in np.arange(0.30, 0.96, 0.05):
            for t2 in t2_grid:
                rec, fwo, fwt = evaluate(t1, t2)
                if max(fwo, fwt) <= target and (best is None or rec > best[0]):
                    best = (rec, t1, t2, fwo, fwt)
        if best is None:
            print(f"\n  no threshold pair keeps false wakes under {target:.0%} — falling")
            print("  back to the best recall/false-wake trade. More negatives fix this.")
            best = max(((evaluate(a, b)[0], a, b) + evaluate(a, b)[1:] for a in
                        np.arange(0.3, 0.96, 0.05) for b in t2_grid),
                       key=lambda x: x[0] - 2 * max(x[3], x[4]))
    rec, t1, t2, fwo, fwt = best
    print(f"\nchosen stage1>={t1:.2f}  stage2>={t2:.2f}")
    if starter:
        s_pos = [(k, v[0], v[1]) for k, v in oof.items() if k.startswith("s|")]
        rec_s = np.mean([1.0 if a >= t1 else 0.0 for _, a, _ in s_pos]) if s_pos else 0
        rec = rec_s          # cv.recall means "recall on the positives we have"
        print(f"  recall on synthetic voices      : {rec_s:.3f}  ({len(s_pos)} clips)")
        print("  no speaker gate — anyone saying the phrase wakes it")
    else:
        print(f"  out-of-fold recall on your clips : {rec:.3f}  ({len(u_pos)} clips)")
        print(f"  false wake, your other speech    : {fwo:.3f}  ({len(n_own)} clips)")
        print(f"  false wake, TV / other voices    : {fwt:.3f}  ({len(n_oth)} clips)")
    if not starter:
        for a in (0.5, 0.6, 0.7, 0.8, 0.9):
            r, o, x = evaluate(a, a)
            print(f"    both>={a:.1f}: recall={r:.3f}  fw_own={o:.3f}  fw_tv={x:.3f}")
        rec1 = np.mean([1.0 if a >= t1 else 0.0 for _, a, _ in u_pos]) if u_pos else 0
        fw1 = np.mean([1.0 if a >= t1 else 0.0 for _, a, _ in n_oth]) if n_oth else 0
        print(f"  stage 1 alone: recall={rec1:.3f}  fw_tv={fw1:.3f}   <- why stage 2 exists")

    if not starter and rec < 0.6:
        print("\n  recall is low. More clips of the phrase, recorded on the actual")
        print("  device, is the only real fix — 60+ is the target.")

    # ---- final fit on everything ----
    mu, sd = X.mean(0), X.std(0) + 1e-6
    Z = (X - mu) / sd
    h1 = C.fit(rng, Z, PHR, C.balance(PHR), steps=int(cfg["steps"]))
    if starter:
        # One hidden unit, zero weights, huge bias: sigmoid ≈ 1 for any input.
        # The loader stays identical, the gate simply never closes.
        dim = X.shape[1]
        h2 = (np.zeros((dim, 1), dtype=np.float32), np.zeros(1, dtype=np.float32),
              np.zeros((1, 1), dtype=np.float32), np.array([10.0], dtype=np.float32))
    else:
        h2 = C.fit(rng, Z, SPK, C.balance(SPK), steps=int(cfg["steps"]))

    r5 = lambda v: round(float(v), 5)
    out = {
        "version": 3,
        "name": cfg["name"],
        "phrase": cfg["phrase"],
        "starter": bool(starter),
        "created": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "win": fz.WIN, "stride": fz.STRIDE, "k": fz.K, "sampleRate": C.SR,
        "mu": [r5(v) for v in mu], "sd": [r5(v) for v in sd],
        "stage1": C.head_json(h1, t1),
        "stage2": C.head_json(h2, t2),
        "cv": {"recall": r5(rec), "falseWakeOwn": r5(fwo), "falseWakeOther": r5(fwt),
               "folds": NFOLD},
        "trained_on": {},
    }
    if starter:
        out["note"] = ("starter model: phrase head only, trained on synthetic "
                       "voices. No speaker gate. Retrain with your own clips.")
    # honest clip counts, per (phrase, speaker) bucket
    buckets = {}
    for k in oof:
        if k.startswith("u|"):
            buckets["phrase_1_speaker_1"] = buckets.get("phrase_1_speaker_1", 0) + 1
        elif k.startswith("s|"):
            buckets["phrase_1_speaker_0"] = buckets.get("phrase_1_speaker_0", 0) + 1
        else:
            own = not k[2:].split("/", 1)[-1].startswith(prefixes)
            key = "phrase_0_speaker_1" if own else "phrase_0_speaker_0"
            buckets[key] = buckets.get(key, 0) + 1
    out["trained_on"] = buckets

    os.makedirs(cfg["_out"], exist_ok=True)
    path = os.path.join(cfg["_out"], "classifier.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f)
    print(f"\nwrote {path}  ({os.path.getsize(path) / 1024:.0f} KB)")
    print("Copy it to your app's assets, or point the engine at this folder.")


if __name__ == "__main__":
    main()
