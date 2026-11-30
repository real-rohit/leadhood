import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Super Admin → Onboarding flow (System Console page + Desktop app) and the welcome screens a
 * member sees, API mocked (no backend or DB). Needs `next dev` on E2E_WEB_URL:
 *   E2E_WEB_URL=http://localhost:<port> npx playwright test tests/onboarding-flow.mock.spec.ts --trace off
 */
type Mocks = { installMocks: (page: Page, opts?: { desktop?: boolean }) => Promise<void>; profile: Record<string, unknown> };
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Mocks>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'desktop-os', 'fixtures.mjs')).href);

test.use({ ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}) });

const now = new Date().toISOString();
const step = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id,
  title,
  goal: `${title} goal`,
  questions: [],
  instructions: '',
  tone: '',
  required: false,
  enabled: true,
  when: null,
  statusSteps: [],
  completion: { answers: [], check: null, mode: 'all' },
  skip: { whenDone: true, industries: [], onlyIndustries: [], whenOwnerSays: true },
  actions: [],
  tools: [],
  settings: [],
  ...extra,
});
const flow = {
  schemaVersion: 2,
  intro: 'You are their setup guide.',
  tone: 'One short question per message.',
  greeting: '',
  goalStepId: '',
  steps: [
    step('whatsapp', 'WhatsApp', { required: true, statusSteps: ['whatsapp_connected'], tools: ['create_whatsapp_instance'], questions: [{ id: 'q1', text: 'Official or QR?', help: '', type: 'choice', options: ['Official', 'QR'], required: true, when: null, validation: {}, writes: null }] }),
    step('business', 'Business'),
    step('team', 'Team'),
  ],
  ui: { welcome: [], checklist: { title: '', subtitle: '', hidden: [], order: [] }, tour: [] },
};
const view = (over: Record<string, unknown> = {}) => ({
  variantId: null,
  draft: null,
  draftUpdatedAt: null,
  draftUpdatedBy: null,
  published: flow,
  version: 2,
  publishedAt: now,
  publishedBy: 'u',
  working: flow,
  usesBuiltin: false,
  history: [
    { version: 2, publishedAt: now, publishedBy: 'u', note: 'Shorter', steps: 3 },
    { version: 1, publishedAt: now, publishedBy: 'u', note: '', steps: 6 },
  ],
  variants: [{ id: 'v_stone1', name: 'Stone traders', industries: ['marble'], plans: [], organizationIds: [], version: 1, live: true, hasDraft: false }],
  experiments: [],
  meta: {
    checklistSteps: ['whatsapp_connected', 'company_profile', 'business_identity', 'invite_team'],
    tools: [{ name: 'create_whatsapp_instance', auto: true }],
    allTools: [
      { name: 'create_whatsapp_instance', readOnly: false, destructive: false },
      { name: 'list_categories', readOnly: true, destructive: false },
      { name: 'delete_lead', readOnly: false, destructive: true },
    ],
    builtin: flow,
  },
  ...over,
});

type Calls = { method: string; path: string; body: unknown }[];

