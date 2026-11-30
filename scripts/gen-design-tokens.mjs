#!/usr/bin/env node
// Generates the web and mobile theme files from design/tokens.json.
//
//   node scripts/gen-design-tokens.mjs           write the generated files
//   node scripts/gen-design-tokens.mjs --check   exit 1 if any generated file is stale
//
// Outputs:
//   frontend/src/theme/tokens.generated.ts   Mantine palette + semantic values
//   frontend/src/theme/tokens.generated.css  :root CSS variables
//   mobile/lib/core/theme/tokens.g.dart      AppTokens for Flutter
//   mobile/android/.../values/design_tokens.xml   native launch / window colors (Android)
//   mobile/ios/.../LaunchBackground.colorset      native launch screen color (iOS)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'design/tokens.json');
const OUT = {
  ts: join(ROOT, 'frontend/src/theme/tokens.generated.ts'),
  css: join(ROOT, 'frontend/src/theme/tokens.generated.css'),
  dart: join(ROOT, 'mobile/lib/core/theme/tokens.g.dart'),
  android: join(ROOT, 'mobile/android/app/src/main/res/values/design_tokens.xml'),
  ios: join(ROOT, 'mobile/ios/Runner/Assets.xcassets/LaunchBackground.colorset/Contents.json'),
  dashboards: join(ROOT, 'backend/src/modules/custom-dashboards/dashboard-theme.generated.ts'),
};
const HEADER = 'GENERATED — edit design/tokens.json, then run `npm run tokens:gen`. Do not edit by hand.';

const tokens = JSON.parse(readFileSync(SOURCE, 'utf8'));
const motion = tokens.motion;
const { ramps, singles } = tokens.palette;

// ─── Resolving references ──────────────────────────────────────────────────

const HEX = /^#[0-9A-Fa-f]{6}$/;

function fail(msg) {
  console.error(`design tokens: ${msg}`);
  process.exit(1);
}

for (const [name, steps] of Object.entries(ramps)) {
  if (!Array.isArray(steps) || steps.length !== 10) fail(`ramp "${name}" must have 10 steps`);
  steps.forEach((v, i) => HEX.test(v) || fail(`ramp "${name}"[${i}] is not #RRGGBB: ${v}`));
}
for (const [name, v] of Object.entries(singles)) {
  if (!HEX.test(v)) fail(`palette "${name}" is not #RRGGBB: ${v}`);
}

/** "{stone.1}" | "{hairline}" | "{black}/0.6"  →  { hex, alpha, ref } */
function resolve(value, where) {
  const m = /^\{([a-zA-Z]+)(?:\.(\d))?\}(?:\/(0(?:\.\d+)?|1(?:\.0+)?))?$/.exec(value);
  if (!m) fail(`${where}: "${value}" must reference the palette, e.g. "{stone.1}" or "{black}/0.6"`);
  const [, name, step, alpha] = m;
  let hex;
  if (step !== undefined) {
    if (!ramps[name]) fail(`${where}: unknown ramp "${name}"`);
    hex = ramps[name][Number(step)];
  } else {
    hex = singles[name];
    if (!hex) fail(`${where}: unknown palette color "${name}"`);
  }
  return { hex: hex.toUpperCase(), alpha: alpha === undefined ? 1 : Number(alpha) };
}

function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function cssColor({ hex, alpha }) {
  if (alpha === 1) return hex;
  return `rgba(${rgb(hex).join(', ')}, ${alpha})`;
}

function dartColor({ hex, alpha }) {
  const a = Math.round(alpha * 255).toString(16).padStart(2, '0').toUpperCase();
  return `Color(0x${a}${hex.slice(1)})`;
}

const camel = (parts) =>
  parts.map((p, i) => (i === 0 ? p : p[0].toUpperCase() + p.slice(1))).join('');
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** Flatten the semantic tree into [path[], resolved] pairs. */
function flatten(node, path = []) {
  return Object.entries(node).flatMap(([k, v]) =>
    typeof v === 'string' ? [[[...path, k], resolve(v, `semantic.${[...path, k].join('.')}`)]] : flatten(v, [...path, k]),
  );
}
const semantic = flatten(tokens.semantic);

