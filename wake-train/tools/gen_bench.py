#!/usr/bin/env python3
"""Build a labelled held-out benchmark on voices the model has never heard.

Cross-validation is an in-fold number: it says what the model does on audio
that shares voices with its training set. This says what it does to a stranger,
which is the only number that matters for a shared app.

Categories are labelled, because "did it fire" is not the question — the
question is which *kinds* of speech it confuses.

    python tools/gen_bench.py --out bench
    python tools/gen_bench.py --out bench --skip-existing
"""
import argparse
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

# Deliberately disjoint from config.json's syntheticVoices.
VOICES = [
    "en-US-ChristopherNeural",
    "en-US-EricNeural",
    "en-GB-MaisieNeural",
    "en-US-RogerNeural",
    "en-US-SteffanNeural",
]

# label -> should the detector fire?  None = borderline, report separately.
CATEGORIES = {
    "bare": (True, ["Mia", "Hey Mia"]),
    "punct": (True, ["Mia!", "Mia?", "Hey Mia!"]),
    "request": (True, ["Mia, can you help me with fractions?",
                       "Hey Mia, explain photosynthesis please.",
                       "Hi Mia, what is a derivative?"]),
    "leading": (True, ["Okay, um, Mia, what is a fraction?",
                       "So, uh, hey Mia, how do I solve this?"]),
    # The hard ones. "Mia said she would call" contains the name and is not an
    # address; the transcript will reject it, but every one of these that the
    # model fires on costs a transcription.
    "near": (None, ["Maria called earlier",
                    "Mia said she would call",
                    "Ask Mia about the meeting"]),
    "neg": (False, ["Can you help me with fractions?",
                    "The lesson starts at nine tomorrow.",
                    "I need to finish my homework before dinner.",
                    "Do you want a coffee?"]),
}


def tts(voice, text, mp3, ffmpeg):
    for attempt in range(4):
        pr = subprocess.run(
            [sys.executable, "-m", "edge_tts", "--voice", voice,
             "--text", text, "--write-media", mp3],
            capture_output=True, text=True)
        if pr.returncode == 0 and os.path.exists(mp3) and os.path.getsize(mp3) > 800:
            return True
        time.sleep(1.5 * (attempt + 1))
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="bench")
    ap.add_argument("--skip-existing", action="store_true")
    args = ap.parse_args()

    ffmpeg = os.environ.get("FFMPEG") or "ffmpeg"
    if not os.path.exists(os.path.join(args.out, "labels.json")):
        os.makedirs(args.out, exist_ok=True)

    labels = {}
    made = 0
    for vi, voice in enumerate(VOICES):
        parts = voice.split("-")          # en-US-ChristopherNeural
        tag = (parts[1] + parts[2][:4]).lower()   # uschri, gbmais, ...
        for label, (_want, texts) in CATEGORIES.items():
            for ti, text in enumerate(texts):
                name = f"{label}_{tag}_{ti}.wav"
                path = os.path.join(args.out, name)
                labels[name] = {"label": label, "text": text, "voice": voice}
                if args.skip_existing and os.path.exists(path):
                    continue
                mp3 = path[:-4] + ".mp3"
                if not tts(voice, text, mp3, ffmpeg):
                    print(f"  ! tts failed {voice} {text!r}")
                    labels.pop(name, None)
                    continue
                subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", mp3,
                                "-ar", "16000", "-ac", "1", path],
                               check=False)
                if os.path.exists(mp3):
                    os.remove(mp3)
                made += 1
                print(f"  {name:<26} {text}")

    C_json = os.path.join(args.out, "labels.json")
    import json
    prev = {}
    if os.path.exists(C_json):
        with open(C_json, encoding="utf-8") as f:
            prev = json.load(f)
    prev.update(labels)
    with open(C_json, "w", encoding="utf-8") as f:
        json.dump(prev, f, indent=1)
    print(f"\n{made} clips written to {args.out}/ ({len(prev)} labelled)")


if __name__ == "__main__":
    main()
