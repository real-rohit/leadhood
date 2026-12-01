"""
Voice-over for the Leadhood demo video: one line per scene, spoken by Gemini text-to-speech
(GEMINI_API_KEY from the environment; the key is sent in a header and never printed).

Writes ../public/voice/<scene>.wav (24 kHz mono) and ../src/voice.json with each clip's length,
which the video uses to fit each scene to its line.

Run:  python3 make_voice.py            (all lines)
      python3 make_voice.py brief      (one line)
"""
import base64
import json
import os
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

MODEL = os.environ.get('TTS_MODEL', 'gemini-3.1-flash-tts-preview')
VOICE = os.environ.get('TTS_VOICE', 'Charon')  # calm, informative; try Kore, Puck, Aoede
STYLE = 'Read this as the narrator of a calm, confident, modern product demo. Warm, clear, unhurried:'

SCRIPT = {
    'hook': 'Some businesses are ready to grow right now. Leadhood finds them, and shows exactly what to improve.',
    'type': 'Just tell Leadhood who to find, in plain words.',
    'steps': 'An AI agent plans every search on Scrapingdog: Google Maps, Search, AI Mode, reviews, jobs and news. You watch each step, live.',
    'companies': 'Every company gets an intent score, and every point links back to its source.',
    'brief': 'Leadhood writes an opener that offers a fix for a real gap. Nothing is sent until you approve it.',
    'usage': 'Every Scrapingdog credit is counted, answers are cached, and monitors keep watching for new hot leads.',
    'closing': 'Leadhood. Find businesses ready to grow, and show them how. Built on Scrapingdog.',
}

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'voice'
META = ROOT / 'src' / 'voice.json'


def speak(text: str) -> bytes:
    key = os.environ.get('GEMINI_API_KEY', '').strip()
    if not key:
        sys.exit('GEMINI_API_KEY is not set')
    body = {
        'contents': [{'parts': [{'text': f'{STYLE} {text}'}]}],
        'generationConfig': {
            'responseModalities': ['AUDIO'],
            'speechConfig': {'voiceConfig': {'prebuiltVoiceConfig': {'voiceName': VOICE}}},
        },
    }
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as f:
        json.dump(body, f)
        body_path = f.name
    # curl, so the machine's HTTPS proxy and certificates apply; the key goes in a header.
    out = subprocess.run(
        [
            'curl', '-s', '-m', '120', '-X', 'POST',
            f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent',
            '-H', 'content-type: application/json', '-H', f'x-goog-api-key: {key}',
            '--data-binary', f'@{body_path}',
        ],
        capture_output=True,
        check=True,
    ).stdout
    os.unlink(body_path)
    data = json.loads(out)
    if 'candidates' not in data:
        sys.exit(f"TTS failed: {data.get('error', {}).get('message', 'no audio')[:200]}")
    return base64.b64decode(data['candidates'][0]['content']['parts'][0]['inlineData']['data'])


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    only = sys.argv[1:] or list(SCRIPT)
    meta = json.loads(META.read_text()) if META.exists() else {}
    for scene in only:
        pcm = speak(SCRIPT[scene])
        # Trim the near-silent head and tail the model adds, keep 60 ms either side.
        samples = memoryview(pcm).cast('h')
        loud = [i for i in range(0, len(samples), 240) if abs(samples[i]) > 600]
        start = max(0, (loud[0] if loud else 0) - 1440)
        end = min(len(samples), (loud[-1] if loud else len(samples)) + 1440)
        pcm = bytes(samples[start:end].tobytes())
        with wave.open(str(OUT / f'{scene}.wav'), 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(24000)
            w.writeframes(pcm)
        seconds = len(pcm) / 2 / 24000
        meta[scene] = {'text': SCRIPT[scene], 'seconds': round(seconds, 2), 'voice': VOICE, 'model': MODEL}
        print(f'{scene:10s} {seconds:5.2f} s  {SCRIPT[scene]}')
        # Saved after every line, so a quota stop part-way keeps what was made.
        META.write_text(json.dumps({k: meta[k] for k in SCRIPT if k in meta}, indent=2) + '\n')


if __name__ == '__main__':
    main()
