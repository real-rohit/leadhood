import { test, expect, type Page, type Route } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';

/**
 * WhatsApp code sign-up / login screens against a mocked API (no backend, no real WhatsApp).
 * Run: E2E_WEB_URL=http://127.0.0.1:<port> npx playwright test tests/auth-otp --config playwright.config.ts
 */

type Calls = Array<{ path: string; body: any }>;
type Opts = { enabled?: boolean; requestStatus?: number; verify?: 'new' | 'existing' | 'wrong' };

const SESSION = { accessToken: 'test-access', refreshToken: 'test-refresh', user: { id: 'u1', name: 'Ramesh', email: 'x', isSuperAdmin: false } };

async function mockApi(page: Page, opts: Opts = {}): Promise<Calls> {
  const calls: Calls = [];
  // The API is another origin (:4000): answers need CORS headers, and preflights an OK.
  const cors = (route: Route) => ({
    'access-control-allow-origin': route.request().headers()['origin'] || '*',
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': route.request().headers()['access-control-request-headers'] || 'content-type,authorization',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  });
  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({ status, contentType: 'application/json', headers: cors(route), body: JSON.stringify(body) });
  await page.route(/\/api\//, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors(route) });
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^.*\/api/, '');
    let body: any = null;
    try {
      body = route.request().postDataJSON();
    } catch {
      body = null;
    }
    calls.push({ path, body });
    if (path === '/auth/otp/status') return json(route, 200, { enabled: false });
    if (path === '/auth/whatsapp-otp/status') return json(route, 200, { enabled: opts.enabled !== false, trialDays: 7 });
    if (path === '/auth/whatsapp-otp/request') {
      if (opts.requestStatus === 503) {
        return json(route, 503, {
          statusCode: 503,
          code: 'otp_unavailable',
          message: 'We could not send a code on WhatsApp right now. Please use your email and password instead.',
        });
      }
      return json(route, 200, { sent: true, to: '+91 ••••• 43210', expiresAt: new Date(Date.now() + 600_000).toISOString(), resendAfterSeconds: 30 });
    }
    if (path === '/auth/whatsapp-otp/verify') {
      if (opts.verify === 'wrong') return json(route, 401, { statusCode: 401, message: 'Wrong or expired code' });
      if (opts.verify === 'existing') return json(route, 200, { ...SESSION, isNewAccount: false });
      return json(route, 200, { needsSignup: true, signupToken: 'pass-1' });
    }
    if (path === '/auth/whatsapp-otp/register') return json(route, 201, { ...SESSION, isNewAccount: true });
    if (path === '/auth/me') return json(route, 200, { id: 'u1', name: 'Ramesh', role: 'owner', organizationId: 'o1', allowedNavSections: null });
    if (path.startsWith('/onboarding/status')) return json(route, 200, { needsOrgSetup: true, subscription: { status: 'trial' } });
    return json(route, 200, {});
  });
  return calls;
}

const sizes = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 375, height: 812 },
];

/** The password box (its show/hide button has the word in its label too). */
const pw = (page: Page) => page.locator('input[type="password"]');

