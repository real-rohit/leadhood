#!/usr/bin/env node
/**
 * Video Studio white label (PRD v2.1 FR-07): customers never see the AI companies behind the
 * Studio. Fails when a provider name (Veo, Google Flow, HeyGen, Gemini, Nano Banana, ElevenLabs,
 * fal, Replicate, Runway, Higgsfield, Kling) appears in:
 *   - the customer Studio i18n files (frontend/src/i18n/app/webStudio*.ts, mobileStudio*.ts):
 *     every english / hinglish / hindi text;
 *   - visible text in the customer Studio components (frontend/src/components/social/studio/**):
 *     JSX text and quoted strings with a space (code ids such as 'veo' are fine).
 * Allowed: Super Admin pages (frontend/src/app/admin/**), i18n keys under a `.dev.` /
 * `.developer.` segment (the collapsed "developer detail"), comments, and a line that ends with
 * `// whitelabel-ok` (with the reason).
 *
 * Usage: node scripts/check-studio-whitelabel.mjs [--list]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const I18N_DIR = path.join(root, 'frontend/src/i18n/app');
const COMPONENTS_DIR = path.join(root, 'frontend/src/components/social/studio');

// Brand forms only (case-sensitive), so code ids ('veo', 'flow') and words like "flow of work" pass.
const BRANDS =
  /\b(Veo|Google Flow|Flow|HeyGen|Heygen|Gemini|Nano Banana|ElevenLabs|Eleven Labs|fal\.ai|Fal\.ai|Replicate|Runway|Higgsfield|Kling)\b|\bfal\b(?=[ .,)])/;
// Hindi spellings that slipped into translations.
const BRANDS_HI = /(वीओ|हेजेन|हेयजेन|जेमिनी|इलेवनलैब्स|रनवे|क्लिंग|गूगल फ्लो)/;

const DEV_KEY = /\.(dev|developer|devDetail)\./;
const OK_MARK = /\/\/\s*whitelabel-ok\b/;

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.(spec|test)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

const problems = [];
const rel = (p) => path.relative(root, p).replace(/\\/g, '/');

// ---- i18n
const i18nFiles = fs
  .readdirSync(I18N_DIR)
  .filter((f) => /^(webStudio|mobileStudio)[A-Za-z]*\.ts$/.test(f))
  .map((f) => path.join(I18N_DIR, f));
for (const file of i18nFiles) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || OK_MARK.test(line)) return;
    const key = /^\s*['"]([^'"]+)['"]\s*:/.exec(line)?.[1] ?? '';
    if (key && DEV_KEY.test(key)) return;
    const text = line.replace(/^\s*['"][^'"]+['"]\s*:/, '');
    const m = BRANDS.exec(text) || BRANDS_HI.exec(text);
    if (m) problems.push(`${rel(file)}:${i + 1}  "${m[0]}"  ${key}`);
  });
}

// ---- components: JSX text and quoted strings with a space
for (const file of walk(COMPONENTS_DIR)) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  let inBlock = false;
  lines.forEach((line, i) => {
    let t = line;
    if (inBlock) {
      if (!t.includes('*/')) return;
      t = t.slice(t.indexOf('*/') + 2);
      inBlock = false;
    }
    t = t.replace(/\/\*.*?\*\//g, '');
    if (t.includes('/*')) {
      inBlock = true;
      t = t.slice(0, t.indexOf('/*'));
    }
    if (OK_MARK.test(t)) return;
    t = t.replace(/(^|[^:'"`])\/\/.*$/, '$1'); // line comment (not in a URL)
    if (/^\s*\*/.test(t)) return;
    const pieces = [];
    for (const m of t.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`/g)) {
      const s = m[1] ?? m[2] ?? m[3] ?? '';
      // Text (has a space) or a capitalised word such as 'HeyGen'; lowercase code ids pass.
      if (/\s/.test(s) || /^[A-Z]/.test(s)) pieces.push(s);
    }
    // JSX text between tags.
    for (const m of t.matchAll(/>([^<>{}]+)</g)) pieces.push(m[1]);
    if (/^\s*[A-Za-z][^=<>{}();]*$/.test(t) && !/[=;{}()]/.test(t)) pieces.push(t);
    for (const s of pieces) {
      const m = BRANDS.exec(s) || BRANDS_HI.exec(s);
      if (m) {
        problems.push(`${rel(file)}:${i + 1}  "${m[0]}"  ${s.trim().slice(0, 80)}`);
        break;
      }
    }
  });
}

if (problems.length) {
  console.error(
    `Studio white label: ${problems.length} customer-visible provider name(s). Use the quality tiers ` +
      '(Smart Mix / Low price / Good quality / Best quality) or move the text under a .dev. key.',
  );
  for (const p of process.argv.includes('--list') ? problems : problems.slice(0, 40)) console.error('  ' + p);
  if (!process.argv.includes('--list') && problems.length > 40) console.error(`  … ${problems.length - 40} more (--list)`);
  process.exit(1);
}
console.log('Studio white label: no provider names in customer Studio text.');
