import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';

// The demo mock API (no backend): owner "Ankit Sharma", 3 AI employees (Riya working, Arjun waiting
// with 2 holds, Meera asleep). Same mocks as record-demo.mjs; loaded as native ESM (it uses
// import.meta), past Playwright's CommonJS transform.
type InstallMocks = (page: Page) => Promise<void>;
const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<{ installMocks: InstallMocks }>;
const installMocks: InstallMocks = async (page) => (await nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href)).installMocks(page);

/**
 * Desktop OS AI employees: the side dock, an employee desktop and Spaces, on the real /dashboard
 * with every API mocked. Needs only `next dev` (use E2E_WEB_URL=http://localhost:3000).
 */
const DASHBOARD = `${E2E.webBase}/dashboard`;

async function open(page: Page) {
  await installMocks(page);
  await page.goto(DASHBOARD, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('employee-side-dock')).toBeVisible({ timeout: 120_000 });
  // next dev may still reload the page once after the first compile: retry instead of failing.
  await expect(async () => {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  }).toPass({ timeout: 30_000 });
}

test.describe('Desktop OS AI employees', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
  });

  test('side dock: status rings, badge, dock label, safe area', async ({ page }) => {
    const riya = page.getByTestId('employee-dock-emp-riya');
    const arjun = page.getByTestId('employee-dock-emp-arjun');
    const meera = page.getByTestId('employee-dock-emp-meera');
    await expect(riya).toHaveAttribute('data-status', 'working');
    await expect(arjun).toHaveAttribute('data-status', 'waiting');
    await expect(meera).toHaveAttribute('data-status', 'asleep');
    await expect(arjun.locator('.vq-de-badge')).toHaveText('2');

    // At rest the dock stays inside the 76 px left safe area the widgets respect.
    const dock = await page.getByTestId('employee-side-dock').boundingBox();
    expect(dock!.x + dock!.width).toBeLessThanOrEqual(76);
    // Every icon sits on the same edge baseline.
    const xs = await Promise.all([riya, arjun, meera].map(async (l) => Math.round((await l.boundingBox())!.x)));
    expect(new Set(xs).size).toBe(1);

    // Hover: the icon magnifies and its name / status label shows inside the strip, under the face.
    const before = (await riya.boundingBox())!.width;
    const c = (await riya.boundingBox())!;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 8 });
    await expect(page.getByRole('tooltip').filter({ hasText: 'Riya' })).toBeVisible();
    await expect.poll(async () => (await riya.boundingBox())!.width).toBeGreaterThan(before + 10);
    // The magnified icon and its label stay inside the glass slab (which grows with it): never over widgets (critique #17).
    await page.waitForTimeout(600);
    const label = (await page.getByRole('tooltip').filter({ hasText: 'Riya' }).boundingBox())!;
    const icon = (await riya.boundingBox())!;
    const slab = (await page.locator('.vq-de-dock__glass').boundingBox())!;
    expect(icon.x + icon.width).toBeLessThanOrEqual(slab.x + slab.width);
    expect(label.x).toBeGreaterThanOrEqual(slab.x - 1);
    expect(label.x + label.width).toBeLessThanOrEqual(slab.x + slab.width + 1);
    // Even fully magnified, the slab ends where the desktop content starts (84 px).
    expect(slab.x + slab.width).toBeLessThanOrEqual(84 + 1);
    expect(label.y).toBeGreaterThanOrEqual(icon.y + icon.height - 1);
  });

  test('employee desktop: counts, waiting with Approve, no money', async ({ page }) => {
    await page.getByTestId('employee-dock-emp-arjun').click();
    const desk = page.getByTestId('employee-desktop-emp-arjun');
    await expect(desk).toBeVisible();
    // Owner must-fix: with the pointer still on the icon, its label is gone (never over "Today's work").
    await page.waitForTimeout(400);
    await expect(page.getByRole('tooltip').filter({ hasText: 'Arjun' })).toHaveCount(0);
    // Owner must-fix: the status chip ("Working") is never clipped.
    const chip = desk.locator('.vq-de-status').first();
    expect(await chip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    const chipBox = (await chip.boundingBox())!;
    // Fully inside the hero (nothing that clips it), with its text on one line.
    const hero = (await desk.locator('.vq-de-hero').boundingBox())!;
    expect(chipBox.x).toBeGreaterThanOrEqual(hero.x - 1);
    expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(hero.x + hero.width + 1);
    expect(chipBox.height).toBeLessThan(32);
    await page.mouse.move(720, 600);
    await page.waitForTimeout(800);

    // Breathing room: ≥ 24 px between the menu bar and the first row of content, and between the
    // side dock's glass and the content on the left.
    // No top bar on the desktop: the safe gap is measured from the screen top.
    const bar = { x: 0, y: 0, width: 1440, height: 0 };
    const back = (await desk.getByTestId('employee-desktop-back').boundingBox())!;
    const face = (await desk.locator('.vq-de-hero .vq-de-face').boundingBox())!;
    const right = (await desk.getByTestId('widget-probation').boundingBox())!;
    for (const top of [back.y - (40 - back.height) / 2, face.y, right.y]) expect(Math.round(top - (bar.y + bar.height))).toBeGreaterThanOrEqual(24);
    const dock = (await page.locator('.vq-de-dock__glass').boundingBox())!;
    expect(back.x - (dock.x + dock.width)).toBeGreaterThanOrEqual(16);
    // All three columns start on one line, 16 px under the 40 px header row.
    const work0 = (await desk.getByTestId('widget-work-today').boundingBox())!;
    expect(Math.round(work0.y)).toBe(Math.round(right.y));
    expect(Math.round(work0.y - (back.y + back.height / 2 + 20))).toBe(16);
    expect(face.y).toBeGreaterThanOrEqual(work0.y - 1);
    // Cards in a column are on the 16 px rhythm.
    const work = (await desk.getByTestId('widget-work-today').boundingBox())!;
    const wait = (await desk.getByTestId('widget-waiting').boundingBox())!;
    expect(Math.round(wait.y - (work.y + work.height))).toBe(16);

    await expect(desk.getByTestId('widget-work-today')).toBeVisible();
    await expect(desk.getByTestId('work-held')).toContainText('2');
    await expect(desk.getByTestId('work-messages')).toContainText('34');
    await expect(desk.getByTestId('widget-budget')).toHaveCount(0);
    await expect(desk).not.toContainText('₹');
    for (const id of ['widget-waiting', 'widget-probation', 'widget-diary', 'widget-actions']) await expect(desk.getByTestId(id)).toBeVisible();
    const waiting = desk.getByTestId('widget-waiting');
    await expect(waiting.getByRole('button', { name: 'Approve' })).toHaveCount(2);
    const decide = page.waitForRequest((r) => r.method() === 'POST' && /\/holds\/[^/]+\/decide$/.test(new URL(r.url()).pathname));
    await waiting.getByRole('button', { name: 'Approve' }).first().click();
    expect((await decide).postDataJSON()).toMatchObject({ action: 'approve' });
  });

  test('Last actions times form one column; no Spaces dots on a computer', async ({ page }) => {
    await page.getByTestId('employee-dock-emp-riya').click();
    const desk = page.getByTestId('employee-desktop-emp-riya');
    await expect(desk.getByTestId('widget-actions')).toBeVisible();
    const times = desk.locator('.vq-de-list.is-actions .vq-de-list__when');
    await expect(times.first()).toBeVisible();
    const rights = await times.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().right)));
    expect(rights.length).toBeGreaterThan(1);
    expect(new Set(rights).size).toBe(1);
    // On a computer the Spaces dots are hidden: the AI-employee strip is the switcher (f03c585e).
    await expect(page.locator('.vq-de-spaces__dots')).toBeHidden();
  });

  test('Spaces: Ctrl+arrows move, the indicator shows, the edge bumps back', async ({ page }) => {
    // Focus the empty desktop (not a dock icon) first.
    await page.mouse.click(1300, 790);
    await page.keyboard.press('Control+ArrowRight');
    await expect(page.getByTestId('employee-desktop-emp-riya')).toBeInViewport();
    await expect(page.getByTestId('spaces-hud')).toBeVisible();
    await page.keyboard.press('Control+ArrowLeft');
    await expect(page.getByTestId('desktop-agent')).toBeInViewport();
    // At the first desktop a further move stays put (rubber band, then back).
    await page.keyboard.press('Control+ArrowLeft');
    await expect(page.getByTestId('desktop-agent')).toBeInViewport();
    await page.getByTestId('employee-desktop-back').first().isVisible();
  });
});
