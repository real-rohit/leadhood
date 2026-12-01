// Builds one tutorial MP4 from a JSON plan: title card + one clip per step (screenshot + Hindi
// voice line), gentle zoom toward an optional focus point, soft fades, 1280x720 @30.
// usage: node build.mjs plan.json out.mp4
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const FF = 'C:/Users/GIGABYTE/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg.exe';
const FP = FF.replace('ffmpeg.exe', 'ffprobe.exe');
const FONT = 'C\\:/Windows/Fonts/NirmalaB.ttf';
const FONT_R = 'C\\:/Windows/Fonts/Nirmala.ttf';
const W = 1280, H = 720, FPS = 30;

const [planPath, outPath] = process.argv.slice(2);
const plan = JSON.parse(readFileSync(planPath, 'utf8'));
const base = dirname(resolve(planPath));
const work = join(base, 'work', plan.id);
mkdirSync(work, { recursive: true });

const run = (args) => execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const dur = (f) => Number(execFileSync(FP, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim());
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, '\u2019').replace(/%/g, '\\%');
const txtFile = (name, s) => { const p = join(work, name); writeFileSync(p, s, 'utf8'); return p.replace(/\\/g, '/').replace(':', '\\:'); };

const clips = [];

// Title card: dark brand background, title (Hindi) + subtitle (English feature name).
{
  const t = txtFile('title.txt', plan.titleHi);
  const s = txtFile('sub.txt', plan.titleEn);
  const n = txtFile('num.txt', plan.series || 'VentaIQ · AI + Human Video Studio');
  const audio = plan.introAudio ? resolve(base, plan.introAudio) : null;
  const d = audio ? Math.max(3, dur(audio) + 0.6) : 3.5;
  const out = join(work, 'c00.mp4');
  const vf = `color=c=0x10162B:s=${W}x${H}:r=${FPS}:d=${d},` +
    `drawtext=fontfile='${FONT_R}':textfile='${n}':fontcolor=0xE8B34B:fontsize=30:x=(w-tw)/2:y=h/2-130,` +
    `drawtext=fontfile='${FONT}':textfile='${t}':fontcolor=white:fontsize=62:x=(w-tw)/2:y=h/2-50,` +
    `drawtext=fontfile='${FONT_R}':textfile='${s}':fontcolor=0xB9C2DA:fontsize=34:x=(w-tw)/2:y=h/2+50,` +
    `fade=t=in:d=0.4,fade=t=out:st=${d - 0.4}:d=0.4,format=yuv420p`;
  const args = ['-f', 'lavfi', '-i', vf];
  if (audio) args.push('-i', audio, '-filter_complex', `[1:a]adelay=300|300,apad,atrim=duration=${d},aresample=48000[a]`, '-map', '0:v', '-map', '[a]');
  else args.push('-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo`, '-map', '0:v', '-map', '1:a');
  run([...args, '-t', String(d), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', out]);
  clips.push(out);
}

plan.steps.forEach((s, i) => {
  const img = resolve(base, s.img);
  const audio = resolve(base, s.audio);
  if (!existsSync(img) || !existsSync(audio)) throw new Error(`missing ${img} or ${audio}`);
  const d = dur(audio) + 0.7;
  const frames = Math.round(d * FPS);
  // Focus point (0..1) the zoom drifts toward; default centre. Zoom 1.0 -> z.
  const fx = s.focus?.[0] ?? 0.5, fy = s.focus?.[1] ?? 0.5, z = s.zoom ?? 1.12;
  const out = join(work, `c${String(i + 1).padStart(2, '0')}.mp4`);
  const label = s.label ? txtFile(`l${i}.txt`, s.label) : null;
  const vf =
    `[0:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=decrease,pad=${W * 2}:${H * 2}:(ow-iw)/2:(oh-ih)/2:color=0x10162B,` +
    `zoompan=z='1+(${z}-1)*min(on/${frames},1)':x='(iw-iw/zoom)*${fx}':y='(ih-ih/zoom)*${fy}':d=${frames}:s=${W}x${H}:fps=${FPS},` +
    (label
      ? `drawbox=x=0:y=ih-64:w=iw:h=64:color=0x10162B@0.82:t=fill,drawtext=fontfile='${FONT}':textfile='${label}':fontcolor=white:fontsize=30:x=(w-tw)/2:y=h-48,`
      : '') +
    `fade=t=in:d=0.25,fade=t=out:st=${(d - 0.25).toFixed(2)}:d=0.25,format=yuv420p[v];` +
    `[1:a]adelay=200|200,apad,atrim=duration=${d.toFixed(3)},aresample=48000,aformat=channel_layouts=stereo[a]`;
  run(['-loop', '1', '-framerate', String(FPS), '-i', img, '-i', audio, '-filter_complex', vf, '-map', '[v]', '-map', '[a]',
    '-t', d.toFixed(3), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', out]);
  clips.push(out);
});

const list = join(work, 'list.txt');
writeFileSync(list, clips.map((c) => `file '${c.replace(/\\/g, '/')}'`).join('\n'));
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', resolve(outPath)]);
console.log('built', outPath, dur(resolve(outPath)).toFixed(1) + 's');
