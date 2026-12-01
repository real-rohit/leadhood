import { test, expect } from '@playwright/test';
import { Client } from 'pg';
import { loginApi } from './helpers/auth';
import { authHeaders, E2E } from './helpers/e2e-env';

/**
 * Phase 2 acceptance smokes (API + DB) — no LLM.
 * Covers §14.1-ish: settings persistence, salesMode on inbox payload,
 * soft Pause AI auto-resume marker.
 */
test.describe.serial('Phase 2 — closing / salesMode / soft pause', () => {
  let token: string;
  let orgId: string;
  let userId: string;
  let db: Client;
  let qualifyProcessId: string;
  let closingProcessId: string;
  let conversationId: string | null = null;
  let leadId: string | null = null;

  test.beforeAll(async ({ request }) => {
    const session = await loginApi(request);
    token = session.accessToken;
    orgId = session.organizationId;
    userId = session.userId;

    db = new Client({ connectionString: E2E.databaseUrl });
    await db.connect();

    const stamp = Date.now();

    const closingRes = await request.post(`${E2E.apiBase}/processes/draft`, {
      headers: authHeaders(token, orgId),
      data: {
        name: `E2E Closing ${stamp}`,
        description: 'Phase 2 E2E closing process',
        nodes: [
          {
            id: 'close_goal_1',
            name: 'Share offer',
            description: 'Share a relevant offer',
            isTerminal: true,
            isRequired: true,
            extractionSchema: {
              type: 'object',
              properties: {
                offerShared: { type: 'boolean', description: 'Offer shared' },
              },
              required: ['offerShared'],
            },
            onSuccess: [],
            onFailure: [],
            maxRetries: 3,
            onMaxRetries: 'skip',
          },
        ],
        edges: [],
        settings: { onProcessComplete: 'keep_ai_active' },
      },
    });
    expect(
      closingRes.ok(),
      `Create closing draft failed: ${await closingRes.text()}`,
    ).toBeTruthy();
    const closing = await closingRes.json();
    closingProcessId = closing.id;

    const qualifyRes = await request.post(`${E2E.apiBase}/processes/draft`, {
      headers: authHeaders(token, orgId),
      data: {
        name: `E2E Qualify ${stamp}`,
        description: 'Phase 2 E2E qualify → closing',
        nodes: [
          {
            id: 'qualify_goal_1',
            name: 'Collect need',
            description: 'Collect customer need',
            isTerminal: true,
            isRequired: true,
            extractionSchema: {
              type: 'object',
              properties: {
                need: { type: 'string', description: 'Need' },
              },
              required: ['need'],
            },
            onSuccess: [],
            onFailure: [],
            maxRetries: 3,
            onMaxRetries: 'skip',
          },
        ],
        edges: [],
        settings: {
          onProcessComplete: 'start_closing_process',
          closingProcessId,
        },
      },
    });
    expect(
      qualifyRes.ok(),
      `Create qualify draft failed: ${await qualifyRes.text()}`,
    ).toBeTruthy();
    const qualify = await qualifyRes.json();
    qualifyProcessId = qualify.id;
  });

  test.afterAll(async () => {
    if (db) await db.end().catch(() => undefined);
  });

  test('2A: process settings persist start_closing_process + closingProcessId', async ({
    request,
  }) => {
    const getRes = await request.get(
      `${E2E.apiBase}/processes/${qualifyProcessId}`,
      { headers: authHeaders(token, orgId) },
    );
    expect(getRes.ok()).toBeTruthy();
    const proc = await getRes.json();
    expect(proc.settings?.onProcessComplete).toBe('start_closing_process');
    expect(proc.settings?.closingProcessId).toBe(closingProcessId);

    const patchRes = await request.patch(
      `${E2E.apiBase}/processes/draft/${qualifyProcessId}`,
      {
        headers: authHeaders(token, orgId),
        data: {
          settings: {
            onProcessComplete: 'start_closing_process',
            closingProcessId,
          },
        },
      },
    );
    expect(
      patchRes.ok(),
      `PATCH settings failed: ${await patchRes.text()}`,
    ).toBeTruthy();

    const again = await (
      await request.get(`${E2E.apiBase}/processes/${qualifyProcessId}`, {
        headers: authHeaders(token, orgId),
      })
    ).json();
    expect(again.settings?.onProcessComplete).toBe('start_closing_process');
    expect(again.settings?.closingProcessId).toBe(closingProcessId);
  });

  test('2A: inbox payload exposes salesMode=closing for active conversation', async ({
    request,
  }) => {
    const listRes = await request.get(`${E2E.apiBase}/inbox/conversations`, {
      headers: authHeaders(token, orgId),
      params: { limit: 20 },
    });
    expect(listRes.ok(), await listRes.text()).toBeTruthy();
    const list = await listRes.json();
    const items = list.items || list.data || list;
    expect(Array.isArray(items)).toBeTruthy();
    test.skip(items.length === 0, 'No conversations in org to seed salesMode');

    const conv = items[0];
    conversationId = conv.id;
    leadId = conv.lead?.id || null;
    test.skip(!leadId, 'Conversation has no linked lead');

    await db.query(
      `UPDATE lead_states
       SET runtime_context = COALESCE(runtime_context, '{}'::jsonb) || $2::jsonb,
           active_goals = COALESCE(active_goals, '[]'::jsonb),
           updated_at = NOW()
       WHERE lead_id = $1`,
      [
        leadId,
        JSON.stringify({
          salesMode: 'closing',
          closingProcessId,
        }),
      ],
    );

    // Ensure at least one active goal id for closingSellAllowed semantics
    await db.query(
      `UPDATE lead_states
       SET active_goals = CASE
         WHEN active_goals IS NULL OR active_goals = '[]'::jsonb
           THEN '["close_goal_1"]'::jsonb
         ELSE active_goals
       END
       WHERE lead_id = $1`,
      [leadId],
    );

    const detailList = await request.get(`${E2E.apiBase}/inbox/conversations`, {
      headers: authHeaders(token, orgId),
      params: { limit: 50 },
    });
    const detail = await detailList.json();
    const found = (detail.items || detail.data || detail).find(
      (c: any) => c.id === conversationId,
    );
    expect(found).toBeTruthy();
    expect(found.lead?.leadState?.runtimeContext?.salesMode).toBe('closing');
  });

  test('Pause AI soft-pause sets aiAutoResumeAt (no silent forever pause)', async ({
    request,
  }) => {
    test.skip(!conversationId, 'No conversation from prior test');

    // Ensure AI is active before pause
    await db.query(
      `UPDATE conversations
       SET ai_status = 'active',
           ai_auto_resume_at = NULL,
           ai_pause_reason = NULL,
           escalation_category = NULL,
           updated_at = NOW()
       WHERE id = $1 AND organization_id = $2`,
      [conversationId, orgId],
    );

    const pauseRes = await request.post(
      `${E2E.apiBase}/inbox/conversations/${conversationId}/pause-ai`,
      {
        headers: authHeaders(token, orgId),
        data: { reason: 'Manually paused by user' },
      },
    );
    expect(
      pauseRes.ok(),
      `pause-ai failed: ${pauseRes.status()} ${await pauseRes.text()}`,
    ).toBeTruthy();
    const paused = await pauseRes.json();
    expect(paused.aiStatus).toBe('paused_by_human');
    expect(paused.aiAutoResumeAt).toBeTruthy();
    const resumeAt = new Date(paused.aiAutoResumeAt).getTime();
    expect(resumeAt).toBeGreaterThan(Date.now());
    expect(paused.aiPauseReason || '').toMatch(/auto-resumes/i);

    // Cleanup: resume so we don't leave chats stuck in local/staging smoke
    const resumeRes = await request.post(
      `${E2E.apiBase}/inbox/conversations/${conversationId}/resume-ai`,
      {
        headers: authHeaders(token, orgId),
        data: { force: true, skipMessageReplay: true },
      },
    );
    // force resume may still fail on passive instance — soft assert
    if (resumeRes.ok()) {
      const resumed = await resumeRes.json();
      expect(resumed.aiStatus === 'active' || !resumed.aiAutoResumeAt).toBeTruthy();
    }
  });

  test('legacy handoff setting still accepted on process draft', async ({
    request,
  }) => {
    const patchRes = await request.patch(
      `${E2E.apiBase}/processes/draft/${qualifyProcessId}`,
      {
        headers: authHeaders(token, orgId),
        data: {
          settings: { onProcessComplete: 'handoff_with_closing' },
        },
      },
    );
    expect(patchRes.ok()).toBeTruthy();
    const getRes = await request.get(
      `${E2E.apiBase}/processes/${qualifyProcessId}`,
      { headers: authHeaders(token, orgId) },
    );
    const proc = await getRes.json();
    expect(proc.settings?.onProcessComplete).toBe('handoff_with_closing');

    // restore closing mode for leftover draft
    await request.patch(`${E2E.apiBase}/processes/draft/${qualifyProcessId}`, {
      headers: authHeaders(token, orgId),
      data: {
        settings: {
          onProcessComplete: 'start_closing_process',
          closingProcessId,
        },
      },
    });
  });
});
