"""
Original background music for the Leadhood demo video, synthesized from scratch (no samples, no
third-party audio, so no licence to worry about). Calm, Linear/Vercel-style: a warm pad, a soft
bass line, a plucked arpeggio with an echo, and a light beat, laid out to the video's scenes:

  0-5 s    hook            pad only
  5-10 s   type a hunt     + bass
  10-40 s  agent ... usage + arpeggio, soft kick and hats
  40-46 s  closing         beat drops out, pad + arpeggio, fade out

Run:  python3 make_music.py  ->  ../public/music.wav  (then encode, see README in this folder)
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

SR = 44_100
# Length and section starts come from the cut (see --help in the README); defaults fit the
# voiced cut: python3 make_music.py <length> <bass in> <beat in> <beat out>
ARGS = [float(a) for a in sys.argv[1:5]] if len(sys.argv) >= 5 else [56.3, 8.3, 13.2, 48.7]
DURATION, BASS_IN, BEAT_IN, BEAT_OUT = ARGS
BPM = 100
BEAT = 60 / BPM          # 0.6 s
BAR = 4 * BEAT           # 2.4 s
N = int(SR * DURATION)
t_all = np.arange(N) / SR
rng = np.random.default_rng(7)


def hz(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


# Am - F - C - G, two bars each (A minor, calm and slightly hopeful).
CHORDS = [
    [57, 60, 64, 69],  # A3 C4 E4 A4
    [53, 57, 60, 65],  # F3 A3 C4 F4
    [55, 60, 64, 67],  # G3 C4 E4 G4 (C/G)
    [55, 59, 62, 67],  # G3 B3 D4 G4
]
ROOTS = [45, 41, 48, 43]  # A2 F2 C3 G2
CHORD_LEN = 2 * BAR


def chord_at(time: float) -> int:
    return int(time // CHORD_LEN) % len(CHORDS)


def env(n: int, attack: float, release: float) -> np.ndarray:
    e = np.ones(n)
    a = min(n, int(attack * SR))
    r = min(n, int(release * SR))
    if a:
        e[:a] = np.linspace(0, 1, a) ** 2
    if r:
        e[-r:] *= np.linspace(1, 0, r) ** 2
    return e


def soft_saw(freq: float, t: np.ndarray, harmonics: int = 6) -> np.ndarray:
    """A mellow saw: the first few harmonics only (a built-in low-pass)."""
    out = np.zeros_like(t)
    for k in range(1, harmonics + 1):
        out += np.sin(2 * np.pi * freq * k * t) / (k ** 1.6)
    return out


def section_gain(start: float, end: float, fade: float = 1.5) -> np.ndarray:
    g = np.clip((t_all - start) / fade, 0, 1) * np.clip((end - t_all) / fade, 0, 1)
    return g


# ── Pad: detuned soft saws per chord, overlapping fades between chords ──
pad = np.zeros(N)
n_chords = int(np.ceil(DURATION / CHORD_LEN))
for i in range(n_chords):
    start = i * CHORD_LEN
    length = CHORD_LEN + 0.8
    s0 = int(start * SR)
    s1 = min(N, int((start + length) * SR))
    if s0 >= N:
        break
    t = np.arange(s1 - s0) / SR
    seg = np.zeros(s1 - s0)
    for note in CHORDS[i % 4]:
        for detune in (-0.07, 0.0, 0.07):
            seg += soft_saw(hz(note + detune), t + rng.random())
    seg *= env(len(seg), 0.9, 1.0)
    pad[s0:s1] += seg
# Slow swell so the pad breathes.
pad *= 0.85 + 0.15 * np.sin(2 * np.pi * t_all / (CHORD_LEN * 2))

# ── Bass: root on beats 1 and 3, round sine with a little second harmonic ──
bass = np.zeros(N)
for b in range(int(DURATION / BEAT)):
    if b % 4 not in (0, 2):
        continue
    start = b * BEAT
    root = ROOTS[chord_at(start)]
    s0 = int(start * SR)
    s1 = min(N, s0 + int(1.1 * SR))
    t = np.arange(s1 - s0) / SR
    f = hz(root)
    note = (np.sin(2 * np.pi * f * t) + 0.25 * np.sin(2 * np.pi * 2 * f * t)) * np.exp(-t * 2.2)
    note *= env(len(note), 0.01, 0.15)
    bass[s0:s1] += note

# ── Arpeggio: 8th notes over the chord, an octave up, plucked, with an echo ──
arp = np.zeros(N)
pattern = [0, 2, 1, 3, 2, 1, 3, 2]
eighth = BEAT / 2
for k in range(int(DURATION / eighth)):
    start = k * eighth
    chord = CHORDS[chord_at(start)]
    note = chord[pattern[k % len(pattern)]] + 12
    s0 = int(start * SR)
    s1 = min(N, s0 + int(0.9 * SR))
    t = np.arange(s1 - s0) / SR
    f = hz(note)
    pluck = (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(2 * np.pi * 2 * f * t) + 0.1 * np.sin(2 * np.pi * 3 * f * t)) * np.exp(-t * 7)
    pluck *= env(len(pluck), 0.003, 0.05) * (0.8 + 0.2 * (k % 2 == 0))
    arp[s0:s1] += pluck
delay = int(BEAT * 0.75 * SR)
echo = np.zeros(N)
echo[delay:] = arp[:-delay] * 0.35
echo[2 * delay:] += arp[: -2 * delay] * 0.15
arp = arp + echo

# ── Beat: soft kick on every beat, hats on the off-beats ──
kick = np.zeros(N)
hats = np.zeros(N)
for b in range(int(DURATION / BEAT)):
    s0 = int(b * BEAT * SR)
    s1 = min(N, s0 + int(0.3 * SR))
    t = np.arange(s1 - s0) / SR
    freq = 45 + 75 * np.exp(-t * 30)
    phase = 2 * np.pi * np.cumsum(freq) / SR
    kick[s0:s1] += np.sin(phase) * np.exp(-t * 11)
    h0 = int((b + 0.5) * BEAT * SR)
    h1 = min(N, h0 + int(0.06 * SR))
    if h0 < N:
        noise = rng.standard_normal(h1 - h0)
        noise = np.diff(noise, prepend=0)  # crude high-pass: keeps the hiss, drops the thump
        hats[h0:h1] += noise * np.exp(-np.arange(h1 - h0) / SR * 60)

# ── Simple room: a few comb delays on the pad and the arpeggio ──
def room(x: np.ndarray) -> np.ndarray:
    out = x.copy()
    for d_ms, g in ((53, 0.28), (79, 0.22), (113, 0.17), (157, 0.12)):
        d = int(d_ms / 1000 * SR)
        out[d:] += x[:-d] * g
    return out


# ── Mix by section ──
mix = (
    0.050 * room(pad) * section_gain(-2, DURATION + 4, 2.5)
    + 0.30 * bass * section_gain(BASS_IN, BEAT_OUT + 1.5, 1.5)
    + 0.10 * room(arp) * section_gain(BEAT_IN - 1, DURATION + 4, 2.0)
    + 0.35 * kick * section_gain(BEAT_IN, BEAT_OUT, 0.8)
    + 0.020 * hats * section_gain(BEAT_IN + 1.5, BEAT_OUT, 1.0)
)
# Fade in and out over the whole track.
mix *= np.clip(t_all / 1.2, 0, 1) * np.clip((DURATION - t_all) / 3.5, 0, 1)

# Gentle stereo: pad and echo slightly wider than the centre.
left = mix + 0.012 * room(pad) * np.sin(2 * np.pi * 0.07 * t_all)
right = mix - 0.012 * room(pad) * np.sin(2 * np.pi * 0.07 * t_all)
stereo = np.stack([left, right], axis=1)
stereo = np.tanh(stereo * 1.2) / np.tanh(1.2)  # soft limiter
stereo *= 0.70 / np.max(np.abs(stereo))       # peak about -3 dB

out = Path(__file__).resolve().parent.parent / 'public' / 'music.wav'
with wave.open(str(out), 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((stereo * 32767).astype('<i2').tobytes())
print(f'wrote {out} ({DURATION:.1f} s; bass {BASS_IN}s, beat {BEAT_IN}-{BEAT_OUT}s)')
