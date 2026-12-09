#!/usr/bin/env python3
"""Shared plumbing: config, WAV IO, mel/embedding features, the tiny MLP.

Everything in this file is phrase-agnostic. Change `config.json`, not this.

Pipeline (identical to the on-device engine in ../android/WakeWord.kt):

    16 kHz mono PCM
      -> melspectrogram.onnx            [1, N]        -> [1, 1, T, 32]
      -> normalise  mel/10 + 2
      -> sliding 76-frame windows, stride 8, take the last K of them
      -> embedding_model.onnx           [K, 76, 32, 1] -> [K, 96] -> 960 floats
      -> standardise with mu/sd
      -> two heads (phrase, speaker), both must fire
"""
import json
import os
import wave

import numpy as np
import onnxruntime as ort

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ------------------------------------------------------------------ config

DEFAULTS = {
    "name": "wake",
    "phrase": "hey wake",
    "shortPhrase": "",
    "sampleRate": 16000,
    "win": 76,
    "stride": 8,
    "k": 10,
    "positives": ["pos"],
    "synth": ["synth"],
    "negatives": ["neg_own", "neg_other"],
    "otherVoicePrefixes": ["tv_", "nm_", "ov_"],
    "folds": 5,
    "targetFalseWake": 0.02,
    "maxWindowsPerClip": 10,
    "steps": 1200,
    "nearMisses": [],
    "syntheticVoices": ["en-US-AvaNeural", "en-GB-RyanNeural"],
}


def load_config(path=None):
    path = path or os.environ.get("WAKE_CONFIG") or os.path.join(PKG, "config.json")
    cfg = dict(DEFAULTS)
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            cfg.update(json.load(f))
    cfg["_path"] = path
    cfg["_pkg"] = PKG
    cfg["_data"] = os.environ.get("WAKE_DATA") or os.path.join(PKG, "data")
    cfg["_models"] = os.path.join(PKG, "models")
    cfg["_out"] = os.path.join(PKG, "model")
    return cfg


SR = 16000      # every model here is trained at 16 kHz; do not change


# ------------------------------------------------------------------- audio

def read_wav(path):
    with wave.open(path) as w:
        n, ch, sw, rate = w.getnframes(), w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(n)
    if sw == 2:
        x = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        x = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        x = np.frombuffer(raw, dtype=np.uint8).astype(np.float32) / 128.0 - 1.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    if rate != SR:
        idx = np.linspace(0, len(x) - 1, int(len(x) * SR / rate))
        x = np.interp(idx, np.arange(len(x)), x).astype(np.float32)
    return x


def trim(x, rel=0.08):
    """Cut leading/trailing near-silence, keeping 100 ms of context each side."""
    if len(x) == 0:
        return x
    frame = 320
    n = len(x) // frame
    if n < 2:
        return x
    e = np.array([np.sqrt(np.mean(x[i * frame:(i + 1) * frame] ** 2)) for i in range(n)])
    peak = e.max()
    if peak <= 1e-6:
        return x
    keep = np.where(e > peak * rel)[0]
    if len(keep) == 0:
        return x
    a, b = keep[0] * frame, (keep[-1] + 1) * frame
    return x[max(0, a - 1600):min(len(x), b + 1600)]


def room_tone(seconds, floor_db=-52.0, rng=None, sr=SR):
    """Quiet room noise at a given level. Use this, never zeros.

    A mel spectrogram of digital silence is degenerate, and this family of model
    answers ~0.93 to it — so padding with zeros manufactures wakes that have
    nothing to do with the phrase.
    """
    rng = rng if rng is not None else np.random.default_rng(0)
    n = rng.normal(0, 1, int(seconds * sr)).astype(np.float32)
    n = np.convolve(n, np.ones(4, dtype=np.float32) / 4, mode="same")
    return n * (10 ** (floor_db / 20.0) / (np.sqrt(np.mean(n ** 2)) + 1e-9))


def window_db(x, nwin, win=76, stride=8, sr=SR):
    """RMS in dBFS of the audio under each classifier window.

    Window i covers mel frames [stride*i, stride*i+win); one mel frame is 160
    samples at 16 kHz. The app drops windows below -45 dBFS, so training should
    see the same distribution the app scores.
    """
    out = np.full(nwin, -120.0, dtype=np.float32)
    for i in range(nwin):
        seg = x[i * stride * 160:i * stride * 160 + win * 160]
        if len(seg):
            out[i] = 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-9)
    return out


def load(cfg, label):
    """Every .wav in data/<label>, sorted, as (filename, samples)."""
    d = os.path.join(cfg["_data"], label)
    if not os.path.isdir(d):
        return []
    return [(f, read_wav(os.path.join(d, f)))
            for f in sorted(os.listdir(d)) if f.lower().endswith(".wav")]


# ---------------------------------------------------------------- features

