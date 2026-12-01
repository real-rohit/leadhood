/**
 * Apply pending Drizzle SQL migrations using LF-normalized hashes.
 * Windows CRLF checkouts break drizzle-kit's hash matching (it re-runs from 0000).
 */
import { config } from 'dotenv';
import { resolve, join } from 'path';
import fs from 'fs';
import crypto from 'crypto';
import pg from 'pg';

config({ path: resolve(process.cwd(), '.env'), quiet: true });

function hashSql(sql) {
  const lf = sql.replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(lf).digest('hex');
}

const migrationsDir = resolve('src/core/database/migrations');
const journal = JSON.parse(
  fs.readFileSync(join(migrationsDir, 'meta/_journal.json'), 'utf8'),
);

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

// A fresh database (new local stack) has no drizzle bookkeeping table yet, and no migration
// creates pgvector (the app does it at boot), so 0038's vector columns would fail. Both are
// no-ops on a database that already has them.
await client.query('CREATE SCHEMA IF NOT EXISTS drizzle');
await client.query(
  'CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)',
);
await client
  .query('CREATE EXTENSION IF NOT EXISTS vector')
  .catch((e) => console.warn(`pgvector not available: ${e.message}`));

const applied = new Set(
  (await client.query('SELECT hash FROM drizzle.__drizzle_migrations')).rows.map(
    (r) => r.hash,
  ),
);

const pending = [];
for (const entry of journal.entries) {
  const file = join(migrationsDir, `${entry.tag}.sql`);
  if (!fs.existsSync(file)) {
    console.error('Missing migration file:', entry.tag);
    process.exitCode = 1;
    await client.end();
    process.exit(1);
  }
  const sql = fs.readFileSync(file, 'utf8');
  const hash = hashSql(sql);
  if (!applied.has(hash)) {
    pending.push({ tag: entry.tag, hash, sql });
  }
}

console.log(`Applied: ${applied.size} · Pending: ${pending.length}`);
if (pending.length === 0) {
  console.log('Database is up to date.');
  await client.end();
  process.exit(0);
}

console.log(
  'Will apply:',
  pending.map((p) => p.tag).join(', '),
);

for (const mig of pending) {
  console.log(`\n→ ${mig.tag}`);
  await client.query('BEGIN');
  try {
    for (const part of mig.sql.replace(/\r\n/g, '\n').split('--> statement-breakpoint')) {
      const stmt = part.trim();
      if (!stmt) continue;
      await client.query(stmt);
    }
    await client.query(
      'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
      [mig.hash, Date.now()],
    );
    await client.query('COMMIT');
    console.log(`  OK`);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(`  FAILED: ${e.message}`);
    if (e.detail) console.error(`  detail: ${e.detail}`);
    await client.end();
    process.exit(1);
  }
}

const check = await client.query(
  "SELECT to_regclass('public.agent_work_targets') AS t",
);
console.log('\nagent_work_targets:', check.rows[0].t);
await client.end();
console.log('Done.');
