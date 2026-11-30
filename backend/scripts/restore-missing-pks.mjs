import { config } from 'dotenv';
import { resolve } from 'path';
import pg from 'pg';

config({ path: resolve(process.cwd(), '.env'), quiet: true });
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();

const tables = await c.query(`
  SELECT t.table_name
  FROM information_schema.tables t
  JOIN information_schema.columns c
    ON c.table_schema = t.table_schema AND c.table_name = t.table_name
  WHERE t.table_schema = 'public'
    AND t.table_type = 'BASE TABLE'
    AND c.column_name = 'id'
    AND c.data_type = 'uuid'
    AND NOT EXISTS (
      SELECT 1 FROM pg_constraint pc
      WHERE pc.conrelid = (quote_ident(t.table_schema)||'.'||quote_ident(t.table_name))::regclass
        AND pc.contype = 'p'
    )
  ORDER BY t.table_name
`);

console.log('Tables with id uuid but no PK:', tables.rows.map((r) => r.table_name));

for (const { table_name } of tables.rows) {
  // Skip if duplicate ids exist
  const dups = await c.query(
    `SELECT id, count(*)::int AS n FROM public."${table_name}" GROUP BY id HAVING count(*) > 1 LIMIT 1`,
  );
  if (dups.rowCount > 0) {
    console.log(`SKIP ${table_name}: duplicate ids`);
    continue;
  }
  try {
    await c.query(`ALTER TABLE public."${table_name}" ADD PRIMARY KEY (id)`);
    console.log(`OK  ${table_name}`);
  } catch (e) {
    console.log(`FAIL ${table_name}: ${e.message}`);
  }
}

await c.end();
