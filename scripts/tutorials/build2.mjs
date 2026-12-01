// Tutorial video, marketing style (owner 2026-11-19): hook card → problem card → bridge card →
// one clip per step (sharp screenshot, push-in toward the focus point, step label) → outro card
// with the logo and ventaiq.ai. The VentaIQ logo and ventaiq.ai are on every frame; pauses are
// short so it runs at a normal pace. 1920x1080 (or 1080x1920 with --reel) @30.
// usage: node build2.mjs plan.json out.mp4 [--reel]
//   plan: { id, logo, hook|problem|bridge|outro: { audio, big, small? }, steps: [{ img, audio, focus, label, text, tempo? }] }
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const FF = process.env.FFMPEG || 'C:/Users/GIGABYTE/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe';
const FP = FF.replace('ffmpeg.exe', 'ffprobe.exe');
const FONT = 'C\\:/Windows/Fonts/NirmalaB.ttf';
const FONT_R = 'C\\:/Windows/Fonts/Nirmala.ttf';
const FONT_UI = 'C\\:/Windows/Fonts/segoeuib.ttf';
const [planPath, outPath, flag] = process.argv.slice(2);
const REEL = flag === '--reel';
const W = REEL ? 1080 : 1920, H = REEL ? 1920 : 1080, FPS = 30;
const BG = '0x06102A', GOLD = '0xE8B34B', SOFT = '0xB9C2DA';
const LEAD = 0.15, TAIL = 0.3;

const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const base = dirname(resolve(planPath));
const work = join(base, 'work', `${plan.id}${REEL ? '-reel2' : '-2'}`);
mkdirSync(work, { recursive: true });
const LOGO = resolve(base, plan.logo);

