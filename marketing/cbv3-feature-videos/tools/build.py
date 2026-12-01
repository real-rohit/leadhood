#!/usr/bin/env python3
"""Build a HyperFrames project for one CBV3 feature video.

Inputs:
  narration/<id>.json   Hindi voice text + English subtitle lines per scene
  specs/<id>.json       what each scene shows (title / screen / diagram / stats / recap)
  projects/<id>/assets/voice/<scene>.wav   made by tools/voice_all.py (Gemini TTS)
  screens (png, 3840x2160 captures of the local app) listed in the spec, copied in.

Output: projects/<id>/index.html + compositions/*.html (+ assets).
Scene length follows its voice clip: lead-in + voice + tail.
"""
import html, json, pathlib, shutil, subprocess, sys

HERE = pathlib.Path(__file__).resolve().parent.parent
SCREENS = pathlib.Path('/private/tmp/claude-501/-Users-harshitchoudhary-Desktop-AI-CRM-Workspace--claude-worktrees-cbv3-v1-videos-52843d/fa3f50c9-9a3a-49c2-bf33-44b786a363af/scratchpad/screens')
FONT = HERE.parent / 'landing-videos/assets/fonts/fraunces-latin-wght-normal.woff2'
LEAD, TAIL = 0.6, 0.7
W, H = 1920, 1080
# screen frame geometry (browser-like window)
FX, FY, FW = 150, 64, 1620
BAR = 40
VW = FW
VH = round(VW * 9 / 16)          # 911
K = VW / 1920                    # screenshot px (1920 space) -> viewport px

C = dict(ground='#F1EEE7', ivory='#FBFAF6', ink='#16203F', navy='#16296B', navyDeep='#0D1A47',
         gold='#A97B26', goldLight='#E2BF72', muted='#5E657B', line='#E1DCD0', jade='#1D5747',
         jadeLight='#D5E5DE', brick='#A93F30', brickLight='#F4D5CF', bar='#E8E3D8')


def dur(p):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(p)],
                         capture_output=True, text=True).stdout.strip()
    return float(out)


def esc(s):
    return html.escape(s, quote=True)


def captions(sid, lines, vstart, vdur):
    """Subtitle chunks timed in proportion to their length across the voice clip."""
    total = sum(len(l) for l in lines) or 1
    t = vstart
    out, tw = [], []
    for i, l in enumerate(lines):
        d = vdur * len(l) / total
        cid = f'{sid}-cap{i}'
        end = d + (TAIL - 0.15 if i == len(lines) - 1 else 0)
        out.append(f'<div id="{cid}" class="clip cap" data-start="{t:.2f}" data-duration="{end:.2f}"><span>{esc(l)}</span></div>')
        tw.append(f'tl.fromTo("#{cid} span",{{opacity:0,y:12}},{{opacity:1,y:0,duration:0.25,ease:"power2.out"}},{t:.2f});')
        t += d
    return '\n'.join(out), '\n'.join(tw)


BASE_CSS = """
@font-face{font-family:Fraunces;src:url('assets/fonts/fraunces.woff2') format('woff2');font-weight:100 900;}
#root{position:absolute;inset:0;overflow:hidden;font-family:Inter;color:%(ink)s;}
.cap{position:absolute;left:0;right:0;bottom:34px;text-align:center;z-index:50;}
.cap span{display:inline-block;background:rgba(13,26,71,0.92);color:#FBFAF6;font:600 31px/1.32 Inter;padding:12px 28px;border-radius:14px;max-width:1560px;letter-spacing:-0.005em;box-shadow:0 10px 30px rgba(13,26,71,.25);}
.chip{display:inline-block;font:600 20px Inter;letter-spacing:.08em;text-transform:uppercase;color:%(gold)s;}
.h{font-family:Fraunces;font-weight:500;color:%(ink)s;letter-spacing:-0.015em;}
""" % C


