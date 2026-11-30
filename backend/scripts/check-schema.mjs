import { config } from 'dotenv';
import { resolve } from 'path';
import pg from 'pg';

config({ path: resolve(process.cwd(), '.env'), quiet: true });
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();

const r1 = await c.query(`
  SELECT a.attname, i.indisprimary, i.indisunique
  FROM pg_index i
  JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
  WHERE i.indrelid = 'public.organizations'::regclass
`);
console.log('organizations indexes', r1.rows);

const r2 = await c.query(`
  SELECT to_regclass('public.indiamart_connections') AS indiamart_connections,
         to_regclass('public.indiamart_leads') AS indiamart_leads,
         to_regclass('public.agent_work_targets') AS agent_work_targets,
         to_regclass('public.meta_ads_connections') AS meta_ads
`);
console.log('tables', r2.rows[0]);

await c.end();
