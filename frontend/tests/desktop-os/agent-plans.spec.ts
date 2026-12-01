import { test, expect } from '@playwright/test';
import { askAgent, desk, openDesktop } from './customize-helpers';

// The desktop agent runs several Desktop actions from one ask, with a progress line and Undo.
test.describe('Desktop agent plans', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('three changes in one ask, each saved, all undone in one click', async ({ page }) => {
    const m = await openDesktop(page);
    await expect(page.locator('[data-dock-app="calendar"]')).toHaveCount(1);
    await askAgent(page, 'unpin calendar, dark mode and move the dock to the right');
    const plan = page.getByTestId('agent-plan').last();
    await expect(plan).toBeVisible();
    await expect(plan.getByTestId('agent-plan-step')).toHaveCount(3);
    await expect(plan).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
    await expect(plan.getByTestId('agent-plan-step').filter({ hasText: 'Remove Calendar from the dock' })).toHaveAttribute('data-state', 'done');
    await expect(desk(page)).toHaveAttribute('data-dock-pos', 'right');
    await expect(desk(page)).toHaveAttribute('data-appearance', 'dark');
    await expect(page.locator('[data-dock-app="calendar"]')).toHaveCount(0);
    await expect.poll(() => m.serverPrefs().dock?.position, { timeout: 10_000 }).toBe('right');

    await plan.getByTestId('agent-plan-undo').click();
    await expect(plan).toHaveAttribute('data-status', 'undone');
    await expect(desk(page)).not.toHaveAttribute('data-dock-pos', /.+/);
    await expect(desk(page)).toHaveAttribute('data-appearance', 'light');
    await expect.poll(() => m.serverPrefs().dock?.position, { timeout: 10_000 }).toBeUndefined();
    await expect(page.locator('[data-dock-app="calendar"]')).toHaveCount(1);
  });

  test('widgets: remove one and tidy up', async ({ page }) => {
    await openDesktop(page);
    const widgets = page.getByTestId('desktop-widgets');
    await expect(widgets.locator('[data-widget="clock"]').first()).toBeVisible({ timeout: 20_000 });
    await askAgent(page, 'remove the clock widget and tidy my desktop');
    const plan = page.getByTestId('agent-plan').last();
    await expect(plan).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
    await expect(widgets.locator('[data-widget="clock"]')).toHaveCount(0);
  });

  test('a risky step waits for Run; a desk is created for the owner', async ({ page }) => {
    const m = await openDesktop(page, { desks: true });
    await askAgent(page, 'create a calling desk and open launchpad');
    const plan = page.getByTestId('agent-plan').last();
    await expect(plan).toHaveAttribute('data-status', 'review');
    expect(m.deskWrites.length).toBe(0);
    await plan.getByTestId('agent-plan-run').click();
    await expect(plan).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
    expect(m.deskWrites.some((w) => w.method === 'POST' && (w.body as { name?: string })?.name === 'calling desk')).toBe(true);
  });

  test('what the Desktop does not know goes to the agent inside the plan', async ({ page }) => {
    await openDesktop(page);
    await askAgent(page, 'dark mode and create a task for Riya');
    const plan = page.getByTestId('agent-plan').last();
    await expect(plan.getByTestId('agent-plan-step').nth(1)).toContainText('Ask the agent: create a task for Riya');
    await expect(plan).toHaveAttribute('data-status', 'done', { timeout: 20_000 });
    // The mock agent answered the ask.
    await expect(page.getByText(/Noted: .create a task for Riya./).first()).toBeAttached();
  });

  test('a plain question still goes to the agent, with no plan', async ({ page }) => {
    await openDesktop(page);
    await askAgent(page, 'what needs my attention?');
    await expect(page.getByText(/3 escalations need a person/).first()).toBeAttached({ timeout: 15_000 });
    await expect(page.getByTestId('agent-plan')).toHaveCount(0);
  });
});
