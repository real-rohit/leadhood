import { config } from 'dotenv';
import { resolve } from 'path';
import fs from 'fs';
import crypto from 'crypto';
import pg from 'pg';

config({ path: resolve(process.cwd(), '.env'), quiet: true });

const sqlPath = resolve(
  process.cwd(),
  'src/core/database/migrations/0062_public_ego.sql',
);
const sql = fs.readFileSync(sqlPath, 'utf8');
const hash = crypto.createHash('sha256').update(sql).digest('hex');

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const exists = await client.query(
  "SELECT to_regclass('public.agent_work_targets') AS t",
);
if (exists.rows[0].t) {
  console.log('agent_work_targets already exists — nothing to do');
  await client.end();
  process.exit(0);
}

console.log('Applying 0062_public_ego.sql …');
await client.query('BEGIN');
try {
  // drizzle statement breakpoints
  for (const part of sql.split('--> statement-breakpoint')) {
    const stmt = part.trim();
    if (!stmt) continue;
    await client.query(stmt);
  }
  await client.query(
    'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
    [hash, Date.now()],
  );
  await client.query('COMMIT');
  console.log('OK — agent_work_targets created, migration recorded');
} catch (e) {
  await client.query('ROLLBACK');
  console.error('FAILED', e.message);
  process.exit(1);
} finally {
  await client.end();
}
