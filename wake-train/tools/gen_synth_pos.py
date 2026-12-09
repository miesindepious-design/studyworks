#!/usr/bin/env python3
"""Synthesise the phrase in many voices, so stage 1 learns words not a person.

This is the single biggest data multiplier in the whole pipeline: one hour of
edge-tts output turns ~60 of your clips into a phrase detector that still works
on the day your voice is hoarse.

    python tools/gen_synth_pos.py            # 20 voices x variations
    python tools/gen_synth_pos.py --limit 6  # quick pass while you test

Needs `edge-tts` and `ffmpeg` on PATH (see requirements.txt).
"""
import argparse
import os
import shutil
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

RATES = ["-20%", "-10%", "+0%", "+12%", "+25%"]
PITCH = ["-15Hz", "-6Hz", "+0Hz", "+8Hz", "+18Hz"]


def texts(cfg):
    p, s = cfg["phrase"], cfg.get("shortPhrase") or ""
    out = [p, p + ".", p.lower(), p + "!", f"{p},", f"{p}?"]
    if s:
        out += [s, s + "?", s + ".", s + "!"]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="cap the number of voices")
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    out_dir = os.path.join(cfg["_data"], (cfg["synth"] or ["synth"])[0])
    os.makedirs(out_dir, exist_ok=True)

    if not shutil.which("ffmpeg"):
        print("ffmpeg is required (it converts edge-tts mp3 to wav)")
        sys.exit(1)

    voices = cfg["syntheticVoices"]
    if args.limit:
        voices = voices[:args.limit]
    lines = texts(cfg)

    made = skipped = 0
    i = 0
    for vi, v in enumerate(voices):
        for ti, text in enumerate(lines):
            r = RATES[(ti + vi) % len(RATES)]
            p = PITCH[(ti * 2 + vi) % len(PITCH)]
            wav = os.path.join(out_dir, f"s{i:04d}.wav")
            i += 1
            if os.path.exists(wav):
                skipped += 1
                continue
            mp3 = os.path.join(out_dir, f"_tmp{i}.mp3")
            ok = False
            for attempt in range(3):
                pr = subprocess.run(
                    [sys.executable, "-m", "edge_tts", "--voice", v, f"--rate={r}",
                     f"--pitch={p}", "--text", text, "--write-media", mp3],
                    capture_output=True, text=True)
                if pr.returncode == 0 and os.path.exists(mp3) and os.path.getsize(mp3) > 800:
                    ok = True
                    break
                # edge-tts throttles if you hammer it; back off and retry
                time.sleep(1.5 * (attempt + 1))
            if not ok:
                print(f"  ! tts failed {v} {text!r}")
                continue
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", mp3,
                            "-ac", "1", "-ar", "16000", wav], check=True)
            os.remove(mp3)
            made += 1
            if made % 40 == 0:
                print(f"  {made} generated...")

    total = len([f for f in os.listdir(out_dir) if f.endswith(".wav")])
    print(f"generated {made} (skipped {skipped}), {os.path.basename(out_dir)} now has {total}")


if __name__ == "__main__":
    main()
