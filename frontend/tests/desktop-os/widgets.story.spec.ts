import { expect, test } from '@playwright/test';
import { mockWidgetApis } from './widgets.mocks';

/**
 * Screenshots of the desktop widgets on the dev story page (`/dev/desktop-widgets`), all API
 * calls mocked. Needs `next dev` on E2E_WEB_URL; use http://localhost:3000 (next dev blocks its scripts for 127.0.0.1).
 *   npx playwright test tests/desktop-os/widgets.story.spec.ts --trace off
 * (cloud session: prefix PW_CHROMIUM_PATH=/opt/pw-browsers/chromium)
 * Images land in test-results/desktop-os/.
 */
const OUT = 'test-results/desktop-os';

test.use({
  viewport: { width: 1440, height: 1000 },
  // Cloud sessions: PW_CHROMIUM_PATH=/opt/pw-browsers/chromium (the preinstalled browser).
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

test.describe('desktop widgets story', () => {

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-12T10:09:30+05:30'));
  });

  test('owner sees every widget with data', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=owner');
    // Daily work starts from the desktop: the owner's default has the daily-work widgets.
    for (const kind of ['today', 'unreadChats', 'aiEmployees', 'factory', 'calls', 'needsYou', 'clock']) {
      await expect(page.locator(`[data-widget="${kind}"]`)).toBeVisible();
    }
    await page.waitForTimeout(1200); // count-up + chart entrance
    await page.screenshot({ path: `${OUT}/owner.png`, fullPage: true });
  });

  test('agent does not get owner-only widgets', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=agent&gallery=1');
    await expect(page.getByTestId('widget-gallery')).toBeVisible();
    await expect(page.getByTestId('gallery-aiSpend-small')).toHaveCount(0);
    await expect(page.getByTestId('gallery-aiEmployees-small')).toHaveCount(0);
    await expect(page.locator('[data-widget="funnel"]')).toHaveCount(0);
    // An agent's own day: tasks, unread chats and follow-ups (their numbers only, scoped on the server).
    for (const kind of ['tasks', 'unreadChats', 'followups', 'today']) {
      // on the desktop itself (the open gallery shows the same widgets as previews)
      await expect(page.getByTestId('desktop-widgets').locator(`[data-widget="${kind}"]`)).toBeVisible();
    }
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}/agent-gallery.png` });
  });

  test('empty states', async ({ page }) => {
    await mockWidgetApis(page, { empty: true });
    await page.goto('/dev/desktop-widgets?role=owner');
    await expect(page.locator('[data-widget="unreadChats"]')).toContainText('Every chat is read');
    await expect(page.locator('[data-widget="needsYou"]')).toContainText('Nothing needs you');
    await expect(page.locator('[data-widget="calls"]')).toContainText('No calls yet today');
    await expect(page.locator('[data-widget="factory"]')).toContainText('Nothing on the floor today');
    await expect(page.locator('[data-widget="aiEmployees"]')).toContainText('No AI employees yet');
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/empty.png`, fullPage: true });
  });

  test('error states offer a retry', async ({ page }) => {
    await mockWidgetApis(page, { fail: true });
    await page.goto('/dev/desktop-widgets?role=owner');
    for (const kind of ['unreadChats', 'needsYou', 'factory', 'calls']) {
      await expect(page.locator(`[data-widget="${kind}"]`).getByRole('button', { name: 'Try again' })).toBeVisible();
    }
    await page.screenshot({ path: `${OUT}/errors.png`, fullPage: true });
  });

  test('daily-work widgets open the right window', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=owner');
    const log = page.getByTestId('widget-bus-log');
    // Medium unread chats: a row opens Inbox on that chat.
    await page.locator('[data-widget="unreadChats"] [data-testid="unread-row"]').first().click();
    await expect(log).toContainText('/dashboard/inbox?conversationId=conv-1');
    // Needs you (small): the card opens the escalations queue.
    await page.locator('[data-widget="needsYou"]').click();
    await expect(log).toContainText('"id":"escalations"');
    await page.locator('[data-widget="factory"]').click();
    await expect(log).toContainText('/dashboard/operations');
    await page.locator('[data-widget="calls"]').click();
    await expect(log).toContainText('/dashboard/team?tab=calls');
    // AI employees: a row opens that employee's desk.
    await page.locator('[data-widget="aiEmployees"] [data-testid="employee-row"]').first().click();
    await expect(log).toContainText('openEmployee');
    // Quantities only: no money on any daily-work widget.
    for (const kind of ['unreadChats', 'needsYou', 'factory', 'calls', 'aiEmployees']) {
      await expect(page.locator(`[data-widget="${kind}"]`)).not.toContainText('₹');
    }
  });

  test('daily-work widgets at every size', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=owner&gallery=1');
    for (const kind of ['unreadChats', 'followups', 'needsYou', 'factory', 'calls', 'aiEmployees']) {
      await page.getByTestId('widget-gallery').getByRole('button', { name: new RegExp(`^${{ unreadChats: 'Unread chats', followups: 'Follow-ups', needsYou: 'Needs you', factory: 'Factory today', calls: 'Calls today', aiEmployees: 'AI employees' }[kind]}`) }).first().click();
      for (const size of ['small', 'medium', 'large']) await expect(page.getByTestId(`gallery-${kind}-${size}`)).toBeVisible();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${OUT}/gallery-${kind}.png` });
    }
  });

  test('edit mode and size menu', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=owner');
    const clock = page.locator('[data-widget="clock"]');
    await clock.click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: 'Medium' }).click();
    await expect(clock).toHaveAttribute('data-size', 'medium');
    await clock.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit widgets' }).click();
    await expect(page.getByTestId('desktop-widgets')).toHaveAttribute('data-editing', 'true');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/edit.png`, fullPage: true });
  });

  test('gallery click adds a widget', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=owner&gallery=1');
    await page.getByRole('button', { name: 'AI use' }).click();
    await expect(page.getByTestId('widget-gallery').getByText('Month').first()).toBeVisible();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/gallery.png` });
  });
});

// Real clock: Playwright's fixed time also freezes the springs (menus would never finish closing).
test.describe('desktop widgets grid and edit mode', () => {
  test('default desktop: balanced columns on one grid, nothing overlaps', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=owner');
    await expect(page.locator('[data-widget="clock"]')).toBeVisible();
    await page.waitForTimeout(800);
    const boxes = await page.locator('[data-widget]').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { kind: e.getAttribute('data-widget'), x: r.x, y: r.y, r: r.right, b: r.bottom };
      }),
    );
    const agent = await page.getByTestId('desktop-agent-cell').boundingBox();
    expect(agent).not.toBeNull();
    const left = boxes.filter((b) => b.r <= agent!.x + 1);
    const right = boxes.filter((b) => b.x >= agent!.x + agent!.width - 1);
    expect(left.length + right.length).toBe(boxes.length); // nothing sits over the agent
    const bottom = (l: typeof boxes) => Math.max(...l.map((b) => b.b));
    const top = (l: typeof boxes) => Math.min(...l.map((b) => b.y));
    expect(Math.abs(bottom(left) - bottom(right))).toBeLessThan(1.5);
    expect(Math.abs(top(left) - top(right))).toBeLessThan(1.5);
    // Small widgets are square.
    const clock = await page.locator('[data-widget="clock"]').boundingBox();
    expect(Math.abs(clock!.width - clock!.height)).toBeLessThan(1.5);
  });

  test('size menu previews live, then poof and arrange', async ({ page }) => {
    await mockWidgetApis(page);
    await page.goto('/dev/desktop-widgets?role=owner');
    const clock = page.locator('[data-widget="clock"]');
    await expect(clock).toHaveAttribute('data-size', 'small');
    await clock.click({ button: 'right' });
    await page.getByTestId('size-large').hover();
    await expect(clock).toHaveAttribute('data-size', 'large');
    await page.screenshot({ path: `${OUT}/size-preview.png` });
    await page.keyboard.press('Escape');
    await expect(clock).toHaveAttribute('data-size', 'small');

    await clock.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit widgets' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    // The jiggle never settles, so click the badge directly.
    await page.getByRole('button', { name: 'Remove Needs you' }).dispatchEvent('click');
    await expect(page.locator('[data-widget="needsYou"]')).toHaveCount(0);
    await page.getByTestId('widgets-arrange').click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/arranged.png` });
    for (const kind of ['clock', 'today', 'unreadChats', 'aiEmployees', 'factory', 'calls']) {
      await expect(page.locator(`[data-widget="${kind}"]`)).toBeVisible();
    }
  });
});
