// Opens a visible browser window (its own profile, nothing shared with the person's Chrome) at the
// VentaIQ sign-in page. The person signs in themselves; once the dashboard opens, the window closes
// and the session stays in this profile for the sharp tutorial screenshots.
const { chromium } = require(process.env.PW);
(async () => {
  const ctx = await chromium.launchPersistentContext(process.env.PROFILE, { channel: 'msedge', headless: false, viewport: { width: 1280, height: 720 } });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto('https://ventaiq.ai/login');
  await page.waitForURL(/\/dashboard/, { timeout: 15 * 60 * 1000 });
  await page.waitForTimeout(5000);
  console.log('SIGNED_IN');
  await ctx.close();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
