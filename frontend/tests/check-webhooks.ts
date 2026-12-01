import { Client } from 'pg';
async function run() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm' });
  await client.connect();
  const res = await client.query("SELECT id, processing_status, error, created_at, payload->'data'->'message'->>'conversation' as msg FROM whatsapp_webhook_logs ORDER BY created_at DESC LIMIT 5");
  console.log('Webhooks:', res.rows);
  process.exit(0);
}
run();
