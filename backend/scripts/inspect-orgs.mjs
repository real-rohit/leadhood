import { config } from 'dotenv';
import { resolve } from 'path';
import pg from 'pg';

config({ path: resolve(process.cwd(), '.env'), quiet: true });
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();

console.log(
  'columns',
  (
    await c.query(`
    SELECT column_name, data_type, is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'organizations'
    ORDER BY ordinal_position
  `)
  ).rows,
);

console.log(
  'constraints',
  (
    await c.query(`
    SELECT conname, contype, pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conrelid = 'public.organizations'::regclass
  `)
  ).rows,
);

console.log(
  'indexes',
  (
    await c.query(`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'organizations'
  `)
  ).rows,
);

await c.end();
