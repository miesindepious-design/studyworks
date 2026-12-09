#!/usr/bin/env python3
"""Generate every clip the "Mia" detector needs, in one async pass.

Four sets, because a wake model fails in four different ways:

  synth       the phrase said plainly, many voices, many rates — without this
              it learns one person's mouth.
  synth_ctx   the phrase running straight into a request ("Hey Mia, explain
              photosynthesis"). A model trained only on bare "Mia" learns the
              pause after it and goes deaf the moment somebody actually asks
              something.
  neg_other   ordinary speech, the near-misses ("Maria", "Mia said she would
              call") and the bare clauses used above. The clauses appear in
              both classes on purpose: the only thing that separates them is
              the name, which is exactly what must be learned.
  (no neg_own — this is a shared app, so there is no "my voice" class.)

    python tools/gen_mia.py
"""
import asyncio
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common as C

RATES = ["-20%", "-10%", "+0%", "+12%", "+25%"]
PITCH = ["-15Hz", "-6Hz", "+0Hz", "+8Hz", "+18Hz"]

BARE = [
    "Mia", "Mia?", "Mia.", "Mia!",
    "Hey Mia", "Hey Mia?", "Hey Mia!", "Hey Mia.",
    "Hi Mia", "Hello Mia",
]

# The phrase followed by something, i.e. how it is actually said to an app.
CTX_FORMS = ["Hey Mia", "Hi Mia", "Mia"]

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
    todo = [j for j in jobs if not os.path.exists(j[0])]
    print(f"{len(jobs)} clips, {len(todo)} to make", flush=True)
    done = 0

    async def worker(wav, voice, text, rate, pitch):
        nonlocal done
        mp3 = wav[:-4] + ".mp3"
        if await one(voice, text, rate, pitch, mp3):
            subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", mp3,
                            "-ar", "16000", "-ac", "1", wav], check=False)
            try:
                os.remove(mp3)
            except OSError:
                pass
            done += 1
            if done % 50 == 0:
                print(f"  {done}/{len(todo)}", flush=True)

    await asyncio.gather(*(worker(*j) for j in todo))
    print(f"made {done}", flush=True)


def main():
    cfg = C.load_config(None)
    ffmpeg = os.environ.get("FFMPEG") or "ffmpeg"
    voices = cfg["syntheticVoices"]
    data = cfg["_data"]
    jobs = []

    synth = os.path.join(data, "synth")
    ctx = os.path.join(data, "synth_ctx")
    neg = os.path.join(data, "neg_other")
    for d in (synth, ctx, neg):
        os.makedirs(d, exist_ok=True)

    # 1. bare phrase
    i = 0
    for vi, v in enumerate(voices):
        for ti, text in enumerate(BARE):
            jobs.append((os.path.join(synth, f"s{i:04d}.wav"), v, text,
                         RATES[(ti + vi) % len(RATES)],
                         PITCH[(ti * 2 + vi) % len(PITCH)]))
            i += 1

    # 2. phrase running into a request
    i = 0
    for vi, v in enumerate(voices):
        for ci, clause in enumerate(CLAUSES):
            form = CTX_FORMS[(ci + vi) % len(CTX_FORMS)]
            jobs.append((os.path.join(ctx, f"c{i:04d}.wav"), v,
                         f"{form}, {clause}",
                         RATES[(ci + vi) % len(RATES)],
                         PITCH[(ci * 2 + vi) % len(PITCH)]))
            i += 1

    # 3. ordinary speech
    i = 2000
    for v in voices:
        for text in ORDINARY:
            jobs.append((os.path.join(neg, f"tv_{i:04d}.wav"), v, text, "+0%", "+0Hz"))
            i += 1

    # 4. the bare clauses, so the clause alone is not evidence for the name
    i = 5000
    for v in voices:
        for clause in CLAUSES:
            jobs.append((os.path.join(neg, f"tv_{i:04d}.wav"), v,
                         clause[0].upper() + clause[1:] + "?", "+0%", "+0Hz"))
            i += 1

    # 5. near misses — the name inside a sentence, and the words that sound
    #    like it. "Ask Mia about the meeting" is the hard one: the loudest
    #    second of it contains "Mia" and nothing that greets her.
    i = 7000
    for vi, v in enumerate(voices):
        for mi, text in enumerate(cfg.get("nearMisses") or []):
            jobs.append((os.path.join(neg, f"nm_{i:04d}.wav"), v, text,
                         "+0%", "+0Hz"))
            i += 1

    asyncio.run(run(jobs, ffmpeg))
    for d in (synth, ctx, neg):
        print(os.path.basename(d), len([f for f in os.listdir(d) if f.endswith(".wav")]))


if __name__ == "__main__":
    main()
