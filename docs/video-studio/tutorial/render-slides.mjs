// Renders one 1920x1080 PNG per caption sentence of each tutorial scene.
// Usage: node render-slides.mjs <script.json> <screensDir> <outDir>
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const [scriptPath, screensDir, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

const font = (w) =>
  readFileSync(join(here, `node_modules/@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-${w}-normal.woff2`)).toString('base64');
const latin = (w) =>
  readFileSync(join(here, `node_modules/@fontsource/noto-sans/files/noto-sans-latin-${w}-normal.woff2`)).toString('base64');

const scenes = JSON.parse(readFileSync(scriptPath, 'utf8'));

/** Hindi sentences: split on danda / ? / ! / period+space, then long ones at commas. */
export function sentences(text) {
  const parts = text.split(/(?<=[।?!])\s+|(?<=\.)\s+(?=\S)/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {
    if (p.length <= 95) { out.push(p); continue; }
    let cur = '';
    for (const chunk of p.split(/(?<=[,:;])\s+/)) {
      if ((cur + ' ' + chunk).trim().length > 95 && cur) { out.push(cur.trim()); cur = chunk; }
      else cur = (cur + ' ' + chunk).trim();
    }
    if (cur) out.push(cur);
  }
  return out;
}

const css = `
@font-face{font-family:Deva;src:url(data:font/woff2;base64,${font(400)})format('woff2');font-weight:400}
@font-face{font-family:Deva;src:url(data:font/woff2;base64,${font(600)})format('woff2');font-weight:600}
@font-face{font-family:Deva;src:url(data:font/woff2;base64,${font(700)})format('woff2');font-weight:700}
@font-face{font-family:Lat;src:url(data:font/woff2;base64,${latin(400)})format('woff2');font-weight:400}
@font-face{font-family:Lat;src:url(data:font/woff2;base64,${latin(600)})format('woff2');font-weight:600}
@font-face{font-family:Lat;src:url(data:font/woff2;base64,${latin(700)})format('woff2');font-weight:700}
*{box-sizing:border-box;margin:0}
body{width:1920px;height:1080px;overflow:hidden;font-family:Lat,Deva,sans-serif;
 background:radial-gradient(1200px 700px at 85% 10%,#22305e 0%,#141c3a 55%,#0d1329 100%);color:#f4f1ea}
.wrap{position:absolute;inset:0;display:flex;gap:56px;padding:84px 88px 200px}
.text{flex:0 0 640px;display:flex;flex-direction:column;justify-content:center}
.text.full{flex:1;align-items:flex-start}
.kicker{font-size:24px;color:#e5b85c;font-weight:700;margin-bottom:22px}
h1{font-size:60px;line-height:1.25;font-weight:700;margin-bottom:18px}
.text.full h1{font-size:76px}
h2{font-size:30px;line-height:1.45;font-weight:400;color:#c9cbe0;margin-bottom:34px}
ul{list-style:none;padding:0;display:flex;flex-direction:column;gap:16px}
li{font-size:28px;line-height:1.45;display:flex;gap:16px;align-items:flex-start}
li:before{content:'';flex:0 0 12px;height:12px;margin-top:15px;border-radius:50%;background:#e5b85c}
.text.full ul{display:grid;grid-template-columns:1fr 1fr;gap:20px 56px;max-width:1700px}
.shot{flex:1;display:flex;align-items:center;justify-content:center}
.frame{border-radius:22px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.08);background:#fff}
.frame img{display:block;max-width:1070px;max-height:700px}
.cap{position:absolute;left:88px;right:88px;bottom:56px;min-height:104px;display:flex;align-items:center;justify-content:center;
 padding:18px 36px;border-radius:20px;background:rgba(8,11,26,.78);border:1px solid rgba(229,184,92,.35);
 font-size:36px;line-height:1.4;font-weight:600;text-align:center}
.brand{position:absolute;top:34px;right:88px;font-size:22px;font-weight:700;color:#e5b85c;letter-spacing:.06em}
.step{position:absolute;top:34px;left:88px;font-size:20px;color:#9aa0c3}
`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const manifest = [];
for (let i = 0; i < scenes.length; i++) {
  const s = scenes[i];
  const img = s.image ? `data:image/png;base64,${readFileSync(join(screensDir, s.image)).toString('base64')}` : null;
  const caps = sentences(s.voice);
  const files = [];
  for (let j = 0; j < caps.length; j++) {
    const html = `<!doctype html><html lang="hi"><head><meta charset="utf-8"><style>${css}</style></head><body>
<div class="step">${i + 1} / ${scenes.length}</div><div class="brand">VentaIQ Video Studio</div>
<div class="wrap"><div class="text ${img ? '' : 'full'}"><div class="kicker">${img ? 'फ़ीचर' : 'समझिए'}</div>
<h1>${s.title}</h1><h2>${s.subtitle}</h2><ul>${s.bullets.map((b) => `<li><span>${b}</span></li>`).join('')}</ul></div>
${img ? `<div class="shot"><div class="frame"><img src="${img}"></div></div>` : ''}</div>
<div class="cap">${caps[j]}</div></body></html>`;
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const file = join(outDir, `${s.id}-${String(j).padStart(2, '0')}.png`);
    await page.screenshot({ path: file });
    files.push({ file, text: caps[j] });
  }
  manifest.push({ id: s.id, files });
}
await browser.close();
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`rendered ${manifest.reduce((a, m) => a + m.files.length, 0)} slides`);
