// Renders the AI Agent film by stepping window.renderAt(t) in headless Chromium.
// (Same renderer as marketing/launch-video; serves marketing/ so the launch film's fonts and
// brand mark are shared, not copied.)
//
//   node render/render.mjs stills 0.5,12,40 out/dir [--scale 0.5]
//   node render/render.mjs video out.mkv [--fps 30] [--scale 1] [--from 0] [--to <end>]
//   node render/render.mjs cues audio/cues.json
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '../..'); // marketing/
const require = createRequire(path.resolve(ROOT, '../frontend/package.json'));
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const mode = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ttf': 'font/ttf', '.jpg': 'image/jpeg' };
const server = createServer(async (req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(ROOT)) return res.writeHead(403).end();
  try {
    const body = await readFile(p);
    res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/agent-video/composition/index.html`;

const scale = parseFloat(opt('scale', '1'));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--disable-gpu-vsync', '--force-color-profile=srgb'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
page.on('pageerror', (e) => console.error('pageerror:', e.message));
page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
await page.goto(url);
await page.evaluate(() => window.__ready);

const frameAt = async (t, type = 'png') => {
  await page.evaluate((tt) => window.renderAt(tt), t);
  return page.screenshot({ type, ...(type === 'jpeg' ? { quality: 92 } : {}) });
};

if (mode === 'cues') {
  const cues = await page.evaluate(() => window.CUES);
  const dur = await page.evaluate(() => window.FILM.DUR);
  await writeFile(path.resolve(args[1]), JSON.stringify({ duration: dur, cues }, null, 1));
  console.log(`${cues.length} cues → ${args[1]}`);
} else if (mode === 'stills') {
  const times = args[1].split(',').map(Number);
  const out = path.resolve(args[2]);
  await mkdir(out, { recursive: true });
  for (const t of times) {
    const buf = await frameAt(t, args.includes('--jpg') ? 'jpeg' : 'png');
    const name = `t${t.toFixed(2).padStart(6, '0')}.${args.includes('--jpg') ? 'jpg' : 'png'}`;
    await writeFile(path.join(out, name), buf);
    console.log('  ', name);
  }
} else if (mode === 'video') {
  const fps = parseFloat(opt('fps', '30'));
  const from = parseFloat(opt('from', '0'));
  const to = parseFloat(opt('to', String(await page.evaluate(() => window.FILM.DUR))));
  const out = path.resolve(args[1]);
  const crf = opt('crf', '8');
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264', '-preset', opt('preset', 'medium'), '-crf', crf, '-pix_fmt', opt('pix', 'yuv444p'), '-r', String(fps), out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const n = Math.round((to - from) * fps);
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    const t = from + i / fps;
    const buf = await frameAt(t);
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
    if (i % 90 === 0) process.stdout.write(`\r  frame ${i}/${n}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  console.log(`\n  → ${out}`);
}
await browser.close();
server.close();
