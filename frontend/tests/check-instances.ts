import { Client } from 'pg';
async function run() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm' });
  await client.connect();
  const res = await client.query("SELECT id, name, agent_id FROM whatsapp_instances LIMIT 5");
  console.log('Instances:', res.rows);
  const agentRes = await client.query("SELECT id, name FROM ai_agents LIMIT 5");
  console.log('Agents:', agentRes.rows);
  process.exit(0);
}
run();
