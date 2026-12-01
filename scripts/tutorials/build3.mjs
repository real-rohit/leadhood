// Tutorial video v3 (owner feedback 2026-11-19): same story as build2 (hook → problem → bridge →
// steps → outro, VentaIQ logo + ventaiq.ai on every frame) but
//  - quicker voice: every voice line is sped up by plan.speed (default 1.12, on top of a step's own
//    tempo) and the gaps between lines are short;
//  - background music, ducked under the voice and louder on the hook and outro (plan.music);
//  - the app screen is never cropped: the whole screenshot is seen first (fit to width in a reel),
//    a cursor moves to the button, clicks (ring), and only then the shot zooms toward it.
// usage: node build3.mjs plan.json out.mp4 [--reel]
//   plan: { id, logo, music?, speed?, hook|problem|bridge|outro: { audio, big, small? },
//           steps: [{ img, audio, focus: [x, y], label, text, tempo?, zoom? }] }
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
const LEAD = 0.08, TAIL = 0.14;

const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const base = dirname(resolve(planPath));
const work = join(base, 'work', `${plan.id}${REEL ? '-reel3' : '-3'}`);
mkdirSync(work, { recursive: true });
const LOGO = resolve(base, plan.logo);
const SPEED = plan.speed ?? 1.12;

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
/** Shrink the font (wrapping wider) until the text fits in `boxH` px. */
function fit(text, size, chars, boxH, min = 24) {
  let s = size, t = wrap(text, chars);
  while (s > min && t.split('\n').length * (s * 1.45 + 10) > boxH) { s -= 2; t = wrap(text, Math.floor((chars * size) / s)); }
  return { size: s, text: t };
}
// atempo takes 0.5–2 per stage; our factors stay well inside that.
const audioChain = (d, tempo) => `[1:a]atempo=${tempo.toFixed(4)},adelay=${LEAD * 1000}|${LEAD * 1000},apad,atrim=duration=${d.toFixed(3)},aresample=48000,aformat=channel_layouts=stereo[aud]`;
const enc = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2'];

