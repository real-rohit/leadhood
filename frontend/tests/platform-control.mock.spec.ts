import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Super Admin → Platform Control, the tenant's VentaIQ access page, the "inside this org" banner
 * and the Super Admin desktop, API mocked (no backend or DB). Needs `next dev` on E2E_WEB_URL:
 *   npx playwright test tests/platform-control.mock.spec.ts --trace off
 */
type Mocks = { installMocks: (page: Page, opts?: { desktop?: boolean }) => Promise<void>; profile: Record<string, unknown> };
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Mocks>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'desktop-os', 'fixtures.mjs')).href);

test.use({
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

const now = new Date().toISOString();
const TPL = '7d1c0e7a-1111-4b11-8b11-111111111111';
const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const pulse = {
  generatedAt: now,
  tenants: { total: 14, active: 9, trial: 3, expired: 1, suspended: 1, other: 0 },
  signups: { last7Days: 4, last30Days: 11 },
  aiSpendUsd: { today: 3.25, last30Days: 88 },
  errors: { toolErrors24h: 2, failedPushes: 1 },
  accessEvents7d: 6,
};
const areas = [
  { key: 'ai_employee', label: 'AI employees', group: 'ai', kind: 'item', fields: ['name', 'title', 'job', 'duties', 'tools', 'avatar', 'preset', 'dailyBudgetUsd'], tools: { create: 'create_ai_employee', update: 'update_ai_employee', read: 'get_ai_employee' } },
  { key: 'followup_rule', label: 'Follow-up rules', group: 'sales', kind: 'item', fields: ['name', 'delayHours'], tools: { create: 'create_followup_rule', update: 'update_followup_rule', read: 'list_followup_rules' } },
  { key: 'document_settings', label: 'Document settings', group: 'operations', kind: 'settings', fields: ['companyName'], tools: { create: null, update: 'update_document_settings', read: 'get_document_settings' } },
];
const template = {
  id: TPL, area: 'ai_employee', areaLabel: 'AI employees', name: 'Follow-up desk', description: 'Chases overdue follow-ups',
  currentVersion: 2, archivedAt: null, updatedAt: now, tenants: 2, linked: 1, behind: 1, failed: 0,
};
const detail = {
  template: { ...template, kind: 'item' },
  fields: areas[0].fields,
  versions: [
    { id: 'v2', version: 2, payload: { name: 'Riya', job: 'Chase follow-ups and missed calls' }, note: 'calls too', createdAt: now },
    { id: 'v1', version: 1, payload: { name: 'Riya', job: 'Chase overdue follow-ups' }, note: null, createdAt: now },
  ],
  assignments: [
    { id: 'as-a', organizationId: ORG_A, organizationName: 'Stone Expert', mode: 'linked', version: 2, targetId: 'emp-9', overrides: ['dailyBudgetUsd'], status: 'active', error: null, lastAppliedAt: now },
    { id: 'as-b', organizationId: ORG_B, organizationName: 'Marble Hub', mode: 'copy', version: 1, targetId: 'emp-3', overrides: [], status: 'active', error: null, lastAppliedAt: now },
  ],
};
const tenants = [
  { id: ORG_A, name: 'Stone Expert', slug: 'stone-expert', createdAt: now, subscription: { status: 'active', plan: 'growth' }, membersCount: 8, leads7d: 40, messages7d: 900, lastActivityAt: now, whatsapp: { total: 2, connected: 2 }, aiCost30d: 12.5, owners: [], leadsTotal: 400 },
  { id: ORG_B, name: 'Marble Hub', slug: 'marble-hub', createdAt: now, subscription: { status: 'trial', plan: 'trial' }, membersCount: 2, leads7d: 3, messages7d: 20, lastActivityAt: now, whatsapp: { total: 1, connected: 0 }, aiCost30d: 0.4, owners: [], leadsTotal: 12 },
];
const logItems = [
  { id: 'l1', organizationId: ORG_A, organizationName: 'Stone Expert', channel: 'template', action: 'template.update', summary: null, success: true, metadata: { templateName: 'Follow-up desk', area: 'ai_employee', version: 2 }, createdAt: now, actorName: 'Platform Owner' },
  { id: 'l2', organizationId: ORG_A, organizationName: 'Stone Expert', channel: 'mcp', action: 'update_document_settings', summary: null, success: true, metadata: {}, createdAt: now, actorName: 'Platform Owner' },
  { id: 'l3', organizationId: ORG_B, organizationName: 'Marble Hub', channel: 'web', action: 'PATCH /api/leads/:id', summary: null, success: true, metadata: {}, createdAt: now, actorName: 'Platform Owner' },
];

type Calls = { method: string; path: string; body: unknown }[];

const PREVIEW_A = { organizationId: ORG_A, organizationName: 'Stone Expert', op: 'update', changes: ['job'], kept: ['dailyBudgetUsd'], mode: 'linked', version: 2, ok: true, fromVersion: 1, fromMode: 'linked' };
const PREVIEW_B = { organizationId: ORG_B, organizationName: 'Marble Hub', op: 'create', changes: ['name', 'job'], kept: [], mode: 'linked', version: 2, ok: true, fromVersion: null, fromMode: null };
let marbleRetried = false;

async function installPlatform(page: Page, opts: { desktop?: boolean; profile?: Record<string, unknown> } = {}) {
  const { installMocks, profile } = await loadMocks();
  await installMocks(page, { desktop: opts.desktop ?? false });
  const me = { ...profile, isSuperAdmin: true, ...(opts.profile ?? {}) };
  const calls: Calls = [];
  marbleRetried = false;
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  // Registered after installMocks, so these win for their paths.
  await page.route(/localhost:4000\/api\/auth\/me/, (route) => json(route, me));
  await page.route(/localhost:4000\/api\/admin\/organizations(\?|$)/, (route) => json(route, { organizations: tenants }));
  await page.route(/localhost:4000\/api\/platform-access-log/, (route) => json(route, { items: logItems.filter((i) => i.organizationId === ORG_A), nextBefore: null }));
  await page.route(/localhost:4000\/api\/platform-control\//, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/platform-control/, '');
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      /* no body */
    }
    calls.push({ method: req.method(), path, body });
    if (path === '/pulse') return json(route, pulse);
    if (path === '/areas') return json(route, { areas });
    if (path === '/templates' && req.method() === 'GET') return json(route, { templates: [template] });
    if (path === '/templates' && req.method() === 'POST') return json(route, { templateId: TPL, version: 1, ignoredFields: [] });
    if (path === `/templates/${TPL}`) return json(route, detail);
    if (path.endsWith('/preview'))
      return json(route, {
        version: 2,
        mode: 'linked',
        results: [
          PREVIEW_A,
          PREVIEW_B,
        ],
      });
    if (path.endsWith('/push')) {
      // One tenant per request: answer for the tenant asked for (Marble Hub fails once).
      const org = (body as { organizationIds?: string[] })?.organizationIds?.[0];
      const base = org === ORG_A ? PREVIEW_A : PREVIEW_B;
      const failNow = org === ORG_B && !marbleRetried;
      if (org === ORG_B) marbleRetried = true;
      const r = failNow ? { ...base, ok: false, changes: [], kept: [], error: 'AI Employees is turned off for this organization' } : base;
      return json(route, { applied: r.ok ? 1 : 0, failed: r.ok ? 0 : 1, results: [r] });
    }
    if (path.includes('/rollback/')) {
      const dry = (body as { dryRun?: boolean })?.dryRun === true;
      return json(route, { currentVersion: 1, dryRun: dry, sync: { applied: dry ? 0 : 1, failed: 0, results: [{ ...PREVIEW_A, version: 1, changes: ['job'] }] } });
    }
    if (path.endsWith('/sync')) return json(route, { applied: 0, failed: 0, dryRun: true, results: [PREVIEW_A] });
    if (path.startsWith('/access-log')) return json(route, { items: logItems, nextBefore: null });
    if (path.startsWith('/organizations/')) return json(route, []);
    return json(route, { ok: true });
  });
  return calls;
}

