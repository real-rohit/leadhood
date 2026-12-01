import { test, expect } from '@playwright/test';
import { E2E } from './helpers/e2e-env';
import { localAgentSession, mockCompanion, signIn } from './helpers/agent-mocks';

/**
 * Web companion (spec §7): inbox → AI tab → "What to say" → draft card; pane tabs at 1280 / 1440 px,
 * the Drawer below 1150 px (a click into the composer does not close it); Tasks today strip.
 * Needs the local stack + `scripts/dev/.local-tokens.json`; skipped otherwise.
 */
const session = localAgentSession();
test.skip(!session, 'run scripts/dev/local-login.mjs first');

async function openFirstChat(page: import('@playwright/test').Page) {
  await page.goto(`${E2E.webBase}/dashboard/inbox`);
  await page.locator('.inbox-conv-row').first().click();
}

for (const width of [1280, 1440]) {
  test(`AI | Details tabs in one aside at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockCompanion(page);
    await signIn(page, session!);
    await openFirstChat(page);
    await page.getByTestId('inbox-ask-ai').click();
    const pane = page.getByTestId('right-pane');
    await expect(pane).toBeVisible();
    await expect(page.getByTestId('pane-tab-ai')).toHaveAttribute('aria-selected', 'true');
    await expect(pane.getByTestId('agent-next-card')).toBeVisible();
    await page.getByTestId('pane-tab-details').click();
    await expect(page.getByTestId('pane-tab-details')).toHaveAttribute('aria-selected', 'true');
  });
}

test('below 1150px the pane is a non-trapping drawer', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await mockCompanion(page);
  await signIn(page, session!);
  await openFirstChat(page);
  await page.getByTestId('inbox-ask-ai').click();
  await expect(page.getByTestId('right-pane')).toBeVisible();
  // Clicking into the composer keeps the drawer open (no click-outside, no focus trap).
  await page.locator('.inbox-composer textarea').click();
  await expect(page.getByTestId('right-pane')).toBeVisible();
});

test('composer "What to say" chip shows a draft in the AI tab', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockCompanion(page);
  await signIn(page, session!);
  await openFirstChat(page);
  await page.getByTestId('composer-chip-reply').click();
  await expect(page.getByTestId('agent-draft-card')).toBeVisible();
  await page.getByTestId('agent-draft-card').getByRole('button', { name: 'Edit' }).click();
  await expect(page.locator('.inbox-composer textarea')).toHaveValue(/Makrana White/);
});

test('Tasks: today strip and pending call summary row', async ({ page }) => {
  await mockCompanion(page);
  await signIn(page, session!);
  await page.goto(`${E2E.webBase}/dashboard/tasks`);
  await expect(page.getByTestId('agent-today-line')).toContainText('Rahul Sharma');
  const row = page.getByTestId('agent-pending-summary').first();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Apply' }).click();
});