def wrap_scene(sid, css, body, tweens, total):
    return f"""<template>
  <style>
  {BASE_CSS}
  {css}
  </style>
  <div id="root" data-composition-id="{sid}" data-width="{W}" data-height="{H}">
  {body}
  </div>
  <script>
  const tl = gsap.timeline({{ paused: true }});
  {tweens}
  tl.to("#{sid}-all",{{opacity:0,duration:0.3,ease:"power1.in"}},{max(total - 0.32, 0.5):.2f});
  window.__timelines["{sid}"] = tl;
  </script>
</template>
"""


# ---------------------------------------------------------------- scene kinds

def scene_title(sid, sc, nar, total, vstart, vdur, meta):
    css = f"""
    #{sid}-all{{position:absolute;inset:0;background:{C['ivory']};}}
    #{sid}-band{{position:absolute;left:0;top:0;bottom:0;width:22px;background:{C['navy']};}}
    #{sid}-col{{position:absolute;left:170px;top:230px;width:1560px;display:flex;flex-direction:column;align-items:flex-start;}}
    #{sid}-t{{font-size:{'112' if len(nar['title']) < 20 else '100'}px;line-height:1.04;margin:22px 0 34px -4px;}}
    #{sid}-rule{{width:140px;height:5px;background:{C['gold']};transform-origin:0 50%;}}
    #{sid}-s{{margin-top:30px;font:400 44px/1.3 Inter;color:{C['muted']};}}
    #{sid}-st{{margin-top:56px;display:flex;gap:14px;}}
    #{sid}-st span{{font:600 24px Inter;color:{C['navy']};background:#E3E8F6;border:1px solid #C3CDEA;padding:10px 20px;border-radius:999px;}}
    #{sid}-brand{{position:absolute;right:120px;top:90px;font:500 34px Fraunces;color:{C['navy']};}}
    #{sid}-brand b{{color:{C['gold']};font-weight:500;}}
    """
    tags = ''.join(f'<span>{esc(t)}</span>' for t in meta['status'])
    body = f"""<div id="{sid}-all">
    <div id="{sid}-band"></div>
    <div id="{sid}-brand">Venta<b>IQ</b></div>
    <div id="{sid}-col">
    <div id="{sid}-k" class="chip">Feature video {meta['n']} of 5 · Chat brain v3 program</div>
    <div id="{sid}-t" class="h">{esc(nar['title'])}</div>
    <div id="{sid}-rule"></div>
    <div id="{sid}-s">{esc(nar['subtitle'])}</div>
    <div id="{sid}-st">{tags}</div>
    </div>
    </div>"""
    tw = f"""
    tl.fromTo("#{sid}-k",{{opacity:0,y:16}},{{opacity:1,y:0,duration:0.5,ease:"power3.out"}},0.15);
    tl.fromTo("#{sid}-t",{{opacity:0,y:30}},{{opacity:1,y:0,duration:0.8,ease:"power3.out"}},0.25);
    tl.fromTo("#{sid}-rule",{{scaleX:0}},{{scaleX:1,duration:0.6,ease:"power2.out"}},0.7);
    tl.fromTo("#{sid}-s",{{opacity:0,y:16}},{{opacity:1,y:0,duration:0.6,ease:"power3.out"}},0.9);
    tl.fromTo("#{sid}-st span",{{opacity:0,y:10}},{{opacity:1,y:0,duration:0.4,stagger:0.12,ease:"power2.out"}},1.4);
    tl.fromTo("#{sid}-brand",{{opacity:0}},{{opacity:1,duration:0.6}},0.2);
    """
    return css, body, tw


