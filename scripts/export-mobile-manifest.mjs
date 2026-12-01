#!/usr/bin/env node
// Copies the mobile app manifest (bottom tabs, side menu, landing pages) from
// the backend to the app, so the web member preview and the phone agree.
// Re-run after editing backend/src/shared/mobile/mobile-app-manifest.json:
//   node scripts/export-mobile-manifest.mjs
// mobile/test/app_manifest_test.dart fails while the copy is out of date.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'backend/src/shared/mobile/mobile-app-manifest.json');
const out = resolve(root, 'mobile/assets/app_manifest.json');

const text = readFileSync(src, 'utf8');
const manifest = JSON.parse(text);
for (const list of ['tabs', 'drawer']) {
  if (!Array.isArray(manifest[list])) throw new Error(`${src} has no ${list} list`);
  for (const item of manifest[list]) {
    if (typeof item?.id !== 'string') throw new Error(`${list} item without an id in ${src}`);
  }
}
mkdirSync(dirname(out), { recursive: true });
// Byte-for-byte copy: the app test compares the two files.
writeFileSync(out, text);
console.log(`Wrote ${manifest.tabs.length} tabs and ${manifest.drawer.length} menu items to ${out}`);
