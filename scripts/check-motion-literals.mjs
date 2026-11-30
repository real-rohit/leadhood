#!/usr/bin/env node
// Fails when AI Agent motion is not driven by the motion tokens (cosmetic plan C1.4, spec §4.4).
//
// Scope: frontend/src/components/assistant/** (agent page, AI pane, cards, the inbox composer
// files in composer/, call assist, toasts), the inbox page and app/dashboard/layout.tsx.
//
// Stylesheets must not hold:
//   - a literal duration (120ms, 0.3s): use var(--motion-*) from design/tokens.json, or a
//     calc() of one. The variables are 0ms under OS reduced motion and the member's Animations
//     switch, which is the whole reduced-motion contract.
//   - a literal cubic-bezier(): use var(--motion-curve-*).
//   - an animated filter (filter / backdrop-filter inside @keyframes or in a transition).
//   - an animation fill mode of `forwards` or `both`: the resting style must be the visible one
//     (`backwards` only), so a 0ms animation leaves nothing running and nothing hidden.
//   - their own prefers-reduced-motion block: the tokens already handle it.
// TS / TSX must not hold a literal duration in a transition / animation style string or in a
// Mantine duration prop (use useMotionMs() from components/assistant/motion.ts).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCOPE = [
  'frontend/src/components/assistant',
  'frontend/src/components/desktop',
  'frontend/src/app/dashboard/inbox/page.tsx',
  'frontend/src/app/dashboard/layout.tsx',
];

const DURATION = /(?<![\w.#-])(?:\d+\.?\d*|\.\d+)m?s\b/g;
const isZero = (m) => /^0*\.?0*m?s$/.test(m);

function* walk(path) {
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path)) yield* walk(join(path, name));
  } else if (/\.(css|tsx?)$/.test(path)) yield path;
}

const hits = [];
const hit = (rel, i, why, line) => hits.push(`${rel}:${i + 1}: ${why}: ${line.trim().slice(0, 140)}`);

function checkCss(rel, text) {
  const lines = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).split('\n');
  let depth = 0;
  let keyframesDepth = -1;
  let inAnimation = false;
  lines.forEach((line, i) => {
    if (/@keyframes\b/.test(line)) keyframesDepth = depth;
    if (/prefers-reduced-motion/.test(line)) hit(rel, i, 'own reduced-motion block (the --motion-* tokens already do this)', line);
    for (const m of line.match(DURATION) ?? []) {
      if (!isZero(m)) hit(rel, i, `literal duration ${m} (use var(--motion-*))`, line);
    }
    if (/cubic-bezier\(/.test(line)) hit(rel, i, 'literal cubic-bezier (use var(--motion-curve-*))', line);
    if (keyframesDepth >= 0 && /(^|[\s;{])(backdrop-)?filter\s*:/.test(line)) hit(rel, i, 'animated filter', line);
    if (/transition[a-z-]*\s*:[^;]*\bfilter\b/.test(line)) hit(rel, i, 'animated filter', line);
    // An `animation:` value may run over several lines, up to its `;`.
    if (/(^|[\s;{])animation(-fill-mode)?\s*:/.test(line)) inAnimation = true;
    if (inAnimation) {
      if (/\b(forwards|both)\b/.test(line)) hit(rel, i, 'fill mode must be `backwards` (resting style visible)', line);
      if (line.includes(';')) inAnimation = false;
    }
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth <= keyframesDepth) keyframesDepth = -1;
      }
    }
  });
}

const STYLE_KEY = /\b(transition|animation)[A-Za-z]*\b\s*[:=]/;
const DURATION_PROP = /\b(transitionDuration|exitDuration|enterDelay|exitDelay|duration)\s*[:=]\s*\{?\s*\d/;

function checkTs(rel, text) {
  text.split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    if (STYLE_KEY.test(code)) {
      for (const m of code.match(DURATION) ?? []) {
        if (!isZero(m)) hit(rel, i, `literal duration ${m} in a style (use var(--motion-*))`, line);
      }
      if (/cubic-bezier\(/.test(code)) hit(rel, i, 'literal cubic-bezier (use var(--motion-curve-*))', line);
      if (/transition[A-Za-z]*\s*[:=][^,;]*\bfilter\b/.test(code)) hit(rel, i, 'animated filter', line);
    }
    if (/<|transitionProps|Props\b/.test(code) && DURATION_PROP.test(code)) {
      hit(rel, i, 'literal duration prop (use useMotionMs())', line);
    }
  });
}

let files = 0;
for (const entry of SCOPE) {
  for (const file of walk(join(ROOT, entry))) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const text = readFileSync(file, 'utf8');
    files++;
    if (file.endsWith('.css')) checkCss(rel, text);
    else checkTs(rel, text);
  }
}

if (hits.length) {
  console.error(`Motion literals in the AI Agent surfaces — use the motion tokens (design/tokens.json):\n  ${hits.join('\n  ')}`);
  process.exit(1);
}
console.log(`motion: ${files} files, durations and curves from tokens only`);
