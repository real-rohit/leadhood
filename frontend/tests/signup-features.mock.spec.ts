import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Sign-up pop-up → "What should VentaIQ do for you?" (Part 1, round 3), API mocked (no backend or DB):
 * the five tiles with "See examples", the first two ticked, only the ticked features' questions with the
 * industry defaults, the `features` body of the save, and the work-flow preview the owner confirms.
 * Needs `next dev` on E2E_WEB_URL:
 *   E2E_WEB_URL=http://localhost:<port> npx playwright test tests/signup-features.mock.spec.ts --workers 1 --trace off
 */
type Mocks = { installMocks: (page: Page, opts?: { desktop?: boolean }) => Promise<void>; profile: Record<string, unknown> };
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Mocks>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'desktop-os', 'fixtures.mjs')).href);

test.use({ ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}) });

type Calls = { path: string; body: any }[];

async function install(page: Page) {
  const { installMocks, profile } = await loadMocks();
  await installMocks(page, { desktop: false });
  const calls: Calls = [];
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const me = { ...profile, onboardingSummary: { locked: false, needsOrgSetup: false, needsUserTour: false, needsBusinessBrief: true } };
  await page.route(/localhost:4000\/api\/auth\/me/, (route) => json(route, me));
  await page.route(/localhost:4000\/api\/onboarding\/signup-brief/, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    if (req.method() !== 'POST') return json(route, { required: true, submitted: false, brief: null });
    calls.push({ path, body: req.postDataJSON() });
    if (path.endsWith('/work-flow')) return json(route, { ok: true, applied: true });
    return json(route, {
      ok: true,
      features: {
        applied: { stages: 'applied', work: 'preview (waits for the owner)' },
        workPreview: { forms: [{ name: 'Order received', fields: [] }, { name: 'Cutting', fields: [] }, { name: 'Dispatch', fields: [] }], chains: [] },
      },
    });
  });
  return calls;
}

const dialog = (page: Page) => page.getByRole('dialog');
const nextBtn = (page: Page) => dialog(page).getByRole('button', { name: /^(Next|Submit)/ });

/** The button is on screen and nothing covers it (the topmost element at its centre is inside it). */
async function reachable(page: Page, name: RegExp) {
  const btn = dialog(page).getByRole('button', { name }).first();
  await expect(btn).toBeVisible();
  await expect(btn).toBeInViewport();
  const onTop = await btn.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });
  expect(onTop, `${name} is covered`).toBe(true);
}

/** Next until the features screen, answering the required business questions on the way. */
async function walkToFeatures(page: Page) {
  await expect(dialog(page)).toBeVisible({ timeout: 120_000 });
  await nextBtn(page).click(); // basics: name + business come from sign-up
  await dialog(page).getByRole('button', { name: /Manufacturing \/ Factory/ }).click();
  for (let i = 0; i < 30; i++) {
    if (await page.getByTestId('signup-features').isVisible()) return;
    await reachable(page, /^Next/);
    await nextBtn(page).click();
    const err = dialog(page).getByRole('alert');
    if ((await err.textContent())?.includes('Please answer')) {
      const box = dialog(page).locator('textarea').first();
      if (await box.isVisible()) await box.fill('We make steel almirahs and office chairs in Jaipur.');
      else await dialog(page).locator('.sb-chip').first().click();
      await nextBtn(page).click();
    }
  }
  throw new Error('features screen not reached');
}

