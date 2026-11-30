import json, os, base64, sys, urllib.request
key=os.environ['GK']
def transcribe(path):
    data=base64.b64encode(open(path,'rb').read()).decode()
    body={"contents":[{"parts":[{"text":"Transcribe this audio exactly, word for word, in Latin script. Output only the transcript."},{"inlineData":{"mimeType":"audio/wav","data":data}}]}]}
    req=urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent",data=json.dumps(body).encode(),headers={"x-goog-api-key":key,"content-type":"application/json"})
    d=json.load(urllib.request.urlopen(req,timeout=120))
    return d['candidates'][0]['content']['parts'][0]['text'].strip()
items=json.load(open('script.json'))
bad=[]
for it in items:
    t=transcribe(f"voice/{it['id']}.wav")
    leak=any(w in t.lower() for w in ['say this','trainer','warm','hinglish pace','not too fast','friendly indian'])
    print(it['id'], 'LEAK' if leak else 'ok', '|', t[:110])
    if leak: bad.append(it['id'])
print('BAD', bad)
