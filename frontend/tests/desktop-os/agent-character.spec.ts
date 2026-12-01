import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { askAgent, mocks, openDesktop } from './customize-helpers';
import { E2E } from '../helpers/e2e-env';

// The agent's character on the desktop: its face and moods, its name everywhere (super admin
// setting), presence, the welcome-back summary, one polite nudge, and the AI employees' faces.
const SHOTS = resolve(__dirname, '../../../docs/design/screens/agent-character');
mkdirSync(SHOTS, { recursive: true });

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const face = (page: Page) => page.getByTestId('agent-face');
const presence = (page: Page) => page.getByTestId('agent-presence').first();

/** No approvals and no nudges unless a test brings its own (so the face rests on idle). */
async function calm(page: Page) {
  await page.route(/\/api\/v1\/approvals(\?|$)/, (r) => r.fulfill(json([])));
  await page.route(/\/api\/assistant\/nudges(\?|$)/, (r) => r.fulfill(json({ items: [] })));
}

test.describe('Agent character', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('Veda greets by name with today’s real numbers, and the face rests idle', async ({ page }) => {
    await openDesktop(page, {}, calm);
    await expect(face(page)).toHaveAttribute('data-mood', 'idle');
    await expect(page.getByRole('heading', { level: 1 })).toContainText("I'm Veda");
    // Fixture: 5 overdue follow-ups.
    await expect(page.getByTestId('agent-greeting-sub')).toContainText('5 late follow-ups');
    await expect(page.getByTestId('tray-presence')).toHaveAttribute('aria-label', 'Talk to Veda');
    // Chips come from the real numbers.
    await expect(page.getByText('Late follow-ups (5)')).toBeVisible();
    await page.locator('.vq-agent2__hello').screenshot({ path: `${SHOTS}/hero-idle.png` });
  });

  test('a super admin rename shows everywhere the agent is named', async ({ page }) => {
    await openDesktop(page, {}, async (p) => {
      await calm(p);
      await p.route(/\/api\/agent-identity(\?|$)/, (r) => r.fulfill(json({ name: 'Tara', hue: 'success', glow: 'soft', eyes: 'wide', persona: '', greeting: 'warm' })));
    });
    await expect(page.getByRole('heading', { level: 1 })).toContainText("I'm Tara");
    await expect(page.getByTestId('tray-presence')).toHaveAttribute('aria-label', 'Talk to Tara');
    await expect(page.getByTestId('agent-orb').first()).toHaveAttribute('aria-label', 'Tara, your AI agent');
  });

  test('moods follow real agent state: thinking, working with progress, then success', async ({ page }) => {
    await openDesktop(page, {}, async (p) => {
      await calm(p);
      // A slow answer, so "thinking" can be seen.
      await p.route(/\/api\/assistant\/chat$/, async (r) => {
        await new Promise((res) => setTimeout(res, 2500));
        await r.fulfill(json({ messages: [{ id: 'a1', role: 'assistant', text: 'Here you go.', blocks: [], createdAt: new Date().toISOString() }] }));
      });
    });
    await askAgent(page, 'what happened with Meena yesterday?');
    await expect(presence(page)).toHaveAttribute('data-mood', 'thinking', { timeout: 5000 });
    await page.locator('.vq-agent2__compose').screenshot({ path: `${SHOTS}/presence-thinking.png` });
    await expect(page.getByText('Here you go.').first()).toBeAttached({ timeout: 10_000 });

    await askAgent(page, 'open leads, open tasks and dark mode');
    await expect(presence(page)).toHaveAttribute('data-mood', 'working', { timeout: 5000 });
    await expect(presence(page).getByTestId('face-progress')).toBeAttached();
    await expect(page.getByTestId('agent-plan').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
    await expect(presence(page)).toHaveAttribute('data-mood', 'success', { timeout: 3000 });
    // Each Desktop step shows a live action card with undo.
    await expect(page.getByTestId('agent-action-card').first()).toBeVisible();
  });

  test('something urgent: a calm amber "needs you", one nudge, and the quiet switch', async ({ page }) => {
    const m = await openDesktop(page, {}, async (p) => {
      await p.route(/\/api\/v1\/approvals(\?|$)/, (r) => r.fulfill(json([])));
      await p.route(/\/api\/assistant\/nudges(\?|$)/, (r) =>
        r.fulfill(
          json({
            items: [
              { key: 'n1', kind: 'reply_waiting', urgency: 'urgent', title: 'Meena Joshi is waiting for her quote', kindLabel: 'Reply waiting' },
              { key: 'n2', kind: 'overdue_task', urgency: 'info', title: 'Call back Ravi', kindLabel: 'Task' },
            ],
          }),
        ),
      );
    });
    await expect(presence(page)).toHaveAttribute('data-mood', 'alert');
    await expect(page.getByTestId('agent-nudge')).toHaveCount(1);
    await expect(page.getByTestId('agent-nudge')).toContainText('Meena Joshi is waiting for her quote');
    await page.getByTestId('agent-nudge').screenshot({ path: `${SHOTS}/nudge-alert.png` });
    await page.getByTestId('agent-nudge-quiet').click();
    await expect(page.getByTestId('agent-nudge')).toHaveCount(0);
    await expect.poll(() => m.serverPrefs().notifications?.agentNudges, { timeout: 10_000 }).toBe(false);
  });

  test('welcome back: what the agent did while you were away', async ({ page }) => {
    const { USER_ID } = await mocks();
    await openDesktop(page, {}, async (p) => {
      await calm(p);
      await p.addInitScript((uid) => localStorage.setItem(`vq.agent.lastSeen.${uid}`, String(Date.now() - 3 * 3600_000)), USER_ID);
      const at = new Date().toISOString();
      await p.route(/\/api\/assistant\/brain\/[^/]+\/history(\?|$)/, (r) =>
        r.fulfill(
          json({
            items: [
              { id: 'h1', at, kind: 'message_sent', title: 'Replied to Meena', leadId: 'l1', leadName: 'Meena Joshi', outcome: 'sent' },
              { id: 'h2', at, kind: 'message_sent', title: 'Replied to Ravi', leadId: 'l2', leadName: 'Ravi Kumar', outcome: 'done' },
              { id: 'h3', at, kind: 'message_sent', title: 'Replied to Meena again', leadId: 'l1', leadName: 'Meena Joshi', outcome: 'done' },
              { id: 'h4', at, kind: 'followup_created', title: 'Follow-up for Ravi', leadId: 'l2', outcome: 'done' },
              { id: 'h5', at, kind: 'quote', title: 'Quote for Sunil', leadId: 'l3', outcome: 'proposed' },
            ],
            nextCursor: null,
          }),
        ),
      );
    });
    const away = page.getByTestId('agent-away');
    await expect(away).toBeVisible({ timeout: 15_000 });
    await expect(away).toContainText('Welcome back, Ankit');
    await expect(away).toContainText('replied to 2 leads');
    await expect(away).toContainText('set 1 follow-up.');
    await expect(away).toContainText('1 needs your OK');
    await away.screenshot({ path: `${SHOTS}/welcome-back.png` });
  });

  test('AI employees have their own living faces in the dock, on their desktop and in their chat', async ({ page }) => {
    await openDesktop(page, {}, calm);
    const dockFaces = page.getByTestId('employee-side-dock').getByTestId('employee-face');
    await expect(dockFaces.first()).toBeVisible();
    expect(await dockFaces.count()).toBeGreaterThanOrEqual(3);
    // Each one is its own: a stable, different face per employee.
    const arjun = page.getByTestId('employee-dock-emp-arjun').getByTestId('employee-face');
    await expect(arjun).toHaveAttribute('data-employee', 'emp-arjun');
    await page.getByTestId('employee-side-dock').screenshot({ path: `${SHOTS}/employee-dock.png` });

    await page.getByTestId('employee-dock-emp-arjun').click();
    const desk = page.getByTestId('employee-desktop-emp-arjun');
    await expect(desk.getByTestId('employee-face').first()).toBeVisible();
    // Their chat: their face next to what they said.
    await expect(desk.getByTestId('employee-avatar-face').first()).toBeAttached({ timeout: 15_000 });
    await desk.screenshot({ path: `${SHOTS}/employee-desktop.png` });
  });
});

