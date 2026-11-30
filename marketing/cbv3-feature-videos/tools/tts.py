#!/usr/bin/env python3
"""Gemini TTS for the CBV3 feature videos.
Reads GEMINI_API_KEY from the main checkout's backend/.env at run time (never printed).
Usage: tts.py <out.wav> <text-file> [voice] [model]
"""
import base64, json, sys, urllib.request, urllib.error, pathlib, time

ENV = pathlib.Path("/Users/harshitchoudhary/Desktop/AI CRM Workspace/backend/.env")
STYLE = ("A warm, clear, friendly Indian narrator explaining a business software product "
         "to a shop owner. Natural spoken Hindi, calm and confident, medium pace, not rushed. Read exactly the given words: no hmm, no filler sounds, no sighs or laughs.")

def key():
    for line in ENV.read_text().splitlines():
        if line.startswith("GEMINI_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    sys.exit("GEMINI_API_KEY missing")

def synth(text, out, voice="Sulafat", model="gemini-3.8-flash-tts"):
    body = {
        "model": model,
        "input": [{"type": "user_input", "content": [{"type": "text", "text": text,
                   "annotations": [{"type": "speech_metadata", "style": STYLE}]}]}],
        "response_format": {"type": "audio"},
        "generation_config": {"speech_config": [{"voice": voice}]},
    }
    req = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        data=json.dumps(body).encode(), method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key()})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                data = json.loads(r.read())
            break
        except urllib.error.HTTPError as e:
            msg = e.read().decode()[:300]
            if e.code in (429, 500, 503) and attempt < 3:
                time.sleep(10 * (attempt + 1)); continue
            sys.exit(f"HTTP {e.code}: {msg}")
    audio = None
    for step in data.get("steps", []):
        if step.get("type") == "model_output":
            for c in step.get("content", []):
                if c.get("type") == "audio":
                    audio = c["data"]
    if not audio:
        sys.exit("no audio in response: " + json.dumps(data)[:300])
    pathlib.Path(out).write_bytes(base64.b64decode(audio))

if __name__ == "__main__":
    out, tf = sys.argv[1], sys.argv[2]
    voice = sys.argv[3] if len(sys.argv) > 3 else "Sulafat"
    model = sys.argv[4] if len(sys.argv) > 4 else "gemini-3.8-flash-tts"
    synth(pathlib.Path(tf).read_text().strip(), out, voice, model)
