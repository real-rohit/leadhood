import { test, expect, type Page } from '@playwright/test';
import { openDesktop } from './customize-helpers';

const tour = (page: Page) => page.getByTestId('coach-mark');

// The Desktop tour: first run, skippable, resumable (step saved on the server), re-opened from the menu.
test.describe('Desktop tour', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('a new member gets the tour; Next walks it, Skip keeps the step on the server', async ({ page }) => {
    const m = await openDesktop(page, { coach: true, prefs: { enabled: true } });
    await expect(tour(page)).toBeVisible({ timeout: 30_000 });
    await expect(tour(page)).toHaveAttribute('data-step', 'welcome');
    // The owner hears about the whole business (role-aware copy).
    await expect(tour(page)).toContainText('Your whole business');
    await page.getByTestId('coach-next').click();
    await expect(tour(page)).toHaveAttribute('data-step', 'dock');
    await page.getByTestId('coach-next').click();
    await expect(tour(page)).toHaveAttribute('data-step', 'agent');
    await page.getByTestId('coach-back').click();
    await expect(tour(page)).toHaveAttribute('data-step', 'dock');
    await page.getByTestId('coach-skip').click();
    await expect(tour(page)).toHaveCount(0);
    await expect.poll(() => m.serverPrefs().onboarding, { timeout: 10_000 }).toMatchObject({ skipped: true, step: 1 });
  });

  test('a member who stopped halfway resumes there after a reload', async ({ page }) => {
    await openDesktop(page, { coach: true, prefs: { enabled: true, onboarding: { step: 2, version: 2 } } });
    await expect(tour(page)).toBeVisible({ timeout: 30_000 });
    await expect(tour(page)).toHaveAttribute('data-step', 'agent');
    await expect(tour(page)).toContainText(/Step 3 of \d+/);
  });

  test('finishing marks it done, and the tray menu opens it again', async ({ page }) => {
    const m = await openDesktop(page, { coach: true, prefs: { enabled: true } });
    await expect(tour(page)).toBeVisible({ timeout: 30_000 });
    for (let i = 0; i < 12; i++) {
      if ((await tour(page).getAttribute('data-step')) === 'finish') break;
      await page.keyboard.press('ArrowRight');
    }
    await expect(tour(page)).toHaveAttribute('data-step', 'finish');
    await page.getByTestId('coach-next').click();
    await expect(tour(page)).toHaveCount(0);
    await expect.poll(() => m.serverPrefs().onboarding, { timeout: 10_000 }).toMatchObject({ done: true });

    await page.getByTestId('tray-brand').click();
    await page.getByRole('menuitem', { name: 'Take the tour' }).click();
    await expect(tour(page)).toHaveAttribute('data-step', 'welcome');
  });

  test('a member who finished on another device is not asked again', async ({ page }) => {
    await openDesktop(page, { coach: true, prefs: { enabled: true, onboarding: { done: true, version: 2 } } });
    await page.waitForTimeout(2000);
    await expect(tour(page)).toHaveCount(0);
  });

  test('the owner hears about team desks on the desks step; the tour ends on finish', async ({ page }) => {
    await openDesktop(page, { coach: true, desks: true, prefs: { enabled: true } });
    await expect(tour(page)).toBeVisible({ timeout: 30_000 });
    const seen: string[] = [];
    for (let i = 0; i < 12; i++) {
      const s = (await tour(page).getAttribute('data-step')) ?? '';
      seen.push(s);
      if (s === 'desks') await expect(tour(page)).toContainText('build desks for your team');
      if (s === 'finish') break;
      await page.keyboard.press('ArrowRight');
    }
    expect(seen[0]).toBe('welcome');
    expect(seen).toContain('desks');
    expect(seen).toContain('customize');
    expect(seen[seen.length - 1]).toBe('finish');
  });
});
