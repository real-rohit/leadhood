// Builds the 9:16 reel version of a tutorial from the same JSON plan as build.mjs:
// title card, then per step: the whole screen on top, a zoomed close-up of the focus point
// below it, and the spoken Hindi line as subtitles at the bottom. 1080x1920 @30.
// usage: node build-reel.mjs plan.json out.mp4
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const FF = process.env.FFMPEG || 'C:/Users/GIGABYTE/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe';
const FP = FF.replace('ffmpeg.exe', 'ffprobe.exe');
const FONT = 'C\\:/Windows/Fonts/NirmalaB.ttf';
const FONT_R = 'C\\:/Windows/Fonts/Nirmala.ttf';
const W = 1080, H = 1920, FPS = 30;
const BG = '0x10162B';

const [planPath, outPath] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const base = dirname(resolve(planPath));
const work = join(base, 'work', `${plan.id}-reel`);
mkdirSync(work, { recursive: true });

const run = (args) => execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const dur = (f) => Number(execFileSync(FP, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim());
const txtFile = (name, s) => { const p = join(work, name); writeFileSync(p, s, 'utf8'); return p.replace(/\\/g, '/').replace(':', '\\:'); };

/** Wraps text into lines of at most `max` characters (word boundaries). */
function wrap(text, max) {
  const lines = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Splits a spoken line into subtitle pages of up to 3 wrapped lines, timed by length. */
function pages(text, total) {
  const lines = wrap(text, 30);
  const out = [];
  for (let i = 0; i < lines.length; i += 3) out.push(lines.slice(i, i + 3).join('\n'));
  const chars = out.map((p) => p.length);
  const sum = chars.reduce((a, b) => a + b, 0) || 1;
  let t = 0;
  return out.map((p, i) => { const d = (total * chars[i]) / sum; const r = { text: p, a: t, b: t + d }; t += d; return r; });
}

const clips = [];

// Title card.
{
  const n = txtFile('num.txt', plan.series || 'VentaIQ · AI + Human Video Studio');
  const t = txtFile('title.txt', wrap(plan.titleHi, 16).join('\n'));
  const s = txtFile('sub.txt', wrap(plan.titleEn, 30).join('\n'));
  const audio = plan.introAudio ? resolve(base, plan.introAudio) : null;
  const d = audio ? Math.max(3, dur(audio) + 0.6) : 3.5;
  const out = join(work, 'c00.mp4');
  const vf = `color=c=${BG}:s=${W}x${H}:r=${FPS}:d=${d},` +
    `drawtext=fontfile='${FONT_R}':textfile='${n}':fontcolor=0xE8B34B:fontsize=40:x=(w-tw)/2:y=h/2-360,` +
    `drawtext=fontfile='${FONT}':textfile='${t}':fontcolor=white:fontsize=88:line_spacing=24:x=(w-tw)/2:y=h/2-220,` +
    `drawtext=fontfile='${FONT_R}':textfile='${s}':fontcolor=0xB9C2DA:fontsize=48:line_spacing=14:x=(w-tw)/2:y=h/2+160,` +
    `fade=t=in:d=0.4,fade=t=out:st=${d - 0.4}:d=0.4,format=yuv420p`;
  const args = ['-f', 'lavfi', '-i', vf];
  if (audio) args.push('-i', audio, '-filter_complex', `[1:a]adelay=300|300,apad,atrim=duration=${d},aresample=48000[a]`, '-map', '0:v', '-map', '[a]');
  else args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:v', '-map', '1:a');
  run([...args, '-t', String(d), '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', out]);
  clips.push(out);
}

const head = txtFile('head.txt', wrap(plan.titleHi, 22).join('\n'));

plan.steps.forEach((s, i) => {
  const img = resolve(base, s.img);
  const audio = resolve(base, s.audio);
  if (!existsSync(img) || !existsSync(audio)) throw new Error(`missing ${img} or ${audio}`);
  const d = dur(audio) + 0.7;
  const frames = Math.round(d * FPS);
  const fx = s.focus?.[0] ?? 0.5, fy = s.focus?.[1] ?? 0.5;
  // Close-up: a 4:3 window (42% of the screenshot width) centred on the focus point, slowly pushing in.
  const cw = 0.42, ch = cw * (3 / 4) * (16 / 9);
  const cx = Math.min(Math.max(fx - cw / 2, 0), 1 - cw), cy = Math.min(Math.max(fy - ch / 2, 0), 1 - ch);
  const subs = s.text ? pages(s.text, d - 0.3).map((p, k) => ({ ...p, file: txtFile(`s${i}_${k}.txt`, p.text) })) : [];
  const step = txtFile(`n${i}.txt`, `${i + 1} / ${plan.steps.length}`);
  const out = join(work, `c${String(i + 1).padStart(2, '0')}.mp4`);
  const subDraw = subs.map((p) =>
    `drawtext=fontfile='${FONT}':textfile='${p.file}':fontcolor=white:fontsize=48:line_spacing=14:x=(w-tw)/2:y=1500+(330-th)/2:enable='between(t,${p.a.toFixed(2)},${p.b.toFixed(2)})'`).join(',');
  const vf =
    `[0:v]split=2[a][b];` +
    `[a]scale=1040:-2:flags=lanczos[full];` +
    `[b]crop=iw*${cw}:ih*${ch.toFixed(4)}:iw*${cx.toFixed(4)}:ih*${cy.toFixed(4)},scale=2080:1560:flags=lanczos,` +
    `zoompan=z='1+0.08*min(on/${frames},1)':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=${frames}:s=1040x780:fps=${FPS}[zoom];` +
    `color=c=${BG}:s=${W}x${H}:r=${FPS}:d=${d.toFixed(3)},` +
    `drawtext=fontfile='${FONT_R}':text='VentaIQ Video Studio':fontcolor=0xE8B34B:fontsize=36:x=(w-tw)/2:y=70,` +
    `drawtext=fontfile='${FONT}':textfile='${head}':fontcolor=white:fontsize=54:line_spacing=12:x=(w-tw)/2:y=130,` +
    `drawtext=fontfile='${FONT_R}':textfile='${step}':fontcolor=0xB9C2DA:fontsize=26:x=(w-tw)/2:y=1880[bg];` +
    `[bg][full]overlay=20:250:shortest=1[v1];` +
    `[v1]drawbox=x=16:y=836:w=1048:h=788:color=0xE8B34B:t=4[v2];` +
    `[v2][zoom]overlay=20:840:shortest=1[v3];` +
    `[v3]drawbox=x=0:y=1630:w=iw:h=210:color=${BG}@0.0:t=fill` +
    (subDraw ? `,${subDraw.replace(/y=1500\+\(330-th\)\/2/g, 'y=1640+(200-th)/2')}` : '') +
    `,fade=t=in:d=0.25,fade=t=out:st=${(d - 0.25).toFixed(2)}:d=0.25,format=yuv420p[v];` +
    `[1:a]adelay=200|200,apad,atrim=duration=${d.toFixed(3)},aresample=48000,aformat=channel_layouts=stereo[aud]`;
  run(['-loop', '1', '-framerate', String(FPS), '-t', d.toFixed(3), '-i', img, '-i', audio, '-filter_complex', vf, '-map', '[v]', '-map', '[aud]',
    '-t', d.toFixed(3), '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', out]);
  clips.push(out);
});

const list = join(work, 'list.txt');
writeFileSync(list, clips.map((c) => `file '${c.replace(/\\/g, '/')}'`).join('\n'));
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', resolve(outPath)]);
console.log('built', outPath, dur(resolve(outPath)).toFixed(1) + 's');
