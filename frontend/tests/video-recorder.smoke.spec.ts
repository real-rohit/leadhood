/**
 * Browser smoke test for the Video Studio recorder demo page (/dev/video-recorder), with
 * Chromium's fake camera and mic. Needs the frontend dev server (no backend, no login):
 *   npx next dev --webpack   then   npx playwright test tests/video-recorder.smoke.spec.ts --trace off
 */
import { expect, test } from '@playwright/test';

test.use({
  permissions: ['camera', 'microphone'],
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    // A Chromium other than the one this Playwright version downloads (e.g. a CI image).
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
  },
});

for (const viewport of [
  { name: 'laptop', width: 1366, height: 820 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`record, review, keep, upload and hand over takes (${viewport.name})`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/dev/video-recorder');
    const recorder = page.getByTestId('studio-recorder');
    await expect(recorder).toBeVisible();

    // Live preview, guide, teleprompter and hints.
    await expect
      .poll(() => page.getByTestId('preview').evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect(page.getByTestId('framing-guide')).toBeVisible();
    await expect(page.getByTestId('teleprompter')).toContainText('Looking for marble');
    await expect(page.getByTestId('hints').locator('[data-hint]').first()).toBeVisible();

    // Take 1: countdown, record, clicker "next line", stop.
    await page.getByTestId('record').click();
    await expect(page.getByTestId('countdown')).toBeVisible();
    await expect(page.getByTestId('rec-badge')).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('PageDown');
    await expect(page.getByTestId('teleprompter')).toHaveAttribute('data-line', '1');
    await page.waitForTimeout(1500);
    await page.getByTestId('stop').click();

    const take1 = page.getByTestId('take-1');
    await expect(take1).toHaveAttribute('data-state', 'review', { timeout: 10_000 });
    await expect(take1).toContainText('2 line marks');
    await expect(page.getByTestId('record')).toBeDisabled(); // keep or redo first

    // Redo replaces take 1 with a fresh recording.
    await take1.getByRole('button', { name: 'Redo' }).click();
    await expect(page.getByTestId('rec-badge')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(1200);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('take-1')).toHaveAttribute('data-state', 'review', { timeout: 10_000 });
    await expect(page.getByTestId('take-2')).toHaveCount(0);

    // The recorded blob plays back.
    await expect
      .poll(() => page.getByTestId('take-1').locator('video').evaluate((v: HTMLVideoElement) => v.readyState), { timeout: 10_000 })
      .toBeGreaterThan(0);

    // Keep → chunked mock upload → hand over.
    await page.getByTestId('take-1').getByRole('button', { name: 'Keep' }).click();
    await expect(page.getByTestId('take-1')).toHaveAttribute('data-upload', 'done', { timeout: 30_000 });
    await page.getByTestId('use-takes').click();
    await expect(page.getByTestId('sent')).toBeVisible();
    const ready = page.getByTestId('demo-ready');
    await expect(ready).toContainText('onTakesReady got 1 takes');
    const json = JSON.parse((await ready.locator('pre').textContent()) ?? '[]');
    expect(json[0].sizeBytes).toBeGreaterThan(0);
    expect(json[0].uploadId).toMatch(/^mock-upload-/);
    expect(json[0].result.assetId).toMatch(/^mock-asset-/);
    expect(json[0].marks[0]).toMatchObject({ lineIndex: 0, atMs: 0, source: 'start' });
    expect(json[0].mimeType).toMatch(/^video\/(mp4|webm)/);
  });
}