class Featurizer:
    def __init__(self, cfg):
        self.cfg = cfg
        self.WIN = int(cfg["win"])
        self.STRIDE = int(cfg["stride"])
        self.K = int(cfg["k"])
        self._mel = ort.InferenceSession(
            os.path.join(cfg["_models"], "melspectrogram.onnx"),
            providers=["CPUExecutionProvider"])
        self._emb = ort.InferenceSession(
            os.path.join(cfg["_models"], "embedding_model.onnx"),
            providers=["CPUExecutionProvider"])

    def embed(self, x):
        """-> [n_windows, 96] embeddings."""
        need = (self.WIN + 8) * 160
        if len(x) < need:
            x = np.pad(x, (0, need - len(x)))
        out = self._mel.run(None, {"input": x.reshape(1, -1).astype(np.float32)})[0]
        mel = np.squeeze(out)
        if mel.ndim == 1:
            mel = mel.reshape(-1, 32)
        # The embedding model was trained on normalised log-mel, not raw dB.
        # Raw values run -62..+18; /10+2 brings them to about -4..+4.
        mel = mel / 10.0 + 2.0
        n = (len(mel) - self.WIN) // self.STRIDE + 1
        if n < 1:
            return np.zeros((0, 96), dtype=np.float32)
        batch = np.stack([mel[i * self.STRIDE:i * self.STRIDE + self.WIN] for i in range(n)])
        e = self._emb.run(None, {"input_1": batch.reshape(n, self.WIN, 32, 1).astype(np.float32)})[0]
        return e.reshape(n, -1).astype(np.float32)

    def windows(self, e):
        """-> [n, k*96], the exact vector the classifier consumes."""
        k = self.K
        if len(e) == 0:
            return np.zeros((0, k * 96), dtype=np.float32)
        if len(e) < k:
            e = np.vstack([e, np.repeat(e[-1:], k - len(e), axis=0)])
        return np.stack([e[i:i + k].reshape(-1) for i in range(len(e) - k + 1)])

    def features(self, clip):
        return self.windows(self.embed(trim(clip)))


def augment(x, rng, noise_pool):
    """Cheap, realistic ways to multiply a small dataset of spoken phrases."""
    y = x.copy()
    y *= rng.uniform(0.45, 1.6)                     # distance / mic gain
    if noise_pool and rng.random() < 0.75:          # room noise
        n = noise_pool[rng.integers(len(noise_pool))]
        if len(n) < len(y):
            n = np.pad(n, (0, len(y) - len(n)))
        off = rng.integers(0, max(1, len(n) - len(y)))
        y += n[off:off + len(y)] * rng.uniform(0.05, 0.5)
    if rng.random() < 0.5:                          # timing
        y = np.roll(y, int(rng.integers(-800, 800)))
    if rng.random() < 0.6:                          # pitch + speed
        f = rng.uniform(0.85, 1.18)
        n = max(1, int(len(y) * f))
        y = np.interp(np.linspace(0, len(y) - 1, n), np.arange(len(y)), y).astype(np.float32)
    return np.clip(y, -1, 1)


# --------------------------------------------------------------------- MLP

def fit(rng, X, y, wts, hid=64, steps=2500, lr=2e-3, wd=2e-4):
    """One hidden layer, ReLU, Adam. Pure numpy so there is nothing to install."""
    dim = X.shape[1]
    W1 = rng.normal(0, np.sqrt(2 / dim), (dim, hid)).astype(np.float32)
    b1 = np.zeros(hid, dtype=np.float32)
    W2 = rng.normal(0, np.sqrt(2 / hid), (hid, 1)).astype(np.float32)
    b2 = np.zeros(1, dtype=np.float32)
    ps = [W1, b1, W2, b2]
    m = [np.zeros_like(p) for p in ps]
    v = [np.zeros_like(p) for p in ps]
    ys = y * 0.9 + 0.05
    b1a, b2a, eps = 0.9, 0.999, 1e-8
    for step in range(1, steps + 1):
        h = np.maximum(0, X @ W1 + b1)
        p = 1 / (1 + np.exp(-np.clip((h @ W2 + b2).ravel(), -30, 30)))
        g = (p - ys) * wts / len(X)
        gW2 = (h.T @ g.reshape(-1, 1)).astype(np.float32) + wd * W2
        gb2 = np.array([g.sum()], dtype=np.float32)
        gh = (g.reshape(-1, 1) @ W2.T) * (h > 0)
        gW1 = (X.T @ gh).astype(np.float32) + wd * W1
        gb1 = gh.sum(0).astype(np.float32)
        for i, gr in enumerate([gW1, gb1, gW2, gb2]):
            m[i] = b1a * m[i] + (1 - b1a) * gr
            v[i] = b2a * v[i] + (1 - b2a) * gr * gr
            ps[i] -= lr * (m[i] / (1 - b1a ** step)) / (np.sqrt(v[i] / (1 - b2a ** step)) + eps)
    return ps


def predict(ps, Z, mu, sd):
    W1, b1, W2, b2 = ps
    Z = (Z - mu) / sd
    h = np.maximum(0, Z @ W1 + b1)
    return 1 / (1 + np.exp(-np.clip((h @ W2 + b2).ravel(), -30, 30)))


def balance(y):
    w = np.where(y > 0.5, max(1.0, (y <= 0.5).sum() / max(1, (y > 0.5).sum())), 1.0).astype(np.float32)
    return w / w.mean()


def head_json(h, thr):
    W1, b1, W2, b2 = h
    r5 = lambda v: round(float(v), 5)
    return {"threshold": r5(thr),
            "W1": [[r5(v) for v in row] for row in W1], "b1": [r5(v) for v in b1],
            "W2": [r5(v) for v in W2.ravel()], "b2": r5(b2[0])}


# ------------------------------------------------------------------ scoring

def score_clip(fz, clf, clip):
    """Max (phrase, speaker) over the clip's windows, exactly like the device."""
    w = fz.features(clip)
    if not len(w):
        return 0.0, 0.0
    mu, sd = np.array(clf["mu"]), np.array(clf["sd"])
    Z = (w - mu) / np.where(sd == 0, 1, sd)
    s1 = predict(ps_from(clf["stage1"]), Z, 0, 1)
    s2 = predict(ps_from(clf["stage2"]), Z, 0, 1)
    return float(s1.max()), float(s2.max())


def ps_from(o):
    return (np.array(o["W1"], dtype=np.float32), np.array(o["b1"], dtype=np.float32),
            np.array(o["W2"], dtype=np.float32).reshape(-1, 1),
            np.array([o.get("b2", 0.0)], dtype=np.float32))


def load_classifier(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)
