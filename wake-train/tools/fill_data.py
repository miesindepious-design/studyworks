#!/usr/bin/env python3
"""Fill out the two datasets that decide whether the phrase detector is usable.

Two problems, one script, because both are "more edge-tts audio":

  synth_ctx   the phrase running straight into a request. A model trained only
              on bare "Hi Tutor" needs a pause after it; measured on unseen
              voices, "Hi Tutor, can you help me with fractions?" woke it 1
              time in 10. This is how people actually talk to a tutor.

  neg_other   ordinary speech and near-misses, across many voices. Stage 1
              learns "not the phrase" from these, so 20 clips is not a dataset.

Concurrency is 8: the per-clip cost is almost all network, and spawning one
python per clip spends most of its time booting.

    python tools/fill_data.py --what ctx --count 160
    python tools/fill_data.py --what neg --count 200
"""
import argparse
import asyncio
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

RATES = ["-20%", "-10%", "+0%", "+12%", "+25%"]
PITCH = ["-15Hz", "-6Hz", "+0Hz", "+8Hz", "+18Hz"]

# Clauses deliberately share no wording with ORDINARY or with the benchmark's
# negatives. The first version used "can you help me with fractions", which is
# also a negative sentence — the model then learned the clause as part of the
# phrase and fired on it. Keep the two lists disjoint.
CLAUSES = [
    "explain photosynthesis please",
    "how do I solve this equation",
    "can you check my answer",
    "help me understand this chapter",
    "what does this word mean",
    "why is the sky blue",
    "walk me through this problem",
    "what is the capital of France",
]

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

SEM = asyncio.Semaphore(8)


async def one(voice, text, rate, pitch, mp3):
    import edge_tts
    for attempt in range(4):
        try:
            async with SEM:
                c = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
                await c.save(mp3)
            if os.path.exists(mp3) and os.path.getsize(mp3) > 800:
                return True
        except Exception:
            pass
        await asyncio.sleep(1.0 * (attempt + 1))
    return False


async def run(jobs, ffmpeg):
    """jobs: list of (out_wav, voice, text, rate, pitch)."""
    todo = [j for j in jobs if not os.path.exists(j[0])]
    print(f"{len(jobs)} clips, {len(todo)} to make")
    done = 0

    async def worker(wav, voice, text, rate, pitch):
        nonlocal done
        mp3 = wav[:-4] + ".mp3"
        if await one(voice, text, rate, pitch, mp3):
            subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", mp3,
                            "-ar", "16000", "-ac", "1", wav], check=False)
            os.remove(mp3)
            done += 1
            if done % 20 == 0:
                print(f"  {done}/{len(todo)}")

    await asyncio.gather(*(worker(*j) for j in todo))
    print(f"made {done}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--what", choices=["ctx", "neg", "clause"], required=True)
    ap.add_argument("--count", type=int, default=0, help="cap total clips")
    ap.add_argument("--config", default=None)
    args = ap.parse_args()

    cfg = C.load_config(args.config)
    ffmpeg = os.environ.get("FFMPEG") or "ffmpeg"
    voices = cfg["syntheticVoices"]
    jobs = []

    if args.what == "ctx":
        out = os.path.join(cfg["_data"], "synth_ctx")
        os.makedirs(out, exist_ok=True)
        i = 0
        for vi, v in enumerate(voices):
            for ci, clause in enumerate(CLAUSES):
                jobs.append((os.path.join(out, f"c{i:04d}.wav"), v,
                             f"{cfg['phrase']}, {clause}",
                             RATES[(ci + vi) % len(RATES)],
                             PITCH[(ci * 2 + vi) % len(PITCH)]))
                i += 1
    elif args.what == "clause":
        # The clause sentences on their own, with no phrase in front. Without
        # these the model only ever hears "can you help me with..." attached to
        # the phrase, so it treats clause-like speech as evidence for the phrase
        # and fires on the clause alone. Same words in both classes means the
        # only thing that distinguishes them is the phrase — which is the point.
        out = os.path.join(cfg["_data"], "neg_other")
        os.makedirs(out, exist_ok=True)
        i = 5000
        for v in voices:
            for clause in CLAUSES:
                jobs.append((os.path.join(out, f"tv_{i:04d}.wav"), v,
                             clause[0].upper() + clause[1:] + "?", "+0%", "+0Hz"))
                i += 1
    else:
        out = os.path.join(cfg["_data"], "neg_other")
        os.makedirs(out, exist_ok=True)
        i = 2000
        for v in voices:
            for text in ORDINARY:
                jobs.append((os.path.join(out, f"tv_{i:04d}.wav"), v, text, "+0%", "+0Hz"))
                i += 1
        misses = cfg.get("nearMisses") or []
        for vi, v in enumerate(voices[:6]):
            for mi, text in enumerate(misses):
                jobs.append((os.path.join(out, f"nm_{300 + vi * 100 + mi:04d}.wav"),
                             v, text, "+0%", "+0Hz"))

    if args.count:
        jobs = jobs[:args.count]
    asyncio.run(run(jobs, ffmpeg))


if __name__ == "__main__":
    main()
