#!/usr/bin/env node
/**
 * Readonly probe: can each DoubleTick instance's API key manage templates?
 *
 * 1. GET  /v2/templates?status=ALL  → can we list pending/rejected too?
 * 2. POST /template with an empty body component → creates NOTHING.
 *    400 = key is allowed to create (payload rejected on validation),
 *    401/403 = key is not allowed to create templates.
 *
 * Never prints the API key.
 *
 * Usage (from backend/):
 *   node --env-file=.env.host scripts/probe-doubletick-template-permission.mjs
 *   node --env-file=.env.host scripts/probe-doubletick-template-permission.mjs --instance <uuid>
 */
import pg from 'pg';

const args = process.argv.slice(2);
const getVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const INSTANCE = getVal('--instance', null);
const BASE = 'https://public.doubletick.io';

const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) {
  console.error('DATABASE_URL not set. Use: node --env-file=.env.host scripts/probe-doubletick-template-permission.mjs');
  process.exit(1);
}

const client = new pg.Client({ connectionString: DB_URL, ssl: DB_URL.includes('localhost') ? false : { rejectUnauthorized: false } });

const short = (v) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > 300 ? `${s.slice(0, 300)}…` : s;
};

async function call(method, path, apiKey, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

await client.connect();
const { rows } = await client.query(
  `SELECT id, organization_id, name, phone_number, metadata->>'apiKey' AS api_key
     FROM whatsapp_instances
    WHERE provider = 'doubletick' ${INSTANCE ? 'AND id = $1' : ''}
    ORDER BY created_at`,
  INSTANCE ? [INSTANCE] : [],
);
await client.end();

if (!rows.length) {
  console.log('No DoubleTick instances found.');
  process.exit(0);
}

for (const row of rows) {
  console.log(`\n=== ${row.name} (${row.phone_number || 'no phone'}) id=${row.id}`);
  const apiKey = row.api_key?.trim();
  if (!apiKey) {
    console.log('  no API key configured — skipped');
    continue;
  }

  const list = await call('GET', '/v2/templates?status=ALL&allWabaPhoneNumbers=true', apiKey);
  const items = list.data?.templates || list.data?.data || (Array.isArray(list.data) ? list.data : []);
  const byStatus = {};
  const byCategory = {};
  for (const t of items) {
    byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    byCategory[t.category] = (byCategory[t.category] || 0) + 1;
  }
  console.log(`  list ALL: HTTP ${list.status} → ${items.length} templates`, byStatus, byCategory);
  if (list.status >= 400) console.log('   ', short(list.data));
  if (items[0]) console.log('  sample keys:', Object.keys(items[0]).join(', '));

  // Deliberately invalid: no body text, so nothing can be created.
  const probe = await call('POST', '/template', apiKey, {
    name: 'ventaiq_permission_probe',
    language: 'en',
    category: 'UTILITY',
    components: {},
  });
  const verdict =
    probe.status === 400 || probe.status === 422
      ? 'ALLOWED (validation error as expected, nothing created)'
      : probe.status === 401 || probe.status === 403
        ? 'NOT ALLOWED to create templates'
        : probe.status < 300
          ? 'UNEXPECTED SUCCESS — check DoubleTick dashboard for ventaiq_permission_probe and delete it'
          : 'UNCLEAR';
  console.log(`  create probe: HTTP ${probe.status} → ${verdict}`);
  console.log('   ', short(probe.data));
}
