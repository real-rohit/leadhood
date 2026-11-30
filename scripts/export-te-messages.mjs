#!/usr/bin/env node
// Writes the web screen text (English / Hinglish / Hindi) to the mobile app,
// so web, app and WhatsApp use the same words. Re-run after editing any of
// frontend/src/i18n/task-engine/messages.ts or frontend/src/i18n/app/*.ts:
//   node scripts/export-te-messages.mjs
//
// The other app languages (Russian, Chinese, …) live in
// frontend/public/i18n/<language>.json as { "<English text>": "<translation>" }.
// This script copies them to the app (mobile/assets/i18n/locales/) and the
// backend (backend/src/shared/i18n/locales/, only the words the server sends),
// drops a translation whose {placeholders} differ from the English, and lists
// English texts with no translation yet in scripts/i18n/missing.json
// (translate those and add them to the language files, then re-run).
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serverErrorEnglish, siteEnglish } from './i18n/site-text.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The `m({ … })` object literal of a message file. */
function readMessages(src) {
  const text = readFileSync(src, 'utf8');
  const start = text.indexOf('m({');
  const end = text.lastIndexOf('});');
  if (start < 0 || end < start) throw new Error(`Could not find m({ … }) in ${src}`);
  // The body is a plain object literal of string keys and string values.
  const messages = new Function(`return (${text.slice(start + 2, end + 1)});`)();
  for (const [key, entry] of Object.entries(messages)) {
    for (const lang of ['english', 'hinglish', 'hindi']) {
      if (typeof entry?.[lang] !== 'string') throw new Error(`${src}: ${key} has no ${lang} text`);
    }
  }
  return messages;
}