for (const size of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test.describe(`sign-up features (${size.name})`, () => {
    test.setTimeout(300_000);
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
    });

    test('tiles, examples, per-feature questions with industry defaults, save body, work preview', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const calls = await install(page);
      await page.goto('/dashboard', { waitUntil: 'domcontentloaded', timeout: 240_000 });
      await walkToFeatures(page);

      // Five tiles; AI Bot and Leads ticked by default.
      for (const id of ['bot', 'leads', 'quotes', 'work', 'marketing']) await expect(page.getByTestId(`signup-feature-${id}`)).toBeVisible();
      await expect(page.getByTestId('signup-feature-bot')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('signup-feature-leads')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('signup-feature-work')).toHaveAttribute('aria-pressed', 'false');

      // "See examples" shows 3 real-life lines.
      await page.getByTestId('signup-feature-examples-work').click();
      await expect(page.locator('#sb-ex-work li')).toHaveCount(3);
      await expect(page.getByTestId('signup-feature-examples-work')).toHaveAttribute('aria-expanded', 'true');

      // Owner picks Leads + Work tracking (drops the bot).
      await page.getByTestId('signup-feature-bot').click();
      await page.getByTestId('signup-feature-work').click();
      await reachable(page, /^Next/);
      if (size.name === 'phone') {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(1);
      }
      await page.screenshot({ path: `test-results/signup-features-${size.name}.png` });
      await nextBtn(page).click();

      // Leads: sources, then stages in the manufacturing order (all ticked, numbered).
      await expect(dialog(page)).toContainText('Where do your leads come from?');
      await nextBtn(page).click();
      await expect(dialog(page)).toContainText('What stages does a lead go through');
      await expect(dialog(page).locator('.sb-ord').first()).toHaveText('1');
      await expect(dialog(page).locator('.sb-chip.is-on')).toHaveCount(6);
      await nextBtn(page).click();
      // Follow-up gap: tap "Next day" (moves on by itself).
      await dialog(page).getByRole('button', { name: 'Next day' }).click();
      await expect(dialog(page)).toContainText('Who handles leads after the bot?');
      await dialog(page).getByRole('button', { name: 'My sales team' }).click();
      await dialog(page).locator('.sb-write input').fill('Rahul, Priya');
      await nextBtn(page).click();
      await dialog(page).getByRole('button', { name: 'No reply for 15 days' }).click();

      // Work tracking: steps in the manufacturing order; no Quotes questions (not ticked).
      await expect(dialog(page)).toContainText('What are the steps of your work');
      await expect(dialog(page).locator('.sb-chip.is-on')).toHaveCount(10);
      // Keyboard only from here: Tab to Next and press Enter on each remaining step.
      for (let i = 0; i < 6; i++) {
        if (await dialog(page).getByRole('button', { name: /^Submit/ }).isVisible()) break;
        await reachable(page, /^Next/);
        await nextBtn(page).focus();
        await page.keyboard.press('Enter');
      }
      await expect(dialog(page)).not.toContainText('Do you charge GST');
      await reachable(page, /^Submit/);
      await dialog(page).getByRole('button', { name: /^Submit/ }).focus();
      await page.keyboard.press('Enter');

      await expect.poll(() => calls.length).toBe(1);
      const body = calls[0].body;
      expect(body.features.chosen).toEqual(['leads', 'work']);
      expect(body.features.leads).toMatchObject({
        stages: ['New enquiry', 'Details / drawing received', 'Quote sent', 'Sample sent', 'Order confirmed', 'Lost'],
        gap: 'next_day',
        handlers: 'team',
        handlerNames: ['Rahul', 'Priya'],
        lost: '15',
      });
      expect(body.features.work.steps[0]).toBe('Order received');
      expect(body.features.work.steps).toHaveLength(10);
      expect(body.features.quotes).toBeUndefined();
      expect(body.answers.some((a: { key: string }) => a.key.startsWith('f.'))).toBe(false);
      expect(typeof body.timezone).toBe('string');

      // The work flow waits for the owner's yes.
      await expect(page.getByTestId('signup-work-preview')).toContainText('Cutting');
      await reachable(page, /Yes, make it/);
      await page.getByTestId('signup-work-yes').click();
      await expect.poll(() => calls.some((c) => c.path.endsWith('/work-flow') && c.body?.confirm === true)).toBe(true);
      await expect(page.getByTestId('signup-work-preview')).toContainText('Work steps are set up.');
      await page.screenshot({ path: `test-results/signup-features-done-${size.name}.png` });
      expect(errors).toEqual([]);
    });
  });
}
