import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { E2E } from './e2e-env';
import {
  FIXTURE_BLOCKS,
  FIXTURE_PANEL,
  FIXTURE_TODAY,
} from '../../src/components/assistant/AssistantBlocks.fixtures';

/**
 * AI companion smokes run against the local stack (CLAUDE.md "Local testing"): tokens from
 * `node --env-file=backend/.env scripts/dev/local-login.mjs` (agent = Test Factory One). The companion
 * endpoints are mocked so the tests never spend AI budget and do not depend on lead data.
 */
export function localAgentSession(): { token: string; org: string } | null {
  const file = resolve(__dirname, '../../../scripts/dev/.local-tokens.json');
  if (!existsSync(file)) return null;
  const data = JSON.parse(readFileSync(file, 'utf8')) as { org: string; accounts: Array<{ key: string; token: string }> };
  const acc = data.accounts.find((a) => a.key === 'agent') ?? data.accounts[0];
  return acc ? { token: acc.token, org: data.org } : null;
}

export async function signIn(page: Page, s: { token: string; org: string }) {
  await page.goto(`${E2E.webBase}/login`);
  await page.evaluate(({ token, org }) => {
    localStorage.setItem('accessToken', token);
    localStorage.setItem('refreshToken', token);
    localStorage.setItem('organizationId', org);
  }, s);
}

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** Turns the AI Agent on for the viewer and serves the companion endpoints from fixtures. */
export async function mockCompanion(page: Page, opts: { panelSetting?: boolean } = {}) {
  await page.route('**/api/auth/me', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.appConfig = { ...(body.appConfig || {}), aiAgent: true, aiAgentPanel: opts.panelSetting ?? false };
    await route.fulfill({ response: res, body: JSON.stringify(body) });
  });
  await page.route('**/api/assistant/lead/*/panel', (route) => route.fulfill(json(FIXTURE_PANEL)));
  await page.route('**/api/assistant/today-line', (route) => route.fulfill(json(FIXTURE_TODAY)));
  await page.route('**/api/assistant/pending-summaries', (route) => route.fulfill(json({ blocks: [FIXTURE_BLOCKS.summaryNeedsConfirm] })));
  await page.route('**/api/assistant/summaries/*/apply', (route) => route.fulfill(json({ ok: true, message: 'Applied' })));
  await page.route('**/api/assistant/events', (route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === 'call_starting') {
      return route.fulfill(json({ messages: [{ id: 'm-prep', role: 'assistant', text: '', createdAt: new Date().toISOString(), blocks: [{ ...FIXTURE_BLOCKS.prepEmpty, nonTrivial: true, promise: { text: 'Send the catalogue today' } }] }] }));
    }
    return route.fulfill(json({ messages: [] }));
  });
  await page.route('**/api/assistant/call-summary', (route) => route.fulfill(json({ blocks: [FIXTURE_BLOCKS.summaryNeedsConfirm] })));
  // Rule cards + the model line in one SSE response.
  await page.route('**/api/assistant/assist/stream', (route) => {
    const frames = [
      `event: blocks\ndata: ${JSON.stringify({ blocks: [FIXTURE_BLOCKS.nextSoftPaused] })}\n\n`,
      `event: blocks\ndata: ${JSON.stringify({ blocks: [FIXTURE_BLOCKS.draftWithNumber] })}\n\n`,
      `event: message\ndata: ${JSON.stringify({ messages: [{ id: 'a1', role: 'assistant', text: '', blocks: [], createdAt: new Date().toISOString(), meta: { llm: true } }] })}\n\n`,
    ];
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: frames.join('') });
  });
  await page.route('**/api/assistant/assist', (route) => route.fulfill(json({ cards: [FIXTURE_BLOCKS.pricingObserved], cost: { llm: false }, cacheKey: 'k', expiresAt: new Date().toISOString() })));
}