const run = (args) => execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const dur = (f) => Number(execFileSync(FP, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim());
const txtFile = (name, s) => { const p = join(work, name); writeFileSync(p, s, 'utf8'); return p.replace(/\\/g, '/').replace(':', '\\:'); };
function wrap(text, max) {
  const lines = [];
  let cur = '';
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines.join('\n');
}
const audioChain = (d, tempo = 1) => `[1:a]${tempo !== 1 ? `atempo=${tempo},` : ""}adelay=${LEAD * 1000}|${LEAD * 1000},apad,atrim=duration=${d.toFixed(3)},aresample=48000,aformat=channel_layouts=stereo[aud]`;
const enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2'];

/** Logo + "VentaIQ" top-left and ventaiq.ai top-right, on any [v] label. */
function brand(input, out, logo = '2:v') {
  const s = REEL ? 84 : 72;
  const fs = REEL ? 40 : 34;
  return `[${logo}]scale=${s}:${s}[lg];[${input}][lg]overlay=${REEL ? 40 : 40}:${REEL ? 40 : 28}[b1];` +
    `[b1]drawtext=fontfile='${FONT_UI}':text='VentaIQ':fontcolor=white:fontsize=${fs}:x=${s + 56}:y=${(REEL ? 40 : 28) + (s - fs) / 2 - 2}:shadowcolor=black@0.6:shadowx=2:shadowy=2,` +
    `drawtext=fontfile='${FONT_UI}':text='ventaiq.ai':fontcolor=${GOLD}:fontsize=${fs}:x=w-tw-44:y=${(REEL ? 40 : 28) + (s - fs) / 2 - 2}:shadowcolor=black@0.6:shadowx=2:shadowy=2[${out}]`;
}

/** A full-screen text card (hook, problem, bridge, outro) with its voice. */
function card(name, c, kind) {
  const audio = resolve(base, c.audio);
  const d = dur(audio) + LEAD + TAIL;
  const bigLines = wrap(c.big, REEL ? 17 : 22).split('\n');
  const smallLines = c.small ? wrap(c.small, REEL ? 24 : 46).split('\n') : [];
  const tag = { problem: 'समस्या', bridge: 'हल' }[kind] ?? '';
  const bigSize = kind === 'outro' ? (REEL ? 130 : 120) : REEL ? 100 : 88;
  const smallSize = REEL ? 50 : 42;
  const tagSize = REEL ? 56 : 46;
  const accent = kind === 'problem' ? '0xE5484D' : GOLD;
  const out = join(work, `${name}.mp4`);
  const logoBig = kind === 'outro' || kind === 'hook';
  const ls = REEL ? 280 : 200;
  // One block, centred: [logo] [tag] big lines, small lines. Each line is centred on its own.
  const bigH = Math.round(bigSize * 1.32), smallH = Math.round(smallSize * 1.4), gap = REEL ? 50 : 36;
  const blockH = (logoBig ? ls + gap : 0) + (tag ? tagSize * 1.4 + 10 : 0) + bigLines.length * bigH + (smallLines.length ? gap + smallLines.length * smallH : 0);
  let y = Math.round((H - blockH) / 2);
  const logoY = y;
  if (logoBig) y += ls + gap;
  const parts = [];
  const line = (file, font, color, size, yy, delay) =>
    `drawtext=fontfile='${font}':textfile='${file}':fontcolor=${color}:fontsize=${size}:x=(w-tw)/2:y=${yy}+16*(1-min(max(t-${delay}\\,0)/0.35\\,1)):alpha='min(max(t-${delay}\\,0)/0.35\\,1)'`;
  if (tag) { parts.push(line(txtFile(`${name}_tag.txt`, tag), FONT, accent, tagSize, y, 0)); y += Math.round(tagSize * 1.4) + 10; }
  bigLines.forEach((t, k) => { parts.push(line(txtFile(`${name}_b${k}.txt`, t), kind === 'outro' ? FONT_UI : FONT, 'white', bigSize, y, 0.05 + k * 0.12)); y += bigH; });
  if (smallLines.length) y += gap;
  smallLines.forEach((t, k) => { parts.push(line(txtFile(`${name}_s${k}.txt`, t), FONT_R, SOFT, smallSize, y, 0.35 + k * 0.1)); y += smallH; });
  const vf =
    `color=c=${BG}:s=${W}x${H}:r=${FPS}:d=${d.toFixed(3)},` +
    `drawbox=x=0:y=h-12:w=iw:h=12:color=${accent}:t=fill,` +
    parts.join(',') + ',' +
    `fade=t=out:st=${(d - 0.2).toFixed(2)}:d=0.2[c0];` +
    `[2:v]split=2[L1][L2];` +
    (logoBig ? `[L1]scale=${ls}:${ls}[lb];[c0][lb]overlay=(W-w)/2:${logoY}[c1];` : `[L1]nullsink;[c0]null[c1];`) +
    brand('c1', 'v', 'L2') + ';' + audioChain(d);
  run(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-i', audio, '-loop', '1', '-i', LOGO, '-filter_complex', '[0:a]anullsink;' + vf,
    '-map', '[v]', '-map', '[aud]', '-t', d.toFixed(3), ...enc, out]);
  return out;
}

