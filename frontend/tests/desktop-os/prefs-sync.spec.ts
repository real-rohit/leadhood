import { test, expect } from '@playwright/test';
import { askAgent, desk, mocks, openDesktop, patched } from './customize-helpers';

// Desktop preferences live on the server (GET/PATCH /desktop-prefs), localStorage is only a cache.
test.describe('Desktop preferences sync', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test('the old per-browser setup is sent up once on first load', async ({ page }) => {
    const { USER_ID, ORG_ID } = await mocks();
    const m = await openDesktop(page, { prefs: {} }, async (p) => {
      await p.addInitScript(({ userId, orgId }) => {
        localStorage.setItem(`vq.desktop.v1.${userId}.${orgId}`, JSON.stringify({ pins: ['leads', 'tasks'] }));
        localStorage.setItem(`vq.desktop.look.${userId}`, JSON.stringify({ wallpaper: 'jade', appearance: 'dark' }));
        localStorage.setItem('vq.desktop.fx.minimize', 'scale');
      }, { userId: USER_ID, orgId: ORG_ID });
    });
    await expect.poll(() => patched(m).dock?.pins, { timeout: 15_000 }).toEqual(['leads', 'tasks']);
    const sent = patched(m);
    expect(sent.enabled).toBe(true);
    expect(sent.look).toMatchObject({ wallpaper: 'jade', appearance: 'dark' });
    expect(sent.display).toMatchObject({ windowFx: 'scale' });
    expect(sent.onboarding).toMatchObject({ done: true });
    // Desktop mode stayed on, with the old dock.
    await expect(desk(page)).toHaveAttribute('data-wallpaper', 'jade');
    await expect(page.locator('[data-dock-app="tasks"]')).toBeVisible();

    // A reload does not migrate again.
    const before = m.prefsWrites.length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('employee-spaces')).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(1500);
    expect(m.prefsWrites.length).toBe(before);
  });

  test('the server copy decides the dock, accent and tray', async ({ page }) => {
    await openDesktop(page, {
      prefs: {
        enabled: true,
        onboarding: { done: true, version: 2 },
        dock: { pins: ['leads', 'inbox'], position: 'left', size: 'large' },
        look: { accent: 'jade' },
        menubar: { hidden: ['clock'] },
      },
    });
    await expect(desk(page)).toHaveAttribute('data-dock-pos', 'left');
    await expect(desk(page)).toHaveAttribute('data-dock-size', 'large');
    await expect(desk(page)).toHaveAttribute('data-accent-choice', 'jade');
    await expect(page.locator('[data-dock-app="inbox"]')).toBeVisible();
    await expect(page.locator('[data-dock-app="tasks"]')).toHaveCount(0);
    await expect(page.getByTestId('desktop-tray').getByTestId('menubar-clock')).toHaveCount(0);
    // The dock stands on the left edge.
    const box = (await page.locator('.vq-dock').boundingBox())!;
    expect(box.height).toBeGreaterThan(box.width);
    expect(box.x).toBeLessThan(400);
  });

  test('Customize desktop saves each change to the account', async ({ page }) => {
    const m = await openDesktop(page);
    await page.keyboard.press('Control+Comma');
    const panel = page.getByTestId('customize-panel');
    await expect(page.getByTestId('customize-tab-look')).toBeVisible();
    void panel;

    await page.getByTestId('customize-tab-dock').click();
    await page.getByTestId('customize-dock-position').getByText('Right').click();
    await expect(desk(page)).toHaveAttribute('data-dock-pos', 'right');
    await expect.poll(() => m.serverPrefs().dock?.position, { timeout: 10_000 }).toBe('right');

    await page.getByTestId('customize-tab-look').click();
    await page.getByTestId('customize-accent-ruby').click();
    await expect(desk(page)).toHaveAttribute('data-accent-choice', 'ruby');

    await page.getByTestId('customize-tab-menubar').click();
    await page.getByTestId('customize-menubar-clock').click({ force: true });
    await expect.poll(() => m.serverPrefs().menubar?.hidden, { timeout: 10_000 }).toEqual(['clock']);
    await expect(page.getByTestId('customize-sync')).toHaveAttribute('data-status', 'ready');
    await page.getByTestId('customize-done').click();
    await expect(page.getByTestId('desktop-tray').getByTestId('menubar-clock')).toHaveCount(0);
  });

  test('a failed save is kept, shown and sent again', async ({ page }) => {
    const m = await openDesktop(page);
    m.failPrefsSaves(1);
    await page.keyboard.press('Control+Comma');
    await page.getByTestId('customize-tab-dock').click();
    await page.getByTestId('customize-dock-size').getByText('Small').click();
    await expect(page.getByTestId('customize-sync')).toHaveAttribute('data-status', 'error', { timeout: 10_000 });
    // The desktop already shows it (optimistic) …
    await expect(desk(page)).toHaveAttribute('data-dock-size', 'small');
    // … and the retry lands it on the server.
    await expect.poll(() => m.serverPrefs().dock?.size, { timeout: 20_000 }).toBe('small');
    await expect(page.getByTestId('customize-sync')).toHaveAttribute('data-status', 'ready');
  });

  test('a change the AI made through MCP shows after its answer', async ({ page }) => {
    const m = await openDesktop(page);
    await expect(desk(page)).not.toHaveAttribute('data-dock-pos', /.+/);
    // The agent's tools (update_desktop_prefs) wrote this on the server while it answered.
    m.setServerPrefs({ dock: { position: 'right' } });
    await askAgent(page, 'what needs my attention?');
    await expect(desk(page)).toHaveAttribute('data-dock-pos', 'right', { timeout: 15_000 });
  });
});
