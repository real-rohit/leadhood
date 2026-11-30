import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * Platform Control never cuts a word, from a phone to 1920 wide (the design-polish rule): every
 * tab, the push dialog at its preview step, the Super Admin desktop widgets and the tenant's
 * VentaIQ access page, checked for ellipses, clipped lines and text outside its card or dialog.
 * Scroll containers (wide tables) are fine: the user can reach the words.
 * Screens go to PC_SHOTS (when set) for the design review.
 *   npx playwright test tests/platform-control.fit.spec.ts --trace off
 */
type Mocks = { installMocks: (page: Page, opts?: { desktop?: boolean }) => Promise<void>; profile: Record<string, unknown> };
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Mocks>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'desktop-os', 'fixtures.mjs')).href);

test.use({
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

const VIEWPORTS = [
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
  { name: 'phone-390x844', width: 390, height: 844 },
  { name: 'phone-360x740', width: 360, height: 740 },
];

const now = new Date().toISOString();
const TPL = '7d1c0e7a-1111-4b11-8b11-111111111111';
const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LONG = 'Shree Ram Marble, Granite and Natural Stone Exports Private Limited (Kishangarh)';
const tenants = [
  { id: ORG_A, name: LONG, slug: 'shree-ram-marble-granite-natural-stone-exports-kishangarh', createdAt: now, subscription: { status: 'active', plan: 'business' }, membersCount: 28, leads7d: 412, messages7d: 12900, lastActivityAt: now, whatsapp: { total: 4, connected: 3 }, aiCost30d: 1240.5, owners: [], leadsTotal: 9000 },
];
const template = {
  id: TPL, area: 'followup_campaign_settings', areaLabel: 'Follow-up campaign settings', name: 'Quality auditor for builders, architects and export buyers (every weekday)',
  description: 'Reviews every chat the bot answered for builders, architects and export buyers, logs mistakes and proposes rules for the owner without ever messaging customers.',
  currentVersion: 12, archivedAt: null, updatedAt: now, tenants: 128, linked: 96, behind: 31, failed: 4,
};
const preview = [
  { organizationId: ORG_A, organizationName: LONG, op: 'update', changes: ['job', 'duties', 'dailyBudgetUsd', 'personality'], kept: ['avatar'], mode: 'linked', version: 12, ok: true, fromVersion: 11, fromMode: 'linked' },
  { organizationId: 'b', organizationName: 'Marble Hub', op: 'skip', changes: [], kept: [], mode: 'linked', version: 12, ok: false, error: 'Follow-up campaigns is turned off for this organization (module "followupCampaigns"). A VentaIQ Super Admin can turn it on.', fromVersion: null, fromMode: null },
];

async function install(page: Page, desktop = false) {
  const { installMocks, profile } = await loadMocks();
  await installMocks(page, { desktop });
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/localhost:4000\/api\/auth\/me/, (r) => r.fulfill(json({ ...profile, isSuperAdmin: true })));
  await page.route(/localhost:4000\/api\/admin\/organizations(\?|$)/, (r) => r.fulfill(json({ organizations: tenants })));
  await page.route(/localhost:4000\/api\/platform-access-log/, (r) => r.fulfill(json({ items: [], nextBefore: null })));
  await page.route(/localhost:4000\/api\/platform-control\//, (r) => {
    const p = new URL(r.request().url()).pathname.replace(/^\/api\/platform-control/, '');
    if (p === '/pulse') return r.fulfill(json({ generatedAt: now, tenants: { total: 1284, active: 1102, trial: 140, expired: 30, suspended: 12, other: 0 }, signups: { last7Days: 38, last30Days: 161 }, aiSpendUsd: { today: 1284.37, last30Days: 30412 }, errors: { toolErrors24h: 113, failedPushes: 4 }, accessEvents7d: 920 }));
    if (p === '/areas') return r.fulfill(json({ areas: [{ key: 'followup_campaign_settings', label: 'x', group: 'sales', kind: 'settings', fields: ['a'], tools: { create: null, update: 'u', read: 'g' } }] }));
    if (p === '/templates') return r.fulfill(json({ templates: [template, { ...template, id: 'x2', name: 'Docs', description: null, failed: 0, behind: 0 }] }));
    if (p === `/templates/${TPL}`)
      return r.fulfill(json({ template: { ...template, kind: 'settings' }, fields: ['a'], versions: [{ id: 'v', version: 12, payload: { a: 1 }, note: 'Calls and missed follow-ups for every builder and architect, weekdays only', createdAt: now }], assignments: [{ id: 'as', organizationId: ORG_A, organizationName: LONG, mode: 'linked', version: 11, targetId: null, overrides: ['dailyBudgetUsd', 'personality', 'duties'], status: 'failed', error: 'Follow-up campaigns is turned off for this organization (module "followupCampaigns").', lastAppliedAt: now }] }));
    if (p.endsWith('/preview')) return r.fulfill(json({ version: 12, mode: 'linked', results: preview }));
    if (p.startsWith('/access-log'))
      return r.fulfill(json({ items: [{ id: 'l', organizationId: ORG_A, organizationName: LONG, channel: 'web', action: 'PATCH /api/followups/campaigns/:id/settings/advanced-delivery-windows', summary: null, success: false, metadata: {}, createdAt: now, actorName: 'Platform Owner With A Long Name' }], nextBefore: null }));
    return r.fulfill(json([]));
  });
}