const open = async (page: Page, url: string) => {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 240_000 });
};

test.describe('Platform Control (Super Admin)', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('overview numbers, tenants with health and Open as this org', async ({ page }) => {
    await installPlatform(page);
    await open(page, '/dashboard/platform');
    const overview = page.getByTestId('platform-overview');
    await expect(overview).toBeVisible({ timeout: 240_000 });
    await expect(overview).toContainText('12'); // 9 paid + 3 trial
    await expect(overview).toContainText('$3.25');
    await expect(overview).toContainText('1 template push failed');
    // Needs your attention: a template with tenants behind, a tenant with WhatsApp down.
    await expect(page.getByTestId('platform-attention')).toContainText('1 tenant is on an older version');
    await expect(page.getByTestId('platform-attention')).toContainText('Marble Hub: WhatsApp down');

    await page.getByRole('tab', { name: 'Tenants' }).click();
    const list = page.getByTestId('platform-tenants');
    await expect(list.getByTestId(`tenant-row-${ORG_A}`)).toContainText('Healthy');
    await expect(list.getByTestId(`tenant-row-${ORG_B}`)).toContainText('WhatsApp down');
    await expect(list.getByTestId(`open-as-${ORG_B}`)).toBeVisible();
    await expect(page).toHaveURL(/tab=tenants/);
  });

  test('creates an AI employee template from the form', async ({ page }) => {
    const calls = await installPlatform(page);
    await open(page, '/dashboard/platform?tab=templates');
    await expect(page.getByTestId('platform-templates')).toBeVisible({ timeout: 240_000 });
    await page.getByTestId('template-new').click();
    await page.getByTestId('template-area').click();
    await page.getByRole('option', { name: 'AI employees' }).click();
    await page.getByTestId('template-name').fill('Quality auditor');
    const form = page.getByTestId('ai-employee-form');
    await form.getByLabel('Name').fill('Kavya');
    await form.getByLabel('Role, duties, rules and personality').fill('Reviews every chat the bot answered. Never messages customers. Calm and exact.');
    await page.getByTestId('template-save').click();
    await expect.poll(() => calls.find((c) => c.method === 'POST' && c.path === '/templates')?.body).toMatchObject({
      area: 'ai_employee',
      name: 'Quality auditor',
      payload: { name: 'Kavya', job: expect.stringContaining('Never messages customers') },
    });
  });

  test('push: preview per tenant first, then push linked to all; roll back a version', async ({ page }) => {
    const calls = await installPlatform(page);
    await open(page, '/dashboard/platform?tab=templates');
    await page.getByTestId(`template-card-${TPL}`).click({ timeout: 240_000 });
    const drawer = page.getByTestId('template-drawer');
    await expect(drawer.getByTestId('template-assignments')).toContainText('Stone Expert');
    await expect(drawer.getByTestId('template-assignments')).toContainText('daily AI budget');
    await expect(drawer.getByTestId('template-assignments')).toContainText('Current is v2');

    await drawer.getByTestId('template-push').click();
    // Step 1: nothing to preview until tenants are picked.
    await expect(page.getByTestId('push-preview-btn')).toBeDisabled();
    await page.getByTestId('push-all').click();
    await page.getByTestId('push-preview-btn').click();
    // Step 2: the preview, and nothing pushed yet.
    const preview = page.getByTestId('push-preview');
    await expect(preview).toContainText('Updates it');
    await expect(preview).toContainText('Adds it');
    await expect(preview).toContainText('daily AI budget'); // kept as the tenant set it, in words
    await expect(preview).toContainText('Was on v1');
    await expect(page.getByTestId('push-tally')).toContainText('Will get it new');
    expect(calls.some((c) => c.path.endsWith('/push'))).toBe(false);
    // Step 3 + 4: one tenant per request, then a result per tenant (Marble Hub fails once).
    await page.keyboard.press('Control+Enter');
    await expect(page.getByTestId('push-results')).toContainText('Updated', { timeout: 30_000 });
    await expect(page.getByTestId('push-results')).toContainText('turned off');
    const pushes = calls.filter((c) => c.path === `/templates/${TPL}/push`).map((c) => c.body as { organizationIds: string[]; mode: string; version: number });
    expect(pushes.map((p) => p.organizationIds)).toEqual([[ORG_A], [ORG_B]]);
    expect(pushes[0]).toMatchObject({ mode: 'linked', version: 2, all: false });
    // Retry the failed one, then undo: Stone Expert goes back to v1 (forced), Marble Hub had nothing.
    await page.getByTestId('push-retry').click();
    await expect(page.getByTestId('push-retry')).toHaveCount(0);
    await expect(page.getByText('got this template for the first time')).toBeVisible();
    await page.getByTestId('push-undo').click();
    await expect.poll(() => calls.filter((c) => c.path === `/templates/${TPL}/push`).at(-1)?.body).toMatchObject({ organizationIds: [ORG_A], version: 1, mode: 'linked', force: true });
    await expect(page.getByText('Undone: those tenants are back')).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();

    // Roll back: a dry run first (nothing written), then the confirm.
    await page.getByTestId('rollback-1').click();
    await expect(page.getByTestId('dryrun-table')).toContainText('Stone Expert');
    expect(calls.filter((c) => c.path === `/templates/${TPL}/rollback/1`).map((c) => (c.body as { dryRun: boolean }).dryRun)).toEqual([true]);
    await page.getByTestId('dryrun-confirm').click();
    await expect(page.getByTestId('dryrun-result')).toBeVisible();
    expect(calls.filter((c) => c.path === `/templates/${TPL}/rollback/1`).map((c) => (c.body as { dryRun: boolean }).dryRun)).toEqual([true, false]);
  });

  test('audit log lists web, MCP and template actions inside tenants', async ({ page }) => {
    await installPlatform(page);
    await open(page, '/dashboard/platform?tab=audit');
    const log = page.getByTestId('access-log');
    await expect(log).toBeVisible({ timeout: 240_000 });
    await expect(log).toContainText('Updated the template “Follow-up desk” (AI employees, v2)');
    await expect(log).toContainText('update_document_settings');
    await expect(log).toContainText('PATCH /api/leads/:id');
    await expect(log).toContainText('Marble Hub');
  });

  test('not a Super Admin: the page says so', async ({ page }) => {
    await installPlatform(page, { profile: { isSuperAdmin: false } });
    await open(page, '/dashboard/platform');
    await expect(page.getByTestId('platform-locked')).toBeVisible({ timeout: 240_000 });
  });
});

