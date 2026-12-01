import { config } from 'dotenv';
import { resolve, join } from 'path';
import fs from 'fs';
import crypto from 'crypto';
import pg from 'pg';

config({ path: resolve(process.cwd(), '.env'), quiet: true });

const journal = JSON.parse(
  fs.readFileSync(
    resolve('src/core/database/migrations/meta/_journal.json'),
    'utf8',
  ),
);
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const applied = await client.query(
  'SELECT hash FROM drizzle.__drizzle_migrations',
);
const appliedSet = new Set(applied.rows.map((r) => r.hash));

const pending = [];
for (const entry of journal.entries) {
  const file = join('src/core/database/migrations', `${entry.tag}.sql`);
  if (!fs.existsSync(file)) {
    console.log('MISSING FILE', entry.tag);
    continue;
  }
  const sql = fs.readFileSync(file, 'utf8');
  const hash = crypto.createHash('sha256').update(sql).digest('hex');
  if (!appliedSet.has(hash)) {
    pending.push({ tag: entry.tag, hash, file, sql });
  }
}

console.log('pending count', pending.length);
console.log(
  'next pending',
  pending.slice(0, 5).map((p) => p.tag),
);

if (pending.length === 0) {
  await client.end();
  process.exit(0);
}

const next = pending[0];
console.log('\nTrying to apply', next.tag);
await client.query('BEGIN');
try {
  for (const part of next.sql.split('--> statement-breakpoint')) {
    const stmt = part.trim();
    if (!stmt) continue;
    process.stdout.write(`  stmt ${stmt.slice(0, 60).replace(/\s+/g, ' ')}… `);
    await client.query(stmt);
    console.log('ok');
  }
  await client.query(
    'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
    [next.hash, Date.now()],
  );
  await client.query('COMMIT');
  console.log('SUCCESS applied', next.tag);
} catch (e) {
  await client.query('ROLLBACK');
  console.error('FAILED on', next.tag);
  console.error(e.message);
  if (e.detail) console.error('detail', e.detail);
  if (e.hint) console.error('hint', e.hint);
  process.exitCode = 1;
} finally {
  await client.end();
}
