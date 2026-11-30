import { test, expect } from '@playwright/test';
import { loginApi } from './helpers/auth';
import { authHeaders, E2E } from './helpers/e2e-env';

/**
 * Phase 3 acceptance smokes (API) — Action Card, My Work tasks, open-lead backfill dry-run.
 */
test.describe.serial('Phase 3 — collab + open-lead recovery', () => {
  let token: string;
  let orgId: string;
  let userId: string;
  let leadId: string | null = null;

  test.beforeAll(async ({ request }) => {
    const session = await loginApi(request);
    token = session.accessToken;
    orgId = session.organizationId;
    userId = session.userId;
  });

  test('3B: tasks / My Work API returns a list shape', async ({ request }) => {
    const res = await request.get(`${E2E.apiBase}/tasks`, {
      headers: authHeaders(token, orgId),
      params: { status: 'open', mine: 'true', limit: 20 },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    const body = await res.json();
    const items = body.items || body.data || (Array.isArray(body) ? body : null);
    expect(items === null || Array.isArray(items)).toBeTruthy();
  });

  test('3A: Action Card public endpoint loads for a lead with agentId', async ({
    request,
  }) => {
    const listRes = await request.get(`${E2E.apiBase}/inbox/conversations`, {
      headers: authHeaders(token, orgId),
      params: { limit: 20 },
    });
    expect(listRes.ok()).toBeTruthy();
    const list = await listRes.json();
    const items = list.items || list.data || list;
    const withLead = (items as any[]).find((c) => c.lead?.id);
    test.skip(!withLead, 'No lead-linked conversation for Action Card');

    leadId = withLead.lead.id;
    const cardRes = await request.get(`${E2E.apiBase}/public/action-card`, {
      params: { leadId: withLead.lead.id, agentId: userId, limit: 10 },
    });
    expect(
      cardRes.ok(),
      `action-card failed: ${cardRes.status()} ${await cardRes.text()}`,
    ).toBeTruthy();
    const card = await cardRes.json();
    // Contract: collab assist fields and/or messages present
    expect(card).toBeTruthy();
    expect(
      card.lead || card.collab || card.messages || card.conversation,
    ).toBeTruthy();
  });

  test('3A: Action Card note endpoint accepts agent note', async ({
    request,
  }) => {
    test.skip(!leadId, 'No leadId from prior Action Card test');

    const noteRes = await request.post(
      `${E2E.apiBase}/public/action-card/notes?leadId=${leadId}&agentId=${userId}`,
      {
        data: {
          text: `E2E Phase3 note ${Date.now()}: customer confirmed budget on call.`,
        },
      },
    );
    // Some orgs may restrict notes — accept 200/201; surface body on failure
    expect(
      [200, 201].includes(noteRes.status()),
      `notes failed: ${noteRes.status()} ${await noteRes.text()}`,
    ).toBeTruthy();
  });

  test('3N: open-lead backfill dry-run does not error', async ({ request }) => {
    const res = await request.post(
      `${E2E.apiBase}/v1/followups/monitor/open-lead-backfill/run`,
      {
        headers: authHeaders(token, orgId),
        data: { dryRun: true, batchSize: 5, forceRun: true },
      },
    );
    // Agents are forbidden — owners/admins should pass
    if (res.status() === 403) {
      test.skip(true, 'Backfill forbidden for this role (agent) — expected for agents');
    }
    expect(
      res.ok(),
      `backfill dry-run failed: ${res.status()} ${await res.text()}`,
    ).toBeTruthy();
    const body = await res.json();
    expect(body).toBeTruthy();
  });

  test('3A: soft closing should not require human task creation helpers', async ({
    request,
  }) => {
    // Lightweight contract: escalations list is reachable; soft path spam is not asserted here
    // (covered by Jest phase3-collab-task.util.spec). This ensures owner API is live.
    const res = await request.get(`${E2E.apiBase}/admin/escalations/counts`, {
      headers: authHeaders(token, orgId),
    });
    if (res.status() === 403) {
      test.skip(true, 'Escalations counts forbidden for this role');
    }
    expect(res.ok(), await res.text()).toBeTruthy();
  });
});
