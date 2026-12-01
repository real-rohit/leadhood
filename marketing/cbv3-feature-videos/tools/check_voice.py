#!/usr/bin/env python3
"""QA: transcribe every voice clip with Gemini and flag filler sounds or garbled words.
Writes projects/<video>/voice-check.json. Key read from backend/.env at run time (never printed)."""
import base64, json, pathlib, sys, urllib.request, concurrent.futures as cf
HERE = pathlib.Path(__file__).resolve().parent.parent
env = pathlib.Path("/Users/harshitchoudhary/Desktop/AI CRM Workspace/backend/.env").read_text().splitlines()
KEY = [l.split('=', 1)[1].strip().strip('"') for l in env if l.startswith('GEMINI_API_KEY=')][0]
PROMPT = ("Transcribe this Hindi narration exactly (Devanagari, English words in Latin). Then answer as JSON on the last line: "
          '{"filler": true/false (any hmm/uh/sigh/laugh not part of the script), "garbled": [words], "score": 1-10}. Expected script: ')

def check(vid, s):
    f = HERE / 'projects' / vid / 'assets' / 'voice' / f"{s['id']}.wav"
    body = {"contents": [{"parts": [{"inline_data": {"mime_type": "audio/wav", "data": base64.b64encode(f.read_bytes()).decode()}},
                                    {"text": PROMPT + s['hi']}]}], "generationConfig": {"temperature": 0}}
    req = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent",
                                 data=json.dumps(body).encode(), headers={"Content-Type": "application/json", "x-goog-api-key": KEY})
    import time
    for a in range(5):
        try:
            txt = json.loads(urllib.request.urlopen(req, timeout=180).read())['candidates'][0]['content']['parts'][0]['text']; break
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 503) and a < 4: time.sleep(8 * (a + 1)); continue
            raise
    last = [l for l in txt.strip().splitlines() if l.strip().startswith('{')]
    try: verdict = json.loads(last[-1])
    except Exception: verdict = {"raw": txt[-300:]}
    return s['id'], txt.split('\n')[0][:80], verdict

for vid in sys.argv[1:]:
    d = json.loads((HERE / 'narration' / f'{vid}.json').read_text())
    with cf.ThreadPoolExecutor(4) as ex:
        res = list(ex.map(lambda s: check(vid, s), d['scenes']))
    (HERE / 'projects' / vid / 'voice-check.json').write_text(json.dumps(res, ensure_ascii=False, indent=1))
    for r in res:
        v = r[2]
        flag = v.get('filler') or v.get('garbled') or (v.get('score', 10) < 8)
        print(vid, r[0], 'FLAG' if flag else 'ok', json.dumps(v, ensure_ascii=False), r[1] if flag else '')
