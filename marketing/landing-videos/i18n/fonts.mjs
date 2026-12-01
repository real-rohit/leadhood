// Picks the font files the translated videos need and copies them to assets/fonts/i18n/.
//
// The scenes use two families: "Fraunces" (captions) and "Inter Var" (UI). Both ship as latin
// only. For every language this adds more @font-face rules under the SAME family names, each with
// its unicode-range, so the browser takes Arabic, Devanagari, Chinese, Cyrillic or Vietnamese
// letters from a matching Noto / Inter / Fraunces file and the scene CSS stays as it is.
// Only files whose unicode-range holds a character of that language's text are kept.
//
//   node i18n/fonts.mjs        (from marketing/landing-videos; needs npm, writes i18n/fonts.json)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const project = path.resolve(here, '..');
const outDir = path.join(project, 'assets/fonts/i18n');

// family in the scenes → fontsource package per language
const SERIF = 'Fraunces';
const SANS = 'Inter Var';
const LATIN = { [SERIF]: 'fraunces', [SANS]: 'inter' };
const PLAN = {
  hi: { [SERIF]: 'noto-serif-devanagari', [SANS]: 'noto-sans-devanagari' },
  ar: { [SERIF]: 'noto-naskh-arabic', [SANS]: 'noto-sans-arabic' },
  zh: { [SERIF]: 'noto-serif-sc', [SANS]: 'noto-sans-sc' },
  ru: { [SERIF]: 'noto-serif', [SANS]: 'inter' },
  vi: LATIN,
  tr: LATIN,
  es: LATIN,
  pt: LATIN,
  fr: LATIN,
  id: LATIN,
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-fonts-'));
const pkgs = new Set(Object.values(PLAN).flatMap((p) => Object.values(p)));
const faces = {}; // pkg → [{ file, ranges }]
for (const pkg of pkgs) {
  const name = `@fontsource-variable/${pkg}`;
  const tgz = execFileSync('npm', ['pack', '-q', name], { cwd: tmp, encoding: 'utf8' }).trim().split('\n').pop();
  const dir = path.join(tmp, pkg);
  fs.mkdirSync(dir);
  execFileSync('tar', ['xzf', path.join(tmp, tgz), '-C', dir]);
  const css = fs.readFileSync(path.join(dir, 'package/wght.css'), 'utf8');
  faces[pkg] = [...css.matchAll(/@font-face\s*{([^}]*)}/g)]
    .map((m) => m[1])
    .filter((b) => /font-style:\s*normal/.test(b))
    .map((b) => ({
      file: path.join(dir, 'package', b.match(/url\(\.\/(files\/[^)]+\.woff2)\)/)[1]),
      ranges: b
        .match(/unicode-range:\s*([^;]+);/)[1]
        .split(',')
        .map((r) => r.trim().replace(/^U\+/i, ''))
        .map((r) => {
          const [a, b2] = r.split('-');
          const lo = parseInt(a.replace(/\?/g, '0'), 16);
          const hi = parseInt((b2 ?? a).replace(/\?/g, 'f'), 16);
          return [lo, hi];
        }),
    }));
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const result = {};
for (const [lang, plan] of Object.entries(PLAN)) {
  if (!fs.existsSync(path.join(here, `${lang}.json`))) {
    console.warn(`skip ${lang}: no i18n/${lang}.json yet`);
    continue;
  }
  const t = JSON.parse(fs.readFileSync(path.join(here, `${lang}.json`), 'utf8'));
  const text = [...Object.values(t.captions), ...Object.values(t.ui), ...t.weekdays].join('');
  // Letters the existing latin files do not cover (basic latin + Latin-1).
  const need = [...new Set([...text].map((c) => c.codePointAt(0)))].filter((c) => c > 0xff);
  result[lang] = [];
  for (const [family, pkg] of Object.entries(plan)) {
    for (const f of faces[pkg]) {
      if (!need.some((c) => f.ranges.some(([lo, hi]) => c >= lo && c <= hi))) continue;
      const base = path.basename(f.file);
      fs.copyFileSync(f.file, path.join(outDir, base));
      result[lang].push({
        family,
        src: `assets/fonts/i18n/${base}`,
        range: f.ranges.map(([lo, hi]) => (lo === hi ? `U+${lo.toString(16)}` : `U+${lo.toString(16)}-${hi.toString(16)}`)).join(','),
      });
    }
  }
}
fs.writeFileSync(path.join(here, 'fonts.json'), JSON.stringify(result, null, 1) + '\n');
fs.rmSync(tmp, { recursive: true, force: true });
const kb = fs.readdirSync(outDir).reduce((s, f) => s + fs.statSync(path.join(outDir, f)).size, 0) / 1024;
console.log(Object.fromEntries(Object.entries(result).map(([l, a]) => [l, a.length])), `${Math.round(kb)} KB`);