const { mantine } = tokens;
const rampFor = (name, where) => (ramps[name] ? name : fail(`${where}: unknown ramp "${name}"`));
const semanticColors = Object.fromEntries(
  Object.entries(mantine.semanticColors).map(([k, r]) => [k, rampFor(r, `mantine.semanticColors.${k}`)]),
);
const dataHues = Object.fromEntries(
  Object.entries(mantine.dataHues).map(([k, r]) => [k, rampFor(r, `mantine.dataHues.${k}`)]),
);
const series = mantine.series.map((r, i) => rampFor(r, `mantine.series[${i}]`));
if (!semanticColors[mantine.primaryColor]) fail('mantine.primaryColor must be one of semanticColors');

const shadows = Object.fromEntries(
  Object.entries(tokens.shadow).map(([k, layers]) => [
    k,
    layers.map((l, i) => ({ x: l.x ?? 0, y: l.y ?? 0, blur: l.blur ?? 0, spread: l.spread ?? 0, color: resolve(l.color, `shadow.${k}[${i}]`) })),
  ]),
);
const shadowCss = (layers) =>
  layers.map((l) => `${l.x}px ${l.y}px ${l.blur}px${l.spread ? ` ${l.spread}px` : ''} ${cssColor(l.color)}`).join(', ');

const fonts = tokens.font.family;
const fontStack = (f) => `var(${f.cssVar}), ${f.name.includes(' ') ? `'${f.name}'` : f.name}, ${f.fallback}`;

// ─── TypeScript (Mantine) ──────────────────────────────────────────────────