async function install(page: Page, ui?: Record<string, unknown>) {
  const { installMocks, profile } = await loadMocks();
  await installMocks(page, { desktop: false });
  const calls: Calls = [];
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/localhost:4000\/api\/auth\/me/, (route) => json(route, { ...profile, isSuperAdmin: true }));
  await page.route(/localhost:4000\/api\/admin\/organizations(\?|$)/, (route) => json(route, { organizations: [{ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Stone Expert' }] }));
  await page.route(/localhost:4000\/api\/onboarding-flow\/ui/, (route) =>
    json(route, ui ?? { live: false, welcome: [], checklist: null, tour: [], welcomeSeen: true }),
  );
  await page.route(/localhost:4000\/api\/admin\/onboarding-flow/, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = null;
    }
    calls.push({ method: req.method(), path, body });
    if (path.endsWith('/preview'))
      return json(route, {
        prompt: 'ONBOARDING MODE. You are their setup guide.\nOrder:\n1. WhatsApp [stepId whatsapp] (required).',
        plan: [
          { id: 'whatsapp', title: 'WhatsApp', state: 'done', reason: 'Already set up' },
          { id: 'business', title: 'Business', state: 'todo', reason: null },
          { id: 'team', title: 'Team', state: 'skipped', reason: 'Only when: plan in ["growth"]' },
        ],
        tools: ['create_whatsapp_instance'],
        reply: (body as { messages?: unknown[] })?.messages?.length ? 'Hi! Official WhatsApp or QR?\nOptions: Official | QR' : null,
        replyError: null,
        as: null,
        ui: { welcome: [], tour: [] },
      });
    if (path.endsWith('/analytics'))
      return json(route, {
        workspaces: 4,
        overall: {
          started: 4,
          completed: 1,
          completionRate: 25,
          medianHoursToComplete: 2,
          steps: [
            { id: 'whatsapp', title: 'WhatsApp', reached: 4, done: 3, skipped: 0, dropped: 1, dropRate: 25 },
            { id: 'business', title: 'Business', reached: 3, done: 1, skipped: 0, dropped: 2, dropRate: 66.7 },
          ],
        },
        byArm: [],
      });
    if (path.endsWith('/export')) return json(route, { format: 'ventaiq.onboarding-flow', schemaVersion: 2, flow });
    if (req.method() === 'PUT' && path.endsWith('/draft')) return json(route, view({ draft: (body as { flow: unknown }).flow, draftUpdatedAt: now, working: (body as { flow: unknown }).flow }));
    if (path.endsWith('/publish')) return json(route, view({ version: 3 }));
    return json(route, view());
  });
  return calls;
}

async function open(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await expect(page.getByTestId('onboarding-flow-editor')).toBeVisible({ timeout: 120_000 });
}

test.describe('Super Admin onboarding flow', () => {
  test.setTimeout(300_000);

  test('steps, editing, save draft and publish', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const calls = await install(page);
    await open(page, '/admin/onboarding-flow');
    await expect(page.getByTestId('onboarding-flow-step-whatsapp')).toBeVisible();
    await expect(page.getByTestId('onboarding-flow-question-q1')).toBeVisible();
    await page.getByTestId('onboarding-flow-step-business').click();
    await page.getByTestId('onboarding-flow-step-title').fill('Business basics');
    await expect(page.getByTestId('onboarding-flow-dirty')).toBeVisible();
    await page.getByTestId('onboarding-flow-save').click();
    await expect.poll(() => calls.some((c) => c.method === 'PUT' && c.path.endsWith('/draft'))).toBe(true);
    const saved = calls.find((c) => c.method === 'PUT')!.body as { flow: { steps: { title: string }[] } };
    expect(saved.flow.steps[1].title).toBe('Business basics');
    await page.getByTestId('onboarding-flow-publish').click();
    await page.getByTestId('onboarding-flow-publish-confirm').click();
    await expect.poll(() => calls.some((c) => c.path.endsWith('/publish'))).toBe(true);
    await page.screenshot({ path: 'test-results/onboarding-flow-steps.png', fullPage: true });
    expect(errors).toEqual([]);
  });

  test('preview plan and a test chat reply', async ({ page }) => {
    await install(page);
    await open(page, '/admin/onboarding-flow');
    await page.getByRole('tab', { name: /Preview/ }).click();
    await page.getByTestId('onboarding-flow-preview-run').click();
    await expect(page.getByText('Skipped for this industry')).toBeVisible();
    await page.getByTestId('onboarding-flow-chat-input').fill('Hi, I just signed up');
    await page.getByTestId('onboarding-flow-chat-input').press('Enter');
    await expect(page.getByTestId('onboarding-flow-chat')).toContainText('Official WhatsApp or QR?');
    await page.screenshot({ path: 'test-results/onboarding-flow-preview.png', fullPage: true });
  });

  test('history, screens, A/B, analytics and JSON tabs render', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await install(page);
    await open(page, '/admin/onboarding-flow');
    await page.getByRole('tab', { name: /History/ }).click();
    await expect(page.getByTestId('onboarding-flow-history')).toContainText('Shorter');
    await page.getByRole('tab', { name: 'Screens' }).click();
    await expect(page.getByTestId('onboarding-flow-screens')).toBeVisible();
    await page.getByRole('tab', { name: /A\/B/ }).click();
    await expect(page.getByTestId('onboarding-flow-ab')).toBeVisible();
    await page.getByRole('tab', { name: 'Analytics' }).click();
    await expect(page.getByTestId('onboarding-flow-analytics')).toContainText('66.7%');
    await page.screenshot({ path: 'test-results/onboarding-flow-analytics.png', fullPage: true });
    await page.getByRole('tab', { name: 'JSON' }).click();
    await page.getByRole('button', { name: 'Export this flow' }).click();
    await expect(page.getByTestId('onboarding-flow-json').locator('textarea')).toHaveValue(/ventaiq\.onboarding-flow/);
    expect(errors).toEqual([]);
  });

  test('phone width: no sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await install(page);
    await open(page, '/admin/onboarding-flow');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await page.screenshot({ path: 'test-results/onboarding-flow-phone.png', fullPage: true });
  });

  test('members see the published welcome screens once', async ({ page }) => {
    let seen = 0;
    await install(page, { live: true, welcome: [{ id: 's1', title: 'Welcome to Stone Expert', body: 'Two minutes to set up.', imageUrl: '', cta: '' }], checklist: null, tour: [], welcomeSeen: false });
    await page.route(/localhost:4000\/api\/onboarding-flow\/ui\/welcome-seen/, (route) => {
      seen++;
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await expect(page.getByTestId('onboarding-welcome')).toContainText('Welcome to Stone Expert', { timeout: 120_000 });
    await page.getByTestId('onboarding-welcome-next').click();
    await expect(page.getByTestId('onboarding-welcome')).toBeHidden();
    await expect.poll(() => seen).toBe(1);
  });
});