/** Text cut by an ellipsis / line clamp, by a box that hides overflow, or running outside its card / dialog. */
async function cutText(page: Page, scope: string) {
  return page.evaluate((sel) => {
    const out: { where: string; text: string; how: string }[] = [];
    const shown = (el: Element) => {
      for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || e.getAttribute('aria-hidden') === 'true') return false;
      }
      return true;
    };
    const where = (el: Element) => (el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName.toLowerCase());
    for (const root of document.querySelectorAll(sel)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!el || ['SCRIPT', 'STYLE', 'OPTION', 'TEXTAREA'].includes(el.tagName) || !shown(el)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const text = (node.nodeValue ?? '').trim().slice(0, 60);
        const ecs = getComputedStyle(el);
        if (ecs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1) { out.push({ where: where(el), text, how: 'ellipsis' }); continue; }
        if (Number(ecs.webkitLineClamp) > 0 && el.scrollHeight > el.clientHeight + 1) { out.push({ where: where(el), text, how: 'line-clamp' }); continue; }
        for (let a: Element | null = el; a && a !== document.body; a = a.parentElement) {
          const cs = getComputedStyle(a);
          if (/auto|scroll/.test(cs.overflowX + cs.overflowY)) break;
          const clipX = /hidden|clip/.test(cs.overflowX);
          const clipY = /hidden|clip/.test(cs.overflowY);
          if (clipX || clipY) {
            const b = a.getBoundingClientRect();
            if ((clipX && (r.left < b.left - 1 || r.right > b.right + 1)) || (clipY && (r.top < b.top - 1 || r.bottom > b.bottom + 1))) { out.push({ where: where(el), text, how: `clipped by ${where(a)}` }); break; }
          }
          if (a.matches('[role="dialog"], [data-testid="platform-control"], [data-testid="platform-access-page"]')) {
            const b = a.getBoundingClientRect();
            if (r.left < b.left - 1 || r.right > b.right + 1) out.push({ where: where(el), text, how: `outside ${where(a)}` });
            break;
          }
        }
      }
    }
    return out;
  }, scope);
}

const shots = process.env.PC_SHOTS;
async function shot(page: Page, name: string) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: true });
}

for (const vp of VIEWPORTS) {
  test(`no word is cut at ${vp.name}`, async ({ page }) => {
    test.setTimeout(400_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await install(page);
    const cuts: { screen: string; where: string; text: string; how: string }[] = [];
    // Real console errors fail the run (the mocks abort the socket on purpose: that one is expected).
    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Socket connection error|websocket|socket\.io|Failed to load resource/i.test(m.text())) consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => consoleErrors.push(e.message));
    const check = async (screen: string, scope = '[data-testid="platform-control"], [role="dialog"]') => {
      await page.waitForTimeout(400);
      for (const c of await cutText(page, scope)) cuts.push({ screen, ...c });
      await shot(page, `${vp.name}-${screen}`);
    };

    await page.goto('/dashboard/platform', { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await expect(page.getByTestId('platform-overview')).toBeVisible({ timeout: 240_000 });
    await check('overview');
    for (const tab of ['tenants', 'templates', 'audit', 'agent']) {
      await page.goto(`/dashboard/platform?tab=${tab}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId(`platform-${tab === 'agent' ? 'agent' : tab}`)).toBeVisible({ timeout: 120_000 });
      await check(tab);
    }
    await page.goto('/dashboard/platform?tab=templates', { waitUntil: 'domcontentloaded' });
    await page.getByTestId(`template-card-${TPL}`).click({ timeout: 120_000 });
    await expect(page.getByTestId('template-assignments')).toBeVisible();
    await check('template-drawer');
    await page.getByTestId('template-push').click();
    await page.getByTestId('push-all').click();
    await check('push-choose');
    await page.getByTestId('push-preview-btn').click();
    await expect(page.getByTestId('push-preview')).toBeVisible();
    await check('push-preview');

    await page.goto('/dashboard/settings/platform-access', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('platform-access-page')).toBeVisible({ timeout: 120_000 });
    await check('access-page', '[data-testid="platform-access-page"]');

    expect(cuts, JSON.stringify(cuts, null, 1)).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
}

test('Super Admin desktop widgets never cut a word', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await install(page, true);
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await expect(page.locator('[data-widget="platformTenants"]')).toBeVisible({ timeout: 240_000 });
  await page.waitForTimeout(800);
  const cuts = await cutText(page, '[data-widget^="platform"]');
  await shot(page, 'desktop-1440');
  expect(cuts, JSON.stringify(cuts, null, 1)).toEqual([]);
});
