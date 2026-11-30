#!/usr/bin/env node
// Writes the VentaIQ Capture side panel text (English / Hinglish / Hindi) from
// frontend/src/i18n/app/extPanel.ts to extensions/ventaiq-capture/i18n/panel.json.
// Re-run after editing extPanel.ts:
//   node scripts/export-ext-messages.mjs
// A key the panel file has but extPanel.ts lacks (added to the extension first) is kept as it is
// and listed, so nothing the panel shows goes missing; add it to extPanel.ts and run again.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'frontend/src/i18n/app/extPanel.ts');
const out = resolve(root, 'extensions/ventaiq-capture/i18n/panel.json');
const LANGS = ['english', 'hinglish', 'hindi'];

/** The `m({ … })` object literal of a message file (same reader as export-te-messages.mjs). */
function readMessages(file) {
  const text = readFileSync(file, 'utf8');
  const start = text.indexOf('m({');
  const end = text.lastIndexOf('});');
  if (start < 0 || end < start) throw new Error(`Could not find m({ … }) in ${file}`);
  const messages = new Function(`return (${text.slice(start + 2, end + 1)});`)();
  for (const [key, entry] of Object.entries(messages)) {
    if (!key.startsWith('extPanel.')) throw new Error(`${file}: key ${key} must start with extPanel.`);
    for (const lang of LANGS) {
      if (typeof entry?.[lang] !== 'string') throw new Error(`${file}: ${key} has no ${lang} text`);
    }
  }
  return messages;
}

const messages = readMessages(src);
const previous = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')).messages ?? {} : {};
const kept = [];
for (const [key, entry] of Object.entries(previous)) {
  if (key in messages) continue;
  messages[key] = entry;
  kept.push(key);
}

const file = {
  about:
    'VentaIQ Capture side panel text. Generated from frontend/src/i18n/app/extPanel.ts by scripts/export-ext-messages.mjs; do not edit by hand (the panel falls back to English for a missing language).',
  languages: LANGS,
  messages,
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`);
console.log(`Wrote ${Object.keys(messages).length} messages to ${out}`);
if (kept.length) {
  console.warn(`${kept.length} key(s) are only in panel.json (kept as they are); add them to extPanel.ts:`);
  for (const k of kept) console.warn(`  - ${k}`);
}
