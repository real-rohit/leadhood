import { Client } from 'pg';
async function run() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm' });
  await client.connect();
  const res = await client.query("SELECT id, content, created_at, sender_type FROM messages ORDER BY created_at DESC LIMIT 5");
  console.log('Messages:', res.rows);
  process.exit(0);
}
run();
