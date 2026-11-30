#!/usr/bin/env node
// Fails when a stylesheet under frontend/src holds a color literal (hex, rgb/rgba, hsl).
// Colors belong in design/tokens.json; stylesheets use var(--color-*) from tokens.generated.css.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'frontend/src');
const ALLOW = new Set(['frontend/src/theme/tokens.generated.css']);
const LITERAL = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b|\b(?:rgba?|hsla?)\(/;

function* cssFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* cssFiles(p);
    else if (name.endsWith('.css')) yield p;
  }
}

const hits = [];
for (const file of cssFiles(SRC)) {
  const rel = relative(ROOT, file).split(sep).join('/');
  if (ALLOW.has(rel)) continue;
  // A block between `/* color-literals: allow — <reason> */` and `/* color-literals: end */` holds
  // colors that are data, not VentaIQ UI (e.g. the theme presets an org picks for its public site).
  let allowed = false;
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (/color-literals: allow\b/.test(line)) {
        if (!/color-literals: allow\s+—\s*\S/.test(line)) hits.push(`${rel}:${i + 1}: allow block needs a reason`);
        allowed = true;
        return;
      }
      if (/color-literals: end\b/.test(line)) {
        allowed = false;
        return;
      }
      if (allowed) return;
      // ignore comments and url(...) data
      const code = line.replace(/\/\*.*?\*\//g, '').replace(/url\([^)]*\)/g, '');
      if (LITERAL.test(code)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  if (allowed) hits.push(`${rel}: color-literals allow block is never closed`);
}
if (hits.length) {
  console.error(`Color literals in stylesheets — use var(--color-*) from design/tokens.json:\n  ${hits.join('\n  ')}`);
  process.exit(1);
}
console.log('stylesheets: no color literals');
