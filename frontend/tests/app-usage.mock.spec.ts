import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/**
 * App usage page + screen-view tracking, API mocked (no backend or DB).
 * Needs `next dev` on E2E_WEB_URL (http://localhost:3000):
 *   npx playwright test tests/app-usage.mock.spec.ts --trace off
 * Checks: the owner sees screens with opens, time, members, desktop share and a per-day line; the
 * role filter reaches the API; screens with no opens are listed as information only; and the
 * tracker sends route patterns only (no ids, no query string).
 */
type Mocks = { installMocks: (page: Page, opts?: { desktop?: boolean }) => Promise<void> };
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Mocks>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'desktop-os', 'fixtures.mjs')).href);

test.use({
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

const days = Array.from({ length: 14 }, (_, i) => new Date(Date.now() - (13 - i) * 86_400_000).toISOString().slice(0, 10));
const recent = new Date(Date.now() - 3_600_000).toISOString();

function summary(role: string | null) {
  return {
    from: days[0],
    to: days[13],
    days,
    totals: { opens: 30, totalSeconds: 5400, desktopOpens: 12, screens: 2, members: 2, desktopShare: 40 },
    screens: [
      { route: '/dashboard/inbox', opens: 20, totalSeconds: 4200, medianSeconds: 150, members: 2, desktopOpens: 10, classicOpens: 10, desktopShare: 50, desktopSeconds: 2000, lastSeenAt: recent, daily: days.map((_, i) => i % 3) },
      { route: '/dashboard/leads/[id]', opens: 10, totalSeconds: 1200, medianSeconds: 90, members: 1, desktopOpens: 2, classicOpens: 8, desktopShare: 20, desktopSeconds: 100, lastSeenAt: recent, daily: days.map(() => 1) },
    ],
    notInRange: [],
    members: [
      { userId: '11111111-1111-4111-8111-111111111111', name: 'Asha Verma', role: 'agent', opens: 18, totalSeconds: 3000, screens: 2, desktopOpens: 4, lastSeenAt: recent },
      { userId: 'user-owner-1', name: 'Ankit Sharma', role: 'owner', opens: 12, totalSeconds: 2400, screens: 1, desktopOpens: 8, lastSeenAt: recent },
    ],
    filter: { role, userId: null, shell: null },
  };
}

test('owner sees app usage, filters by role, tracker sends route patterns only', async ({ page }) => {
  test.setTimeout(300_000);
  const { installMocks } = await loadMocks();
  await installMocks(page, { desktop: false });

  const sent: unknown[] = [];
  const summaryQueries: URLSearchParams[] = [];
  // Registered after installMocks, so these win for their paths.
  await page.route(/localhost:4000\/api\/screen-views\/summary/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    summaryQueries.push(q);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary(q.get('role'))) });
  });
  await page.route(/localhost:4000\/api\/screen-views(\?|$)/, async (route) => {
    try {
      sent.push(route.request().postDataJSON());
    } catch {
      /* not JSON */
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"saved":1}' });
  });

  // A lead page with an id and a query string, then the App usage page: the change sends the lead view.
  await page.goto('/dashboard/leads/3f2b8c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f?tab=chat', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  // The tracker starts only after hydration; a cold dev server can take longer than a fixed wait.
  await page.waitForLoadState('networkidle', { timeout: 240_000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  await page.goto('/dashboard/app-usage', { waitUntil: 'domcontentloaded', timeout: 240_000 });

  await expect(page.getByTestId('app-usage-page')).toBeVisible({ timeout: 240_000 });
  const screens = page.getByTestId('app-usage-screens');
  await expect(screens).toContainText('/dashboard/inbox');
  await expect(screens).toContainText('/dashboard/leads/[id]');
  await expect(screens).toContainText('50%');
  await expect(page.getByTestId('app-usage-spark')).toHaveCount(2);
  await expect(page.getByTestId('app-usage-members')).toContainText('Asha Verma');
  // Screens of the menu with no opens are listed (information only, nothing hidden).
  await expect(page.getByTestId('app-usage-quiet')).toContainText('Never opened');

  // Role filter goes to the API.
  await page.getByTestId('app-usage-role').click();
  await page.getByRole('option', { name: 'Agent' }).click();
  await expect.poll(() => summaryQueries.some((q) => q.get('role') === 'agent')).toBe(true);

  // Tracker: patterns only.
  await expect.poll(() => sent.length, { timeout: 30_000 }).toBeGreaterThan(0);
  const views = sent.flatMap((b) => ((b as { views?: { route: string; shell: string; seconds: number }[] }).views ?? []));
  expect(views.length).toBeGreaterThan(0);
  for (const v of views) {
    expect(v.route).toMatch(/^\/dashboard(\/[a-z0-9_[\]-]+)*$/i);
    expect(v.route).not.toMatch(/[0-9a-f]{8}-|\?|tab=/);
    expect(v.shell).toBe('classic');
    expect(v.seconds).toBeGreaterThanOrEqual(1);
  }
  expect(views.some((v) => v.route === '/dashboard/leads/[id]')).toBe(true);
});