def camera(box, zmax=2.4):
    """Return (scale, tx, ty) in viewport px so that box (1920 space) is centred in the viewport."""
    if not box:
        return 1.0, 0.0, 0.0
    x, y, w, h = box
    pad = 1.18
    s = min(VW / (w * K * pad), VH / (h * K * pad), zmax)
    s = max(s, 1.0)
    cx, cy = (x + w / 2) * K * s, (y + h / 2) * K * s
    tx = VW / 2 - cx
    ty = VH / 2 - cy
    tx = min(0, max(VW - VW * s, tx))
    ty = min(0, max(VH - VH * s, ty))
    return s, tx, ty


def scene_screen(sid, sc, nar, total, vstart, vdur, meta):
    shots = sc['shots']
    css = f"""
    #{sid}-all{{position:absolute;inset:0;background:{C['ground']};}}
    #{sid}-frame{{position:absolute;left:{FX}px;top:{FY}px;width:{FW}px;height:{VH + BAR}px;background:{C['ivory']};border:1px solid #D9D3C6;border-radius:18px;overflow:hidden;box-shadow:0 30px 80px rgba(22,32,63,0.18);}}
    #{sid}-bar{{position:absolute;left:0;right:0;top:0;height:{BAR}px;background:{C['bar']};display:flex;align-items:center;gap:9px;padding:0 16px;}}
    #{sid}-bar i{{width:12px;height:12px;border-radius:50%;background:#CFC8B8;display:block;}}
    .{sid}-url{{position:absolute;left:96px;top:7px;height:26px;padding:0 14px;border-radius:8px;background:#F7F4EC;font:500 16px/26px Inter;color:{C['muted']};}}
    .{sid}-vp{{position:absolute;left:0;top:{BAR}px;width:{VW}px;height:{VH}px;overflow:hidden;}}
    .{sid}-cam{{position:absolute;left:0;top:0;width:{VW}px;height:{VH}px;transform-origin:0 0;}}
    .{sid}-cam img{{position:absolute;left:0;top:0;width:{VW}px;height:{VH}px;display:block;}}
    .{sid}-hl{{position:absolute;border:3px solid {C['gold']};border-radius:10px;box-shadow:0 0 0 2000px rgba(13,26,71,0.20);opacity:0;}}
    .{sid}-lab{{position:absolute;opacity:0;z-index:20;}}
    .{sid}-lab span{{display:inline-block;background:{C['gold']};color:#fff;font:700 24px Inter;padding:8px 16px;border-radius:10px;white-space:nowrap;box-shadow:0 8px 22px rgba(90,64,14,.3);}}
    #{sid}-head{{position:absolute;left:{FX}px;top:14px;font:600 22px Inter;color:{C['navy']};}}
    #{sid}-note{{position:absolute;right:{W - FX - FW}px;top:16px;font:500 18px Inter;color:{C['muted']};}}
    """
    body = [f'<div id="{sid}-all">',
            f'<div id="{sid}-head">{esc(sc.get("heading", ""))}</div>',
            f'<div id="{sid}-note">Real screen · local demo data (fictional)</div>',
            f'<div id="{sid}-frame"><div id="{sid}-bar"><i></i><i></i><i></i></div>']
    tw = [f'tl.fromTo("#{sid}-frame",{{opacity:0,y:24,scale:0.985}},{{opacity:1,y:0,scale:1,duration:0.6,ease:"power3.out"}},0.05);',
          f'tl.fromTo("#{sid}-head",{{opacity:0,x:-14}},{{opacity:1,x:0,duration:0.5}},0.2);',
          f'tl.fromTo("#{sid}-note",{{opacity:0}},{{opacity:1,duration:0.5}},0.3);']
    # time split between shots
    shares = [s.get('share', 1) for s in shots]
    tot = sum(shares)
    t0 = 0.0
    span = total
    for i, sh in enumerate(shots):
        d = span * shares[i] / tot
        pid = f'{sid}-p{i}'
        src = f'assets/shots/{pathlib.Path(sh["shot"]).name}'
        body.append(f'<div id="{pid}-url" class="{sid}-url">localhost:3000{esc(sh.get("route", ""))}</div>')
        body.append(f'<div id="{pid}" class="{sid}-vp"><div id="{pid}-cam" class="{sid}-cam" data-layout-allow-overflow><img id="{pid}-img" src="{src}" alt=""/>')
        focus = sh.get('focus', [])
        for j, f in enumerate(focus):
            x, y, w, h = f['box']
            body.append(f'<div id="{pid}-hl{j}" class="{sid}-hl" style="left:{x*K:.1f}px;top:{y*K:.1f}px;width:{w*K:.1f}px;height:{h*K:.1f}px"></div>')
        body.append('</div>')  # cam
        body.append('</div>')  # vp
        # labels live outside the camera, positioned from the camera's end state
        for j, f in enumerate(focus):
            if not f.get('label'):
                continue
            s, tx, ty = camera(f['box'], f.get('zmax', 2.4))
            x, y, w, h = f['box']
            # labels live inside the frame: frame-relative coordinates
            lw = 15.5 * len(f['label']) + 40
            lx = (x + w) * K * s + tx - lw - 6
            ly = BAR + y * K * s + ty - 54
            if ly < BAR + 8:
                ly = BAR + y * K * s + ty + 10
            lx = min(max(lx, 12), FW - 24 - lw)
            ly = min(max(ly, BAR + 8), BAR + VH - 170)
            body.append(f'<div id="{pid}-lab{j}" class="{sid}-lab" style="left:{lx:.0f}px;top:{ly:.0f}px"><span>{esc(f["label"])}</span></div>')
        # visibility of this shot
        if i > 0:
            tw.append(f'tl.fromTo(["#{pid}","#{pid}-url"],{{opacity:0}},{{opacity:1,duration:0.45,ease:"power1.inOut"}},{t0:.2f});')
        else:
            tw.append(f'tl.set(["#{pid}","#{pid}-url"],{{opacity:1}},0);')
        if i < len(shots) - 1:
            tw.append(f'tl.to(["#{pid}","#{pid}-url"],{{opacity:0,duration:0.45,ease:"power1.inOut"}},{t0 + d:.2f});')
        tw.append(f'tl.set("#{pid}-cam",{{x:0,y:0,scale:1}},{t0:.2f});')
        # camera path: overview, then each focus in turn, optional return
        n = len(focus)
        prev_end = t0 + 0.3
        for j, f in enumerate(focus):
            at = t0 + d * f.get('at', (j + 1) / (n + 1))
            s, tx, ty = camera(f['box'], f.get('zmax', 2.4))
            mv = 1.1
            st = max(at - mv, prev_end)
            tw.append(f'tl.to("#{pid}-cam",{{x:{tx:.1f},y:{ty:.1f},scale:{s:.3f},duration:{at - st if at - st > 0.3 else 0.6:.2f},ease:"power2.inOut"}},{st:.2f});')
            tw.append(f'tl.fromTo("#{pid}-hl{j}",{{opacity:0}},{{opacity:1,duration:0.35}},{at:.2f});')
            if f.get('label'):
                tw.append(f'tl.fromTo("#{pid}-lab{j}",{{opacity:0,y:8}},{{opacity:1,y:0,duration:0.35,ease:"back.out(2)"}},{at + 0.1:.2f});')
            nxt = t0 + d * focus[j + 1].get('at', (j + 2) / (n + 1)) - 1.2 if j + 1 < n else t0 + d - 0.6
            hide = max(at + 0.9, nxt)
            if j + 1 < n or i < len(shots) - 1:
                tw.append(f'tl.to("#{pid}-hl{j}",{{opacity:0,duration:0.3}},{hide:.2f});')
                if f.get('label'):
                    tw.append(f'tl.to("#{pid}-lab{j}",{{opacity:0,duration:0.3}},{hide:.2f});')
            prev_end = at + 0.4
        if not focus:
            tw.append(f'tl.fromTo("#{pid}-cam",{{scale:1}},{{scale:1.06,duration:{d:.2f},ease:"sine.inOut"}},{t0:.2f});')
        t0 += d
    body.append('</div>')  # frame
    body.append('</div>')  # all
    return css, '\n'.join(body), '\n'.join(tw)