/** Types the 6 digits into the code boxes (first box, then the cursor moves on). */
async function typeCode(page: Page, code: string) {
  const first = page.locator('input[autocomplete="one-time-code"], [data-testid="wa-otp-code"] input').first();
  await first.click();
  await page.keyboard.type(code, { delay: 30 });
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const size of sizes) {
  test.describe(`WhatsApp code screens (${size.name})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
    });

    test('sign-up: number → code → name and business → new workspace, no password asked', async ({ page }) => {
      const calls = await mockApi(page);
      await page.goto(`${E2E.webBase}/register?plan=growth`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('7-day free trial. It starts when you connect WhatsApp.')).toBeVisible({ timeout: 60_000 });
      await expect(pw(page)).toHaveCount(0);
      await page.getByTestId('wa-otp-phone').fill('98765 43210');
      await page.getByRole('button', { name: 'Send code on WhatsApp' }).click();
      await expect(page.getByText(/We sent a 6-digit code on WhatsApp to/)).toBeVisible();
      await noSideScroll(page);
      await typeCode(page, '123456');
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByText('Number confirmed')).toBeVisible();
      await page.getByTestId('wa-otp-name').fill('Ramesh');
      await page.getByTestId('wa-otp-business').fill('Shree Ram Marbles');
      await noSideScroll(page);
      await page.getByRole('button', { name: 'Create workspace' }).click();
      await page.waitForURL(/\/dashboard\/agent/, { timeout: 60_000 });
      const reg = calls.find((c) => c.path === '/auth/whatsapp-otp/register');
      expect(reg?.body).toMatchObject({ signupToken: 'pass-1', name: 'Ramesh', organizationName: 'Shree Ram Marbles', plan: 'growth' });
      expect(reg?.body.email).toBeUndefined();
      expect(calls.find((c) => c.path === '/auth/whatsapp-otp/request')?.body).toEqual({ phone: '98765 43210' });
      expect(await page.evaluate(() => localStorage.getItem('accessToken'))).toBe('test-access');
    });

    test('login: an existing number logs straight in', async ({ page }) => {
      await mockApi(page, { verify: 'existing' });
      await page.goto(`${E2E.webBase}/login`, { waitUntil: 'domcontentloaded' });
      // Existing users still see the password form first, with the WhatsApp button above it.
      await expect(page.getByTestId('login-whatsapp')).toBeVisible({ timeout: 60_000 });
      await expect(pw(page)).toBeVisible();
      await noSideScroll(page);
      await page.getByTestId('login-whatsapp').click();
      await page.getByTestId('wa-otp-phone').fill('+91 98765 43210');
      await page.getByRole('button', { name: 'Send code on WhatsApp' }).click();
      await typeCode(page, '123456');
      await page.getByRole('button', { name: 'Continue' }).click();
      await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
      expect(await page.evaluate(() => localStorage.getItem('ventaiq.loginMethod'))).toBe('whatsapp');
    });

    test('wrong code shows the reason and stays on the code step', async ({ page }) => {
      await mockApi(page, { verify: 'wrong' });
      await page.goto(`${E2E.webBase}/login`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('login-whatsapp').click({ timeout: 60_000 });
      await page.getByTestId('wa-otp-phone').fill('9876543210');
      await page.getByRole('button', { name: 'Send code on WhatsApp' }).click();
      await typeCode(page, '000000');
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByText('Wrong or expired code')).toBeVisible();
      await expect(page.getByTestId('wa-otp-code').first()).toBeVisible();
    });

    test('code cannot be sent: falls back to the password form with a clear message', async ({ page }) => {
      await mockApi(page, { requestStatus: 503 });
      await page.goto(`${E2E.webBase}/login`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('login-whatsapp').click({ timeout: 60_000 });
      await page.getByTestId('wa-otp-phone').fill('9876543210');
      await page.getByRole('button', { name: 'Send code on WhatsApp' }).click();
      await expect(page.getByText('We could not send a code on WhatsApp right now. Please use your email and password instead.')).toBeVisible();
      await expect(pw(page)).toBeVisible();

      await page.goto(`${E2E.webBase}/register`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('wa-otp-phone').fill('9876543210', { timeout: 60_000 });
      await page.getByRole('button', { name: 'Send code on WhatsApp' }).click();
      await expect(page.getByText('We could not send a code on WhatsApp right now. Please use your email and password instead.')).toBeVisible();
      await expect(pw(page)).toBeVisible();
      await noSideScroll(page);
    });

    test('no notifier number: login and sign-up show only the email forms', async ({ page }) => {
      await mockApi(page, { enabled: false });
      await page.goto(`${E2E.webBase}/login`, { waitUntil: 'domcontentloaded' });
      await expect(pw(page)).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(1000);
      await expect(page.getByTestId('login-whatsapp')).toHaveCount(0);
      await page.goto(`${E2E.webBase}/register`, { waitUntil: 'domcontentloaded' });
      await expect(pw(page)).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('wa-otp-flow')).toHaveCount(0);
    });
  });
}