/** A mouse pointer (dark fill, white edge) as a 64x64 PNG, made once. */
function cursorPng() {
  const p = join(base, 'work', 'cursor64.png');
  if (existsSync(p)) return p;
  const N = 64, SS = 4;
  const poly = [[2, 2], [2, 50], [14, 39], [23, 58], [32, 54], [23, 36], [40, 36]];
  const inside = (x, y) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const edge = (x, y) => {
    let m = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [x1, y1] = poly[j], [x2, y2] = poly[i];
      const dx = x2 - x1, dy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
      m = Math.min(m, Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)));
    }
    return m;
  };
  const buf = Buffer.alloc(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const px = x + (sx + 0.5) / SS, py = y + (sy + 0.5) / SS;
      const inn = inside(px, py), e = edge(px, py);
      if (inn && e > 3) { r += 20; g += 24; b += 38; a += 255; } // fill
      else if (inn || e < 1.2) { r += 255; g += 255; b += 255; a += 255; } // white edge
    }
    const n = SS * SS, o = (y * N + x) * 4;
    buf[o] = r / n; buf[o + 1] = g / n; buf[o + 2] = b / n; buf[o + 3] = a / n;
  }
  const raw = join(base, 'work', 'cursor64.rgba');
  writeFileSync(raw, buf);
  run(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${N}x${N}`, '-i', raw, '-frames:v', '1', p]);
  return p;
}

/** Logo + "VentaIQ" top-left and ventaiq.ai top-right, on any [v] label. */
function brand(input, out, logo = '2:v') {
  const s = REEL ? 84 : 72;
  const fs = REEL ? 40 : 34;
  return `[${logo}]scale=${s}:${s}[lg];[${input}][lg]overlay=40:${REEL ? 40 : 28}[b1];` +
    `[b1]drawtext=fontfile='${FONT_UI}':text='VentaIQ':fontcolor=white:fontsize=${fs}:x=${s + 56}:y=${(REEL ? 40 : 28) + (s - fs) / 2 - 2}:shadowcolor=black@0.6:shadowx=2:shadowy=2,` +
    `drawtext=fontfile='${FONT_UI}':text='ventaiq.ai':fontcolor=${GOLD}:fontsize=${fs}:x=w-tw-44:y=${(REEL ? 40 : 28) + (s - fs) / 2 - 2}:shadowcolor=black@0.6:shadowx=2:shadowy=2[${out}]`;
}

/** A full-screen text card (hook, problem, bridge, outro) with its voice. */
function card(name, c, kind) {
  const audio = resolve(base, c.audio);
  const d = dur(audio) / SPEED + LEAD + TAIL + (kind === 'outro' ? 0.6 : 0);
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
  const bigH = Math.round(bigSize * 1.32), smallH = Math.round(smallSize * 1.4), gap = REEL ? 50 : 36;
  const blockH = (logoBig ? ls + gap : 0) + (tag ? tagSize * 1.4 + 10 : 0) + bigLines.length * bigH + (smallLines.length ? gap + smallLines.length * smallH : 0);
  let y = Math.round((H - blockH) / 2);
  const logoY = y;
  if (logoBig) y += ls + gap;
  const parts = [];
  const line = (file, font, color, size, yy, delay) =>
    `drawtext=fontfile='${font}':textfile='${file}':fontcolor=${color}:fontsize=${size}:x=(w-tw)/2:y=${yy}+16*(1-min(max(t-${delay}\\,0)/0.25\\,1)):alpha='min(max(t-${delay}\\,0)/0.25\\,1)'`;
  if (tag) { parts.push(line(txtFile(`${name}_tag.txt`, tag), FONT, accent, tagSize, y, 0)); y += Math.round(tagSize * 1.4) + 10; }
  bigLines.forEach((t, k) => { parts.push(line(txtFile(`${name}_b${k}.txt`, t), kind === 'outro' ? FONT_UI : FONT, 'white', bigSize, y, 0.04 + k * 0.08)); y += bigH; });
  if (smallLines.length) y += gap;
  smallLines.forEach((t, k) => { parts.push(line(txtFile(`${name}_s${k}.txt`, t), FONT_R, SOFT, smallSize, y, 0.25 + k * 0.08)); y += smallH; });
  const vf =
    `color=c=${BG}:s=${W}x${H}:r=${FPS}:d=${d.toFixed(3)},` +
    `drawbox=x=0:y=h-12:w=iw:h=12:color=${accent}:t=fill,` +
    parts.join(',') + ',' +
    `fade=t=out:st=${(d - 0.12).toFixed(2)}:d=0.12[c0];` +
    `[2:v]split=2[L1][L2];` +
    (logoBig ? `[L1]scale=${ls}:${ls}[lb];[c0][lb]overlay=(W-w)/2:${logoY}[c1];` : `[L1]nullsink;[c0]null[c1];`) +
    brand('c1', 'v', 'L2') + ';' + audioChain(d, SPEED);
  run(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-i', audio, '-loop', '1', '-i', LOGO, '-filter_complex', '[0:a]anullsink;' + vf,
    '-map', '[v]', '-map', '[aud]', '-t', d.toFixed(3), ...enc, out]);
  return { out, d };
}

/**
 * One step. The whole screenshot first; a pointer glides from where the last step clicked to this
 * step's button, clicks (gold ring), then the shot zooms toward that button. 16:9 fills the frame;
 * a reel shows the screenshot at full width with the label above and the spoken line below.
 */
function stepClip(i, s, total, from) {
  const img = resolve(base, s.img);
  const audio = resolve(base, s.audio);
  if (!existsSync(img) || !existsSync(audio)) throw new Error(`missing ${img} or ${audio}`);
  const tempo = (s.tempo ?? 1) * SPEED;
  const d = dur(audio) / tempo + LEAD + TAIL;
  const fx = s.focus?.[0] ?? 0.5, fy = s.focus?.[1] ?? 0.5;
  const [sx, sy] = from;
  const PW = REEL ? 1080 : W, PH = REEL ? 608 : H; // the screenshot panel
  const SW = PW * 2, SH = PH * 2; // work at 2x so the zoom stays sharp
  const t0 = 0.12, tm = 0.55, tc = t0 + tm + 0.05; // move start, move time, click
  const tz = tc + 0.12, zd = 0.6; // zoom start, zoom time
  const Z = s.zoom ?? (REEL ? 1.55 : 1.3);
  const CS = Math.round(SW * (REEL ? 0.032 : 0.024)); // pointer size at 2x
  const RS = Math.round(SW * (REEL ? 0.1 : 0.07)); // click ring box
  const ease = (a, b) => `(${a})+((${b})-(${a}))*(P*P*(3-2*P))`;
  const P = `min(max((t-${t0})/${tm}\\,0)\\,1)`;
  const cx = ease(sx * SW, fx * SW).replace(/P/g, P), cy = ease(sy * SH, fy * SH).replace(/P/g, P);
  const rR = `(${RS / 2}*(0.2+0.8*min(max((T-${tc})/0.4,0),1)))`;
  const rA = `(235*(1-min(max((T-${tc}-0.1)/0.4,0),1)))`;
  const th = Math.max(4, Math.round(RS * 0.05));
  const zExpr = `1+(${Z}-1)*(min(max((on/${FPS}-${tz})/${zd},0),1))*(min(max((on/${FPS}-${tz})/${zd},0),1))*(3-2*min(max((on/${FPS}-${tz})/${zd},0),1))`;
  const panel =
    `[0:v]scale=${SW}:${SH}:force_original_aspect_ratio=decrease,pad=${SW}:${SH}:(ow-iw)/2:(oh-ih)/2:color=${BG},format=rgba[img];` +
    `color=c=black@0:s=${RS}x${RS}:r=${FPS}:d=${d.toFixed(3)},format=rgba,` +
    `geq=r='232':g='179':b='75':a='if(lt(abs(hypot(X-${RS / 2},Y-${RS / 2})-${rR}),${th}),${rA},0)'[ring];` +
    `[3:v]scale=${CS}:${CS}[cur];` +
    `[img][ring]overlay=x=${fx * SW}-${RS / 2}:y=${fy * SH}-${RS / 2}:enable='between(t,${tc},${tc + 0.55})':shortest=1[i2];` +
    `[i2][cur]overlay=x='${cx}':y='${cy}':shortest=1,format=yuv420p,` +
    `zoompan=z='${zExpr}':x='max(0,min(iw-iw/zoom,${fx}*iw-iw/zoom/2))':y='max(0,min(ih-ih/zoom,${fy}*ih-ih/zoom/2))':d=1:s=${PW}x${PH}:fps=${FPS}`;
  const label = txtFile(`l${i}.txt`, `${i + 1}/${total}  ·  ${s.label}`);
  const out = join(work, `s${String(i + 1).padStart(2, '0')}.mp4`);
  let vf;
  if (!REEL) {
    vf = panel + ',' +
      `drawbox=x=0:y=0:w=iw:h=128:color=${BG}@0.78:t=fill,` +
      `drawbox=x=0:y=ih-96:w=iw:h=96:color=${BG}@0.86:t=fill,drawbox=x=0:y=ih-96:w=iw:h=5:color=${GOLD}:t=fill,` +
      `drawtext=fontfile='${FONT}':textfile='${label}':fontcolor=white:fontsize=44:x=(w-tw)/2:y=h-72,` +
      `fade=t=in:d=0.1,fade=t=out:st=${(d - 0.1).toFixed(2)}:d=0.1[s0];` + brand('s0', 'v');
  } else {
    const PY = 420;
    const sub = fit(s.text, 50, 26, 1840 - (PY + PH + 70), 30);
    const subFile = txtFile(`t${i}.txt`, sub.text);
    vf = panel + '[pan];' +
      `color=c=${BG}:s=${W}x${H}:r=${FPS}:d=${d.toFixed(3)},` +
      `drawtext=fontfile='${FONT}':textfile='${label}':fontcolor=${GOLD}:fontsize=54:x=(w-tw)/2:y=${PY - 110}[bg];` +
      `[bg][pan]overlay=0:${PY}:shortest=1,` +
      `drawbox=x=0:y=${PY - 6}:w=iw:h=6:color=${GOLD}:t=fill,drawbox=x=0:y=${PY + PH}:w=iw:h=6:color=${GOLD}:t=fill,` +
      `drawtext=fontfile='${FONT}':textfile='${subFile}':fontcolor=white:fontsize=${sub.size}:line_spacing=12:x=(w-tw)/2:y=${PY + PH + 70},` +
      `fade=t=in:d=0.1,fade=t=out:st=${(d - 0.1).toFixed(2)}:d=0.1[s0];` + brand('s0', 'v');
  }
  run(['-loop', '1', '-framerate', String(FPS), '-t', d.toFixed(3), '-i', img, '-i', audio, '-loop', '1', '-i', LOGO,
    '-loop', '1', '-i', cursorPng(), '-filter_complex', vf + ';' + audioChain(d, tempo),
    '-map', '[v]', '-map', '[aud]', '-t', d.toFixed(3), ...enc, out]);
  return { out, d };
}

const clips = [];
for (const k of ['hook', 'problem', 'bridge']) if (plan[k]) clips.push(card(k, plan[k], k));
let from = [0.5, 0.62];
plan.steps.forEach((s, i) => { clips.push(stepClip(i, s, plan.steps.length, from)); from = s.focus ?? [0.5, 0.5]; });
if (plan.outro) clips.push(card('outro', plan.outro, 'outro'));
const list = join(work, 'list.txt');
writeFileSync(list, clips.map((c) => `file '${c.out.replace(/\\/g, '/')}'`).join('\n'));
const joined = join(work, 'joined.mp4');
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);

// Music under the whole video: looped, ducked by the voice, louder on the hook and the outro.
const total = dur(joined);
if (plan.music) {
  const hookEnd = plan.hook ? clips[0].d : 0;
  const outroStart = plan.outro ? total - clips[clips.length - 1].d : total;
  const mix =
    `[0:a]asplit=2[vo][sc];` +
    `[1:a]atrim=duration=${total.toFixed(3)},aresample=48000,aformat=channel_layouts=stereo,` +
    `volume='if(lt(t,${hookEnd.toFixed(2)})+gt(t,${outroStart.toFixed(2)}),0.9,0.45)':eval=frame,` +
    `afade=t=in:d=0.4,afade=t=out:st=${(total - 1.2).toFixed(2)}:d=1.2[m];` +
    `[m][sc]sidechaincompress=threshold=0.05:ratio=3:attack=20:release=350[md];` +
    `[vo][md]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95[a]`;
  run(['-i', joined, '-stream_loop', '-1', '-i', resolve(base, plan.music), '-filter_complex', mix,
    '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', resolve(outPath)]);
} else {
  run(['-i', joined, '-c', 'copy', '-movflags', '+faststart', resolve(outPath)]);
}
console.log('built', outPath, dur(resolve(outPath)).toFixed(1) + 's');
