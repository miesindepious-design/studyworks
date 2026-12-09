#!/usr/bin/env python3
"""Does the shipped model recognise its phrase when it runs into a request?

Scores an arbitrary classifier.json against freshly synthesised clips on voices
it has never heard, split by how the phrase is spoken:

    bare      "Hi Quill"                       phrase, then silence
    request   "Hi Quill, <clause>"             phrase, then more speech at once
    neg       ordinary sentences               must stay quiet

The window is 1.48 s and cannot start before t=0, so the first window of any
clip is always [0, 1.48]. For "bare" that is phrase + silence. For "request"
the clause has already begun, so no window ever isolates the phrase — unless
the model was trained on that shape.

    python tools/phrase_probe.py --model /path/classifier.json --phrase "Hi Quill"
"""
import argparse
import asyncio
import json
import os
import subprocess
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

VOICES = ["en-US-ChristopherNeural", "en-US-EricNeural", "en-GB-MaisieNeural",
          "en-US-RogerNeural", "en-US-SteffanNeural"]

CLAUSES = ["can you help me with fractions",
           "explain photosynthesis please",
           "what is a fraction"]

NEGS = ["Can you help me with fractions?",
        "The lesson starts at nine tomorrow.",
        "I need to finish my homework before dinner."]

SEM = asyncio.Semaphore(8)


async def tts(voice, text, mp3):
    import edge_tts
    for attempt in range(4):
        try:
            async with SEM:
                await edge_tts.Communicate(text, voice).save(mp3)
            if os.path.exists(mp3) and os.path.getsize(mp3) > 800:
                return True
        except Exception:
            pass
        await asyncio.sleep(1.0 * (attempt + 1))
    return False


async def build(out, phrase, ffmpeg):
    jobs = []
    for vi, v in enumerate(VOICES):
        tag = v.split("-")[1].lower() + v.split("-")[2][:4].lower()
        jobs.append((f"bare_{tag}.wav", v, phrase))
        for ci, cl in enumerate(CLAUSES):
            jobs.append((f"request_{tag}_{ci}.wav", v, f"{phrase}, {cl}"))
        for ni, ng in enumerate(NEGS):
            jobs.append((f"neg_{tag}_{ni}.wav", v, ng))

    async def worker(name, voice, text):
        wav = os.path.join(out, name)
        if os.path.exists(wav):
            return
        mp3 = wav[:-4] + ".mp3"
        if await tts(voice, text, mp3):
            subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", mp3,
                            "-ar", "16000", "-ac", "1", wav], check=False)
            os.remove(mp3)

    await asyncio.gather(*(worker(*j) for j in jobs))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--phrase", required=True)
    ap.add_argument("--out", default="probe")
    args = ap.parse_args()
    ffmpeg = os.environ.get("FFMPEG") or "ffmpeg"
    os.makedirs(args.out, exist_ok=True)

    asyncio.run(build(args.out, args.phrase, ffmpeg))

    cfg = C.load_config(None)
    fz = C.Featurizer(cfg)
    clf = C.load_classifier(args.model)
    th = clf["stage1"]["threshold"]
    th2 = clf["stage2"]["threshold"]
    print(f"\n{os.path.basename(os.path.dirname(args.model))}/{os.path.basename(args.model)}"
          f"  phrase={clf.get('phrase')!r}  starter={clf.get('starter')}"
          f"  th1={th:.2f} th2={th2:.2f}\n")

    buckets = {}
    for f in sorted(os.listdir(args.out)):
        if not f.endswith(".wav"):
            continue
        cat = f.split("_")[0]
        s1, s2 = C.score_clip(fz, clf, C.read_wav(os.path.join(args.out, f)))
        buckets.setdefault(cat, []).append((f, s1, s2))

    for cat, rows in buckets.items():
        sc = np.array([r[1] for r in rows])
        fired = int(((sc >= th) & (np.array([r[2] for r in rows]) >= th2)).sum())
        print(f"{cat:<9}{fired:>3}/{len(rows):<3} fire   mean {sc.mean():.3f}  "
              f"min {sc.min():.3f}  max {sc.max():.3f}")
    print()
    for cat, rows in buckets.items():
        for f, s1, s2 in sorted(rows, key=lambda r: -r[1])[:3]:
            print(f"  {s1:.3f}  {f}")


if __name__ == "__main__":
    main()
