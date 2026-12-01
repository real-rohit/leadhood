#!/usr/bin/env node
// Load a business-facts seed (P2 shape: scripts/ai-eval/seed/<org>/business-facts.json) into the LOCAL
// backend as trusted org facts (owner provenance), through POST /api/memory/business-facts/import —
// the same owner-only service the MCP tool `import_business_facts` uses.
//
//   node scripts/memory/import-business-facts.mjs [--file <path>] [--dry-run] [--include-unchecked]
//
// Reads the owner token and org from scripts/dev/.local-tokens.json (make it with
// `node --env-file=backend/.env scripts/dev/local-login.mjs`). Refuses any API that is not localhost:
// for prod the owner runs the MCP tool `import_business_facts` from their own AI (dry run first).
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const api = opt('--api', process.env.LOCAL_API_URL || 'http://localhost:4000/api');
const host = new URL(api).hostname;
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  console.error(`Refusing ${api}: this script only talks to a local backend. On prod use the MCP tool import_business_facts.`);
  process.exit(1);
}
const file = resolve(opt('--file', resolve(here, '../ai-eval/seed/stone-expert/business-facts.json')));
const tokensPath = [resolve(here, '../dev/.local-tokens.json'), resolve(here, '../../../../../scripts/dev/.local-tokens.json')].find(existsSync);
if (!tokensPath) {
  console.error('No scripts/dev/.local-tokens.json: run scripts/dev/local-login.mjs first.');
  process.exit(1);
}
const tokens = JSON.parse(readFileSync(tokensPath, 'utf8'));
const owner = tokens.accounts.find((a) => a.key === 'owner');
const seed = JSON.parse(readFileSync(file, 'utf8'));

const res = await fetch(`${api}/memory/business-facts/import`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    authorization: `Bearer ${owner.token}`,
    'x-organization-id': tokens.org,
  },
  body: JSON.stringify({ file: seed, dryRun: flag('--dry-run'), includeUnchecked: flag('--include-unchecked') }),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`HTTP ${res.status}: ${body.message ?? JSON.stringify(body)}`);
  process.exit(1);
}
console.log(
  `${body.dryRun ? 'Dry run' : 'Imported'}: added ${body.added}, replaced ${body.superseded}, unchanged ${body.unchanged}, skipped ${body.skipped?.length ?? 0}`,
);
for (const s of body.skipped ?? []) console.log(`  skipped ${s.key}: ${s.reason}`);
