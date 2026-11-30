#!/usr/bin/env node
// Fails when Flutter code under mobile/lib hardcodes a color instead of using
// AppTokens (generated from design/tokens.json) or Theme.of(context).
//
//   node scripts/check-mobile-colors.mjs
//
// Flagged: Color(0x…), Color.fromARGB / fromRGBO, Colors.<anything> except
// Colors.transparent, PdfColors.<anything>. Exempt: the generated tokens.g.dart.
// Line comments are ignored.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIB = join(ROOT, 'mobile/lib');
const EXEMPT = new Set(['mobile/lib/core/theme/tokens.g.dart']);

const RULES = [
  [/\bColor\(\s*0x/, 'Color(0x…) literal'],
  [/\bColor\.from(ARGB|RGBO)\(/, 'Color.fromARGB / fromRGBO'],
  [/(?<![A-Za-z0-9_])Colors\.(?!transparent\b)[a-zA-Z]/, 'Colors.<color>'],
  [/\bPdfColors\./, 'PdfColors.<color>'],
];

function* dartFiles(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* dartFiles(path);
    else if (name.endsWith('.dart')) yield path;
  }
}

const problems = [];
for (const file of dartFiles(LIB)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.has(rel)) continue;
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      for (const [rx, what] of RULES) {
        if (rx.test(code)) problems.push(`${rel}:${i + 1}  ${what}  ${line.trim()}`);
      }
    });
}

if (problems.length) {
  console.error(
    `mobile colors: ${problems.length} hardcoded color(s). Use AppTokens.* ` +
      '(design/tokens.json → npm run tokens:gen) or Theme.of(context).\n',
  );
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('mobile colors: no hardcoded colors outside tokens.g.dart');
