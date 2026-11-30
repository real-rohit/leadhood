import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';

// Dashboard desks on the real /dashboard with the demo mock API (fixtures.mjs): the owner sees the
// Owner desk (Leads by city + Today + Target) and the Factory desk (Daily dispatch + Tasks + Clock).
type Mocks = { installMocks: (page: Page, opts?: { desks?: boolean }) => Promise<void>; resetDesks: () => void };
const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<Mocks>;
const mocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

const DASHBOARD = `${E2E.webBase}/dashboard`;

async function open(page: Page) {
  const m = await mocks();
  m.resetDesks();
  await m.installMocks(page, { desks: true });
  await page.goto(DASHBOARD, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('employee-spaces')).toBeVisible({ timeout: 120_000 });
  await expect(async () => {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  }).toPass({ timeout: 30_000 });
}

const onDesk = (page: Page, id: string) => page.locator(`[data-testid="desk-desktop"][data-desk="${id}"]`);

test.describe('Desktop OS dashboard desks', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
  });

  test('the knob names the desk; click opens the drawer from the top, Alt+N picks a desk, Esc closes', async ({ page }) => {
    const knob = page.getByTestId('desk-knob');
    await expect(knob).toBeVisible();
    await expect(knob).toContainText('Owner desk');
    // the knob sits in the middle at the top, and shows its shortcut
    const box = (await knob.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThan(4);
    expect(box.y).toBeLessThan(20);
    await expect(knob.locator('.vq-kbd kbd')).toHaveCount(2);

    await knob.click();
    const drawer = page.getByTestId('desk-drawer');
    await expect(drawer).toBeVisible();
    const owner = onDesk(page, 'preset-owner');
    await expect(owner.locator('[data-kind="dashboard"]')).toHaveCount(1);
    await expect(owner.locator('[data-kind="today"]')).toHaveCount(1);
    await expect(owner.locator('[data-kind="target"]')).toHaveCount(1);
    await expect(page.getByTestId('desk-tab-preset-owner')).toHaveAttribute('aria-current', 'page');

    // Alt+2 = the second desk
    await page.keyboard.press('Alt+Digit2');
    const factory = onDesk(page, 'preset-factory');
    await expect(factory.locator('[data-kind="dashboard"]')).toContainText('Daily dispatch');
    // one dashboard on a wide desk: the extra large tile, widgets stacked beside it
    await expect(factory.locator('[data-kind="dashboard"]')).toHaveAttribute('data-size', 'xlarge');

    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(page.getByTestId('desk-knob')).toContainText('Factory desk');
  });

  test('Ctrl/⌘+↓ toggles the drawer and pulling the knob down opens it (no sideways swipe)', async ({ page }) => {
    await page.mouse.click(1300, 790);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+ArrowDown');
    await expect(page.getByTestId('desk-drawer')).toBeVisible();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+ArrowDown');
    await expect(page.getByTestId('desk-drawer')).toHaveCount(0);
    // Ctrl+→ moves to the AI employees only: desks are no longer in the sideways strip
    await page.keyboard.press('Control+ArrowRight');
    await expect(page.locator('[data-testid="desk-desktop"]')).toHaveCount(0);
    await page.keyboard.press('Control+ArrowLeft');
    await expect(page.getByTestId('desk-knob')).toBeVisible();

    const knob = (await page.getByTestId('desk-knob').boundingBox())!;
    await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
    await page.mouse.down();
    await page.mouse.move(knob.x + knob.width / 2, knob.y + 20, { steps: 4 });
    await page.mouse.move(knob.x + knob.width / 2, knob.y + 90, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByTestId('desk-drawer')).toBeVisible();
    await page.getByTestId('desk-drawer-close').click();
    await expect(page.getByTestId('desk-drawer')).toHaveCount(0);
  });

  test('"Edit desks" in the drawer saves the desk; ⌘/Ctrl+S saves too', async ({ page }) => {
    await page.getByTestId('desk-knob').click();
    await page.getByTestId('desk-tab-preset-factory').click();
    await page.getByTestId('desk-edit').click();
    const name = page.getByTestId('desk-editor-name');
    await expect(name).toHaveValue('Factory desk');
    await name.fill('Factory floor');
    await expect(page.getByTestId('desk-editor-save').locator('.vq-kbd kbd')).toHaveCount(2);
    const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().includes('/dashboard-desks/preset-factory'));
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+KeyS' : 'Control+KeyS');
    const body = (await put).postDataJSON();
    expect(body.name).toBe('Factory floor');
    expect(body.dashboardIds).toEqual(['d1']);
    await expect(page.getByText('Desk saved')).toBeVisible();
  });

  test('"show me factory desk" opens the drawer on it', async ({ page }) => {
    const input = page.getByTestId('agent-input').first();
    await input.fill('show me factory desk');
    await input.press('Enter');
    await expect(page.getByTestId('desk-drawer')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('desk-tab-preset-factory')).toHaveAttribute('aria-current', 'page');
  });
});