function genTs() {
  const lines = [`// ${HEADER}`, '', "import type { MantineColorsTuple } from '@mantine/core';", ''];
  lines.push('/** Base palette ramps (index 0 lightest … 9 darkest). */');
  lines.push('export const palette = {');
  for (const [name, steps] of Object.entries(ramps)) {
    lines.push(`  ${name}: [${steps.map((s) => `'${s}'`).join(', ')}] as MantineColorsTuple,`);
  }
  lines.push('} as const;', '');
  lines.push('export type PaletteRamp = keyof typeof palette;', '');

  lines.push('/** Mantine color names components use, e.g. color="primary" or color="danger". */');
  lines.push('export const semanticColorNames = [' + Object.keys(semanticColors).map((k) => `'${k}'`).join(', ') + '] as const;');
  lines.push('export type SemanticColor = (typeof semanticColorNames)[number];', '');
  lines.push('/** Chart / categorical series, as Mantine color names (series1 … seriesN). */');
  lines.push('export const seriesColorNames = [' + series.map((_, i) => `'series${i + 1}'`).join(', ') + '] as const;');
  lines.push('/** The same series as hex, for chart libraries that need a literal color. */');
  lines.push('export const seriesHex = [' + series.map((r) => `'${ramps[r][6]}'`).join(', ') + '] as const;', '');

  lines.push('/**');
  lines.push(' * Every color name registered with Mantine. `dataHues` (red, violet, …) exist only so');
  lines.push(' * stored data saved as Mantine hue names still renders; UI code uses semantic names.');
  lines.push(' */');
  lines.push('export const mantineColors: Record<string, MantineColorsTuple> = {');
  for (const [k, r] of Object.entries(semanticColors)) lines.push(`  ${k}: palette.${r},`);
  series.forEach((r, i) => lines.push(`  series${i + 1}: palette.${r},`));
  for (const [k, r] of Object.entries(dataHues)) lines.push(`  ${k}: palette.${r},`);
  lines.push('};', '');
  lines.push(`export const primaryColor = '${mantine.primaryColor}' as const;`);
  lines.push(`export const primaryShade = ${mantine.primaryShade} as const;`, '');

  // semantic values + matching CSS var references, same shape
  const tree = (fn) => {
    const root = {};
    for (const [path, val] of semantic) {
      let node = root;
      path.slice(0, -1).forEach((p) => (node = node[p] ??= {}));
      node[path.at(-1)] = fn(path, val);
    }
    return root;
  };
  const dump = (obj, indent = 1) =>
    Object.entries(obj)
      .map(([k, v]) =>
        typeof v === 'string'
          ? `${'  '.repeat(indent)}${k}: '${v}',`
          : `${'  '.repeat(indent)}${k}: {\n${dump(v, indent + 1)}\n${'  '.repeat(indent)}},`,
      )
      .join('\n');
  lines.push('/** Resolved semantic colors (hex or rgba). Prefer `cssVar` in styles. */');
  lines.push(`export const color = {\n${dump(tree((_, v) => cssColor(v)))}\n} as const;`, '');
  lines.push('/** CSS variable references for the semantic colors, e.g. cssVar.bg.card. */');
  lines.push(`export const cssVar = {\n${dump(tree((p) => `var(--color-${p.map(kebab).join('-')})`))}\n} as const;`, '');

  lines.push('export const radius = {');
  for (const [k, v] of Object.entries(tokens.radius)) lines.push(`  ${k}: '${v / 16}rem',`);
  lines.push('} as const;', '');
  lines.push('export const shadows = {');
  for (const [k, v] of Object.entries(shadows)) lines.push(`  ${k}: '${shadowCss(v)}',`);
  lines.push('} as const;', '');
  lines.push('export const fontFamily = {');
  for (const [k, f] of Object.entries(fonts)) lines.push(`  ${k}: "${fontStack(f)}",`);
  lines.push('} as const;', '');
  lines.push('export const fontWeight = {');
  for (const [k, v] of Object.entries(tokens.font.weight)) lines.push(`  ${k}: ${v},`);
  lines.push('} as const;', '');
  lines.push('/** Motion (ms + cubic-bezier). In styles prefer the CSS variables: they honour reduced motion. */');
  lines.push('export const motion = {');
  lines.push(`  duration: { ${Object.entries(motion.duration).map(([k, v]) => `${k}: ${v}`).join(', ')} },`);
  lines.push(`  curve: { ${Object.entries(motion.curve).map(([k, v]) => `${k}: 'cubic-bezier(${v.join(', ')})'`).join(', ')} },`);
  lines.push(`  stagger: { step: ${motion.stagger.step}, max: ${motion.stagger.max} },`);
  lines.push(`  stream: { wordMs: ${motion.stream.wordMs} },`);
  lines.push(`  loop: { breathe: ${motion.loop.breathe}, maxOnScreen: ${motion.loop.maxOnScreen} },`);
  lines.push('} as const;', '');
  // Desktop mode (beta): web only. Springs feed the motion library; the CSS variables carry the durations.
  const { $description: _d, ...desk } = motion.desktop;
  lines.push('/** Desktop mode (beta) motion: durations (ms), curves, springs and dock sizes. */');
  lines.push(`export const desktopMotion = ${JSON.stringify({ ...desk, curve: Object.fromEntries(Object.entries(desk.curve).map(([k, v]) => [k, v])) })} as const;`, '');
  return lines.join('\n');
}

// ─── CSS variables ─────────────────────────────────────────────────────────