test.describe('Agent identity (super admin)', () => {
  test('the System Console previews every mood and saves one name for every workspace', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const saved: unknown[] = [];
    const m = await mocks();
    await m.installMocks(page);
    await page.route(/\/api\/auth\/me$/, (r) => r.fulfill(json({ ...profileOf(), isSuperAdmin: true })));
    await page.route(/\/api\/admin\/agent-identity(\?|$)/, async (r) => {
      if (r.request().method() === 'PUT') {
        saved.push(r.request().postDataJSON());
        return r.fulfill(json({ ...(r.request().postDataJSON() as object) }));
      }
      return r.fulfill(json({ name: 'Veda', hue: 'primary', glow: 'soft', eyes: 'soft', persona: 'Warm and calm.', greeting: 'warm' }));
    });
    await page.goto(`${E2E.webBase}/admin/agent-identity`, { waitUntil: 'domcontentloaded' });
    const preview = page.getByTestId('agent-identity-preview');
    await expect(preview).toBeVisible({ timeout: 120_000 });
    await expect(preview.locator('svg.vq-face')).toHaveCount(8);
    // One picture per expression for the owner (docs/design/screens/agent-character).
    const moods = ['idle', 'listening', 'thinking', 'working', 'speaking', 'success', 'alert', 'sleep'];
    for (const mood of moods) await preview.locator(`svg.vq-face[data-mood="${mood}"]`).screenshot({ path: `${SHOTS}/face-${mood}.png` });
    await preview.screenshot({ path: `${SHOTS}/all-moods.png` });

    await page.getByTestId('agent-identity-name').fill('Tara');
    await page.getByTestId('agent-identity-save').click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ name: 'Tara' });
  });

  test('the robot never leaves the screen: a mini robot docks in when the big one scrolls away', async ({ page }) => {
    await openDesktop(page, {}, calm);
    await expect(face(page)).toBeInViewport();
    await expect(page.getByTestId('agent-mini')).toHaveCount(0);
    // Make the desktop taller than the screen and scroll the big robot away.
    await page.evaluate(() => {
      const s = document.querySelector('.vq-surface') as HTMLElement;
      const pad = document.createElement('div');
      pad.style.height = '220vh';
      s.appendChild(pad);
      s.scrollTop = s.scrollHeight;
    });
    const mini = page.getByTestId('agent-mini');
    await expect(mini).toBeVisible();
    await expect(mini.locator('svg.vq-face')).toBeInViewport();
    await page.screenshot({ path: `${SHOTS}/robot-mini-docked.png` });
    // Tap it: back to the big robot, and the mini one steps away.
    await page.getByTestId('agent-mini-button').click();
    await expect(face(page)).toBeInViewport({ ratio: 0.9 });
    await expect(mini).toHaveCount(0);
  });

  test('a short screen never clips the robot: it shrinks and stays whole', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await openDesktop(page, {}, calm);
    await expect(face(page)).toBeInViewport({ ratio: 1 });
    const box = await face(page).boundingBox();
    expect(box?.height).toBeLessThanOrEqual(80);
    await expect(page.getByTestId('agent-mini')).toHaveCount(0);
  });

  test('the dock chat shows the robot in its head and next to each answer', async ({ page }) => {
    await openDesktop(page, {}, calm);
    await page.locator('[data-dock-app="agent"]').hover();
    await expect(page.getByTestId('agent-pop-face')).toBeVisible();
    await expect(page.locator('.vq-pop2__body').getByTestId('agent-row-face').first()).toBeVisible();
  });
});

function profileOf() {
  return {
    id: 'user-owner-1',
    email: 'owner@example.com',
    name: 'Ankit Sharma',
    role: 'owner',
    organizationId: 'org-demo-1',
    organizationName: 'Stone Expert',
    organizationTimezone: 'Asia/Kolkata',
    grantedPermissions: [],
    orgModules: { workspaceType: 'business', off: [] },
    subscription: { status: 'active', plan: 'growth' },
    onboardingSummary: { locked: false, needsOrgSetup: false, needsUserTour: false },
  };
}