function write(out, messages) {
  if (process.argv.includes('--check')) return;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(messages)}\n`);
  console.log(`Wrote ${Object.keys(messages).length} messages to ${out}`);
}

// Task Engine words (kept as their own file; the app merges both).
const te = readMessages(resolve(root, 'frontend/src/i18n/task-engine/messages.ts'));
write(resolve(root, 'mobile/assets/task_engine/messages.json'), te);

// App-wide words: one file per area, every key prefixed with the file name
// (`app.ts` → `app.…`), so areas never clash with each other or the Task Engine.
const appDir = resolve(root, 'frontend/src/i18n/app');
const app = {};
for (const file of readdirSync(appDir).sort()) {
  if (!file.endsWith('.ts') || file === 'index.ts' || file === 'm.ts') continue;
  const prefix = `${basename(file, '.ts')}.`;
  for (const [key, entry] of Object.entries(readMessages(resolve(appDir, file)))) {
    if (!key.startsWith(prefix)) throw new Error(`${file}: key ${key} must start with ${prefix}`);
    if (key in te || key in app) throw new Error(`${file}: key ${key} is used twice`);
    app[key] = entry;
  }
}
write(resolve(root, 'mobile/assets/i18n/app.json'), app);

// ---- other languages (locale files) ------------------------------------------

const LOCALE_LANGUAGES = [
  'russian',
  'chinese',
  'vietnamese',
  'arabic',
  'turkish',
  'spanish',
  'portuguese',
  'french',
  'indonesian',
];

/** The object literal between `open` and the last `close` in `text`. */
function literal(text, open, close, src) {
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end < start) throw new Error(`Could not find the messages in ${src}`);
  return new Function(`return (${text.slice(start + open.length - 1, end + 1)});`)();
}

/** English texts the backend sends (Task Engine + group bot messages). */
function backendEnglish() {
  const out = new Set();
  const gbSrc = resolve(root, 'backend/src/modules/block-bot/i18n/group-bot.messages.ts');
  const gb = readFileSync(gbSrc, 'utf8');
  for (const e of Object.values(literal(gb, '= {', '} as const', gbSrc))) out.add(e.english);
  const teSrc = resolve(root, 'backend/src/modules/task-engine/i18n/messages.ts');
  const teText = readFileSync(teSrc, 'utf8').replace('...GROUP_BOT_MESSAGES,', '');
  for (const e of Object.values(literal(teText, 'm({', '});', teSrc))) out.add(e.english);
  const v3Src = resolve(root, 'backend/src/modules/ai/brain-v3/i18n/safe-lines.messages.ts');
  const v3 = readFileSync(v3Src, 'utf8');
  for (const e of Object.values(literal(v3, '= {', '} as const', v3Src))) out.add(e.english);
  return out;
}

const placeholders = (s) => JSON.stringify((String(s).match(/\{\w+\}/g) || []).sort());

const CHECK = process.argv.includes('--check');
const screenEnglish = new Set([...Object.values(te), ...Object.values(app)].map((e) => e.english));
const serverEnglish = backendEnglish();
// Public website text and the server's error messages (scripts/i18n/site-text.mjs).
const siteText = siteEnglish(root);
const errorText = serverErrorEnglish(root);

// What each language must cover. Hindi and Hinglish screen words live in the
// {english, hinglish, hindi} entries; their files hold only the website (Hindi)
// and the server's error messages.
const NEEDS = {
  hindi: new Set([...siteText, ...errorText]),
  hinglish: new Set(errorText),
};
for (const lang of LOCALE_LANGUAGES) NEEDS[lang] = new Set([...screenEnglish, ...serverEnglish, ...siteText, ...errorText]);

const missing = {};
let totalGaps = 0;
for (const [lang, needs] of Object.entries(NEEDS)) {
  const src = resolve(root, `frontend/public/i18n/${lang}.json`);
  let texts = {};
  try {
    texts = JSON.parse(readFileSync(src, 'utf8'));
  } catch {
    console.log(`No ${src} yet; ${lang} shows English.`);
  }
  const clean = {};
  let dropped = 0;
  for (const [english, text] of Object.entries(texts)) {
    if (typeof text !== 'string' || !text.trim()) continue;
    if (placeholders(english) !== placeholders(text)) {
      dropped++;
      continue;
    }
    clean[english] = text;
  }
  // Only texts still in use; sorted so diffs stay small.
  const used = (set) =>
    Object.fromEntries(Object.keys(clean).filter((k) => set.has(k)).sort().map((k) => [k, clean[k]]));
  const web = used(needs);
  const gaps = [...needs].filter((e) => !clean[e]);
  totalGaps += gaps.length;
  if (gaps.length) missing[lang] = gaps;
  console.log(`${lang}: ${Object.keys(web).length} texts, ${gaps.length} missing, ${dropped} dropped (placeholders differ)`);
  if (CHECK) continue;
  if (Object.keys(texts).length) writeFileSync(src, `${JSON.stringify(web, null, 0)}\n`);
  // The public website's words alone (small, loads fast for visitors).
  write(resolve(root, `frontend/public/i18n/site/${lang}.json`), used(siteText));
  // The app shows its own screens and the server's errors; the backend only sends its messages.
  const isEntryLanguage = lang === 'hindi' || lang === 'hinglish';
  write(resolve(root, `mobile/assets/i18n/locales/${lang}.json`), used(isEntryLanguage ? errorText : new Set([...screenEnglish, ...errorText])));
  if (!isEntryLanguage) write(resolve(root, `backend/src/shared/i18n/locales/${lang}.json`), used(serverEnglish));
}
if (CHECK) {
  if (totalGaps) {
    console.error(
      `\n${totalGaps} texts have no translation. Every text must be in every language: run ` +
        '`node scripts/export-te-messages.mjs`, translate scripts/i18n/missing.json into each language file in ' +
        'frontend/public/i18n/, and run it again (see CLAUDE.md, "Every language, every word").',
    );
    mkdirSync(resolve(root, 'scripts/i18n'), { recursive: true });
    writeFileSync(resolve(root, 'scripts/i18n/missing.json'), `${JSON.stringify(missing, null, 1)}\n`);
    process.exit(1);
  }
} else {
  mkdirSync(resolve(root, 'scripts/i18n'), { recursive: true });
  writeFileSync(resolve(root, 'scripts/i18n/missing.json'), `${JSON.stringify(missing, null, 1)}\n`);
}
