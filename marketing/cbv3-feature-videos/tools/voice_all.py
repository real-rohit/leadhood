#!/usr/bin/env python3
"""Make one Hindi voice clip per scene with Gemini TTS: projects/<video>/assets/voice/<scene>.wav"""
import json, sys, pathlib, subprocess
HERE = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE / 'tools'))
from tts import synth
vid = sys.argv[1]; force = '--force' in sys.argv
only = [a for a in sys.argv[2:] if not a.startswith('--')]
d = json.loads((HERE / 'narration' / f'{vid}.json').read_text())
out = HERE / 'projects' / vid / 'assets' / 'voice'; out.mkdir(parents=True, exist_ok=True)
for s in d['scenes']:
    if only and s['id'] not in only: continue
    f = out / f"{s['id']}.wav"
    if f.exists() and not force: continue
    synth(s['hi'], str(f))
    dur = subprocess.run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(f)],capture_output=True,text=True).stdout.strip()
    print(vid, s['id'], dur, flush=True)
