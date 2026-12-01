#!/usr/bin/env python3
"""Builds the tutorial MP4: per scene, its voice (audio/<id>.mp3) and its caption slides
(slides/manifest.json), each slide shown for its share of the voice (by characters), with a slow
zoom, then all scenes joined with a short pause. Usage: build-video.py <dir> <out.mp4>"""
import json, os, subprocess, sys

d, out = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
man = json.load(open(os.path.join(d, 'slides/manifest.json')))
work = os.path.join(d, 'work'); os.makedirs(work, exist_ok=True)
GAP = 0.35  # silence after each scene (s)

def dur(path):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).decode().strip())

parts = []
for scene in man:
    audio = os.path.join(d, 'audio', scene['id'] + '.mp3')
    total = dur(audio) + GAP
    weights = [max(8, len(f['text'])) for f in scene['files']]
    s = sum(weights)
    times = [total * w / s for w in weights]
    seg = os.path.join(work, scene['id'] + '.mp4')
    inputs, filters = [], []
    for i, (f, t) in enumerate(zip(scene['files'], times)):
        frames = max(1, round(t * 30))
        inputs += ['-loop', '1', '-t', f'{t:.3f}', '-i', f['file']]
        # A slow, gentle zoom over each caption slide.
        filters.append(f"[{i}:v]scale=2112:1188,zoompan=z='min(1+0.00025*on,1.03)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={frames}:s=1920x1080:fps=30,setsar=1[v{i}]")
    n = len(scene['files'])
    filters.append(''.join(f'[v{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=0[v]')
    filters.append(f'[{n}:a]apad=pad_dur={GAP},aresample=48000[a]')
    cmd = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', *inputs, '-i', audio,
           '-filter_complex', ';'.join(filters), '-map', '[v]', '-map', '[a]',
           '-t', f'{total:.3f}', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
           '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', seg]
    subprocess.check_call(cmd)
    parts.append(seg)
    print(f"{scene['id']}: {total:.1f}s, {n} slides", flush=True)

lst = os.path.join(work, 'list.txt')
open(lst, 'w').write(''.join(f"file '{p}'\n" for p in parts))
subprocess.check_call(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst,
                       '-c', 'copy', '-movflags', '+faststart', out])
print('done', out, f'{dur(out):.1f}s')
