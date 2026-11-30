import { config } from 'dotenv';
import { resolve } from 'path';
import fs from 'fs';
import crypto from 'crypto';
import pg from 'pg';

config({ path: resolve(process.cwd(), '.env'), quiet: true });
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();

async function ensurePk(table) {
  const pk = await c.query(
    `
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = $1::regclass AND contype = 'p'
  `,
    [`public.${table}`],
  );
  if (pk.rowCount > 0) {
    console.log(`${table}: primary key OK`);
    return;
  }
  console.log(`${table}: adding PRIMARY KEY (id)…`);
  await c.query(`ALTER TABLE public.${table} ADD PRIMARY KEY (id)`);
  console.log(`${table}: primary key added`);
}

await ensurePk('organizations');
await ensurePk('users');

const sqlPath = resolve(
  'src/core/database/migrations/0062_public_ego.sql',
);
const sql = fs.readFileSync(sqlPath, 'utf8');
const hash = crypto
  .createHash('sha256')
  .update(sql.replace(/\r\n/g, '\n'))
  .digest('hex');

const exists = await c.query(
  "SELECT to_regclass('public.agent_work_targets') AS t",
);
if (exists.rows[0].t) {
  console.log('agent_work_targets already exists');
} else {
  console.log('Creating agent_work_targets…');
  await c.query('BEGIN');
  try {
    for (const part of sql.replace(/\r\n/g, '\n').split('--> statement-breakpoint')) {
      const stmt = part.trim();
      if (!stmt) continue;
      await c.query(stmt);
    }
    const already = await c.query(
      'SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = $1',
      [hash],
    );
    if (already.rowCount === 0) {
      await c.query(
        'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
        [hash, Date.now()],
      );
    }
    await c.query('COMMIT');
    console.log('agent_work_targets created + migration recorded');
  } catch (e) {
    await c.query('ROLLBACK');
    console.error('FAILED', e.message);
    process.exitCode = 1;
  }
}

const check = await c.query(
  "SELECT to_regclass('public.agent_work_targets') AS t",
);
console.log('final:', check.rows[0]);
await c.end();
