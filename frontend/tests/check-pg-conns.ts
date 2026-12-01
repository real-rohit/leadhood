import { Client } from 'pg';
async function run() {
  const client = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm' });
  await client.connect();
  const res = await client.query(`SELECT pid, usename, application_name, client_addr, state, query FROM pg_stat_activity WHERE datname = 'whatsapp_crm';`);
  console.log('Connections:');
  console.table(res.rows);
  process.exit(0);
}
run();
