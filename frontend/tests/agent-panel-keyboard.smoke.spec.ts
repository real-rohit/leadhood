import { test, expect } from '@playwright/test';
import { E2E } from './helpers/e2e-env';
import { localAgentSession, mockCompanion, signIn } from './helpers/agent-mocks';

/**
 * Ghost suggestion, keyboard only (spec §4.3 / §7): "Tap for a suggestion" → "Use suggestion" via
 * Ctrl/Cmd+Enter fills the composer; Tab moves focus and is never captured; Esc dismisses.
 */
const session = localAgentSession();
test.skip(!session, 'run scripts/dev/local-login.mjs first');

test('ghost reply: keyboard accept, Tab not captured', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockCompanion(page);
  await signIn(page, session!);
  await page.goto(`${E2E.webBase}/dashboard/inbox`);
  await page.locator('.inbox-conv-row').first().click();

  const tap = page.getByTestId('ghost-tap');
  test.skip(!(await tap.count()), 'the first chat is not waiting on a reply');
  await tap.click();
  await expect(page.getByTestId('ghost-suggestion')).toBeVisible();

  const box = page.locator('.inbox-composer textarea');
  await box.focus();
  // Tab leaves the composer (never accepts the suggestion).
  await page.keyboard.press('Tab');
  await expect(box).toHaveValue('');
  await box.focus();
  await page.keyboard.press(browserName === 'webkit' ? 'Meta+Enter' : 'Control+Enter');
  await expect(box).toHaveValue(/Makrana White/);
});
