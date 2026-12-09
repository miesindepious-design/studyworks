#!/usr/bin/env python3
"""Synthesise the phrase *followed immediately by speech*, in many voices.

Why this exists: a model trained only on bare "Hi Tutor" learns the phrase plus
the silence that follows it. Say "Hi Tutor, can you help me with fractions?" —
which is how anyone actually talks to a tutor — and every 1.48 s window holds
the phrase glued to the next words, a shape the model never saw. Measured on
five unseen voices: 1/10 of those woke it, against 5/5 for the bare phrase.

Same voices as gen_synth_pos.py, same knobs, different text: the phrase is the
first thing said and there is no pause after it.

    python tools/gen_synth_ctx.py
    python tools/gen_synth_ctx.py --limit 4
"""
import argparse
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

RATES = ["-20%", "-10%", "+0%", "+12%", "+25%"]
PITCH = ["-15Hz", "-6Hz", "+0Hz", "+8Hz", "+18Hz"]

# The clause must read as continuous speech after the comma — no full stop
# before it, or the TTS inserts exactly the pause we are trying to remove.
CLAUSES = [
    "can you help me with fractions",
    "explain photosynthesis please",
    "what is a fraction",
    "how do I solve this equation",
    "I need help with my homework",
    "can you check my answer",
    "help me understand this chapter",
    "what does this word mean",
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--out", default="synth_ctx")
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    phrase = cfg["phrase"]
    out_dir = os.path.join(cfg["_data"], args.out)
    os.makedirs(out_dir, exist_ok=True)

    if not os.environ.get("FFMPEG") and not __import__("shutil").which("ffmpeg"):
        print("ffmpeg is required (it converts edge-tts mp3 to wav)")
        sys.exit(1)
    ffmpeg = os.environ.get("FFMPEG") or "ffmpeg"

    voices = cfg["syntheticVoices"]
    if args.limit:
        voices = voices[:args.limit]

    made = skipped = 0
    i = 0
    for vi, v in enumerate(voices):
        for ci, clause in enumerate(CLAUSES):
            text = f"{phrase}, {clause}"
            r = RATES[(ci + vi) % len(RATES)]
            p = PITCH[(ci * 2 + vi) % len(PITCH)]
            wav = os.path.join(out_dir, f"c{i:04d}.wav")
            i += 1
            if os.path.exists(wav):
                skipped += 1
                continue
            mp3 = os.path.join(out_dir, f"_t{i}.mp3")
            ok = False
            for attempt in range(4):
                pr = subprocess.run(
                    [sys.executable, "-m", "edge_tts", "--voice", v,
                     f"--rate={r}", f"--pitch={p}", "--text", text,
                     "--write-media", mp3],
                    capture_output=True, text=True)
                if pr.returncode == 0 and os.path.exists(mp3) and os.path.getsize(mp3) > 800:
                    ok = True
                    break
                time.sleep(1.5 * (attempt + 1))
            if not ok:
                print(f"  ! tts failed {v} {text!r}")
                continue
            subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", mp3,
                            "-ar", "16000", "-ac", "1", wav], check=False)
            if os.path.exists(mp3):
                os.remove(mp3)
            made += 1
            if made % 20 == 0:
                print(f"  {made} clips…")

    print(f"{made} written, {skipped} already there -> {out_dir}")


if __name__ == "__main__":
    main()