test.describe('Inside a tenant', () => {
  test.beforeEach(async () => test.setTimeout(300_000));

  test('the owner reads the VentaIQ access log of their org', async ({ page }) => {
    await installPlatform(page, { profile: { isSuperAdmin: false } });
    await open(page, '/dashboard/settings/platform-access');
    const log = page.getByTestId('access-log');
    await expect(log).toBeVisible({ timeout: 240_000 });
    await expect(log).toContainText('VentaIQ team · Platform Owner');
    await expect(log).toContainText('Follow-up desk');
  });

  test('a Super Admin opened as the org sees the banner, in classic and in Desktop mode', async ({ page }) => {
    await installPlatform(page, { profile: { viaSuperAdmin: true, organizationName: 'Stone Expert' } });
    await open(page, '/dashboard/leads');
    await expect(page.getByTestId('open-as-org-banner')).toContainText('You are inside Stone Expert as the VentaIQ team', { timeout: 240_000 });
  });
});

test.describe('Super Admin desktop', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('platform dock and platform widgets; Platform Control opens in a window', async ({ page }) => {
    await installPlatform(page, { desktop: true });
    await open(page, '/dashboard');
    for (const id of ['platform-control', 'platform-tenants', 'platform-templates', 'platform-ai', 'tenants-usage']) {
      await expect(page.locator(`[data-dock-app="${id}"]`)).toBeVisible({ timeout: 240_000 });
    }
    const widgets = page.getByTestId('desktop-widgets');
    await expect(widgets.locator('[data-widget="platformTenants"]')).toContainText('Active tenants');
    await expect(widgets.locator('[data-widget="platformAiSpend"]')).toContainText('$3.25');
    await expect(widgets.locator('[data-widget="platformErrors"]')).toBeVisible();
    await expect(widgets.locator('[data-widget="platformSignups"]')).toBeVisible();

    await page.locator('[data-dock-app="platform-control"] .vq-dock__btn').click();
    const win = page.getByTestId('app-window');
    await expect(win.getByTestId('platform-control')).toBeVisible({ timeout: 120_000 });
  });

  test('inside a tenant the desktop is the tenant one, with the banner', async ({ page }) => {
    await installPlatform(page, { desktop: true, profile: { viaSuperAdmin: true, organizationName: 'Stone Expert' } });
    await open(page, '/dashboard');
    await expect(page.getByTestId('open-as-org-banner')).toBeVisible({ timeout: 240_000 });
    await expect(page.locator('[data-dock-app="leads"]')).toBeVisible();
    await expect(page.locator('[data-dock-app="platform-control"]')).toHaveCount(0);
  });
});
