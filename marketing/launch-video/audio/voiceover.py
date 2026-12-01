"""Optional voiceover (Kokoro TTS, Apache-2.0 model; voice af_heart) placed on the film's timeline.

Each line is synthesised separately and placed where it complements, not competes with, the UI:
under the problem beat, the assembly, across the three features, and on the logo.

  <venv>/bin/python audio/voiceover.py <kokoro-v1.0.onnx> <voices-v1.0.bin> audio/out/vo.wav
Requires: pip install kokoro-onnx soundfile (in a separate virtualenv).
"""
import sys

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

model, voices, out = sys.argv[1:4]
SR_OUT = 48_000
DUR = 20.0
VOICE = "af_heart"

# (start time, text, speed)
LINES = [
    (0.18, "Sales conversations are everywhere.", 1.06),
    (2.22, "VentaIQ brings them together.", 1.04),
    (5.12, "It understands context, automates action, and helps your team move faster.", 1.08),
    (15.6, "Meet VentaIQ — your Agentic CRM.", 0.98),
]

k = Kokoro(model, voices)
track = np.zeros(int(DUR * SR_OUT) + SR_OUT)
for t0, text, speed in LINES:
    audio, sr = k.create(text, voice=VOICE, speed=speed, lang="en-us")
    audio = np.asarray(audio, dtype=np.float64)
    # trim leading/trailing silence
    mask = np.nonzero(np.abs(audio) > 0.01)[0]
    audio = audio[max(0, mask[0] - int(0.02 * sr)): mask[-1] + int(0.12 * sr)]
    # resample to 48 kHz (linear interpolation on an oversampled grid is fine for speech here)
    n_out = int(len(audio) * SR_OUT / sr)
    audio = np.interp(np.linspace(0, len(audio) - 1, n_out), np.arange(len(audio)), audio)
    fade = int(0.01 * SR_OUT)
    audio[:fade] *= np.linspace(0, 1, fade)
    audio[-fade:] *= np.linspace(1, 0, fade)
    i0 = int(t0 * SR_OUT)
    track[i0:i0 + len(audio)] += audio
    print(f"{t0:5.2f}–{t0 + len(audio) / SR_OUT:5.2f}s  {text}")

track = track[: int(DUR * SR_OUT)]
track = track / (np.max(np.abs(track)) + 1e-9) * 0.89
sf.write(out, np.stack([track, track], axis=1), SR_OUT, subtype="PCM_24")
print("wrote", out)
