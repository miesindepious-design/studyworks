#!/usr/bin/env python3
"""Generate the three kinds of negative the speaker head needs.

  1. other voices talking normally          (the TV problem)
  2. other voices saying the phrase         (someone else calls your bot)
  3. near-miss phrases                      ("hey quill's", "hey will")

Naming matters: files that start with one of `otherVoicePrefixes` in
config.json (tv_ / nm_ / ov_) are treated as *not you*. Anything else in a
negatives folder is treated as your own voice saying something that is not the
phrase — which is what teaches stage 2 the difference between "him talking" and
"him calling me".

    python tools/gen_negatives.py
"""
import argparse
import os
import shutil
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

ORDINARY = [
    "What time does the shop close tonight",
    "I think it's going to rain tomorrow afternoon",
    "Can you pass me the salt please",
    "The meeting has been moved to Thursday",
    "She said she would call back later",
    "Turn the volume down a little bit",
    "Did you remember to lock the front door",
    "We should probably leave in about ten minutes",
    "That was a really good film actually",
    "The train is delayed by twenty minutes",
    "Have you seen my keys anywhere",
    "I'll have a coffee thanks",
    "They're building a new supermarket on the corner",
    "Let me know when you get home",
    "The battery on this thing is terrible",
    "Do you want to order something to eat",
    "I've already seen that episode",
    "It's supposed to be sunny all weekend",
    "Could you turn the heating up",
    "He's been working there for about five years",
]


def synth(out_dir, text, voice, tag, idx):
    wav = os.path.join(out_dir, f"{tag}_{idx:04d}.wav")
    if os.path.exists(wav):
        return False
    mp3 = os.path.join(out_dir, f"_t{idx}.mp3")
    ok = False
    for attempt in range(3):
        p = subprocess.run([sys.executable, "-m", "edge_tts", "--voice", voice,
                            "--text", text, "--write-media", mp3],
                           capture_output=True, text=True)
        if p.returncode == 0 and os.path.exists(mp3) and os.path.getsize(mp3) > 800:
            ok = True
            break
        time.sleep(1.5 * (attempt + 1))     # edge-tts throttles if you hammer it
    if not ok:
        print(f"  ! tts failed: {text!r}")
        return False
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", mp3,
                    "-ac", "1", "-ar", "16000", wav], check=True)
    os.remove(mp3)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default=None)
    ap.add_argument("--voices", type=int, default=8,
                    help="how many voices read each sentence (content matters "
                         "more than count, voices matter for other users)")
    ap.add_argument("--base", type=int, default=1000,
                    help="first file index, so an older run is not overwritten")
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    out_dir = os.path.join(cfg["_data"], (cfg["negatives"] or ["neg_other"])[-1])
    os.makedirs(out_dir, exist_ok=True)

    if not shutil.which("ffmpeg"):
        print("ffmpeg is required (it converts edge-tts mp3 to wav)")
        sys.exit(1)

    voices = cfg["syntheticVoices"][:args.voices]

    made = {"tv": 0, "nm": 0, "ov": 0}
    idx = args.base
    for vi, v in enumerate(voices):
        for ti, text in enumerate(ORDINARY):
            if synth(out_dir, text, v, "tv", idx):
                made["tv"] += 1
            idx += 1
    print(f"ordinary speech: {made['tv']}")

    misses = cfg.get("nearMisses") or []
    for vi, v in enumerate(voices[:4]):
        for ti, text in enumerate(misses):
            if synth(out_dir, text, v, "nm", 300 + vi * 100 + ti):
                made["nm"] += 1
    print(f"near-miss phrases: {made['nm']}")

    # Other people saying the actual phrase is a *positive* for a shared app —
    # anyone may call the tutor. Those clips belong in data/synth_ctx, not
    # here, so this branch is only for a personal model. Off by default.
    if cfg.get("_personal"):
        other = [cfg["phrase"], cfg["phrase"] + "?", cfg["phrase"] + ", are you there",
                 cfg["phrase"] + " what time is it", cfg["phrase"] + "!", cfg["phrase"] + " hello"]
        for i, text in enumerate(other * 2):
            if synth(out_dir, text, voices[(i + 6) % len(voices)], "ov", 200 + i):
                made["ov"] += 1
        print(f"other voices saying the phrase: {made['ov']}")

    total = len([f for f in os.listdir(out_dir) if f.endswith(".wav")])
    print(f"\n{os.path.basename(out_dir)} now has {total} clips")


if __name__ == "__main__":
    main()
