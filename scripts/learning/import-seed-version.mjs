#!/usr/bin/env node
// Chat brain v3 P9, local testing only: turns the rule-split seed (scripts/ai-eval/seed/<dir>/*.json)
// into agent version 1 for one org. Refuses any non-local DB and an org that already has a version.
// Never run on prod (prod versions are made by approvals in the app).
//   node --env-file=backend/.env scripts/learning/import-seed-version.mjs --org <orgId> [--seed stone-expert] [--status live|shadow]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const require = createRequire(resolve(root, 'backend/package.json'));
const postgres = require('postgres');

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const org = arg('org');
const seedDir = resolve(root, 'scripts/ai-eval/seed', arg('seed', 'stone-expert'));
const status = arg('status', 'live');
if (!org) throw new Error('Pass --org <organization id>');
if (!['live', 'shadow'].includes(status)) throw new Error('--status must be live or shadow');
const url = process.env.DATABASE_URL || '';
if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
  throw new Error('DATABASE_URL is not a local database — refusing to import');
}

// Load the TypeScript builder through tsx (same way as scripts/check-employee-tiers.mjs): re-run this
// script once with the tsx loader.
if (!process.env.P9_SEED_TSX) {
  const res = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(require.resolve('tsx')).href, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { stdio: 'inherit', env: { ...process.env, P9_SEED_TSX: '1' } },
  );
  process.exit(res.status ?? 1);
}
const { buildSeedVersion } = await import(
  pathToFileURL(resolve(root, 'backend/src/modules/learning/learning-seed.util.ts')).href
);
const read = (f) => JSON.parse(readFileSync(resolve(seedDir, f), 'utf8'));
const v = buildSeedVersion({
  briefing: read('briefing.json'),
  handbook: read('handbook.json'),
  businessFacts: read('business-facts.json'),
  hardLimits: read('hard-limits.json'),
});

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  const res = await sql.begin(async (tx) => {
    await tx`select set_config('app.current_org_id', ${org}, true)`;
    const [o] = await tx`select id from organizations where id = ${org}`;
    if (!o) throw new Error('Organization not found in the local DB');
    const [{ n }] = await tx`select count(*)::int as n from agent_versions where organization_id = ${org}`;
    if (n > 0) throw new Error('This org already has agent versions; version 1 is made only once');
    const [row] = await tx`
      insert into agent_versions (organization_id, version_no, status, briefing, handbook, business_facts,
        example_item_ids, active_item_ids, policy_version_ids, model, effort, rollout_percent, author_kind,
        change_summary, went_live_at)
      values (${org}, 1, ${status}, ${v.briefing}, ${sql.json(v.handbook)}, ${sql.json(v.businessFacts)},
        ${sql.json([])}, ${sql.json([])}, ${sql.json([])}, ${v.model}, ${v.effort}, 100, 'system',
        ${v.changeSummary}, ${status === 'live' ? new Date() : null})
      returning id, version_no`;
    return row;
  });
  console.log(JSON.stringify({ ok: true, org, versionId: res.id, versionNo: res.version_no, status, summary: v.changeSummary }));
} finally {
  await sql.end();
}