def scene_diagram(sid, sc, nar, total, vstart, vdur, meta):
    css = f"""
    #{sid}-all{{position:absolute;inset:0;background:{C['ground']};}}
    #{sid}-head{{position:absolute;left:140px;top:84px;}}
    #{sid}-h{{position:absolute;left:136px;top:122px;font-size:64px;width:1650px;line-height:1.08;}}
    #{sid}-d{{position:absolute;left:140px;top:250px;width:1640px;height:690px;}}
    #{sid}-d .box{{position:absolute;background:{C['ivory']};border:1.5px solid {C['line']};border-radius:18px;padding:22px 26px;box-shadow:0 10px 30px rgba(22,32,63,.08);}}
    #{sid}-d .box b{{display:block;font:700 30px/1.2 Inter;color:{C['ink']};margin-bottom:8px;}}
    #{sid}-d .box p{{font:400 24px/1.35 Inter;color:{C['muted']};}}
    #{sid}-d .navy{{background:{C['navy']};border-color:{C['navy']};}}
    #{sid}-d .navy b{{color:#fff;}} #{sid}-d .navy p{{color:#C3CDEA;}}
    #{sid}-d .gold{{border-color:{C['goldLight']};background:#FBF6EA;}}
    #{sid}-d .bad{{border-color:#E8AEA3;background:#FBEDEA;}}
    #{sid}-d .good{{border-color:#B0CFC3;background:#EAF2EF;}}
    #{sid}-d .arrow{{position:absolute;height:4px;background:{C['gold']};transform-origin:0 50%;border-radius:2px;}}
    #{sid}-d .arrow:after{{content:"";position:absolute;right:-4px;top:-8px;border-left:16px solid {C['gold']};border-top:10px solid transparent;border-bottom:10px solid transparent;}}
    #{sid}-d .big{{font:500 120px/1 Fraunces;color:{C['navy']};}}
    #{sid}-d .tag{{display:inline-block;font:600 20px Inter;padding:6px 14px;border-radius:999px;background:#E3E8F6;color:{C['navy']};margin:4px 6px 0 0;}}
    #{sid}-d .bubble{{position:absolute;max-width:640px;font:400 26px/1.35 Inter;padding:14px 20px;border-radius:18px;box-shadow:0 6px 18px rgba(22,32,63,.08);}}
    #{sid}-d .cust{{background:#fff;border:1px solid {C['line']};}}
    #{sid}-d .bot{{background:#E3E8F6;border:1px solid #C3CDEA;}}
    #{sid}-d .x{{color:{C['brick']};font-weight:700;}}
    #{sid}-d .ok{{color:{C['jade']};font-weight:700;}}
    #{sid}-d .small{{font:500 20px Inter;color:{C['muted']};}}
    {sc.get('css', '')}
    """
    body = f"""<div id="{sid}-all">
    <div id="{sid}-head" class="chip">{esc(sc.get('kicker', ''))}</div>
    <div id="{sid}-h" class="h">{esc(sc['heading'])}</div>
    <div id="{sid}-d">{sc['html']}</div>
    </div>"""
    tw = [f'tl.fromTo("#{sid}-head",{{opacity:0,y:10}},{{opacity:1,y:0,duration:0.4}},0.1);',
          f'tl.fromTo("#{sid}-h",{{opacity:0,y:18}},{{opacity:1,y:0,duration:0.6,ease:"power3.out"}},0.2);']
    # reveal: elements with class rv, in order, at their data-at fraction of the voice (else spread)
    import re
    ids = re.findall(r'<[^>]*class="[^"]*\brv\b[^"]*"[^>]*>', sc['html'])
    n = len(ids)
    for k, tag in enumerate(ids):
        mid = re.search(r'id="([^"]+)"', tag)
        if not mid:
            sys.exit(f'{sid}: rv element without id: {tag}')
        at_m = re.search(r'data-at="([0-9.]+)"', tag)
        frac = float(at_m.group(1)) if at_m else 0.04 + 0.86 * k / max(n, 1)
        t = vstart + vdur * frac
        el = mid.group(1)
        if 'arrow' in tag:
            tw.append(f'tl.fromTo("#{el}",{{scaleX:0}},{{scaleX:1,duration:0.45,ease:"power2.out"}},{t:.2f});')
        else:
            tw.append(f'tl.fromTo("#{el}",{{opacity:0,y:16}},{{opacity:1,y:0,duration:0.45,ease:"power3.out"}},{t:.2f});')
    return css, body, '\n'.join(tw)


