import { Client } from 'pg';
async function run() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm' });
  await client.connect();
  const res = await client.query("SELECT * FROM business_action_logs ORDER BY created_at DESC LIMIT 5");
  console.log('Action Logs:', res.rows);
  const traceRes = await client.query("SELECT * FROM ai_decision_traces ORDER BY created_at DESC LIMIT 5");
  console.log('Traces:', traceRes.rows);
  process.exit(0);
}
run();
