import { test, expect } from '@playwright/test';
import { E2E } from './helpers/e2e-env';
import { localAgentSession, mockCompanion, signIn } from './helpers/agent-mocks';

/**
 * CallAssist (spec §4.3): the Call tap dials first, then Wrap shows at once with Didn't connect /
 * Connected; Connected starts the timer; an outcome saves and shows the summary with one Apply.
 */
const session = localAgentSession();
test.skip(!session, 'run scripts/dev/local-login.mjs first');

test('Dial → Wrap → Connected → summary confirm', async ({ page }) => {
  await mockCompanion(page);
  await signIn(page, session!);
  await page.goto(`${E2E.webBase}/dashboard/tasks`);
  const call = page.getByRole('link', { name: 'Call' }).first();
  test.skip(!(await call.count()), 'no lead task with a phone number');
  // Keep the tel: navigation from leaving the page in the test browser.
  await page.evaluate(() => {
    document.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('a[href^="tel:"]');
      if (a) e.preventDefault();
    }, true);
  });
  await call.click();
  const assist = page.getByTestId('call-assist');
  await expect(assist).toBeVisible();
  await expect(assist.getByTestId('call-prep-strip')).toBeVisible();
  await assist.getByRole('button', { name: 'Connected' }).click();
  await expect(assist.getByTestId('call-timer')).toBeVisible();
  await assist.getByTestId('call-outcome-interested').click();
  await expect(assist.getByTestId('agent-summary-card')).toBeVisible();
  await assist.getByTestId('agent-summary-card').getByRole('button', { name: 'Apply' }).click();
});
