import base from './playwright.config';
import { defineConfig } from '@playwright/test';

// Same as playwright.config.ts but on a preinstalled Chromium (cloud sessions):
// PW_CHROMIUM=/opt/pw-browsers/chromium npx playwright test -c playwright.local-chromium.config.ts
export default defineConfig({
  ...base,
  projects: (base.projects ?? []).map((p) => ({
    ...p,
    use: { ...p.use, launchOptions: { ...(p.use?.launchOptions ?? {}), executablePath: process.env.PW_CHROMIUM || '/opt/pw-browsers/chromium' } },
  })),
});
