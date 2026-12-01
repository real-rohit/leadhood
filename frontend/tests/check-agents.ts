import { Client } from 'pg';
async function run() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm' });
  await client.connect();
  const res = await client.query("SELECT id FROM agents LIMIT 1");
  console.log('Agent:', res.rows[0]);
  process.exit(0);
}
run();
