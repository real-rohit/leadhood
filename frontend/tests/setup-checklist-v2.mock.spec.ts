import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Setup page (/dashboard/onboarding) for a new workspace: grouped checklist v2 (From your answers /
 * Today / This week / Later), why + time per step, ticks from the server, the own AI key step hidden,
 * the trial waiting for WhatsApp. An old workspace still gets the old checklist. API mocked (no
 * backend or DB). Needs `next dev` on E2E_WEB_URL:
 *   E2E_WEB_URL=http://localhost:<port> npx playwright test tests/setup-checklist-v2.mock.spec.ts --trace off
 */
type Mocks = { installMocks: (page: Page, opts?: { desktop?: boolean }) => Promise<void>; profile: Record<string, unknown> };
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<Mocks>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'desktop-os', 'fixtures.mjs')).href);

test.use({ ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}) });

type S = { id: string; done: boolean; stage: string; minutes: number; title: string; why: string; required?: boolean; hidden?: boolean };
const s = (id: string, stage: string, minutes: number, title: string, why: string, done = false, extra: Partial<S> = {}): S => ({
  id,
  stage,
  minutes,
  title,
  why,
  done,
  ...extra,
});

const V2_STEPS: S[] = [
  s('company_profile', 'basics', 1, 'Business name and time zone', 'Customers and your team see this name.', true, { required: true }),
  s('business_identity', 'basics', 3, 'What you sell and to whom', 'The AI salesperson talks about your business the right way.', true),
  s('ai_salesperson', 'basics', 3, 'How your AI salesperson replies', 'It replies the way you would.', true),
  s('pipeline', 'basics', 3, 'Steps a customer goes through', 'See at a glance who is new.', true),
  s('whatsapp_connected', 'today', 2, 'Connect your WhatsApp', 'Customer chats come in here and the AI starts replying.', false, { required: true }),
  s('products', 'today', 10, 'Add your products', 'The AI can send the right item, photo and price on chat.'),
  s('invite_team', 'today', 3, 'Add your team', 'Each person gets their own customers and reminders.'),
  s('lead_sources', 'this_week', 10, 'Get enquiries in by themselves', 'IndiaMART and Facebook enquiries reach you.'),
  s('import_leads', 'this_week', 5, 'Bring in your old customers', 'Customers from Excel get reminders too.'),
  s('followups', 'this_week', 3, 'Follow-up reminders', 'No customer is forgotten.', true),
  s('escalations', 'this_week', 5, 'When your team should step in', 'Big chats reach the right person.'),
  s('ai_training', 'this_week', 10, 'Teach the AI your selling points', 'Offers and brochures help the AI close sales.'),
  s('operations', 'later', 15, 'Track work and orders', 'See where each order is stuck.'),
  s('social_media', 'later', 10, 'Connect social media', 'Plan and post from one place.'),
  s('mcp_connected', 'later', 5, 'Connect your own AI helper (optional)', 'Claude or ChatGPT can finish the setup with you.'),
  s('ai_key', 'later', 2, 'Use your own AI key (optional)', 'Only if you want to pay the AI company yourself.', true, { required: true, hidden: true }),
];

const groupsOf = (steps: S[]) =>
  ['basics', 'today', 'this_week', 'later'].map((id) => {
    const g = steps.filter((x) => x.stage === id && !x.hidden);
    return {
      id,
      title: id,
      titleKey: `onboardingChecklist.stage.${id}`,
      stepIds: g.map((x) => x.id),
      done: g.filter((x) => x.done).length,
      total: g.length,
      minutesLeft: g.filter((x) => !x.done).reduce((n, x) => n + x.minutes, 0),
    };
  });

const withHref = (x: S) => ({
  ...x,
  description: x.why,
  required: x.required ?? false,
  href: x.id === 'whatsapp_connected' ? '/dashboard/inbox' : '/dashboard/products',
  platform: 'web',
  titleKey: `onboardingChecklist.steps.${x.id}.title`,
  descKey: `onboardingChecklist.steps.${x.id}.why`,
  whyKey: `onboardingChecklist.steps.${x.id}.why`,
});

const baseStatus = {
  role: 'owner',
  subscription: { plan: 'trial', status: 'trial', trialEndsAt: null, daysRemaining: null, hoursRemaining: null },
  orgOnboarding: {},
  userOnboarding: {},
  orgComplete: false,
  orgSkipped: false,
  userComplete: true,
  needsOrgSetup: true,
  needsUserTour: false,
  companyName: 'Shree Ram Stone',
  timezone: 'Asia/Kolkata',
};

