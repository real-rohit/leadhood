import { test, expect } from '@playwright/test';
import { Client } from 'pg';
import { loginApi, loginUi } from './helpers/auth';
import { E2E } from './helpers/e2e-env';

/**
 * Phase 2–3 UI shell smokes — process settings, closing badge, pause, My Work.
 */
test.describe.serial('Phase 2–3 UI smoke', () => {
  let session: Awaited<ReturnType<typeof loginApi>>;
  let db: Client;
  let processId: string | null = null;
  let conversationId: string | null = null;
  let leadId: string | null = null;

  test.beforeAll(async ({ request }) => {
    session = await loginApi(request);
    db = new Client({ connectionString: E2E.databaseUrl });
    await db.connect();

    // Find a draft/published process to open settings on
    const procs = await request.get(`${E2E.apiBase}/processes`, {
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'x-organization-id': session.organizationId,
      },
      params: { page: 1, limit: 10 },
    });
    if (procs.ok()) {
      const body = await procs.json();
      const list = body.data || body.items || body;
      if (Array.isArray(list) && list.length > 0) {
        processId = list[0].id;
      }
    }

    const convs = await request.get(`${E2E.apiBase}/inbox/conversations`, {
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'x-organization-id': session.organizationId,
      },
      params: { limit: 10 },
    });
    if (convs.ok()) {
      const body = await convs.json();
      const items = body.items || body.data || body;
      const withLead = Array.isArray(items)
        ? items.find((c: any) => c.lead?.id)
        : null;
      if (withLead) {
        conversationId = withLead.id;
        leadId = withLead.lead.id;
        await db.query(
          `UPDATE lead_states
           SET runtime_context = COALESCE(runtime_context, '{}'::jsonb) || '{"salesMode":"closing"}'::jsonb
           WHERE lead_id = $1`,
          [leadId],
        );
        await db.query(
          `UPDATE conversations
           SET ai_status = 'active', ai_auto_resume_at = NULL, updated_at = NOW()
           WHERE id = $1`,
          [conversationId],
        );
      }
    }
  });

  test.afterAll(async () => {
    if (db) await db.end().catch(() => undefined);
  });

  test('Process settings UI shows Start closing process option', async ({
    page,
  }) => {
    test.skip(!processId, 'No process available in org');
    await loginUi(page, session);
    await page.goto(`${E2E.webBase}/dashboard/processes/${processId}`);
    await page.getByLabel('Process settings').click();
    await expect(
      page.getByRole('dialog').getByText('Process settings'),
    ).toBeVisible({ timeout: 15_000 });
    // Option lives in a Mantine Select dropdown — open it first
    await page.getByRole('dialog').getByLabel('Completion behavior').click();
    await expect(
      page.getByRole('option', {
        name: 'Start closing process (AI keeps selling)',
      }),
    ).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
  });

  test('Inbox shows Closing salesMode badge when seeded', async ({ page }) => {
    test.skip(!conversationId, 'No conversation with lead');
    await loginUi(page, session);
    await page.goto(
      `${E2E.webBase}/dashboard/inbox?conversationId=${conversationId}`,
    );
    await expect(page.getByText('Closing', { exact: true })).toBeVisible({
      timeout: 20_000,
    });
  });

  test('Pause AI soft-pause shows auto-resume badge', async ({ page }) => {
    test.skip(!conversationId, 'No conversation');
    await loginUi(page, session);
    await page.goto(
      `${E2E.webBase}/dashboard/inbox?conversationId=${conversationId}`,
    );
    const pauseBtn = page.getByRole('button', { name: /Pause AI/i });
    await expect(pauseBtn).toBeVisible({ timeout: 20_000 });
    await pauseBtn.click();
    await expect(
      page.getByText(/AI Paused \(auto-resume\)|auto-resumes/i).first(),
    ).toBeVisible({ timeout: 15_000 });

    // Resume if button available
    const resumeBtn = page.getByRole('button', {
      name: /Resume AI|Guide AI/i,
    });
    if (await resumeBtn.isVisible().catch(() => false)) {
      // Prefer simple resume path when guide modal would open
      const label = await resumeBtn.textContent();
      if (label && /Guide AI/i.test(label)) {
        await resumeBtn.click();
        const modalResume = page.getByRole('button', {
          name: /Resume|Return to AI|Confirm/i,
        });
        if (await modalResume.first().isVisible().catch(() => false)) {
          await modalResume.first().click();
        }
      } else {
        await resumeBtn.click();
      }
    }
  });

  test('Tasks / My Work page loads', async ({ page }) => {
    await loginUi(page, session);
    await page.goto(`${E2E.webBase}/dashboard/tasks`);
    await expect(page).toHaveURL(/\/dashboard\/tasks/);
    // Page should render without crash — heading or empty state
    await expect(
      page.getByText(/Tasks|My Work|No tasks|Open|Pending/i).first(),
    ).toBeVisible({ timeout: 20_000 });
  });
});
