import { config } from 'dotenv';
import pg from 'pg';
import { resolve } from 'path';

config({ path: resolve(process.cwd(), '.env') });
const url = process.env.DATABASE_URL;
console.log('url', url?.replace(/:[^:@/]+@/, ':***@'));

const client = new pg.Client({ connectionString: url });
await client.connect();
console.log('connected');

const t = await client.query(
  "SELECT to_regclass('public.agent_work_targets') AS table_name",
);
console.log('agent_work_targets:', t.rows[0]);

try {
  const m = await client.query(
    'SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 8',
  );
  console.log('recent migrations:', m.rows);
} catch (e) {
  console.log('drizzle migrations query failed:', e.message);
  const tables = await client.query(
    "SELECT table_schema, table_name FROM information_schema.tables WHERE table_name ILIKE '%drizzle%' OR table_name ILIKE '%migration%'",
  );
  console.log('related tables:', tables.rows);
}

await client.end();