function genCss() {
  const lines = [`/* ${HEADER} */`, '', ':root {'];
  for (const [path, val] of semantic) lines.push(`  --color-${path.map(kebab).join('-')}: ${cssColor(val)};`);
  series.forEach((r, i) => lines.push(`  --color-series-${i + 1}: ${ramps[r][6]};`));
  lines.push('');
  for (const [k, v] of Object.entries(shadows)) lines.push(`  --shadow-${k}: ${shadowCss(v)};`);
  for (const [k, v] of Object.entries(tokens.radius)) lines.push(`  --radius-${k}: ${v / 16}rem;`);
  lines.push('');
  for (const [k, f] of Object.entries(fonts)) lines.push(`  --font-family-${k}: ${fontStack(f)};`);
  for (const [k, v] of Object.entries(tokens.font.weight)) lines.push(`  --font-weight-${k}: ${v};`);
  lines.push('');
  for (const [k, v] of Object.entries(motion.duration)) lines.push(`  --motion-${kebab(k)}: ${v}ms;`);
  for (const [k, v] of Object.entries(motion.curve)) lines.push(`  --motion-curve-${kebab(k)}: cubic-bezier(${v.join(', ')});`);
  lines.push(`  --motion-stagger-step: ${motion.stagger.step}ms;`, `  --motion-stagger-max: ${motion.stagger.max};`);
  lines.push(`  --motion-stream-word: ${motion.stream.wordMs}ms;`, `  --motion-loop-breathe: ${motion.loop.breathe}ms;`);
  for (const [k, v] of Object.entries(motion.desktop.duration)) lines.push(`  --motion-desktop-${kebab(k)}: ${v}ms;`);
  for (const [k, v] of Object.entries(motion.desktop.curve)) lines.push(`  --motion-curve-${kebab(k)}: cubic-bezier(${v.join(', ')});`);
  // Liquid Glass sizes (desktop): blur / bezel / rim in px, saturate in %, scale unitless.
  for (const [k, v] of Object.entries(motion.desktop.glass ?? {})) {
    if (k.startsWith('$')) continue;
    lines.push(`  --desk-glass-${kebab(k)}: ${v}${k.startsWith('saturate') ? '%' : k.startsWith('scale') ? '' : 'px'};`);
  }
  lines.push('', '  color-scheme: light;', '}', '');
  // Reduced motion: the OS setting or the member's Animations = Off zero every
  // duration; Animations = Less keeps colour/opacity fades, drops movement.
  const zero = (keys) => keys.map((k) => `  --motion-${kebab(k)}: 0ms;`);
  const deskZero = Object.keys(motion.desktop.duration).map((k) => `  --motion-desktop-${kebab(k)}: 0ms;`);
  const all = [...zero(Object.keys(motion.duration)), ...deskZero, '  --motion-stagger-step: 0ms;', '  --motion-stream-word: 0ms;', '  --motion-loop-breathe: 0ms;'];
  lines.push('@media (prefers-reduced-motion: reduce) {', '  :root {', ...all.map((l) => `  ${l}`), '  }', '}', '');
  lines.push('html[data-vq-motion="off"] {', ...all, '}', '');
  const spatial = Object.keys(motion.duration).filter((k) => k.startsWith('spatial'));
  lines.push('html[data-vq-motion="less"] {', ...zero(spatial), '  --motion-stagger-step: 0ms;', '  --motion-loop-breathe: 0ms;', '}', '');
  return lines.join('\n');
}

// ─── Dart (Flutter) ────────────────────────────────────────────────────────