def scene_stats(sid, sc, nar, total, vstart, vdur, meta):
    items = sc['items']
    n = len(items)
    cw = min(520, (1640 - 40 * (n - 1)) // n)
    css = f"""
    #{sid}-all{{position:absolute;inset:0;background:{C['ivory']};}}
    #{sid}-head{{position:absolute;left:140px;top:84px;}}
    #{sid}-h{{position:absolute;left:136px;top:122px;font-size:64px;width:1650px;line-height:1.08;}}
    #{sid}-row{{position:absolute;left:140px;top:{sc.get('top', 330)}px;display:flex;gap:40px;}}
    .{sid}-card{{width:{cw}px;background:#fff;border:1.5px solid {C['line']};border-radius:22px;padding:30px 30px 26px;box-shadow:0 14px 40px rgba(22,32,63,.08);}}
    .{sid}-card .lab{{font:600 26px/1.25 Inter;color:{C['muted']};min-height:66px;}}
    .{sid}-card .val{{font:500 {sc.get('size', 96)}px/1.05 Fraunces;color:{C['navy']};margin-top:14px;white-space:nowrap;}}
    .{sid}-card .val .from{{color:#9A9AA0;font-size:0.62em;}}
    .{sid}-card .val .to.good{{color:{C['jade']};}} .{sid}-card .val .to.bad{{color:{C['brick']};}}
    .{sid}-card .note{{font:400 22px/1.35 Inter;color:{C['muted']};margin-top:14px;}}
    #{sid}-foot{{position:absolute;left:140px;top:{sc.get('foot_top', 800)}px;width:1640px;font:500 24px/1.4 Inter;color:{C['muted']};}}
    """
    cards = []
    tw = [f'tl.fromTo("#{sid}-head",{{opacity:0,y:10}},{{opacity:1,y:0,duration:0.4}},0.1);',
          f'tl.fromTo("#{sid}-h",{{opacity:0,y:18}},{{opacity:1,y:0,duration:0.6,ease:"power3.out"}},0.2);']
    for i, it in enumerate(items):
        cid = f'{sid}-c{i}'
        cls = 'good' if it.get('good', True) else 'bad'
        if 'before' in it:
            val = f'<span class="from">{esc(it["before"])} → </span><span id="{cid}-to" class="to {cls}">{esc(it["after"])}</span>'
        else:
            val = f'<span id="{cid}-to" class="to {cls if it.get("tone") else ""}">{esc(it["after"])}</span>'
        cards.append(f'<div id="{cid}" class="{sid}-card"><div class="lab">{esc(it["label"])}</div><div class="val">{val}</div><div class="note">{esc(it.get("note", ""))}</div></div>')
        at = vstart + vdur * it.get('at', 0.05 + 0.8 * i / n)
        tw.append(f'tl.fromTo("#{cid}",{{opacity:0,y:26}},{{opacity:1,y:0,duration:0.5,ease:"power3.out"}},{at:.2f});')
        tw.append(f'tl.fromTo("#{cid}-to",{{opacity:0,scale:0.85}},{{opacity:1,scale:1,duration:0.45,ease:"back.out(2)"}},{at + 0.45:.2f});')
    foot = f'<div id="{sid}-foot">{esc(sc.get("foot", ""))}</div>' if sc.get('foot') else ''
    if foot:
        tw.append(f'tl.fromTo("#{sid}-foot",{{opacity:0}},{{opacity:1,duration:0.5}},{vstart + vdur * 0.75:.2f});')
    body = f"""<div id="{sid}-all">
    <div id="{sid}-head" class="chip">{esc(sc.get('kicker', ''))}</div>
    <div id="{sid}-h" class="h">{esc(sc['heading'])}</div>
    <div id="{sid}-row">{''.join(cards)}</div>{foot}
    </div>"""
    return css, body, '\n'.join(tw)


def scene_recap(sid, sc, nar, total, vstart, vdur, meta):
    css = f"""
    #{sid}-all{{position:absolute;inset:0;background:{C['navyDeep']};}}
    #{sid}-head{{position:absolute;left:170px;top:110px;color:{C['goldLight']};}}
    #{sid}-h{{position:absolute;left:166px;top:150px;font-size:76px;color:#FBFAF6;width:1600px;}}
    #{sid}-list{{position:absolute;left:170px;top:300px;width:1580px;}}
    .{sid}-li{{display:flex;align-items:flex-start;gap:22px;font:500 36px/1.3 Inter;color:#EEF1F9;margin-bottom:24px;}}
    .{sid}-li i{{flex:none;width:40px;height:40px;border-radius:50%;background:{C['gold']};color:#fff;font:700 24px/40px Inter;text-align:center;font-style:normal;margin-top:2px;}}
    #{sid}-st{{position:absolute;left:170px;top:{sc.get('status_top', 820)}px;font:500 26px/1.4 Inter;color:#97A6D6;width:1580px;}}
    #{sid}-brand{{position:absolute;right:120px;top:100px;font:500 34px Fraunces;color:#FBFAF6;}}
    #{sid}-brand b{{color:{C['goldLight']};font-weight:500;}}
    """
    lis = ''.join(f'<div id="{sid}-li{i}" class="{sid}-li"><i>✓</i><span>{esc(l)}</span></div>' for i, l in enumerate(sc['lines']))
    body = f"""<div id="{sid}-all">
    <div id="{sid}-brand">Venta<b>IQ</b></div>
    <div id="{sid}-head" class="chip">Recap</div>
    <div id="{sid}-h" class="h">{esc(sc['heading'])}</div>
    <div id="{sid}-list">{lis}</div>
    <div id="{sid}-st">{esc(sc.get('status', ''))}</div>
    </div>"""
    tw = [f'tl.fromTo("#{sid}-h",{{opacity:0,y:18}},{{opacity:1,y:0,duration:0.6,ease:"power3.out"}},0.15);',
          f'tl.fromTo("#{sid}-head",{{opacity:0}},{{opacity:1,duration:0.4}},0.1);',
          f'tl.fromTo("#{sid}-brand",{{opacity:0}},{{opacity:1,duration:0.5}},0.2);']
    n = len(sc['lines'])
    for i in range(n):
        tw.append(f'tl.fromTo("#{sid}-li{i}",{{opacity:0,x:-20}},{{opacity:1,x:0,duration:0.45,ease:"power3.out"}},{vstart + vdur * (0.03 + 0.7 * i / n):.2f});')
    tw.append(f'tl.fromTo("#{sid}-st",{{opacity:0}},{{opacity:1,duration:0.5}},{vstart + vdur * 0.8:.2f});')
    return css, body, '\n'.join(tw)


KINDS = dict(title=scene_title, screen=scene_screen, diagram=scene_diagram, stats=scene_stats, recap=scene_recap)


def main(vid):
    nar = json.loads((HERE / 'narration' / f'{vid}.json').read_text())
    spec = json.loads((HERE / 'specs' / f'{vid}.json').read_text())
    proj = HERE / 'projects' / vid
    (proj / 'compositions').mkdir(parents=True, exist_ok=True)
    (proj / 'assets' / 'shots').mkdir(parents=True, exist_ok=True)
    (proj / 'assets' / 'fonts').mkdir(parents=True, exist_ok=True)
    (proj / 'assets' / 'sfx').mkdir(parents=True, exist_ok=True)
    shutil.copy(FONT, proj / 'assets/fonts/fraunces.woff2')
    for f in (HERE / 'tools' / 'sfx').glob('*.wav'):
        shutil.copy(f, proj / 'assets/sfx' / f.name)
    meta = dict(n=spec['n'], status=spec.get('status', ['In testing', 'Off by default', 'Not live for customers']))
    hosts, audio = [], []
    t = 0.0
    for i, s in enumerate(nar['scenes']):
        sid = s['id']
        sc = spec['scenes'][sid]
        v = proj / 'assets' / 'voice' / f'{sid}.wav'
        vdur = dur(v)
        lead = sc.get('lead', LEAD if i else 1.0)
        total = round(lead + vdur + sc.get('tail', TAIL), 2)
        for sh in sc.get('shots', []):
            src = SCREENS / sh['shot']
            shutil.copy(src, proj / 'assets' / 'shots' / src.name)
        css, body, tw = KINDS[sc['type']](sid, sc, nar, total, lead, vdur, meta)
        cap_html, cap_tw = captions(sid, s['en'], lead, vdur)
        doc = wrap_scene(sid, css, body + '\n' + cap_html, tw + '\n' + cap_tw, total)
        (proj / 'compositions' / f'{sid}.html').write_text(doc)
        hosts.append(f'<div id="{sid}" data-composition-id="{sid}" data-composition-src="compositions/{sid}.html" data-start="{t:.2f}" data-duration="{total:.2f}" data-track-index="1" data-track-kind="graphics" data-width="{W}" data-height="{H}"></div>')
        audio.append(f'<audio id="vo-{sid}" class="clip" src="assets/voice/{sid}.wav" data-start="{t + lead:.2f}" data-duration="{vdur:.2f}" data-track-index="2" data-volume="1"></audio>')
        if i:
            audio.append(f'<audio id="sfx-{sid}" class="clip" src="assets/sfx/whoosh.wav" data-start="{max(t - 0.15, 0):.2f}" data-duration="0.6" data-track-index="3" data-volume="0.18"></audio>')
        if sc['type'] in ('stats',):
            audio.append(f'<audio id="ch-{sid}" class="clip" src="assets/sfx/chime.wav" data-start="{t + lead + vdur * 0.06 + 0.45:.2f}" data-duration="1.2" data-track-index="4" data-volume="0.16"></audio>')
        t += total
    t = round(t, 2)
    index = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      @font-face{{font-family:Fraunces;src:url('assets/fonts/fraunces.woff2') format('woff2');font-weight:100 900;}}
      *{{margin:0;padding:0;box-sizing:border-box;}}
      html,body{{margin:0;width:1920px;height:1080px;overflow:hidden;background:{C['ground']};}}
      #root{{position:relative;width:100%;height:100%;font-family:Inter;}}
      #bg{{position:absolute;inset:0;background:{C['ground']};}}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{t}" data-width="1920" data-height="1080">
      <div id="bg"></div>
      {chr(10).join('      ' + h for h in hosts)}
      {chr(10).join('      ' + a for a in audio)}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({{ paused: true }});
    </script>
  </body>
</html>
"""
    (proj / 'index.html').write_text(index)
    print(vid, 'total', t, 's', len(hosts), 'scenes')


if __name__ == '__main__':
    for v in sys.argv[1:]:
        main(v)
