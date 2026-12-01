"""
Voice-over for the chaptered pitch video (src/pitch, docs/pitch-video-plan.md). Only the new lines live
here: chapter names and the API keys, architecture, code structure and process scenes. The problem,
solution and demo scenes reuse the submission video's lines (public/voice2).

Same voice as the submission video (Gemini TTS, GEMINI_API_KEY from the environment, sent in a header
and never printed). Writes ../public/voice3/<line>.wav and ../src/voice3.json with each clip's length.

Run:  python3 make_voice_pitch.py          (all lines)
      python3 make_voice_pitch.py keys     (one line)
"""
import json
import sys
import time
import wave
from pathlib import Path

from make_voice_submission import MODEL, VOICE, speak

SCRIPT = {
    'ch1': 'First, the problem.',
    'ch2': 'The solution.',
    'ch3': 'The API keys we use.',
    'ch4': 'The architecture.',
    'ch5': 'The code structure.',
    'ch6': 'Now, a live demo.',
    'ch7': 'And the process: how we built it.',
    'keys': (
        "Leadhood needs one key: your own Scrapingdog key. It's tested with Scrapingdog's account endpoint "
        'before it is saved, and every hunt spends your own credits. A Claude or Gemini key is optional, '
        'for the planning. Keys stay on the server: never logged, and never sent to the browser.'
    ),
    'arch': (
        'The web and Android apps call a NestJS API, and each hunt runs as a queued job. The agent calls one tool '
        'per Scrapingdog API, through a single client that caches, limits the rate, and counts credits. '
        'Signals and scores land in Postgres, and every step streams back to the browser, live.'
    ),
    'code': (
        "It's one repository: a NestJS backend, a Next.js frontend, and a small Android app. "
        'The Scrapingdog client, the hunt agent, its tools and the scoring all live in the prospecting module.'
    ),
    'process': (
        'We built Leadhood with Claude Code, from one spec. It read the Scrapingdog documentation page by page, '
        'wrote each endpoint, the agent, the screens and the tests, checked them on a local stack, '
        'and deployed everything to Render from one blueprint.'
    ),
}

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'voice3'
META = ROOT / 'src' / 'voice3.json'


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    only = sys.argv[1:] or list(SCRIPT)
    meta = json.loads(META.read_text()) if META.exists() else {}
    for line in only:
        pcm = speak(SCRIPT[line])
        # Trim the near-silent head and tail the model adds, keep 60 ms either side.
        samples = memoryview(pcm).cast('h')
        loud = [i for i in range(0, len(samples), 240) if abs(samples[i]) > 600]
        start = max(0, (loud[0] if loud else 0) - 1440)
        end = min(len(samples), (loud[-1] if loud else len(samples)) + 1440)
        pcm = bytes(samples[start:end].tobytes())
        with wave.open(str(OUT / f'{line}.wav'), 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(24000)
            w.writeframes(pcm)
        seconds = len(pcm) / 2 / 24000
        meta[line] = {'text': SCRIPT[line], 'seconds': round(seconds, 2), 'voice': VOICE, 'model': MODEL}
        print(f'{line:8s} {seconds:5.2f} s  {SCRIPT[line]}', flush=True)
        META.write_text(json.dumps({k: meta[k] for k in SCRIPT if k in meta}, indent=2) + '\n')
        time.sleep(8)  # stay under the TTS per-minute quota


if __name__ == '__main__':
    main()
