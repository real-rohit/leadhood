import { test, expect } from '@playwright/test';
import { Client } from 'pg';

let db: Client;
const orgId = '56757ea8-65e1-4149-89d3-c89e3d7494ba';
let authToken: string;
let conversationId: string;
let leadId: string;
const testPhone = '+19998887777';

test.describe.serial('V3 Runtime Validation', () => {
  test.beforeAll(async ({ request }) => {
    db = new Client({ connectionString: 'postgresql://postgres:postgres@localhost:5433/whatsapp_crm' });
    await db.connect();

    // Login
    const loginRes = await request.post('http://localhost:4000/api/auth/login', {
      data: { email: 'harshit@gmail.com', password: '123456' }
    });
    const loginData = await loginRes.json();
    authToken = loginData.accessToken;

    // Reset session for this phone to start clean
    await request.post('http://localhost:4000/api/playground/session/reset', {
      headers: { Authorization: `Bearer ${authToken}` },
      data: { phone: testPhone }
    });

    // Create an AI agent profile so the AI Agent Service processes the messages
    const agentId = crypto.randomUUID();
    await db.query(`
      INSERT INTO ai_agent_profiles (id, organization_id, name, prompt, tone_of_voice, agent_persona)
      VALUES ($1, $2, 'Test Agent', 'You are a test sales agent.', 'professional', 'friendly')
    `, [agentId, orgId]);

    // Start playground session (creates instance, conversation, lead)
    const startRes = await request.post('http://localhost:4000/api/playground/session/start', {
      headers: { Authorization: `Bearer ${authToken}` },
      data: { phone: testPhone, agentId }
    });
    const startData = await startRes.json();
    conversationId = startData.conversationId;

    // Retrieve lead ID to assign process and clear state
    const leadRes = await db.query('SELECT id FROM leads WHERE conversation_id = $1', [conversationId]);
    leadId = leadRes.rows[0].id;

    const processId = crypto.randomUUID();
    const processDef = {
      nodes: [
        { id: 'goal_a', type: 'goal', data: { name: 'Collect Budget', description: 'Find the budget', extractionSchema: { type: 'object', properties: { budget_amount: { type: 'number' } }, required: ['budget_amount'] }, isTerminal: false } },
        { id: 'goal_b', type: 'goal', data: { name: 'Collect Authority', description: 'Find authority', extractionSchema: { type: 'object', properties: { authority: { type: 'boolean' } }, required: ['authority'] }, isTerminal: false } },
        { id: 'goal_c', type: 'goal', data: { name: 'Book Meeting', description: 'Book meeting', extractionSchema: { type: 'object', properties: { meeting_booked: { type: 'boolean' } }, required: ['meeting_booked'] }, isTerminal: true } }
      ],
      edges: [
        { id: 'e1', source: 'goal_a', target: 'goal_b' },
        { id: 'e2', source: 'goal_b', target: 'goal_c' }
      ]
    };

    const logicalProcessId = crypto.randomUUID();
    await db.query(`
      INSERT INTO process_definitions (id, organization_id, name, logical_process_id, nodes, edges, version, status)
      VALUES ($1, $2, 'Lead Qualification', $3, $4, $5, 1, 'published')
    `, [processId, orgId, logicalProcessId, JSON.stringify(processDef.nodes), JSON.stringify(processDef.edges)]);

    await db.query(`
      INSERT INTO processes (id, organization_id, name, nodes, edges, is_active)
      VALUES ($1, $2, 'Lead Qualification', $3, $4, true)
    `, [processId, orgId, JSON.stringify(processDef.nodes), JSON.stringify(processDef.edges)]);

    // Assign process to lead
    await db.query(`
      INSERT INTO lead_states (lead_id, active_process_id, extracted_data, active_goals, completed_goals, failed_goals)
      VALUES ($1, $2, '{}', '["goal_a"]', '[]', '[]')
      ON CONFLICT (lead_id) DO UPDATE SET active_process_id = $2, active_goals = '["goal_a"]', completed_goals = '[]', failed_goals = '[]', extracted_data = '{}'
    `, [leadId, processId]);
  });

  test.afterAll(async () => {
    await db.end();
  });

  const sendMessage = async (request: any, text: string) => {
    await request.post('http://localhost:4000/api/playground/message', {
      headers: { Authorization: `Bearer ${authToken}` },
      data: { phone: testPhone, text }
    });
  };

  const waitForDbState = async (query: string, params: any[], expectedFn: (row: any) => boolean) => {
    let attempts = 0;
    while (attempts < 20) {
      const res = await db.query(query, params);
      if (res.rows.length > 0 && expectedFn(res.rows[0])) {
        return res.rows[0];
      }
      await new Promise(r => setTimeout(r, 2000));
      attempts++;
    }
    throw new Error('Timeout waiting for DB state');
  };

  test('Scenario 1: Successful Qualification Flow', async ({ page, request }) => {
    test.setTimeout(120000); // 2 minutes to allow for OpenAI API processing
    // Navigate to inbox
    await page.goto('http://localhost:3000/login');
    await page.fill('input[placeholder="admin@system.local"]', 'harshit@gmail.com');
    await page.fill('input[placeholder="Your password"]', '123456');
    await page.click('button[type="submit"]');
    await page.waitForURL('**/dashboard**');

    await page.goto(`http://localhost:3000/dashboard/inbox?conversationId=${conversationId}`);
    await page.waitForTimeout(3000); // Let the conversation load
    await page.screenshot({ path: 'scenario1_inbox_loaded.png' });

    await sendMessage(request, 'My budget is around 50000 rupees.');

    // Wait for AI to process
    const res1 = await waitForDbState(
      `SELECT extracted_data, active_goals, completed_goals, failed_goals FROM lead_states WHERE lead_id = $1`,
      [leadId],
      (row) => row.completed_goals.includes('goal_a')
    );
    console.log('State after Msg 1:', res1);
    expect(res1.completed_goals).toContain('goal_a');
    expect(res1.active_goals).toContain('goal_b');

    await page.waitForTimeout(2000);
    await page.screenshot({ path: 'scenario1_msg1_inbox.png' });

    await sendMessage(request, 'I am the owner and final decision maker.');
    const res2 = await waitForDbState(
      `SELECT extracted_data, active_goals, completed_goals, failed_goals FROM lead_states WHERE lead_id = $1`,
      [leadId],
      (row) => row.completed_goals.includes('goal_b')
    );
    console.log('State after Msg 2:', res2);
    expect(res2.completed_goals).toContain('goal_b');
    expect(res2.active_goals).toContain('goal_c');

    await page.waitForTimeout(2000);
    await page.screenshot({ path: 'scenario1_msg2_inbox.png' });

    await sendMessage(request, 'Lets schedule a demo next week.');
    const res3 = await waitForDbState(
      `SELECT extracted_data, active_goals, completed_goals, failed_goals FROM lead_states WHERE lead_id = $1`,
      [leadId],
      (row) => row.completed_goals.includes('goal_c')
    );
    console.log('State after Msg 3:', res3);
    expect(res3.completed_goals).toContain('goal_c');

    await page.waitForTimeout(2000);
    await page.screenshot({ path: 'scenario1_msg3_inbox.png' });
  });
});
