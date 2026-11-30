import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';

// Widget Studio with the demo mock API (fixtures.mjs): "Tasks due today" (published, small + medium)
// and "Blocks arrived" (draft). Each widget's page calls get_tasks_summary through the widget bridge
// and shows 7 (late 2). The Factory desk holds "Tasks due today".
type Mocks = {
  installMocks: (page: Page, opts?: { desks?: boolean; desktop?: boolean }) => Promise<void>;
  resetDesks: () => void;
  resetWidgets: () => void;
  widgetWrites: { method: string; p: string; body: any }[];
};
const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<Mocks>;
const mocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

async function hideOverlay(page: Page) {
  await expect(async () => {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  }).toPass({ timeout: 30_000 });
}

/** The widget's own page inside a card (srcdoc frame). */
const frameIn = (page: Page, scope: string) => page.frameLocator(`${scope} iframe`).first();

test.describe('Widget Studio', () => {
  let m: Mocks;
  test.beforeEach(async ({ page }) => {
    m = await mocks();
    m.resetWidgets();
    m.resetDesks();
    await page.setViewportSize({ width: 1440, height: 900 });
    await m.installMocks(page, { desktop: false, desks: true });
    await page.goto(`${E2E.webBase}/dashboard/widget-studio`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('widget-studio')).toBeVisible({ timeout: 120_000 });
    await hideOverlay(page);
  });

  test('lists widgets with their status; a widget runs live at each size it offers', async ({ page }) => {
    await expect(page.getByTestId('studio-hero')).toBeVisible();
    await expect(page.getByTestId('studio-item-w1')).toContainText('Published');
    await expect(page.getByTestId('studio-item-w2')).toContainText('Draft');

    await page.getByTestId('studio-item-w1').click();
    await expect(page.getByTestId('studio-preview-small')).toBeVisible();
    await expect(page.getByTestId('studio-preview-medium')).toBeVisible();
    await expect(page.getByTestId('studio-preview-large')).toHaveCount(0);
    await expect(page.getByTestId('studio-stage')).toContainText('Size not offered');
    // The card is the desktop card: its name in the head, and the page's data through the bridge.
    await expect(page.getByTestId('studio-preview-medium').locator('[data-widget="custom"]')).toContainText('Tasks due today');
    await expect(frameIn(page, '[data-testid="studio-preview-medium"]').getByTestId('w-number')).toHaveText('7');
    await expect(frameIn(page, '[data-testid="studio-preview-medium"]').getByTestId('w-late')).toHaveText('2');
    // Smaller sizes show less: the small card hides the "late" line.
    await expect(frameIn(page, '[data-testid="studio-preview-small"]').getByTestId('w-late')).toBeHidden();
    expect(m.widgetWrites.some((w) => w.p === '/custom-widgets/w1/tools/get_tasks_summary')).toBe(true);
    await expect(page.getByTestId('studio-inspector')).toContainText('get_tasks_summary');
  });

  test('describe a widget in plain words: the AI writes a draft', async ({ page }) => {
    await page.getByTestId('studio-prompt').fill("Today's dispatch: trucks out, loads pending");
    await page.getByTestId('studio-generate').click();
    await expect(page.getByTestId('studio-item-w3')).toContainText('Dispatch today');
    await expect(page.getByTestId('studio-status')).toHaveText('Draft');
    await expect(page.getByTestId('studio-preview-large')).toBeVisible();
    const gen = m.widgetWrites.find((w) => w.p === '/custom-widgets/generate');
    expect(gen?.body).toEqual({ prompt: "Today's dispatch: trucks out, loads pending" });
  });

  test('regenerate, view an old version and restore it', async ({ page }) => {
    await page.getByTestId('studio-item-w1').click();
    await page.getByTestId('studio-prompt').fill('make the number bigger');
    await page.getByTestId('studio-generate').click();
    await expect(page.getByTestId('studio-versions')).toContainText('v3');
    expect(m.widgetWrites.find((w) => w.p === '/custom-widgets/generate')?.body).toEqual({ prompt: 'make the number bigger', widgetId: 'w1' });

    await page.getByTestId('studio-version-1').click();
    await expect(page.getByTestId('studio-version-banner')).toContainText('version 1');
    await expect(frameIn(page, '[data-testid="studio-preview-medium"]').locator('body')).toContainText('Old due today');
    await page.getByTestId('studio-version-restore').click();
    await expect(page.getByTestId('studio-version-banner')).toHaveCount(0);
    expect(m.widgetWrites.some((w) => w.p === '/custom-widgets/w1/versions/1/restore')).toBe(true);
    await expect(page.getByTestId('studio-versions')).toContainText('v4');
  });

  test('edit details and sizes, publish, and put it on a desk', async ({ page }) => {
    await page.getByTestId('studio-item-w2').click();
    await page.getByTestId('studio-name').fill('Blocks in today');
    await page.getByTestId('studio-size-large').click();
    await expect(page.getByTestId('studio-stage')).toContainText('Size not offered');
    await page.getByTestId('studio-save').click();
    await expect.poll(() => m.widgetWrites.find((w) => w.method === 'PATCH')?.body?.name).toBe('Blocks in today');
    const saved = m.widgetWrites.find((w) => w.method === 'PATCH')!.body;
    expect(saved.sizes).toEqual(['small', 'medium']);

    await page.getByTestId('studio-publish').click();
    await expect(page.getByTestId('studio-status')).toHaveText('Published');
    // The list can re-render as the publish lands: open the dropdown again until the desk shows.
    const factoryDesk = page.getByRole('option', { name: 'Factory desk' });
    await expect(async () => {
      await page.getByTestId('studio-place-desk').click();
      await expect(factoryDesk).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await factoryDesk.click();
    await expect.poll(() => m.widgetWrites.find((w) => w.p === '/custom-widgets/w2/place')?.body).toEqual({ deskId: 'preset-factory', size: 'medium' });
  });

  test('make widgets from a dashboard', async ({ page }) => {
    await page.getByTestId('studio-from-dashboard').click();
    const modal = page.getByRole('dialog', { name: 'Make widgets from a dashboard' });
    await expect(modal).toBeVisible();
    await page.getByTestId('studio-from-dashboard-pick').click();
    await page.getByRole('option').first().click();
    await page.getByTestId('studio-from-dashboard-run').click();
    await expect(page.getByText('1 widgets made, 1 already there')).toBeVisible();
    await expect(page.getByTestId('studio-item-w3')).toContainText('Pending cutting');
  });
});

const CLIPPED = '<!doctype html><html><body><div data-testid="w-label" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:60px">Blocks waiting at the cutting yard today</div></body></html>';

for (const vp of [
  { name: 'desktop 1440x900', width: 1440, height: 900, view: 'desktop' },
  { name: 'phone 390x844', width: 390, height: 844, view: 'phone' },
]) {
  test.describe(`Widget Studio fits and flags cut-off text (${vp.name})`, () => {
    let m: Mocks;
    test.beforeEach(async ({ page }) => {
      m = await mocks();
      m.resetWidgets();
      m.resetDesks();
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await m.installMocks(page, { desktop: false, desks: true });
      await page.goto(`${E2E.webBase}/dashboard/widget-studio`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('widget-studio')).toBeVisible({ timeout: 120_000 });
      await hideOverlay(page);
    });

    test('previews fit the screen and a widget that fits shows no warning', async ({ page }) => {
      await page.getByTestId('studio-item-w1').click();
      await expect(page.getByTestId('studio-stage')).toHaveAttribute('data-view', vp.view);
      await expect(frameIn(page, '[data-testid="studio-preview-medium"]').getByTestId('w-number')).toHaveText('7');
      // Nothing on the page scrolls sideways, and every preview is inside the screen.
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide).toBeLessThanOrEqual(1);
      for (const size of ['small', 'medium']) {
        const box = (await page.getByTestId(`studio-preview-${size}`).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
      }
      await page.waitForTimeout(1200);
      await expect(page.getByTestId('studio-clip-warning')).toHaveCount(0);
      await expect(page.getByTestId('studio-preview-small')).toHaveAttribute('data-clipped', 'false');
    });

    test('cut-off words are flagged per size and before publish', async ({ page }) => {
      await page.getByTestId('studio-item-w2').click();
      await page.getByTestId('studio-tab-code').click();
      await page.getByTestId('studio-code').fill(CLIPPED);
      await page.getByRole('button', { name: 'Save code' }).click();
      await expect.poll(() => m.widgetWrites.some((w) => w.method === 'PATCH' && w.body?.html === CLIPPED)).toBe(true);
      await page.getByRole('tab', { name: 'Preview' }).click();
      await expect(frameIn(page, '[data-testid="studio-preview-small"]').getByTestId('w-label')).toBeVisible();
      await expect(page.getByTestId('studio-clip-small')).toBeVisible();
      await expect(page.getByTestId('studio-preview-small')).toHaveAttribute('data-clipped', 'true');
      // The warning sits on the stage and by the Publish switch (the widget is a draft).
      await expect(page.getByTestId('studio-clip-warning')).toHaveCount(2);
      await expect(page.getByTestId('studio-clip-warning').first()).toContainText('Small');
    });
  });
}

test.describe('Custom widgets on the desktop and on desks', () => {
  let m: Mocks;
  test.beforeEach(async ({ page }) => {
    m = await mocks();
    m.resetWidgets();
    m.resetDesks();
    await page.setViewportSize({ width: 1440, height: 900 });
    await m.installMocks(page, { desks: true });
    await page.goto(`${E2E.webBase}/dashboard`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('employee-spaces')).toBeVisible({ timeout: 120_000 });
    await hideOverlay(page);
  });

  test('a desk mixes a dashboard, built-in widgets and a custom widget, live', async ({ page }) => {
    await page.getByTestId('desk-knob').click();
    await page.keyboard.press('Alt+Digit2');
    const factory = page.locator('[data-testid="desk-desktop"][data-desk="preset-factory"]');
    await expect(factory.locator('[data-kind="dashboard"]')).toHaveCount(1);
    await expect(factory.locator('[data-kind="tasks"]')).toHaveCount(1);
    const custom = factory.locator('[data-kind="custom"]');
    await expect(custom).toHaveCount(1);
    await expect(custom).toContainText('Tasks due today');
    await expect(page.frameLocator('[data-testid="desk-desktop"][data-desk="preset-factory"] [data-kind="custom"] iframe').getByTestId('w-number')).toHaveText('7');
  });

  test('the Add widget gallery offers published custom widgets next to the built-in ones', async ({ page }) => {
    await page.locator('[data-widget]').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit widgets' }).click();
    await page.getByTestId('widgets-add').click();
    const gallery = page.getByTestId('widget-gallery');
    await expect(gallery).toBeVisible();
    await expect(gallery.locator('[data-gallery-kind="custom:w1"]')).toContainText('Tasks due today');
    // Drafts are never offered.
    await expect(gallery.locator('[data-gallery-kind="custom:w2"]')).toHaveCount(0);
    await expect(gallery.locator('[data-gallery-kind="clock"]')).toHaveCount(1);

    await gallery.locator('[data-gallery-kind="custom:w1"]').click();
    await expect(gallery.getByTestId('gallery-custom:w1-medium')).toBeVisible();
    await expect(gallery.getByTestId('gallery-custom:w1-large')).toHaveCount(0);
    await gallery.getByTestId('gallery-custom:w1-small').click();
    await expect(page.locator('[data-widget="custom"][data-custom-widget="w1"]')).toHaveCount(1);
    await expect(page.frameLocator('[data-widget="custom"][data-custom-widget="w1"] iframe').getByTestId('w-number')).toHaveText('7');
  });
});
