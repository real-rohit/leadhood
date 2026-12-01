// Run from backend after building: node scripts/verify-physical-call-counts.mjs.
// Writes only a transaction-scoped TEMP table; the real ledger is never changed.
import { Client } from 'pg';
import { PgDialect } from 'drizzle-orm/pg-core';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const { physicalConnectedCallSql } = await import(pathToFileURL(resolve('dist/src/modules/agent-reports/agent-reports-advanced.metrics.js')));
const predicate = new PgDialect().sqlToQuery(physicalConnectedCallSql());
const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query(`CREATE TEMP TABLE agent_phone_call_events (
    organization_id text, user_id text, phone text, source text,
    source_fingerprint text, started_at timestamptz, called_at timestamptz,
    duration_seconds integer, reason_code text
  ) ON COMMIT DROP`);
  const calls = [
    ['call_log', 'calllog:2:first', '2026-10-09T08:32:30.703Z', 19],
    ['call_log', 'calllog:live:first', '2026-10-09T08:32:31.158Z', 27],
    ['recording', 'file:first', '2026-10-09T08:32:30.703Z', 18],
    ['call_log', 'calllog:2:second', '2026-10-09T08:33:44.867Z', 9],
    ['call_log', 'calllog:live:second', '2026-10-09T08:33:45.410Z', 22],
    // Native sync retained the original live fingerprint: recording must still deduplicate.
    ['call_log', 'calllog:live:merged', '2026-10-09T10:45:18.562Z', 13],
    ['recording', 'file:merged', '2026-10-09T10:45:18.562Z', 13],
    ['call_log', 'calllog:3:missed', '2026-10-09T02:50:55Z', 0],
  ];
  for (const [source, fingerprint, start, duration] of calls) {
    await client.query('INSERT INTO agent_phone_call_events VALUES ($1,$2,$3,$4,$5,$6,$6,$7,NULL)',
      ['org', 'user', '919799068266', source, fingerprint, start, duration]);
  }
  const result = await client.query('SELECT source_fingerprint FROM agent_phone_call_events WHERE ' + predicate.sql, predicate.params);
  if (result.rows.length !== 3) throw new Error(`Expected 3 physical calls, got ${result.rows.length}`);
  console.log(JSON.stringify({ regression: 'native/live/audio identities count once', physicalCalls: result.rows.length }));
} finally {
  await client.query('ROLLBACK');
  await client.end();
}
