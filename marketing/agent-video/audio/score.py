"""Soft music bed + UI sound design for the AI Agent film (numpy only, no samples).

A calm, warm bed (F major, 96 BPM: Fmaj7 – Dm9 – Bbmaj7 – C6) that ducks under the voice, plus
the UI sounds the timeline asks for. Every sound comes from audio/cues.json, which
composition/film.js exports (`node render/render.mjs cues audio/cues.json`).

  python3 audio/score.py audio/cues.json audio/out      # needs audio/out/vo.wav (voiceover.py place)
Writes music.wav, sfx.wav, mix.wav (48 kHz, 16-bit stereo; voice included in mix.wav).
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

SR = 48_000
cues_path, out = Path(sys.argv[1]), Path(sys.argv[2])
C = json.loads(cues_path.read_text())
DUR = float(C["duration"]) + 0.6
N = int(SR * DUR)
rng = np.random.default_rng(20261102)
BPM = 96
BEAT = 60 / BPM
BAR = 4 * BEAT


def tt(n):
    return np.arange(n) / SR


def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def stereo(x, pan=0.0):
    a = (pan + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)], axis=1)


def place(buf, sig, t0, gain=1.0, pan=0.0):
    if sig.ndim == 1:
        sig = stereo(sig, pan)
    i0 = int(round(t0 * SR))
    if i0 >= len(buf):
        return
    j0 = max(0, -i0)
    i0 = max(0, i0)
    n = min(len(sig) - j0, len(buf) - i0)
    if n > 0:
        buf[i0:i0 + n] += sig[j0:j0 + n] * gain


def lowpass(x, fc):
    X = np.fft.rfft(x, axis=0)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    r = 1 / np.sqrt(1 + (f / fc) ** 4)
    return np.fft.irfft(X * (r[:, None] if X.ndim == 2 else r), n=len(x), axis=0)


def highpass(x, fc):
    X = np.fft.rfft(x, axis=0)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    r = (f / fc) ** 2 / np.sqrt(1 + (f / fc) ** 4)
    return np.fft.irfft(X * (r[:, None] if X.ndim == 2 else r), n=len(x), axis=0)


def env(n, a, d):
    e = np.exp(-tt(n) / d)
    k = max(1, int(a * SR))
    e[:k] *= np.linspace(0, 1, k)
    return e


# ── music ────────────────────────────────────────────────────────────────────
CHORDS = [
    [53, 57, 60, 64, 69],  # Fmaj7
    [50, 57, 60, 64, 65],  # Dm9
    [46, 53, 57, 62, 65],  # Bbmaj7
    [48, 55, 60, 64, 69],  # C6
]


def pad_note(m, n):
    t = tt(n)
    x = np.zeros(n)
    for det in (-0.07, 0.0, 0.07):
        f = mtof(m + det)
        x += np.sin(2 * np.pi * f * t) + 0.25 * np.sin(4 * np.pi * f * t + 0.3) + 0.08 * np.sin(6 * np.pi * f * t)
    a = int(0.9 * SR)
    r = int(1.2 * SR)
    e = np.ones(n)
    e[:a] = np.linspace(0, 1, a) ** 1.5
    e[-r:] *= np.linspace(1, 0, r) ** 1.5
    return x * e / 3


music = np.zeros((N, 2))
bar_n = int(BAR * SR)
t0 = 0.0
k = 0
while t0 < DUR:
    ch = CHORDS[k % 4]
    n = int((BAR + 1.2) * SR)
    for i, m in enumerate(ch):
        place(music, pad_note(m, n), t0, 0.05, pan=(i - 2) * 0.25)
    place(music, pad_note(ch[0] - 12, n), t0, 0.06)
    # soft arpeggio, eighths, only in the body of the film
    if 6 < t0 < 90:
        arp = [ch[1] + 12, ch[2] + 12, ch[3] + 12, ch[4] + 12, ch[3] + 12, ch[2] + 12, ch[4] + 12, ch[2] + 12]
        for j, m in enumerate(arp):
            ln = int(0.5 * SR)
            f = mtof(m)
            tn = tt(ln)
            pl = (np.sin(2 * np.pi * f * tn) + 0.3 * np.sin(4 * np.pi * f * tn)) * env(ln, 0.004, 0.18)
            place(music, pl, t0 + j * BEAT / 2, 0.022, pan=0.35 * np.sin(j))
    t0 += BAR
    k += 1
music = lowpass(music, 5200)
# fade in/out
fi = int(1.5 * SR)
music[:fi] *= np.linspace(0, 1, fi)[:, None]
fo = int(3.0 * SR)
music[-fo:] *= np.linspace(1, 0, fo)[:, None]

# ── sound design ─────────────────────────────────────────────────────────────
def noise(n):
    return rng.standard_normal(n)


def click(g):
    n = int(0.05 * SR)
    x = highpass(noise(n), 2500) * env(n, 0.0005, 0.006) + np.sin(2 * np.pi * 1800 * tt(n)) * env(n, 0.0005, 0.01) * 0.6
    return x * g * 0.5


def key(g):
    n = int(0.03 * SR)
    return highpass(noise(n), 3500) * env(n, 0.0003, 0.004) * g * 0.25


def tick(g):
    n = int(0.12 * SR)
    t = tt(n)
    return (np.sin(2 * np.pi * 1760 * t) + 0.4 * np.sin(2 * np.pi * 2640 * t)) * env(n, 0.001, 0.04) * g * 0.22


def pop(g):
    n = int(0.16 * SR)
    t = tt(n)
    f = 520 + 380 * np.exp(-t / 0.03)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.002, 0.05) * g * 0.35


def send(g):
    n = int(0.25 * SR)
    t = tt(n)
    f = 700 + 900 * t / 0.25
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.003, 0.07) * g * 0.22


def success(g):
    n = int(1.1 * SR)
    t = tt(n)
    x = np.zeros(n)
    for i, m in enumerate([72, 76, 79, 84]):
        d = int(i * 0.07 * SR)
        f = mtof(m)
        s = (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t)) * env(n, 0.002, 0.35)
        x[d:] += s[: n - d]
    return x * g * 0.12


def whoosh(g, dur=0.4):
    n = int(dur * SR)
    t = np.linspace(0, 1, n)
    x = lowpass(noise(n), 2500) * np.sin(np.pi * t) ** 2
    return x * g * 0.08


def shimmer(g, dur=0.6):
    n = int(dur * SR)
    t = tt(n)
    x = sum(np.sin(2 * np.pi * mtof(m) * t + m) for m in (84, 88, 91, 96)) * np.sin(np.pi * t / dur) ** 2
    return x * g * 0.03


def confetti(g, dur=1.0):
    n = int(dur * SR)
    x = np.zeros(n)
    for _ in range(26):
        i = int(rng.random() * (n - 2000))
        m = 2000
        f = 2400 + rng.random() * 3000
        x[i:i + m] += np.sin(2 * np.pi * f * tt(m)) * env(m, 0.0005, 0.008)
    return x * g * 0.08


def alarm(g):
    n = int(0.8 * SR)
    t = tt(n)
    gate = (np.sin(2 * np.pi * 6 * t) > 0).astype(float)
    return np.sin(2 * np.pi * 880 * t) * gate * env(n, 0.005, 0.5) * g * 0.08


def swell(g, dur=1.2):
    n = int(dur * SR)
    t = tt(n)
    x = sum(np.sin(2 * np.pi * mtof(m) * t) for m in (65, 69, 72, 76)) * np.sin(np.pi * t / dur) ** 2
    return x * g * 0.04


def rise(g, dur=0.4):
    return whoosh(g * 0.8, dur)


def word(g):
    n = int(0.08 * SR)
    return lowpass(noise(n), 900) * env(n, 0.002, 0.02) * g * 0.08


def logo(g):
    n = int(2.0 * SR)
    t = tt(n)
    x = sum(np.sin(2 * np.pi * mtof(m) * t) * (0.6 if m < 60 else 0.3) for m in (41, 53, 60, 65, 69, 72)) * env(n, 0.01, 0.9)
    return x * g * 0.1


sfx = np.zeros((N, 2))
for c in C["cues"]:
    k, g, t = c["kind"], c.get("gain", 1), c["t"]
    d = c.get("dur", 0.4)
    fx = {
        "click": lambda: click(g), "key": lambda: key(g), "tick": lambda: tick(g), "pop": lambda: pop(g),
        "send": lambda: send(g), "success": lambda: success(g), "whoosh": lambda: whoosh(g, d), "scroll": lambda: whoosh(g * 0.6, d),
        "shimmer": lambda: shimmer(g, d), "confetti": lambda: confetti(g, d), "alarm": lambda: alarm(g), "swell": lambda: swell(g, d),
        "rise": lambda: rise(g, d), "word": lambda: word(g), "logo": lambda: logo(g),
    }.get(k)
    if fx:
        place(sfx, fx(), t, 1.0, pan=0.1 * np.sin(t))


def read_wav(path):
    with wave.open(str(path)) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768
        if w.getnchannels() == 2:
            a = a.reshape(-1, 2)
        else:
            a = np.stack([a, a], axis=1)
    o = np.zeros((N, 2))
    m = min(N, len(a))
    o[:m] = a[:m]
    return o


vo = read_wav(out / "vo.wav") if (out / "vo.wav").exists() else np.zeros((N, 2))
# duck the music under the voice (smoothed envelope)
lev = np.abs(vo[:, 0])
win = int(0.25 * SR)
kern = np.ones(win) / win
envv = np.convolve(lev, kern, mode="same")
duck = 1 - 0.55 * np.clip(envv / 0.02, 0, 1)
duck = np.convolve(duck, np.ones(int(0.2 * SR)) / int(0.2 * SR), mode="same")
music_d = music * duck[:, None]


def write(path, x):
    x = np.clip(x, -1, 1)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((x * 32767).astype(np.int16).tobytes())


out.mkdir(parents=True, exist_ok=True)
write(out / "music.wav", music)
write(out / "sfx.wav", sfx)
mix = music_d * 1.0 + sfx * 0.9 + vo * 1.0
peak = np.max(np.abs(mix))
mix = mix / max(peak, 1e-9) * 0.89
write(out / "mix.wav", mix)
print("music/sfx/mix written", round(DUR, 1), "s; peak before norm", round(float(peak), 3))
