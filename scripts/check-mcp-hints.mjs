#!/usr/bin/env node
/**
 * MCP hints check (CLAUDE.md rule: every web page gets MCP hints, like every feature gets MCP tools).
 * Fails when:
 *  - a dashboard page (frontend/src/app/dashboard/** /page.tsx) has no entry in
 *    frontend/src/components/mcp-hints/hints.ts;
 *  - an entry points (`same`) at a route that is missing or has no hints;
 *  - a hint names a tool the backend MCP catalogue does not have;
 *  - a hint id has no title in frontend/src/i18n/app/webMcpHints.ts, or a title has no hint.
 * Prints the pages that have no button (`none`) so MCP gaps stay visible.
 *
 * Usage: node scripts/check-mcp-hints.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dashboardDir = join(root, 'frontend/src/app/dashboard');
const hintsFile = join(root, 'frontend/src/components/mcp-hints/hints.ts');
const i18nFile = join(root, 'frontend/src/i18n/app/webMcpHints.ts');
const mcpDir = join(root, 'backend/src/modules/mcp');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name === 'page.tsx') out.push(p);
  }
  return out;
}

const pages = walk(dashboardDir)
  .map((p) => '/' + relative(join(root, 'frontend/src/app'), dirname(p)).split('\\').join('/'))
  .map((r) => (r === '/dashboard/.' ? '/dashboard' : r))
  .sort();

// Parse the registry without a TS build: route keys, then the hints in each entry.
const src = readFileSync(hintsFile, 'utf8');
const body = src.slice(src.indexOf('MCP_HINT_PAGES'), src.indexOf('const ROUTES'));
const entryRe = /^ {2}'(\/dashboard[^']*)': \{/gm;
const starts = [...body.matchAll(entryRe)];
const entries = new Map();
starts.forEach((m, i) => {
  const text = body.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : body.length);
  const hints = [...text.matchAll(/h\('([^']+)', \[([^\]]*)\]/g)].map((x) => ({
    id: x[1],
    tools: [...x[2].matchAll(/'([a-z_0-9]+)'/g)].map((t) => t[1]),
  }));
  const same = /same: '([^']+)'/.exec(text)?.[1];
  const none = /none: /.test(text);
  entries.set(m[1], { hints, same, none });
});

// Every quoted snake_case token in the backend MCP sources counts as a known tool name.
const known = new Set();
for (const f of readdirSync(mcpDir)) {
  if (!f.endsWith('.ts') || f.endsWith('.spec.ts')) continue;
  const text = readFileSync(join(mcpDir, f), 'utf8');
  for (const m of text.matchAll(/['"`]([a-z][a-z0-9]*(?:_[a-z0-9]+)+)['"`]/g)) known.add(m[1]);
  // One-word tools (e.g. `negotiate`): only where a tool is declared, `name: '…'` or `tool('…'`.
  for (const m of text.matchAll(/(?:\bname:\s*|\btool\(\s*)['"`]([a-z][a-z0-9]*)['"`]/g)) known.add(m[1]);
}

const titles = new Set([...readFileSync(i18nFile, 'utf8').matchAll(/'webMcpHints\.hint\.([^']+)'/g)].map((m) => m[1]));

const errors = [];
const ids = new Set();
for (const page of pages) if (!entries.has(page)) errors.push(`page has no MCP hints entry: ${page}`);
for (const [route, e] of entries) {
  if (!pages.includes(route)) errors.push(`hints entry for a page that does not exist: ${route}`);
  if (!e.hints.length && !e.same && !e.none) errors.push(`${route}: needs hints, same or none`);
  if (e.same && !entries.get(e.same)?.hints.length) errors.push(`${route}: same → ${e.same} has no hints`);
  for (const hint of e.hints) {
    if (ids.has(hint.id)) errors.push(`duplicate hint id ${hint.id}`);
    ids.add(hint.id);
    if (!titles.has(hint.id)) errors.push(`${route}: hint ${hint.id} has no title webMcpHints.hint.${hint.id}`);
    for (const t of hint.tools) if (!known.has(t)) errors.push(`${route}: hint ${hint.id} names unknown MCP tool ${t}`);
  }
}
for (const t of titles) if (!ids.has(t)) errors.push(`title webMcpHints.hint.${t} has no hint`);

const noButton = [...entries].filter(([, e]) => e.none).map(([r]) => r);
console.log(`MCP hints: ${pages.length} pages, ${ids.size} hints, ${noButton.length} pages without a button:`);
for (const r of noButton) console.log(`  - ${r}`);
if (errors.length) {
  console.error(`\n${errors.length} problem(s):`);
  for (const e of errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}
console.log('OK');
