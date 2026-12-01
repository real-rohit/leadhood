import json, re, html
items = json.load(open('build/script.json'))
F = 'film'
FOCUS = {'01-signup': (0.74, 0.5, 1.22)}
DEFAULT = (0.47, 0.62, 1.32)
LEAD, TAIL = 0.6, 1.8
LAST_TAIL = 1.6
css_vars = """:root{--ground:#F1EEE7;--ink:#16203F;--navy:#16296B;--gold:#A97B26;--card:#FBFAF6;--muted:#5E657B;--line:#E1DCD0;}"""

def chunks(text):
    parts = [p.strip() for p in re.split(r'(?<=[.?!,])\s+', text) if p.strip()]
    out, cur = [], ''
    for p in parts:
        if len(cur) + len(p) < 70: cur = (cur + ' ' + p).strip()
        else:
            if cur: out.append(cur)
            cur = p
    if cur: out.append(cur)
    return out

hosts, audios, t = [], [], 0.0
step = 0
for idx, it in enumerate(items):
    sid = it['id']; dur = round(it['voiceSec'] + LEAD + (LAST_TAIL if idx == len(items) - 1 else TAIL), 2)
    is_shot = bool(it['shot'])
    caps = chunks(it['say']); total = sum(len(c) for c in caps); ct = LEAD; cap_html = []; cap_js = []
    for ci, c in enumerate(caps):
        cd = round(it['voiceSec'] * len(c) / total, 2)
        if ci == len(caps) - 1: cd = round(dur - 0.4 - ct, 2)  # the last line stays until the scene leaves
        cap_html.append(f'<div id="{sid}-cap{ci}" class="clip cap" data-start="{round(ct,2)}" data-duration="{cd}"><span>{html.escape(c)}</span></div>')
        cap_js.append(f'tl.fromTo("#{sid}-cap{ci} span",{{opacity:0,y:14}},{{opacity:1,y:0,duration:0.25,ease:"power2.out"}},{round(ct,2)});')
        ct += cd
    if is_shot:
        fx, fy, z = FOCUS.get(it['shot'], DEFAULT)
        label = it['title'].split(':')[0] if it['title'].startswith('Step') else ''
        title = it['title'].split(':',1)[1].strip() if label else it['title']
        body = f"""
  <div id="{sid}-panel" class="panel">
    {'<div id="'+sid+'-step" class="step">'+html.escape(label)+'</div>' if label else ''}
    <h1 id="{sid}-title">{html.escape(title)}</h1>
    <p id="{sid}-sub">{html.escape(it['sub'])}</p>
  </div>
  <div id="{sid}-frame" class="frame">
    <div class="bar"><i></i><i></i><i></i></div>
    <div class="viewport"><img id="{sid}-shot" src="assets/shots/{it['shot']}.jpg" alt="" style="transform-origin:{fx*100:.0f}% {fy*100:.0f}%"/></div>
  </div>
  {''.join(cap_html)}"""
        anim = f"""
  tl.fromTo("#{sid}-panel",{{opacity:0,x:-40}},{{opacity:1,x:0,duration:0.6,ease:"power3.out"}},0.05);
  tl.fromTo("#{sid}-frame",{{opacity:0,y:30,scale:0.97}},{{opacity:1,y:0,scale:1,duration:0.7,ease:"power3.out"}},0);
  tl.fromTo("#{sid}-shot",{{scale:1}},{{scale:{z},duration:{round(dur-1.2,2)},ease:"sine.inOut"}},0.7);
  tl.to("#{sid}-panel",{{opacity:0,duration:0.3}},{round(dur-0.35,2)});
  tl.to("#{sid}-frame",{{opacity:0,duration:0.3}},{round(dur-0.35,2)});"""
        style = """
  #ROOT .panel{position:absolute;left:110px;top:150px;width:470px;}
  #ROOT .step{display:inline-block;background:var(--navy);color:#FBFAF6;font:700 30px Inter;padding:10px 22px;border-radius:999px;margin-bottom:26px;}
  #ROOT h1{font:900 58px/1.08 Inter;color:var(--ink);letter-spacing:-0.02em;margin-bottom:24px;}
  #ROOT p{font:400 31px/1.35 Inter;color:var(--muted);}
  #ROOT .frame{position:absolute;left:640px;top:110px;width:1180px;height:780px;background:var(--card);border:1px solid var(--line);border-radius:22px;overflow:hidden;box-shadow:0 30px 80px rgba(22,32,63,0.18);}
  #ROOT .bar{height:44px;background:#E9E5DB;display:flex;align-items:center;gap:10px;padding:0 18px;}
  #ROOT .bar i{width:13px;height:13px;border-radius:50%;background:#CFC8B8;display:block;}
  #ROOT .bar span{margin-left:16px;font:400 18px Inter;color:var(--muted);}
  #ROOT .viewport{position:absolute;top:44px;left:0;right:0;bottom:0;overflow:hidden;}
  #ROOT .viewport img{width:100%;height:100%;object-fit:cover;object-position:top left;display:block;}"""
    else:
        if idx == 0:
            body = f"""
  <div id="{sid}-drift" class="drift"><div id="{sid}-hero" class="hero">
    <div id="{sid}-brand" class="brand">VentaIQ · Team training</div>
    <h1 id="{sid}-title">{html.escape(it['title'])}</h1>
    <p id="{sid}-sub">{html.escape(it['sub'])}</p>
  </div></div>
  {''.join(cap_html)}"""
        else:
            tips = ['API key kabhi chat mein nahi — sirf form mein', 'Har jawab chhota aur saaf', 'Onboarding mein AI ka koi bill nahi']
            body = f"""
  <div id="{sid}-drift" class="drift"><div id="{sid}-hero" class="hero">
    <h1 id="{sid}-title">{html.escape(it['title'])}</h1>
    {''.join(f'<div id="{sid}-tip{i}" class="tip"><b>{i+1}</b><span>{html.escape(x)}</span></div>' for i,x in enumerate(tips))}
  </div></div>
  {''.join(cap_html)}"""
        anim = f"""
  tl.fromTo("#{sid}-hero",{{opacity:{1 if idx == 0 else 0},y:30}},{{opacity:1,y:0,duration:0.8,ease:"power3.out"}},0);"""
        if idx != 0:
            anim += ''.join(f'\n  tl.fromTo("#{sid}-tip{i}",{{opacity:0,x:-30}},{{opacity:1,x:0,duration:0.5,ease:"power3.out"}},{1.0+i*4.2});' for i in range(3))
        anim += f'\n  tl.fromTo("#{sid}-drift",{{scale:1}},{{scale:1.05,duration:{round(dur,2)},ease:"none"}},0);\n  tl.to("#{sid}-hero",{{opacity:0,duration:0.35}},{round(dur-0.4,2)});'
        style = """
  #ROOT .drift{position:absolute;inset:0;transform-origin:30% 50%;}
  #ROOT .hero{position:absolute;left:160px;right:160px;top:250px;}
  #ROOT .brand{font:700 30px Inter;color:var(--gold);letter-spacing:0.08em;text-transform:uppercase;margin-bottom:30px;}
  #ROOT h1{font:900 104px/1.02 Inter;color:var(--ink);letter-spacing:-0.03em;margin-bottom:30px;}
  #ROOT p{font:400 44px Inter;color:var(--muted);}
  #ROOT .tip{display:flex;align-items:center;gap:28px;margin:26px 0;font:700 46px Inter;color:var(--ink);}
  #ROOT .tip b{width:72px;height:72px;border-radius:50%;background:var(--navy);color:#FBFAF6;display:flex;align-items:center;justify-content:center;font:900 36px Inter;}"""
    capstyle = """
  #ROOT .cap{position:absolute;left:0;right:0;bottom:46px;text-align:center;}
  #ROOT .cap span{display:inline-block;background:rgba(22,32,63,0.88);color:#FBFAF6;font:700 34px/1.3 Inter;padding:12px 28px;border-radius:14px;max-width:1500px;}"""
    scene = f"""<template>
  <style>
  #{sid}{{position:absolute;inset:0;background:var(--ground);overflow:hidden;}}
  {(style+capstyle).replace('#ROOT', '#'+sid)}
  </style>
  <div id="{sid}" data-composition-id="{sid}" data-width="1920" data-height="1080">{body}
  </div>
  <script>
  const tl = gsap.timeline({{ paused: true }});{anim}
  {''.join(cap_js)}
  window.__timelines["{sid}"] = tl;
  </script>
</template>
"""
    open(f'{F}/compositions/{sid}.html', 'w').write(scene)
    hosts.append(f'<div id="{sid}" data-composition-id="{sid}" data-composition-src="compositions/{sid}.html" data-start="{round(t,2)}" data-duration="{dur}" data-track-index="1" data-track-kind="graphics" data-width="1920" data-height="1080"></div>')
    audios.append(f'<audio id="vo-{sid}" class="clip" src="assets/voice/{sid}.wav" data-start="{round(t+LEAD,2)}" data-duration="{it["voiceSec"]}" data-track-index="2" data-volume="1"></audio>')
    if idx > 0:
        audios.append(f'<audio id="sfx-{sid}" class="clip" src="assets/sfx/whoosh-short.mp3" data-start="{round(t,2)}" data-duration="0.57" data-track-index="3" data-volume="0.25"></audio>')
    if it['shot'] == '07-connected':
        audios.append(f'<audio id="sfx-chime" class="clip" src="assets/sfx/chime.mp3" data-start="{round(t+0.6,2)}" data-duration="1.5" data-track-index="4" data-volume="0.35"></audio>')
    t += dur
total = round(t, 2)
index = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      {css_vars}
      *{{margin:0;padding:0;box-sizing:border-box;}}
      html,body{{margin:0;width:1920px;height:1080px;overflow:hidden;background:var(--ground);}}
      #root{{position:relative;width:100%;height:100%;font-family:Inter;}}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{total}" data-width="1920" data-height="1080">
      {chr(10).join('      '+h for h in hosts)}
      {chr(10).join('      '+a for a in audios)}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({{ paused: true }});
    </script>
  </body>
</html>
"""
open(f'{F}/index.html', 'w').write(index)
print('total', total)