/** One step: the sharp screenshot pushing in toward its focus point, the step label, branding. */
function stepClip(i, s, total) {
  const img = resolve(base, s.img);
  const audio = resolve(base, s.audio);
  if (!existsSync(img) || !existsSync(audio)) throw new Error(`missing ${img} or ${audio}`);
  // tempo: speed up older, slower step voice so it matches the new pace (e.g. 1.12).
  const d = dur(audio) / (s.tempo ?? 1) + LEAD + TAIL;
  const frames = Math.round(d * FPS);
  const fx = s.focus?.[0] ?? 0.5, fy = s.focus?.[1] ?? 0.5;
  const label = txtFile(`l${i}.txt`, `${i + 1}/${total}  ·  ${s.label}`);
  const out = join(work, `s${String(i + 1).padStart(2, '0')}.mp4`);
  let vf;
  if (!REEL) {
    const z = s.zoom ?? 1.22;
    vf =
      `[0:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=decrease,pad=${W * 2}:${H * 2}:(ow-iw)/2:(oh-ih)/2:color=${BG},` +
      `zoompan=z='1+(${z}-1)*min(on/(${frames}*0.55),1)':x='(iw-iw/zoom)*${fx}':y='(ih-ih/zoom)*${fy}':d=${frames}:s=${W}x${H}:fps=${FPS},` +
      `drawbox=x=0:y=0:w=iw:h=128:color=${BG}@0.78:t=fill,` +
      `drawbox=x=0:y=ih-96:w=iw:h=96:color=${BG}@0.86:t=fill,drawbox=x=0:y=ih-96:w=iw:h=5:color=${GOLD}:t=fill,` +
      `drawtext=fontfile='${FONT}':textfile='${label}':fontcolor=white:fontsize=44:x=(w-tw)/2:y=h-72,` +
      `fade=t=in:d=0.15,fade=t=out:st=${(d - 0.15).toFixed(2)}:d=0.15[s0];` + brand('s0', 'v');
  } else {
    // Reel: the whole screen on top, a close-up of the focus point below, the spoken line as subtitles.
    const cw = 0.42, ch = cw * (3 / 4) * (16 / 9);
    const cx = Math.min(Math.max(fx - cw / 2, 0), 1 - cw), cy = Math.min(Math.max(fy - ch / 2, 0), 1 - ch);
    // Subtitles fit the 240px band under the close-up: shrink the font (and wrap wider) for long lines.
    let subSize = 40, subText = wrap(s.text, 34);
    while (subSize > 24 && subText.split('\n').length * (subSize * 1.45 + 10) > 248) {
      subSize -= 2;
      subText = wrap(s.text, Math.floor((34 * 40) / subSize));
    }
    const sub = txtFile(`t${i}.txt`, subText);
    vf =
      `[0:v]split=2[a][b];[a]scale=1040:-2:flags=lanczos[full];` +
      `[b]crop=iw*${cw}:ih*${ch.toFixed(4)}:iw*${cx.toFixed(4)}:ih*${cy.toFixed(4)},scale=2080:1560:flags=lanczos,` +
      `zoompan=z='1+0.12*min(on/${frames},1)':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=${frames}:s=1040x780:fps=${FPS}[zoom];` +
      `color=c=${BG}:s=${W}x${H}:r=${FPS}:d=${d.toFixed(3)},` +
      `drawtext=fontfile='${FONT}':textfile='${label}':fontcolor=${GOLD}:fontsize=50:x=(w-tw)/2:y=190[bg];` +
      `[bg][full]overlay=20:280:shortest=1[v1];[v1]drawbox=x=16:y=866:w=1048:h=788:color=${GOLD}:t=4[v2];[v2][zoom]overlay=20:870:shortest=1,` +
      `drawtext=fontfile='${FONT}':textfile='${sub}':fontcolor=white:fontsize=${subSize}:line_spacing=10:x=(w-tw)/2:y=1666,` +
      `fade=t=in:d=0.15,fade=t=out:st=${(d - 0.15).toFixed(2)}:d=0.15[s0];` + brand('s0', 'v');
  }
  run(['-loop', '1', '-framerate', String(FPS), '-t', d.toFixed(3), '-i', img, '-i', audio, '-loop', '1', '-i', LOGO, '-filter_complex', vf + ';' + audioChain(d, s.tempo ?? 1),
    '-map', '[v]', '-map', '[aud]', '-t', d.toFixed(3), ...enc, out]);
  return out;
}

const clips = [];
for (const k of ['hook', 'problem', 'bridge']) if (plan[k]) clips.push(card(k, plan[k], k));
plan.steps.forEach((s, i) => clips.push(stepClip(i, s, plan.steps.length)));
if (plan.outro) clips.push(card('outro', plan.outro, 'outro'));
const list = join(work, 'list.txt');
writeFileSync(list, clips.map((c) => `file '${c.replace(/\\/g, '/')}'`).join('\n'));
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', resolve(outPath)]);
console.log('built', outPath, dur(resolve(outPath)).toFixed(1) + 's');
