"""Original soundtrack + sound design for the VentaIQ launch film (numpy only, no samples).

120 BPM. D minor → F major (vi–IV–I–V … IV–V–I): confident, warm, not aggressive.
Every sound effect is triggered from audio/cues.json, which the film's timeline exports, so
clicks, pops, whooshes and type hits land on the exact frames they belong to.

  python3 audio/score.py audio/cues.json audio/out
Writes music.wav, sfx.wav and mix.wav (48 kHz, 24-bit stereo).
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

SR = 48_000
BPM = 120
BEAT = 60 / BPM
BAR = 4 * BEAT
cues_path, out_dir = Path(sys.argv[1]), Path(sys.argv[2])
CUES = json.loads(cues_path.read_text())
DUR = float(CUES["duration"])
# Film clock (composition/film.js): the groove runs under Automate, Feature 3 and the ecosystem,
# drops out just before the logo, and the outro chords start on the logo hit.
GROOVE_END = 15.2
LOGO = 15.56
N = int(round(SR * DUR))
rng = np.random.default_rng(20261009)


# ── basics ────────────────────────────────────────────────────────────────────
def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def tt(n):
    return np.arange(n) / SR


def db(x):
    return 10 ** (x / 20)


def stereo(mono, pan=0.0):
    a = (pan + 1) * np.pi / 4
    return np.stack([mono * np.cos(a), mono * np.sin(a)], axis=1)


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


def env_exp(n, decay):
    return np.exp(-tt(n) / decay)


def env_ar(n, attack, release_start=None, release=0.05):
    e = np.ones(n)
    a = int(attack * SR)
    if a > 0:
        e[:a] = np.linspace(0, 1, a) ** 2
    if release_start is not None:
        r0 = int(release_start * SR)
        r = int(release * SR)
        if r0 < n:
            seg = min(n - r0, r)
            e[r0:r0 + seg] *= np.linspace(1, 0, seg)
            e[r0 + seg:] = 0
    return e


def butter_mag(freqs, fc, order=2, kind="lp"):
    fc = np.maximum(fc, 1.0)
    r = (freqs / fc) ** (2 * order)
    return 1 / np.sqrt(1 + r) if kind == "lp" else np.sqrt(r / (1 + r))


def bp_mag(freqs, fc, q=1.0):
    bw = fc / q
    return 1 / np.sqrt(1 + ((freqs - fc) / (bw / 2)) ** 2)


def fft_filter(x, resp):
    """Static filter: resp(freqs) -> magnitude."""
    n = 1 << int(np.ceil(np.log2(len(x) + 1)))
    X = np.fft.rfft(x, n)
    f = np.fft.rfftfreq(n, 1 / SR)
    return np.fft.irfft(X * resp(f), n)[: len(x)]


def stft_filter(x, resp_at, frame=2048, hop=512):
    """Time-varying filter: resp_at(time_seconds, freqs) -> magnitude."""
    win = np.hanning(frame)
    pad = np.concatenate([np.zeros(frame), x, np.zeros(frame)])
    out = np.zeros_like(pad)
    norm = np.zeros_like(pad)
    f = np.fft.rfftfreq(frame, 1 / SR)
    for start in range(0, len(pad) - frame, hop):
        seg = pad[start:start + frame] * win
        tc = (start + frame / 2 - frame) / SR
        y = np.fft.irfft(np.fft.rfft(seg) * resp_at(tc, f), frame)
        out[start:start + frame] += y * win
        norm[start:start + frame] += win ** 2
    out = out / np.maximum(norm, 1e-6)
    return out[frame:frame + len(x)]


def fftconv(x, ir):
    n = 1 << int(np.ceil(np.log2(len(x) + len(ir))))
    return np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(ir, n), n)[: len(x) + len(ir) - 1]


def make_ir(rt60=1.8, length=3.0, bright=6000, seed=3):
    r = np.random.default_rng(seed)
    n = int(length * SR)
    t = tt(n)
    decay = np.exp(-6.9 * t / rt60)
    ir = []
    for ch in range(2):
        noise = r.standard_normal(n) * decay
        noise = fft_filter(noise, lambda f: butter_mag(f, bright, 1, "lp") * butter_mag(f, 180, 1, "hp"))
        noise[: int(0.012 * SR)] *= np.linspace(0, 1, int(0.012 * SR))
        ir.append(noise / np.sqrt(np.sum(noise ** 2)))
    return np.stack(ir, axis=1)


IR_HALL = make_ir(2.2, 3.4, 7000)
IR_ROOM = make_ir(0.7, 1.2, 9000, seed=9)


def reverb(stem, ir, wet=0.3):
    out = np.zeros((len(stem) + len(ir) - 1, 2))
    mono = stem.mean(axis=1)
    for ch in range(2):
        out[:, ch] = fftconv(mono, ir[:, ch])
    out = out[: len(stem)]
    return stem * (1 - wet * 0.35) + out * wet


def saturate(x, drive=1.4):
    return np.tanh(x * drive) / np.tanh(drive)


def saw(freq, n, harmonics=None, detune_cents=0.0, phase=0.0):
    t = tt(n)
    f = freq * 2 ** (detune_cents / 1200)
    hmax = harmonics or max(1, int(min(40, (SR / 2.2) / f)))
    y = np.zeros(n)
    for k in range(1, hmax + 1):
        y += np.sin(2 * np.pi * k * f * t + phase * k) / k
    return y * (2 / np.pi)


def tri(freq, n, harmonics=15):
    t = tt(n)
    y = np.zeros(n)
    for i, k in enumerate(range(1, 2 * harmonics, 2)):
        if k * freq > SR / 2.2:
            break
        y += ((-1) ** i) * np.sin(2 * np.pi * k * freq * t) / (k * k)
    return y * (8 / np.pi ** 2)


def noise(n):
    return rng.standard_normal(n)


# ── harmony ───────────────────────────────────────────────────────────────────
# (start, end, pad voicing, bass root)
CHORDS = [
    (0.0, 4.0, [50, 57, 62, 64, 65], 38),  # Dm(add9)
    (4.0, 6.0, [46, 53, 58, 60, 62], 34),  # Bb(add9)
    (6.0, 8.0, [53, 57, 60, 65, 67], 41),  # F(add9)
    (8.0, 10.0, [48, 55, 60, 65, 67], 36),  # Csus4
    (10.0, GROOVE_END, [50, 57, 62, 64, 65], 38),  # Dm(add9)
    (LOGO, 17.2, [46, 53, 58, 62, 65, 72], 34),  # Bb(add9) — logo
    (17.2, 18.6, [48, 55, 60, 64, 67, 72], 36),  # C
    (18.6, DUR + 0.1, [41, 53, 57, 60, 67, 72], 29),  # F(add9) — resolve
]


def chord_at(t):
    for c in CHORDS:
        if c[0] <= t < c[1]:
            return c
    return CHORDS[-1]


KICKS = [2.0 + i * BEAT for i in range(int((GROOVE_END - 2.0) / BEAT))] + [LOGO, 17.2, 18.6]


def sidechain(depth=0.55, rel=0.16):
    t = tt(N)
    g = np.ones(N)
    for k in KICKS:
        i0 = int(k * SR)
        n = min(N - i0, int(0.6 * SR))
        g[i0:i0 + n] = np.minimum(g[i0:i0 + n], 1 - depth * np.exp(-(t[:n]) / rel))
    return g


DUCK = sidechain()


# ── instruments ───────────────────────────────────────────────────────────────
def kick(gain=1.0):
    n = int(0.55 * SR)
    t = tt(n)
    f = 50 + 110 * np.exp(-t / 0.045)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t / 0.28)
    click = noise(n) * np.exp(-t / 0.004) * 0.35
    click = fft_filter(click, lambda fr: butter_mag(fr, 1800, 2, "hp") * butter_mag(fr, 9000, 2, "lp"))
    return saturate(body + click, 1.6) * gain


def clap(gain=1.0):
    n = int(0.35 * SR)
    t = tt(n)
    e = np.zeros(n)
    for d in (0.0, 0.009, 0.019):
        i = int(d * SR)
        e[i:] += np.exp(-(t[: n - i]) / 0.007)
    e += 0.6 * np.exp(-t / 0.11) * (t > 0.022)
    x = noise(n) * e
    x = fft_filter(x, lambda f: bp_mag(f, 1500, 0.9) + 0.4 * butter_mag(f, 5200, 2, "hp"))
    return x * 0.5 * gain


def hat(open_=False, gain=1.0):
    n = int((0.22 if open_ else 0.05) * SR)
    t = tt(n)
    x = noise(n) * np.exp(-t / (0.07 if open_ else 0.012))
    x = fft_filter(x, lambda f: butter_mag(f, 7500, 3, "hp") * butter_mag(f, 15000, 1, "lp"))
    return x * gain * 0.55


def pad_voice(midi, n, attack=0.35):
    f = mtof(midi)
    y = 0.0
    for d, ph in ((-7, 0.0), (0, 1.3), (7, 2.1)):
        y = y + saw(f, n, harmonics=18, detune_cents=d, phase=ph)
    y /= 3
    y += 0.5 * np.sin(2 * np.pi * f * tt(n))
    return y * env_ar(n, attack)


def pluck(midi, length=0.22, bright=1.0):
    n = int(length * SR)
    t = tt(n)
    f = mtof(midi)
    y = np.zeros(n)
    for k in range(1, 9):
        y += np.sin(2 * np.pi * k * f * t) / (k ** 1.6) * np.exp(-t / (0.16 / (1 + (k - 1) * 0.9 / bright)))
    return y * np.minimum(1, t / 0.002) * 0.55


def bell(freqs, length=2.0, decay=0.9, gain=1.0):
    n = int(length * SR)
    t = tt(n)
    y = np.zeros(n)
    for f in freqs:
        for ratio, amp, dk in ((1, 1.0, 1.0), (2.76, 0.32, 0.45), (5.4, 0.12, 0.22), (8.93, 0.05, 0.12)):
            y += amp * np.sin(2 * np.pi * f * ratio * t) * np.exp(-t / (decay * dk))
    return y * np.minimum(1, t / 0.003) * gain / max(1, len(freqs))


# ── music ─────────────────────────────────────────────────────────────────────
music_dry = np.zeros((N, 2))
music_wet_src = np.zeros((N, 2))  # send to hall
drums = np.zeros((N, 2))

# Pad (full length): chord blocks with crossfades
pad = np.zeros(N)
for (t0, t1, notes, _) in CHORDS:
    n = int((min(t1, DUR) - t0 + 0.6) * SR)
    seg = sum(pad_voice(m, n, attack=0.5 if t0 in (0.0, LOGO) else 0.25) for m in notes) / len(notes)
    rel = int(0.6 * SR)
    seg[-rel:] *= np.linspace(1, 0, rel)
    i0 = int(t0 * SR)
    m = min(len(seg), N - i0)
    pad[i0:i0 + m] += seg[:m]


def pad_cut(tc, f):
    # opens from a muffled intro into the groove, closes for the break, blooms on the logo
    if tc < 2.0:
        fc = 380 + 520 * (tc / 2.0) ** 2
    elif tc < GROOVE_END:
        fc = 1500 + 400 * np.sin((tc - 2.0) / 10 * np.pi)
    elif tc < LOGO:
        fc = 700
    else:
        fc = 2600 - 600 * min(1, (tc - LOGO) / (DUR - LOGO))
    return butter_mag(f, fc, 2, "lp") * butter_mag(f, 170, 2, "hp")


pad = stft_filter(pad, pad_cut)
pad_gain = np.interp(tt(N), [0, 1.8, 2.0, GROOVE_END - 0.2, GROOVE_END, LOGO, 18.6, 19.8, DUR], [0.55, 0.8, 0.55, 0.62, 0.3, 0.95, 0.9, 0.7, 0.0])
pad *= pad_gain * (0.55 + 0.45 * DUCK)
music_dry += stereo(pad * 0.42, -0.15) + stereo(pad * 0.42, 0.15)
music_wet_src += stereo(pad * 0.3)

# Intro pulse (0–2): muted 16th notes on D, filter opening — tension, a clock that keeps running
pulse = np.zeros(N)
for i in range(32):
    t0 = i * BEAT / 4
    v = 0.55 + 0.45 * (i % 4 == 0)
    place_sig = saw(mtof(38 + (12 if i % 8 == 6 else 0)), int(0.11 * SR), harmonics=12) * env_exp(int(0.11 * SR), 0.05) * v
    i0 = int(t0 * SR)
    pulse[i0:i0 + len(place_sig)] += place_sig
pulse = stft_filter(pulse, lambda tc, f: butter_mag(f, 260 + 1500 * (tc / 2.0) ** 2.2, 2, "lp"))
music_dry += stereo(pulse * 0.5)

# Bass (2–12 groove, then sustained roots)
bass = np.zeros(N)
for i in range(int((GROOVE_END - 2.0) / (BEAT / 2))):
    t0 = 2.0 + i * BEAT / 2
    _, _, _, root = chord_at(t0 + 0.01)
    octv = 12 if (i % 4 == 3) else 0
    n = int(0.21 * SR)
    sig = saw(mtof(root + octv), n, harmonics=24) * env_ar(n, 0.004, 0.17, 0.04)
    sig += 0.9 * np.sin(2 * np.pi * mtof(root) * tt(n)) * env_ar(n, 0.004, 0.18, 0.03)
    i0 = int(t0 * SR)
    bass[i0:i0 + n] += sig * (1.0 if i % 2 == 0 else 0.78)
for (t0, length, root) in ((LOGO, 1.6, 34), (17.2, 1.4, 36), (18.6, 1.4, 41)):
    n = int(length * SR)
    sig = (0.35 * saw(mtof(root), n, harmonics=10) + np.sin(2 * np.pi * mtof(root) * tt(n))) * env_exp(n, 1.4)
    sig *= np.minimum(1, tt(n) / 0.01)
    i0 = int(t0 * SR)
    bass[i0:i0 + n] += sig[: max(0, min(n, N - i0))] * 0.6
bass = fft_filter(bass, lambda f: butter_mag(f, 520, 3, "lp") * butter_mag(f, 38, 2, "hp"))
bass = saturate(bass * DUCK, 1.3)
music_dry += stereo(bass * 0.4)

# Arp: digital, intelligent texture (2–12, 16ths). Quieter and darker during the name beat.
arp = np.zeros(N)
patt = [0, 2, 4, 3, 1, 3, 4, 2]
for i in range(int((GROOVE_END - 2.0) / (BEAT / 4))):
    t0 = 2.0 + i * BEAT / 4
    if t0 >= GROOVE_END:
        break
    _, _, notes, _ = chord_at(t0 + 0.01)
    m = sorted(notes)[2:] + [sorted(notes)[2] + 12]
    note = m[patt[i % 8] % len(m)] + 12
    vel = (0.9 if i % 4 == 0 else 0.6) * (0.55 if t0 < 5.0 else 1.0)
    sig = pluck(note, 0.24, bright=0.7 if t0 < 5.0 else 1.1) * vel
    i0 = int(t0 * SR)
    arp[i0:i0 + len(sig)] += sig[: max(0, min(len(sig), N - i0))]
arp = fft_filter(arp, lambda f: butter_mag(f, 300, 2, "hp") * butter_mag(f, 7000, 2, "lp"))
# ping-pong dotted-8th delay
delay = int(0.375 * SR)
arp_l = arp.copy()
arp_r = np.zeros(N)
fb = arp.copy()
for k in range(1, 5):
    fb = np.concatenate([np.zeros(delay), fb[:-delay]]) * 0.38
    if k % 2:
        arp_r += fb
    else:
        arp_l += fb
music_dry += np.stack([arp_l, arp_r], axis=1) * 0.28
music_wet_src += stereo(arp * 0.22)

# Outro motif (logo →): slow bell-pluck arpeggio, resolving
motif = [(LOGO + o, m) for o, m in ((0, 70), (0.5, 74), (1.0, 77), (1.5, 76), (2.0, 72), (2.5, 79), (3.2, 77), (3.7, 81), (4.1, 84))]
for t0, m in motif:
    sig = pluck(m, 0.9, bright=1.4) * 0.7
    place(music_dry, sig, t0, 0.32, pan=0.25 if m % 2 else -0.25)
    place(music_wet_src, sig, t0, 0.3)

# Drums
for k in KICKS:
    g = 1.0 if k < GROOVE_END else 0.85
    place(drums, kick(g), k, 0.95)
for bar0 in np.arange(4.0, GROOVE_END, BAR):
    for b in (bar0 + BEAT, bar0 + 3 * BEAT):
        c = clap()
        place(drums, c, b, 0.55)
        place(music_wet_src, stereo(c), b, 0.25)
for i in range(int((GROOVE_END - 2.0) / (BEAT / 4))):
    t0 = 2.0 + i * BEAT / 4
    vel = [1.0, 0.45, 0.7, 0.45][i % 4] * (0.65 if t0 < 5 else 1.0)
    place(drums, hat(False, vel), t0 + (0.004 if i % 2 else 0), 0.34, pan=0.18)
for i in range(16):
    t0 = 5.0 + BEAT / 2 + i * BEAT
    if t0 < GROOVE_END:
        place(drums, hat(True, 0.8), t0, 0.22, pan=-0.2)
# ticking clock in the intro (missed time)
for i in range(4):
    tk = bell([2093.0], 0.25, 0.04, 1.0)
    place(drums, tk, i * BEAT, 0.08, pan=0.35 if i % 2 else -0.35)

music = music_dry + drums + reverb(music_wet_src, IR_HALL, wet=1.0) * 0.35
# break before the logo: everything but the riser ducks
gap = np.interp(tt(N), [0, GROOVE_END - 0.1, GROOVE_END + 0.05, LOGO - 0.1, LOGO, DUR], [1, 1, 0.25, 0.25, 1, 1])
music *= gap[:, None]
fade = np.interp(tt(N), [0, 0.04, DUR - 0.9, DUR], [0, 1, 1, 0])
music *= fade[:, None]


# ── sound design (from the cue sheet) ─────────────────────────────────────────
sfx = np.zeros((N, 2))
sfx_wet = np.zeros((N, 2))
PENTA = [74, 77, 79, 81, 84, 86]  # D minor pentatonic, high


def whoosh(dur, f0, f1, gain=1.0, bright=1.0):
    n = int(dur * SR)
    x = noise(n)
    t = tt(n) / dur
    env = np.sin(np.pi * np.clip(t, 0, 1)) ** 1.6
    y = stft_filter(x * env, lambda tc, f: bp_mag(f, f0 * (f1 / f0) ** np.clip(tc / dur, 0, 1), 1.1) * bright, frame=1024, hop=256)
    return y * gain


def riser(dur, gain=1.0):
    n = int(dur * SR)
    t = tt(n) / dur
    x = noise(n) * t ** 2.2
    y = stft_filter(x, lambda tc, f: bp_mag(f, 400 * (16 ** np.clip(tc / dur, 0, 1)), 1.6), frame=1024, hop=256)
    tone = np.sin(2 * np.pi * np.cumsum(220 * 2 ** (2 * t)) / SR) * t ** 2 * 0.25
    return (y + tone) * gain


def impact(gain=1.0, root=38):
    n = int(1.8 * SR)
    t = tt(n)
    f = 38 + 40 * np.exp(-t / 0.18)
    boom = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.75)
    crack = fft_filter(noise(n) * np.exp(-t / 0.06), lambda fr: butter_mag(fr, 4000, 2, "lp") * butter_mag(fr, 120, 1, "hp")) * 0.5
    shimmer = bell([mtof(root + 36), mtof(root + 43), mtof(root + 48)], 1.8, 0.7, 0.35)
    return saturate(boom * 0.9 + crack, 1.3) * gain, shimmer * gain


def blip(gain, pan):
    m = PENTA[int(rng.integers(0, len(PENTA)))]
    n = int(0.16 * SR)
    t = tt(n)
    f = mtof(m)
    y = (np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * f * 2.01 * t)) * np.exp(-t / 0.045)
    return stereo(y * np.minimum(1, t / 0.0015) * gain, pan * 0.7)


def tick(gain=1.0, f=2600):
    n = int(0.03 * SR)
    t = tt(n)
    y = np.sin(2 * np.pi * f * t) * np.exp(-t / 0.006) + 0.3 * noise(n) * np.exp(-t / 0.002)
    return y * gain


def type_hit(gain=1.0):
    n = int(0.18 * SR)
    t = tt(n)
    thump = np.sin(2 * np.pi * (70 + 60 * np.exp(-t / 0.02)) * t) * np.exp(-t / 0.07)
    snap = fft_filter(noise(n) * np.exp(-t / 0.004), lambda f: butter_mag(f, 2500, 2, "hp"))
    return (thump * 0.8 + snap * 0.25) * gain


def pop(up=True, gain=1.0, ai=False):
    n = int(0.16 * SR)
    t = tt(n)
    f = (380 + 620 * (1 - np.exp(-t / 0.025))) if up else (900 - 400 * (1 - np.exp(-t / 0.03)))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.05)
    if ai:
        y += bell([mtof(81), mtof(88)], 0.5, 0.14, 0.9)[:n]
    return y * gain


def key_tick(gain=1.0):
    n = int(0.025 * SR)
    t = tt(n)
    y = fft_filter(noise(n) * np.exp(-t / 0.003), lambda f: bp_mag(f, 3800, 1.4)) + 0.4 * np.sin(2 * np.pi * 1700 * t) * np.exp(-t / 0.004)
    return y * gain


def mouse_click(gain=1.0):
    n = int(0.09 * SR)
    t = tt(n)
    y = np.zeros(n)
    for d, a in ((0.0, 1.0), (0.045, 0.6)):
        i = int(d * SR)
        seg = noise(n - i) * np.exp(-t[: n - i] / 0.0025) + np.sin(2 * np.pi * 3200 * t[: n - i]) * np.exp(-t[: n - i] / 0.003)
        y[i:] += seg * a
    return fft_filter(y, lambda f: butter_mag(f, 900, 2, "hp")) * gain


def data_chatter(dur, gain=1.0):
    n = int(dur * SR)
    y = np.zeros(n)
    for _ in range(26):
        st = int(rng.uniform(0, dur - 0.02) * SR)
        f = rng.choice([1760, 2093, 2349, 2637, 3136])
        m = int(0.012 * SR)
        y[st:st + m] += np.sin(2 * np.pi * f * tt(m)) * np.exp(-tt(m) / 0.004) * rng.uniform(0.3, 1)
    return y * gain


def scan(dur, gain=1.0):
    n = int(dur * SR)
    t = tt(n) / dur
    x = noise(n) * np.sin(np.pi * t) ** 1.2
    y = stft_filter(x, lambda tc, f: bp_mag(f, 2500 + 6000 * np.clip(tc / dur, 0, 1), 3.0), frame=1024, hop=256)
    return y * gain + data_chatter(dur, 0.25 * gain)


def success(gain=1.0):
    a = bell([mtof(84)], 1.2, 0.35, 1.0)
    b = bell([mtof(89)], 1.4, 0.45, 1.0)
    y = np.zeros(int(1.5 * SR))
    y[: len(a)] += a
    y[int(0.085 * SR): int(0.085 * SR) + len(b)] += b[: len(y) - int(0.085 * SR)]
    return y * gain


def logo_hit(gain=1.0):
    boom, _ = impact(1.0, root=34)
    chord = bell([mtof(m) for m in (70, 74, 77, 81, 84)], 3.5, 1.6, 1.6)
    rev = np.zeros(int(0.6 * SR))
    tr = tt(len(rev)) / 0.6
    rev = fft_filter(noise(len(rev)) * tr ** 3, lambda f: butter_mag(f, 6000, 2, "lp") * butter_mag(f, 500, 1, "hp")) * 0.35
    return boom * gain, chord * gain, rev * gain


def glint(dur, gain=1.0):
    n = int(dur * SR)
    t = tt(n)
    y = np.zeros(n)
    for i, m in enumerate((96, 100, 103, 108)):
        st = int(i * 0.06 * SR)
        seg = np.sin(2 * np.pi * mtof(m) * t[: n - st]) * np.exp(-t[: n - st] / 0.25)
        y[st:] += seg * (0.8 - i * 0.12)
    return y * gain * 0.4


for c in CUES["cues"]:
    t0, k, g = c["t"], c["kind"], c.get("gain", 1.0)
    d = c.get("dur", 0.4)
    pan = c.get("pan", 0.0)
    if k == "blip":
        place(sfx, blip(g * 0.24, pan), t0)
        place(sfx_wet, blip(g * 0.15, pan), t0)
    elif k == "word":
        place(sfx, type_hit(g * 0.3), t0, pan=0)
    elif k == "type":
        place(sfx, type_hit(g * 0.7), t0)
    elif k == "riser":
        r = riser(d, g * 0.32)
        place(sfx, r, t0)
        place(sfx_wet, r, t0, 0.5)
    elif k in ("whoosh", "pullback"):
        w = whoosh(d, 300, 3500 if k == "whoosh" else 900, g * 0.7)
        place(sfx, stereo(w, -0.3), t0 - d * 0.45)
        place(sfx, stereo(w, 0.3), t0 - d * 0.42, 0.8)
        if k == "pullback":
            place(sfx, type_hit(0.6), t0 + 0.05)
    elif k == "whip":
        w = whoosh(d, 900, 6000, g * 0.55)
        place(sfx, stereo(w, 0.5), t0 - d * 0.4)
        place(sfx, stereo(w, -0.5), t0 - d * 0.3, 0.7)
    elif k == "impact":
        boom, shim = impact(g)
        place(sfx, boom, t0, 0.78)
        place(sfx_wet, stereo(shim), t0, 0.7)
        place(sfx, stereo(shim), t0, 0.25)
    elif k == "downbeat":
        crash = fft_filter(noise(int(1.6 * SR)) * env_exp(int(1.6 * SR), 0.45), lambda f: butter_mag(f, 4500, 2, "hp"))
        place(sfx, stereo(crash * 0.24, -0.2), t0)
        place(sfx_wet, stereo(crash * 0.1), t0)
    elif k == "tick":
        place(sfx, tick(g * 0.9), t0, pan=0.2)
    elif k == "data":
        place(sfx, data_chatter(d, g * 0.7), t0, pan=-0.2)
    elif k == "scan":
        s = scan(d, g * 0.6)
        place(sfx, s, t0, pan=0.25)
        place(sfx_wet, s, t0, 0.4)
    elif k == "shimmer":
        b = bell([mtof(86), mtof(93), mtof(98)], d + 0.8, 0.5, 0.5)
        place(sfx, b, t0, g * 1.1, pan=0.1)
        place(sfx_wet, b, t0, g * 0.35)
    elif k in ("popAI", "popIn"):
        p = pop(up=True, gain=g * 1.3, ai=(k == "popAI"))
        place(sfx, p, t0, pan=0.35 if k == "popAI" else -0.35)
        place(sfx_wet, p, t0, 0.2)
    elif k == "key":
        place(sfx, key_tick(g * 2.4), t0, pan=float(rng.uniform(-0.2, 0.2)))
    elif k == "select":
        place(sfx, tick(g * 2.0, 1900), t0)
        place(sfx, pop(False, 1.2), t0 + 0.02)
    elif k == "click":
        place(sfx, mouse_click(g * 2.4), t0, pan=0.3)
    elif k == "success":
        s = success(g * 1.05)
        place(sfx, s, t0, pan=0.2)
        place(sfx_wet, s, t0, 0.4)
    elif k == "badge":
        place(sfx, pop(True, g * 1.4), t0)
        place(sfx, bell([mtof(91)], 0.6, 0.2, 0.9), t0 + 0.02)
    elif k == "rise":
        w = whoosh(d, 200, 1400, g * 0.85)
        place(sfx, w, t0 - 0.05, pan=0.4)
    elif k == "sync":
        a = bell([mtof(86)], 0.5, 0.12, 0.8)
        b = bell([mtof(93)], 0.6, 0.16, 0.8)
        place(sfx, a, t0, pan=-0.5)
        place(sfx, b, t0 + 0.11, pan=0.5)
        place(sfx_wet, b, t0 + 0.11, 0.4)
    elif k == "syncPulse":
        p = pluck(93, 0.5, 1.6)
        sig = np.stack([p * np.linspace(0.9, 0.2, len(p)), p * np.linspace(0.2, 0.9, len(p))], axis=1)
        place(sfx, sig, t0 - 0.06, g * 1.2)
        place(sfx_wet, sig, t0 - 0.06, g * 0.3)
    elif k == "logo":
        boom, chord, rev = logo_hit(g)
        place(sfx, boom, t0, 0.8)
        place(sfx, stereo(chord), t0, 0.42)
        place(sfx_wet, stereo(chord), t0, 0.6)
        place(sfx, stereo(rev), t0 - 0.6, 0.6)
    elif k == "glint":
        gl = glint(d + 0.6, g)
        place(sfx, gl, t0, 0.7, pan=0.3)
        place(sfx_wet, gl, t0, 0.5)
    elif k == "cta":
        s = bell([mtof(77), mtof(84)], 1.6, 0.6, 0.6)
        place(sfx, s, t0, g * 0.65)
        place(sfx_wet, s, t0, g * 0.5)

sfx = sfx + reverb(sfx_wet, IR_ROOM, wet=1.0) * 0.5
sfx *= np.interp(tt(N), [0, DUR - 0.6, DUR], [1, 1, 0])[:, None]


# ── master ────────────────────────────────────────────────────────────────────
def master(x, ceiling_db=-1.2):
    x = fft_filter_st(x, lambda f: butter_mag(f, 34, 3, "hp") * (1 - 0.25 * bp_mag(f, 180, 1.2)))
    peak = np.max(np.abs(x)) + 1e-9
    x = x / peak * 0.98
    x = np.tanh(x * 1.25) / np.tanh(1.25)  # gentle glue / soft clip
    return x / (np.max(np.abs(x)) + 1e-9) * db(ceiling_db)


def fft_filter_st(x, resp):
    return np.stack([fft_filter(x[:, 0], resp), fft_filter(x[:, 1], resp)], axis=1)


def write_wav(path, x):
    x = np.clip(x, -1, 1)
    pcm = (x * (2 ** 23 - 1)).astype(np.int32)
    b = np.zeros((pcm.shape[0], 2, 3), dtype=np.uint8)
    for ch in range(2):
        v = pcm[:, ch].astype(np.int64) & 0xFFFFFF
        b[:, ch, 0] = v & 0xFF
        b[:, ch, 1] = (v >> 8) & 0xFF
        b[:, ch, 2] = (v >> 16) & 0xFF
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(3)
        w.setframerate(SR)
        w.writeframes(b.tobytes())


out_dir.mkdir(parents=True, exist_ok=True)
rms = lambda x: np.sqrt(np.mean(x ** 2)) + 1e-12
music_n = music / rms(music) * db(-20)


def win_db(x, t0, w):
    a = int(t0 * SR)
    seg = x[a:a + int(w * SR)]
    return 20 * np.log10(np.sqrt(np.mean(seg ** 2)) + 1e-12)


# Calibrate the SFX stem so product sounds (pops, click, select, success, badge) land ~1 dB over
# the music at the moment they play; the big hits are then soft-limited.
UI = {"popAI", "popIn", "click", "select", "success", "badge", "sync"}
diffs = [win_db(sfx, c["t"], 0.12) - win_db(music_n, c["t"], 0.12) for c in CUES["cues"] if c["kind"] in UI]
sfx_n = sfx * db(1.0 - float(np.median(diffs)))
ceil = db(-4)
sfx_n = np.tanh(sfx_n / ceil) * ceil
# Product sounds sit on top: the music dips up to ~3.5 dB under them (fast attack, 140 ms release).
lvl = np.abs(sfx_n).max(axis=1)
env = np.zeros(N)
a_att, a_rel = np.exp(-1 / (0.004 * SR)), np.exp(-1 / (0.14 * SR))
e = 0.0
for i in range(0, N, 32):
    v = lvl[i:i + 32].max()
    e = v if v > e else e * a_rel ** 32
    env[i:i + 32] = e
duck_sfx = 1 - 0.33 * np.clip(env / db(-22), 0, 1)
music_n = music_n * duck_sfx[:, None]
mix = music_n + sfx_n
write_wav(out_dir / "music.wav", master(music_n))
write_wav(out_dir / "sfx.wav", sfx_n / max(1.0, np.max(np.abs(sfx_n)) / db(-1)))
write_wav(out_dir / "mix.wav", master(mix))
print("music rms dB", 20 * np.log10(rms(music_n)), "sfx peak dB", 20 * np.log10(np.max(np.abs(sfx_n))))
print("wrote", out_dir)


# ── optional voiceover mix ────────────────────────────────────────────────────
def read_wav24(path):
    with wave.open(str(path), "rb") as w:
        assert w.getsampwidth() == 3 and w.getframerate() == SR
        raw = np.frombuffer(w.readframes(w.getnframes()), dtype=np.uint8).reshape(-1, w.getnchannels(), 3)
    v = raw[..., 0].astype(np.int32) | (raw[..., 1].astype(np.int32) << 8) | (raw[..., 2].astype(np.int32) << 16)
    v = np.where(v >= 1 << 23, v - (1 << 24), v)
    return v.astype(np.float64) / (2 ** 23 - 1)


vo_path = out_dir / "vo.wav"
if vo_path.exists():
    vo = read_wav24(vo_path)[:N]
    vo = np.pad(vo, ((0, N - len(vo)), (0, 0)))
    vo = fft_filter_st(vo, lambda f: butter_mag(f, 85, 2, "hp") * (1 + 0.25 * bp_mag(f, 3200, 1.2)))
    vo_n = vo / (rms(vo[np.abs(vo).max(axis=1) > 0.01]) + 1e-9) * db(-15)
    lv = np.abs(vo_n).max(axis=1)
    venv = np.zeros(N)
    e = 0.0
    a_rel2 = np.exp(-1 / (0.35 * SR))
    for i in range(0, N, 64):
        v = lv[i:i + 64].max()
        e = max(v, e * a_rel2 ** 64)
        venv[i:i + 64] = e
    k_vo = np.clip(venv / db(-30), 0, 1)
    mix_vo = music_n * (1 - 0.68 * k_vo)[:, None] + sfx_n * (1 - 0.45 * k_vo)[:, None] + vo_n
    write_wav(out_dir / "mix_vo.wav", master(mix_vo))
    print("wrote mix_vo.wav")
