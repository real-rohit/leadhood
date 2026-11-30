import { Client } from 'pg';
async function run() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5432/crm_db' });
  await client.connect();
  const res = await client.query("SELECT id, name, organization_id FROM users WHERE email = 'harshit@gmail.com'");
  console.log('USER:', res.rows[0]);
  process.exit(0);
}
run();
