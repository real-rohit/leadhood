import json, os, base64, subprocess, urllib.request, re
key=os.environ['GK']
from transcribe import transcribe
def tts(text, out):
    body={"contents":[{"parts":[{"text":text}]}],
          "generationConfig":{"responseModalities":["AUDIO"],"speechConfig":{"voiceConfig":{"prebuiltVoiceConfig":{"voiceName":"Aoede"}}}}}
    req=urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent",data=json.dumps(body).encode(),headers={"x-goog-api-key":key,"content-type":"application/json"})
    d=json.load(urllib.request.urlopen(req,timeout=180))
    part=d['candidates'][0]['content']['parts'][0]['inlineData']
    rate=24000
    if 'rate=' in part.get('mimeType',''): rate=int(part['mimeType'].split('rate=')[1].split(';')[0])
    open(out+'.pcm','wb').write(base64.b64decode(part['data']))
    subprocess.run(['ffmpeg','-y','-loglevel','error','-f','s16le','-ar',str(rate),'-ac','1','-i',out+'.pcm',out+'.wav'],check=True)
    os.remove(out+'.pcm')
    return float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',out+'.wav']).decode())
norm=lambda s: re.sub(r'[^a-z ]','',s.lower()).split()
items=json.load(open('script.json'))
for it in items:
    want=norm(it['say'])
    for attempt in range(4):
        dur=tts(it['say'],'voice/'+it['id'])
        got=norm(transcribe('voice/'+it['id']+'.wav'))
        # first two and last two script words must open/close the clip, and it must not run much longer than the script
        ok = got[:2]==want[:2] and got[-2:]==want[-2:] and len(got) <= len(want)+4
        print(it['id'], 'try', attempt+1, 'ok' if ok else 'RETRY', round(dur,1), '|', ' '.join(got[:6]), '…', ' '.join(got[-3:]))
        if ok: break
    it['voiceSec']=round(dur,2); it['verified']=ok
json.dump(items,open('script.json','w'),indent=1,ensure_ascii=False)
print('NOT VERIFIED', [i['id'] for i in items if not i['verified']])