function genDart() {
  const L = [`// ${HEADER}`, '// ignore_for_file: constant_identifier_names', '', "import 'package:flutter/animation.dart';", "import 'package:flutter/painting.dart';", ''];
  L.push('/// VentaIQ design tokens (Ivory Crest). Same names as the web semantic tokens.');
  L.push('abstract final class AppTokens {');
  L.push('  // ─── Semantic colors ───');
  for (const [path, val] of semantic) L.push(`  static const Color ${camel(path)} = ${dartColor(val)};`);
  L.push('');
  L.push('  // ─── Palette ───');
  for (const [name, steps] of Object.entries(ramps)) {
    steps.forEach((hex, i) => L.push(`  static const Color ${name}${i} = ${dartColor({ hex, alpha: 1 })};`));
  }
  // A semantic token can carry the name of a single colour (desk.dusk and deskDusk): Dart allows
  // one declaration, so the palette copy is left out when both are the same colour.
  const semanticDart = new Map(semantic.map(([path, val]) => [camel(path), dartColor(val)]));
  for (const [name, hex] of Object.entries(singles)) {
    const color = dartColor({ hex, alpha: 1 });
    if (semanticDart.has(name)) {
      if (semanticDart.get(name) !== color) {
        throw new Error(`design token "${name}" is both a semantic colour and a single colour with different values`);
      }
      continue;
    }
    L.push(`  static const Color ${name} = ${color};`);
  }
  L.push('');
  L.push('  /// Chart / categorical series.');
  L.push(`  static const List<Color> series = [${series.map((r) => dartColor({ hex: ramps[r][6], alpha: 1 })).join(', ')}];`);
  L.push('');
  L.push('  // ─── Radius (logical pixels) ───');
  for (const [k, v] of Object.entries(tokens.radius)) L.push(`  static const double radius${k[0].toUpperCase()}${k.slice(1)} = ${Number(v).toFixed(1)};`);
  L.push('');
  L.push('  // ─── Shadows ───');
  for (const [k, layers] of Object.entries(shadows)) {
    const items = layers
      .map((l) => `BoxShadow(color: ${dartColor(l.color)}, offset: Offset(${l.x.toFixed(1)}, ${l.y.toFixed(1)}), blurRadius: ${l.blur.toFixed(1)}, spreadRadius: ${l.spread.toFixed(1)})`)
      .join(', ');
    L.push(`  static const List<BoxShadow> shadow${k[0].toUpperCase()}${k.slice(1)} = [${items}];`);
  }
  L.push('');
  L.push('  // ─── Typography ───');
  for (const [k, f] of Object.entries(fonts)) L.push(`  static const String font${k[0].toUpperCase()}${k.slice(1)} = '${f.name}';`);
  for (const [k, v] of Object.entries(tokens.font.weight)) L.push(`  static const FontWeight weight${k[0].toUpperCase()}${k.slice(1)} = FontWeight.w${v};`);
  L.push('}', '');
  L.push('/// Motion tokens (same values as the web --motion-* variables). Read them through');
  L.push('/// AgentMotion.of(context), which applies reduced motion and the Animations setting.');
  L.push('abstract final class AppMotion {');
  for (const [k, v] of Object.entries(motion.duration)) L.push(`  static const Duration ${k} = Duration(milliseconds: ${v});`);
  for (const [k, v] of Object.entries(motion.curve)) L.push(`  static const Cubic curve${k[0].toUpperCase()}${k.slice(1)} = Cubic(${v.map((n) => Number(n).toFixed(2)).join(', ')});`);
  L.push(`  static const Duration staggerStep = Duration(milliseconds: ${motion.stagger.step});`);
  L.push(`  static const int staggerMax = ${motion.stagger.max};`);
  L.push(`  static const Duration streamWord = Duration(milliseconds: ${motion.stream.wordMs});`);
  L.push(`  static const Duration loopBreathe = Duration(milliseconds: ${motion.loop.breathe});`);
  L.push(`  static const int loopMaxOnScreen = ${motion.loop.maxOnScreen};`);
  L.push('}', '');
  return L.join('\n');
}

// ─── Native launch colors (Android / iOS) ───────────────────────────────────
// What the OS paints before Flutter's first frame. Same value as bg.page.
// (The iOS colorset has no header: asset catalogs only take Xcode's own keys.)

function semanticValue(name) {
  const hit = semantic.find(([path]) => path.join('.') === name);
  if (!hit) fail(`native colors: semantic token "${name}" is missing`);
  return hit[1];
}

