#!/usr/bin/env node
/**
 * Guard (fix package F1, owner rule 2026-11-24): shared code every business runs never names one
 * business's trade words, org ids or org names. Such words belong in that business's data (its
 * categories, catalog knowledge, lead fields, settings) or in its seed under scripts/ai-eval/seed/<business>/.
 *
 * Scans the code of the modules the chat brain v3 program added or changed. Comments are not checked
 * (examples in comments are fine); code and string literals are.
 *
 * Allowed:
 *  - paths in ALLOWED_PATHS (specs, fixtures, seeds, docs, presets a business picks, one-business eval sets);
 *  - a line with `business-words: ok (<why>)` on it or on the line above;
 *  - lines between `business-words: ok-start (<why>)` and `business-words: ok-end`.
 *
 *   node scripts/check-no-business-words.mjs          # exit 1 on a hit
 *   node scripts/check-no-business-words.mjs --list   # also print the allowed hits
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');

/** Modules of the program (backend) plus shared web files that carry prompt text. */
const SCAN = [
  'backend/src/modules/ai/brain-v3',
  'backend/src/modules/policy',
  'backend/src/modules/learning',
  'backend/src/modules/memory',
  'backend/src/modules/episodes',
  'backend/src/modules/followups/context-v3',
  'backend/src/modules/escalations',
  'backend/src/modules/ai-eval',
  'backend/src/modules/products/discovery-v2',
  'backend/src/modules/products/catalog-knowledge',
  'backend/src/modules/products/truth-card',
  'backend/src/modules/products/business-vocabulary',
  'backend/src/modules/sales',
  'backend/src/modules/ledger',
  'backend/src/modules/meta-engine',
  'backend/src/modules/meta-ads/creative-learning',
  'backend/src/modules/data-quality',
  'frontend/src/components/mcp-hints/hints.ts',
];

/** Trade words of one business (stone), its org id and its names. Extend when another trade shows up. */
const WORDS = [
  'marbles?',
  'granites?',
  'stones?',
  'slabs?',
  'tiles?',
  'sq\\.?\\s?ft',
  'sqft',
  'kota',
  'makrana',
  'quarry',
  'kadappa',
  'vitrified',
  'onyx',
  'statuario',
  'quartzite',
  'travertine',
  'pathar',
  'patthar',
  'stone\\s?expert',
  'easystone',
  'e062021f-560c-4bf0-84c8-b45d1fb07cba',
];
const WORD_RE = new RegExp(`(?<![\\p{L}\\p{N}_])(${WORDS.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

/** Paths (relative, forward slashes) where one business's words are expected. */
const ALLOWED_PATHS = [
  /\.spec\.ts$/, // tests: Stone eXpert parity and other-business fixtures
  /\/testing\//, // test helpers that read a business's seed
  /\/fixtures?\//,
  /\/seed\//,
  /\.md$/,
  /\.json$/, // golden sets and seed data
  /\/cli\//, // one-off commands run by a person for one org (reports name the org they ran on)
  /products\/truth-card\/truth-card-presets\.ts$/, // attribute presets a business picks (one per trade)
  /ai-eval\/sim\/personas\.ts$/, // simulated customers made from one business's chats (eval fixture)
  /ai-eval\/discovery\//, // product-search eval built on one business's labelled test set
];

const EXT = /\.(ts|tsx|mjs|js)$/;

function files(p) {
  const abs = join(ROOT, p);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [abs];
  const out = [];
  for (const name of readdirSync(abs)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = join(abs, name);
    if (statSync(full).isDirectory()) out.push(...files(relative(ROOT, full)));
    else if (EXT.test(name)) out.push(full);
  }
  return out;
}

/** The code part of a line: no // comment, no block-comment text. `state.inBlock` carries over lines. */
function codeOf(line, state) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < line.length) {
    if (state.inBlock) {
      const end = line.indexOf('*/', i);
      if (end < 0) return out;
      state.inBlock = false;
      i = end + 2;
      continue;
    }
    const c = line[i];
    if (quote) {
      out += c;
      if (c === '\\') {
        out += line[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === '/' && line[i + 1] === '/') return out;
    if (c === '/' && line[i + 1] === '*') {
      state.inBlock = true;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const list = process.argv.includes('--list');
const hits = [];
const allowed = [];
for (const p of SCAN) {
  for (const f of files(p)) {
    const rel = relative(ROOT, f).split(sep).join('/');
    const pathOk = ALLOWED_PATHS.some((re) => re.test(rel));
    const lines = readFileSync(f, 'utf8').split('\n');
    const state = { inBlock: false };
    let okBlock = false;
    lines.forEach((line, n) => {
      if (/business-words:\s*ok-start/.test(line)) okBlock = true;
      if (/business-words:\s*ok-end/.test(line)) okBlock = false;
      const code = codeOf(line, state);
      const m = WORD_RE.exec(code);
      if (!m) return;
      const marked =
        okBlock ||
        /business-words:\s*ok\b/.test(line) ||
        /business-words:\s*ok\b/.test(lines[n - 1] || '');
      const hit = `${rel}:${n + 1}: "${m[1]}"  ${line.trim().slice(0, 140)}`;
      if (pathOk || marked) allowed.push(hit);
      else hits.push(hit);
    });
  }
}

if (list && allowed.length) {
  console.log(`Allowed (${allowed.length}):`);
  for (const h of allowed) console.log(`  ${h}`);
}
if (hits.length) {
  console.error(
    `check-no-business-words: ${hits.length} business-specific word(s) in shared code. Read them from the business's own data (categories, catalog knowledge, lead fields, settings) or move them to its seed; for a true exception add "business-words: ok (<why>)".`,
  );
  for (const h of hits) console.error(`  ${h}`);
  process.exit(1);
}
console.log(`check-no-business-words: OK (${allowed.length} allowed in fixtures, seeds, presets or marked lines)`);
