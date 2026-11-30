import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';

/** The demo mock API (fixtures.mjs), with the Desktop preferences kept in memory like the server. */
export type Mocks = {
  installMocks: (page: Page, opts?: { desktop?: boolean; coach?: boolean; desks?: boolean; prefs?: Record<string, unknown> | 'keep' | null }) => Promise<void>;
  resetDesks: () => void;
  prefsWrites: Array<{ method: string; p: string; body: { patch?: Record<string, unknown>; sections?: string[]; apply?: string } | null }>;
  deskWrites: Array<{ method: string; p: string; body: Record<string, unknown> | null }>;
  setServerPrefs: (patch: Record<string, unknown>) => void;
  serverPrefs: () => Record<string, any>;
  failPrefsSaves: (n?: number) => void;
  USER_ID: string;
  ORG_ID: string;
};

const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<Mocks>;
export const mocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

export const DASHBOARD = `${E2E.webBase}/dashboard`;

/** The streamed chat is not mocked: it fails at once and the desktop agent asks the plain way. */
export async function noStream(page: Page) {
  await page.route(/\/assistant\/chat\/stream/, (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"no stream"}' }));
}

export async function openDesktop(page: Page, opts: Parameters<Mocks['installMocks']>[1] = {}, before?: (page: Page) => Promise<void>) {
  const m = await mocks();
  m.resetDesks();
  await m.installMocks(page, opts);
  await noStream(page);
  if (before) await before(page);
  await page.goto(DASHBOARD, { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('employee-spaces')).toBeVisible({ timeout: 120_000 });
  await expect(async () => {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  }).toPass({ timeout: 30_000 });
  return m;
}

/** The PATCH bodies sent so far, merged (what the server was asked to change). */
export function patched(m: Mocks): Record<string, any> {
  return Object.assign({}, ...m.prefsWrites.filter((w) => w.method === 'PATCH').map((w) => w.body?.patch ?? {}));
}

export const desk = (page: Page) => page.locator('.vq-desk');

export async function askAgent(page: Page, text: string) {
  const input = page.getByTestId('agent-input').first();
  await input.click();
  await input.fill(text);
  await input.press('Enter');
}