function genAndroid() {
  const page = semanticValue('bg.page');
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<!-- ${HEADER} -->`,
    '<resources>',
    `    <color name="ventaiq_bg_page">${page.hex}</color>`,
    '</resources>',
    '',
  ].join('\n');
}

function genIos() {
  const [r, g, b] = rgb(semanticValue('bg.page').hex).map((c) => `0x${c.toString(16).padStart(2, '0').toUpperCase()}`);
  const json = {
    colors: [{ idiom: 'universal', color: { 'color-space': 'srgb', components: { red: r, green: g, blue: b, alpha: '1.000' } } }],
    info: { author: 'xcode', version: 1 },
  };
  return JSON.stringify(json, null, 2) + '\n';
}

// ─── Custom Dashboards theme (backend) ─────────────────────────────────────
// Saved dashboard HTML is recolored to these ramps, and the MCP guide tells the AI
// which colors to use, so dashboards built on Claude / ChatGPT match the app.

const DASHBOARD_RAMPS = ['stone', 'navy', 'gold', 'jade', 'brick', 'terracotta', 'rose'];
const DASHBOARD_ROLES = {
  pageBackground: 'bg.page',
  card: 'bg.card',
  subtle: 'bg.subtle',
  border: 'border.default',
  borderStrong: 'border.strong',
  text: 'text.primary',
  textSecondary: 'text.secondary',
  textMuted: 'text.muted',
  primary: 'action.primary',
  primaryHover: 'action.primaryHover',
  primarySoft: 'action.primarySoft',
  onPrimary: 'text.onPrimary',
  accent: 'money.fg',
  accentSoft: 'money.bg',
  success: 'status.success.fg',
  successSoft: 'status.success.bg',
  danger: 'status.danger.fg',
  dangerSoft: 'status.danger.bg',
  warning: 'status.warning.fg',
  warningSoft: 'status.warning.bg',
  info: 'status.info.fg',
  infoSoft: 'status.info.bg',
};

function genDashboards() {
  const L = [`// ${HEADER}`, '/* eslint-disable */', ''];
  L.push('/** Palette ramps saved dashboards are recolored to (index 0 lightest … 9 darkest). */');
  L.push('export const DASHBOARD_RAMPS = {');
  for (const r of DASHBOARD_RAMPS) L.push(`  ${r}: [${ramps[r].map((h) => `'${h}'`).join(', ')}],`);
  L.push('} as const;', '');
  L.push('/** Every color the app itself uses; these are kept as they are. */');
  const all = new Set([...Object.values(ramps).flat(), ...Object.values(singles)].map((h) => h.toUpperCase()));
  L.push(`export const THEME_COLORS: readonly string[] = [${[...all].map((h) => `'${h}'`).join(', ')}];`, '');
  L.push('/** What each part of a dashboard should use. */');
  L.push('export const DASHBOARD_THEME = {');
  for (const [k, path] of Object.entries(DASHBOARD_ROLES)) L.push(`  ${k}: '${cssColor(semanticValue(path))}',`);
  L.push('} as const;', '');
  L.push(`export const DASHBOARD_SERIES = [${series.map((r) => `'${ramps[r][6]}'`).join(', ')}] as const;`, '');
  L.push(`export const DASHBOARD_FONTS = { heading: '${fonts.heading.name}', body: '${fonts.body.name}', mono: '${fonts.mono.name}' } as const;`, '');
  return L.join('\n');
}

// ─── Write / check ─────────────────────────────────────────────────────────

const outputs = { [OUT.ts]: genTs(), [OUT.css]: genCss(), [OUT.dart]: genDart(), [OUT.android]: genAndroid(), [OUT.ios]: genIos(), [OUT.dashboards]: genDashboards() };
const check = process.argv.includes('--check');
let stale = [];
for (const [file, content] of Object.entries(outputs)) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (current === content) continue;
  if (check) {
    stale.push(file.slice(ROOT.length + 1));
  } else {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    console.log(`wrote ${file.slice(ROOT.length + 1)}`);
  }
}
if (check) {
  if (stale.length) {
    console.error(`design tokens are stale — run \`npm run tokens:gen\`:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log('design tokens: generated files are up to date');
} else if (!Object.keys(outputs).length) {
  console.log('nothing to write');
}