const NEW_STATUS = {
  ...baseStatus,
  steps: V2_STEPS.map(withHref),
  checklistVersion: 2,
  groups: groupsOf(V2_STEPS),
  trial: { state: 'waiting', endsAt: null, daysLeft: null, hoursLeft: null, days: 7 },
};

const OLD_STATUS = {
  ...baseStatus,
  steps: [
    { id: 'mcp_connected', title: 'Connect your AI assistant (MCP) — optional', description: 'x', done: false, required: false, href: '/x', platform: 'web', group: 'connect' },
    { id: 'company_profile', title: 'Company profile', description: 'x', done: true, required: true, href: '/x', platform: 'both', group: 'connect' },
    { id: 'whatsapp_connected', title: 'Connect WhatsApp', description: 'x', done: false, required: true, href: '/x', platform: 'both', group: 'connect' },
    { id: 'ai_key', title: 'Add your AI key', description: 'x', done: false, required: true, href: '/x', platform: 'both', group: 'connect' },
    { id: 'products', title: 'Products, categories & catalogues', description: 'x', done: false, required: false, href: '/x', platform: 'web', group: 'setup', prompt: 'p' },
  ],
};

async function install(page: Page, status: unknown) {
  const { installMocks, profile } = await loadMocks();
  await installMocks(page, { desktop: false });
  const json = (route: Route, body: unknown, code = 200) =>
    route.fulfill({ status: code, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/localhost:4000\/api\/auth\/me/, (route) => json(route, { ...profile, role: 'owner' }));
  await page.route(/localhost:4000\/api\/onboarding-flow\/ui/, (route) =>
    json(route, { live: false, welcome: [], checklist: null, tour: [], welcomeSeen: true }),
  );
  // Onboarding chat off: the page shows the checklist alone.
  await page.route(/localhost:4000\/api\/onboarding\/agent/, (route) => json(route, { message: 'off' }, 403));
  await page.route(/localhost:4000\/api\/onboarding\/status/, (route) => json(route, status));
}

async function open(page: Page) {
  await page.goto('/dashboard/onboarding', { waitUntil: 'domcontentloaded', timeout: 240_000 });
}

for (const size of [
  { name: 'desktop', width: 1366, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test.describe(`setup checklist v2 — ${size.name}`, () => {
    test.setTimeout(300_000);
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
    });

    test('new workspace: groups in order, ticks, why + time, no own-key step, trial waits for WhatsApp', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await install(page, NEW_STATUS);
      await open(page);
      const root = page.getByTestId('setup-checklist-v2');
      await expect(root).toBeVisible({ timeout: 120_000 });

      const groupIds = await root.locator('[data-testid^="checklist-group-"]').evaluateAll((els) =>
        els.map((e) => e.getAttribute('data-testid')),
      );
      expect(groupIds).toEqual([
        'checklist-group-basics',
        'checklist-group-today',
        'checklist-group-this_week',
        'checklist-group-later',
      ]);
      const today = page.getByTestId('checklist-group-today');
      await expect(today.locator('[data-testid^="checklist-step-"]')).toHaveCount(3);
      await expect(page.getByTestId('checklist-step-whatsapp_connected')).toHaveAttribute('data-done', 'no');
      await expect(page.getByTestId('checklist-step-whatsapp_connected')).toContainText('Customer chats come in here');
      await expect(page.getByTestId('checklist-step-products')).toContainText('10');
      await expect(page.getByTestId('checklist-step-pipeline')).toHaveAttribute('data-done', 'yes');
      await expect(page.getByTestId('checklist-step-followups')).toHaveAttribute('data-done', 'yes');
      // Own AI key: hidden, and the credits line says nothing needs setting up.
      await expect(page.getByTestId('checklist-step-ai_key')).toHaveCount(0);
      await expect(page.getByTestId('checklist-ai-credits')).toBeVisible();
      await expect(page.getByTestId('checklist-trial')).toContainText('WhatsApp');
      // No jargon on the owner screen.
      await expect(root).not.toContainText(/\bMCP\b|\bCRM\b|pipeline/i);

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `test-results/setup-checklist-v2-${size.name}.png`, fullPage: true });
      expect(errors).toEqual([]);
    });

    test('existing workspace: the old checklist, unchanged', async ({ page }) => {
      await install(page, OLD_STATUS);
      await open(page);
      await expect(page.getByText('Add your AI key').first()).toBeVisible({ timeout: 120_000 });
      await expect(page.getByTestId('setup-checklist-v2')).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
  });
}
