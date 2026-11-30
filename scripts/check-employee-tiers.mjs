#!/usr/bin/env node
/**
 * AI Employees v2 tier table check (docs/ai-agent/ai-employees-v2-plan.md §3).
 *
 * Builds backend/src/modules/ai-employees/policy/tool-tiers.ts from
 *   - policy/tool-tiers.source.json (category of every MCP tool) and
 *   - policy/tier-overrides.ts (the authority for every tool the plan names),
 * and fails when:
 *   - an MCP tool has no row in the source and is not named in the overrides (an untiered tool is
 *     denied at run time, so it must be decided here);
 *   - the source or the overrides name a tool the MCP catalogue no longer has (overrides marked
 *     `planned` are allowed: browser hands, self-tools and v2 human tools not built yet), or a
 *     `planned` tool now exists (drop the flag);
 *   - a line inside TIER_OVERRIDES cannot be parsed;
 *   - tool-tiers.ts is out of date (run with --write).
 *
 * The MCP catalogue is read by importing backend/src/modules/mcp/mcp-tools.catalog.ts through tsx.
 *
 * Usage: node scripts/check-employee-tiers.mjs [--write]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const backend = join(root, 'backend');
const policyDir = join(backend, 'src/modules/ai-employees/policy');
const sourceFile = join(policyDir, 'tool-tiers.source.json');
const overridesFile = join(policyDir, 'tier-overrides.ts');
const outFile = join(policyDir, 'tool-tiers.ts');
const write = process.argv.includes('--write');

const CATEGORY_DEFAULT_TIER = {
  read: 0,
  internal_write: 2,
  bulk: 2,
  customer_message: 3,
  external_publish: 4,
  money_pricing: 5,
  destructive: 6,
  settings_team: 7,
};

const errors = [];

// ── MCP catalogue (real tool names) ──
function mcpToolNames() {
  let tsxLoader;
  try {
    tsxLoader = createRequire(join(backend, 'package.json')).resolve('tsx');
  } catch {
    console.error('check-employee-tiers: tsx not found in backend/node_modules (run npm install in backend).');
    process.exit(2);
  }
  const code =
    "import('./src/modules/mcp/mcp-tools.catalog.ts').then((m) => {" +
    ' const t = m.MCP_TOOLS || (m.default && m.default.MCP_TOOLS);' +
    " process.stdout.write(JSON.stringify(t.map((x) => x.name)));" +
    '}).catch((e) => { console.error(e); process.exit(3); });';
  // --import takes a URL: a Windows path (C:...) must become file:///C:/...
  const res = spawnSync(process.execPath, ['--import', pathToFileURL(tsxLoader).href, '-e', code], {
    cwd: backend,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, DISABLE_BACKGROUND_WORKERS: 'true' },
  });
  if (res.status !== 0) {
    console.error(res.stderr || res.stdout);
    console.error('check-employee-tiers: could not read the MCP catalogue.');
    process.exit(2);
  }
  const out = res.stdout.trim();
  return JSON.parse(out.slice(out.indexOf('[')));
}

// ── Source JSON ──
const source = JSON.parse(readFileSync(sourceFile, 'utf8'));
const categories = new Map();
for (const row of source.tools) {
  if (categories.has(row.name)) errors.push(`source: "${row.name}" is listed twice`);
  for (const c of [row.category, ...(row.also || [])]) {
    if (!(c in CATEGORY_DEFAULT_TIER)) errors.push(`source: "${row.name}" has unknown category "${c}"`);
  }
  categories.set(row.name, [row.category, ...(row.also || [])]);
}

// ── Overrides (strict one-line format) ──
const overSrc = readFileSync(overridesFile, 'utf8');
const start = overSrc.indexOf('export const TIER_OVERRIDES');
const open = overSrc.indexOf('{', overSrc.indexOf('=', start));
const close = overSrc.indexOf('\n};', open);
if (start < 0 || open < 0 || close < 0) {
  console.error('check-employee-tiers: TIER_OVERRIDES block not found in tier-overrides.ts');
  process.exit(2);
}
const FLAGS = ['ask', 'aiCost', 'spend', 'taints', 'bulk', 'planned'];
const overrides = new Map();
overSrc
  .slice(open + 1, close)
  .split('\n')
  .forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('//')) return;
    const m = /^([a-z][a-z0-9_]*): \{ tier: ([0-8])((?:, [a-zA-Z]+: true)*) \},$/.exec(line);
    if (!m) {
      errors.push(`tier-overrides.ts: cannot parse line ${i + 1} of TIER_OVERRIDES: ${line}`);
      return;
    }
    const flags = [...m[3].matchAll(/([a-zA-Z]+): true/g)].map((x) => x[1]);
    for (const f of flags) if (!FLAGS.includes(f)) errors.push(`tier-overrides.ts: "${m[1]}" has unknown flag "${f}"`);
    if (overrides.has(m[1])) errors.push(`tier-overrides.ts: "${m[1]}" is named twice`);
    overrides.set(m[1], { tier: Number(m[2]), flags: new Set(flags) });
  });

// ── Compare with the catalogue ──
const tools = mcpToolNames();
const toolSet = new Set(tools);
for (const name of tools) {
  if (!categories.has(name) && !overrides.has(name)) {
    errors.push(`untiered MCP tool "${name}": add it to policy/tool-tiers.source.json (category) or tier-overrides.ts`);
  }
}
for (const name of categories.keys()) {
  if (!toolSet.has(name)) errors.push(`source: "${name}" is not an MCP tool any more (remove the row)`);
}
for (const [name, o] of overrides) {
  if (o.flags.has('planned') && toolSet.has(name)) errors.push(`tier-overrides.ts: "${name}" exists now, drop "planned"`);
  if (!o.flags.has('planned') && !toolSet.has(name)) errors.push(`tier-overrides.ts: "${name}" is not an MCP tool (typo, or mark it planned)`);
}

// ── Build the table ──
const LETTERS = { ask: 'a', aiCost: 'c', spend: 's', taints: 't', bulk: 'b', planned: 'p' };
const names = [...new Set([...tools, ...overrides.keys()])].sort();
const lines = [];
let unreviewed = 0;
for (const name of names) {
  const cats = categories.get(name) || [];
  const o = overrides.get(name);
  let tier;
  let flags = '';
  if (o) {
    tier = o.tier;
    flags += 'o';
    for (const f of FLAGS) if (o.flags.has(f)) flags += LETTERS[f];
  } else if (cats.length) {
    unreviewed++;
    tier = Math.max(...cats.map((c) => CATEGORY_DEFAULT_TIER[c]));
    // bulk → T2 (row cap), or T4 if it also messages customers or publishes.
    if (cats.includes('bulk') && (cats.includes('customer_message') || cats.includes('external_publish'))) tier = Math.max(tier, 4);
  } else continue;
  if (!o?.flags.has('bulk') && cats.includes('bulk')) flags += 'b';
  lines.push(`  ${name}: [${tier}, '${flags}'],`);
}

const header = `/**
 * GENERATED by scripts/check-employee-tiers.mjs --write. Do not edit by hand: change
 * tool-tiers.source.json (categories) or tier-overrides.ts (the authority), then regenerate.
 *
 * Each entry: [tier, flags]. Flags: o = named in tier-overrides.ts, a = always Ask, c = AI cost,
 * s = real spend, t = result taints the run, b = bulk (row cap), p = planned (not an MCP tool yet).
 */
import type { Tier } from '../contracts.js';

export type ToolTierEntry = readonly [Tier, string];

export const TOOL_TIERS: Readonly<Record<string, ToolTierEntry>> = {
`;
const generated = `${header}${lines.join('\n')}\n};\n`;

if (errors.length) {
  console.error(`check-employee-tiers: ${errors.length} problem(s)`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
if (write) {
  writeFileSync(outFile, generated);
  console.log(`check-employee-tiers: wrote ${lines.length} tools to tool-tiers.ts`);
} else if (!existsSync(outFile) || readFileSync(outFile, 'utf8') !== generated) {
  console.error('check-employee-tiers: tool-tiers.ts is out of date. Run: node scripts/check-employee-tiers.mjs --write');
  process.exit(1);
}
console.log(
  `check-employee-tiers: ${tools.length} MCP tools tiered (${overrides.size} named in tier-overrides.ts, ${unreviewed} on category defaults — review checklist in tool-tiers.source.json).`,
);
