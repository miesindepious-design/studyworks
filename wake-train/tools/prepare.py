#!/usr/bin/env python3
"""Turn any pile of audio into clean 16 kHz mono clips the trainer can eat.

Handles wav/mp3/m4a/ogg/flac via ffmpeg, mixes to mono, resamples, trims the
silence off both ends, and can split a long recording into one clip per
utterance (that is the fast way to build a dataset: record ten minutes of
yourself saying the phrase every few seconds, then split).

    # one file -> data/pos/
    python tools/prepare.py --in my_clip.m4a --label pos

    # a folder of long recordings -> one clip per utterance
    python tools/prepare.py --in recordings/ --label pos --split

    # ordinary speech for the speaker head (negatives, your voice)
    python tools/prepare.py --in talking/ --label neg_own --split
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C


def to_wav(src, dst):
    """Anything -> 16 kHz mono PCM16 wav, using ffmpeg when it is not already."""
    if src.lower().endswith(".wav"):
        try:
            x = C.read_wav(src)
            write_wav(dst, x)
            return True
        except Exception:
            pass
    if not shutil.which("ffmpeg"):
        print(f"  ! ffmpeg not found, cannot convert {os.path.basename(src)}")
        return False
    p = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src,
                        "-ac", "1", "-ar", "16000", "-f", "wav", dst],
                       capture_output=True, text=True)
    if p.returncode:
        print(f"  ! ffmpeg failed on {os.path.basename(src)}: {p.stderr.strip()[:120]}")
        return False
    return True


def write_wav(path, x):
    pcm = np.clip(x, -1, 1)
    pcm = (pcm * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(C.SR)
        w.writeframes(pcm.tobytes())


def split_on_silence(x, min_gap=0.35, min_len=0.35, max_len=4.0, rel=0.10):
    """Cut a long recording into utterances, one per voiced run."""
    frame = 320                      # 20 ms
    n = len(x) // frame
    if n < 3:
        return [x]
    e = np.array([np.sqrt(np.mean(x[i * frame:(i + 1) * frame] ** 2)) for i in range(n)])
    peak = e.max()
    if peak <= 1e-6:
        return []
    voiced = e > peak * rel
    runs, i = [], 0
    gap_frames = int(min_gap / 0.02)
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        j = i
        quiet = 0
        while j < n and quiet < gap_frames:
            quiet = 0 if voiced[j] else quiet + 1
            j += 1
        a, b = i * frame, min(len(x), (j - quiet) * frame)
        if (b - a) / C.SR >= min_len:
            runs.append(x[max(0, a - 1600):min(len(x), b + 1600)])
        i = j
    # keep only sane lengths; split anything absurdly long
    out = []
    for r in runs:
        if len(r) / C.SR <= max_len:
            out.append(r)
        else:
            step = int(max_len * C.SR)
            out.extend(r[k:k + step] for k in range(0, len(r), step))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="src", required=True, help="file or folder")
    ap.add_argument("--label", required=True, help="data/<label>/ destination")
    ap.add_argument("--split", action="store_true", help="cut long files into utterances")
    ap.add_argument("--prefix", default="", help="filename prefix, e.g. tv_ for other voices")
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    out_dir = os.path.join(cfg["_data"], args.label)
    os.makedirs(out_dir, exist_ok=True)

    files = []
    if os.path.isdir(args.src):
        for f in sorted(os.listdir(args.src)):
            if f.lower().endswith((".wav", ".mp3", ".m4a", ".ogg", ".flac", ".aac", ".opus")):
                files.append(os.path.join(args.src, f))
    else:
        files = [args.src]
    if not files:
        print("nothing to do")
        return

    existing = len([f for f in os.listdir(out_dir) if f.endswith(".wav")])
    made = 0
    tmp = tempfile.mkdtemp()
    for f in files:
        tmp_wav = os.path.join(tmp, "one.wav")
        if not to_wav(f, tmp_wav):
            continue
        x = C.read_wav(tmp_wav)
        clips = split_on_silence(x) if args.split else [C.trim(x)]
        for c in clips:
            if len(c) < 1600:        # 100 ms — too short to be a phrase
                continue
            name = f"{args.prefix}{existing + made:04d}.wav"
            write_wav(os.path.join(out_dir, name), c)
            made += 1
        print(f"  {os.path.basename(f)} -> {len(clips)} clip(s)")

    shutil.rmtree(tmp, ignore_errors=True)
    total = len([f for f in os.listdir(out_dir) if f.endswith(".wav")])
    print(f"\nadded {made}, data/{args.label} now has {total} clips")


if __name__ == "__main__":
    main()
