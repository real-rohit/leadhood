const { Pool } = require('pg');

const pool = new Pool({
  connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm',
});

async function run() {
  try {
    const profiles = await pool.query(`SELECT * FROM business_profiles`);
    console.log("=== BUSINESS PROFILES ===");
    console.log(JSON.stringify(profiles.rows, null, 2));

    const kb = await pool.query(`SELECT * FROM business_artifacts`);
    console.log("\n=== KNOWLEDGE BASE ===");
    console.log(JSON.stringify(kb.rows, null, 2));
    
    const playbooks = await pool.query(`SELECT * FROM objection_playbooks`);
    console.log("\n=== OBJECTION PLAYBOOKS ===");
    console.log(JSON.stringify(playbooks.rows, null, 2));
    
  } catch (e) {
    console.error(e);
  } finally {
    await pool.end();
  }
}

run();
