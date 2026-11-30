"""Voiceover with macOS `say` (Indian English voice), placed on the film's timeline.

  python3 audio/voiceover.py lines            # synthesise each line → audio/out/lines/<id>.wav + durations.json
  python3 audio/voiceover.py place audio/cues.json   # build audio/out/vo.wav from the film's VO in-points

The in-points live in composition/film.js (VO table) and reach this script through
`node render/render.mjs cues audio/cues.json`. Standard library only (+ ffmpeg).
"""
import json
import subprocess
import sys
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
LINES = OUT / "lines"
SR = 48_000
script = json.loads((HERE / "vo_script.json").read_text())


def synth():
    LINES.mkdir(parents=True, exist_ok=True)
    durations = {}
    for line in script["lines"]:
        aiff = LINES / f"{line['id']}.aiff"
        wav = LINES / f"{line['id']}.wav"
        subprocess.run(["say", "-v", script["voice"], "-r", str(script["rate"]), "-o", str(aiff), line["text"]], check=True)
        # trim silence at both ends, mono 48 kHz 16-bit
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error", "-i", str(aiff),
            "-af", "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse,"
                   "highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=80,volume=1.6",
            "-ar", str(SR), "-ac", "1", "-sample_fmt", "s16", str(wav)], check=True)
        aiff.unlink()
        with wave.open(str(wav)) as w:
            durations[line["id"]] = round(w.getnframes() / SR, 3)
        print(f"{durations[line['id']]:6.2f}s  {line['id']}: {line['text']}")
    (OUT / "durations.json").write_text(json.dumps(durations, indent=1))
    print("total speech", round(sum(durations.values()), 1), "s")


def place(cues_path):
    cues = json.loads(Path(cues_path).read_text())
    dur = float(cues["duration"])
    n = int(dur * SR)
    import array
    track = array.array("h", bytes(2 * n))
    for c in cues["cues"]:
        if c["kind"] != "vo":
            continue
        with wave.open(str(LINES / f"{c['id']}.wav")) as w:
            data = array.array("h", w.readframes(w.getnframes()))
        i0 = int(c["t"] * SR)
        for j, v in enumerate(data):
            k = i0 + j
            if k >= n:
                break
            track[k] = max(-32767, min(32767, track[k] + v))
        print(f"{c['t']:6.2f}–{c['t'] + len(data) / SR:6.2f}s  {c['id']}")
    with wave.open(str(OUT / "vo.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(track.tobytes())
    print("wrote", OUT / "vo.wav")


if __name__ == "__main__":
    if sys.argv[1] == "lines":
        synth()
    else:
        place(sys.argv[2])
