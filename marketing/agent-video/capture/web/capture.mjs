// Films the real VentaIQ AI Agent web screens (frontend/, running locally) with demo data.
// Every API call is answered by ./fixtures.mjs; the chat stream is pushed step by step so the
// live "thinking" states can be captured. Output: PNG (DPR 2) + element boxes (JSON).
//
//   cd frontend && NEXT_PUBLIC_API_URL=http://localhost:4199/api npx next dev --webpack -p 3100
//   node marketing/agent-video/capture/web/capture.mjs [shot ...]
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { installDemoApi, initialState, NOW, DAY, TURNS, RAHUL_THREAD_TAIL, SSE_SHIM, editionFor } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../../../frontend/package.json'));
const { chromium } = require('playwright');

const BASE = process.env.WEB_BASE || 'http://localhost:3100';
const OUT = path.resolve(here, '../../assets/screens/web');
const VIEW = { width: 1440, height: 900 };
const DPR = Number(process.env.DPR || 2);
const SLIP = path.resolve(here, '../media/out/packing-slip.jpg');

const HIDE_DEV_CHROME = `
  nextjs-portal, [data-nextjs-toast], [data-next-badge-root] { display: none !important; }
  * { caret-color: transparent !important; }
`;

// App bug found while filming (reported, not fixed here): urgent / critical Focus cards keep
// opacity 0, because their pulse animation replaces the vq-rise entrance that fades them in.
// For the film only, show them as the rise would have left them.
const FILM_FIX = `
  .vq-focus__item.vq-rise[data-urgency='urgent'], .vq-focus__item.vq-rise[data-urgency='critical'] { opacity: 1 !important; }
`;

async function open(browser, state, { route = '/dashboard/agent', seen = true, view = VIEW, waitFor } = {}) {
  const ctx = await browser.newContext({
    viewport: view,
    deviceScaleFactor: DPR,
    colorScheme: 'light',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  });
  await ctx.addInitScript(({ seen, day }) => {
    localStorage.setItem('accessToken', 'demo');
    localStorage.setItem('refreshToken', 'demo');
    localStorage.setItem('organizationId', 'org-demo');
    localStorage.setItem('vq.agent.alertsAsked', '1');
    if (seen) localStorage.setItem(`vq.agent.editionSeen.${day}`, '1');
    else localStorage.removeItem(`vq.agent.editionSeen.${day}`);
  }, { seen, day: DAY });
  await ctx.addInitScript(SSE_SHIM);
  await installDemoApi(ctx, state);
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date(NOW));
  page.on('pageerror', (e) => console.log('  pageerror:', e.message.slice(0, 200)));
  await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.addStyleTag({ content: HIDE_DEV_CHROME + FILM_FIX });
  if (waitFor) await waitFor(page);
  else await page.locator('.vq-edition').first().waitFor({ timeout: 180_000 });
  await page.waitForTimeout(2600); // staggered entrances + count-ups
  await rest(page);
  return { ctx, page };
}

const rest = async (page) => page.mouse.move(VIEW.width - 2, 2);

async function boxes(page, selectors) {
  const out = {};
  for (const [name, sel] of Object.entries(selectors)) {
    const loc = typeof sel === 'string' ? page.locator(sel).last() : sel;
    const b = await loc.boundingBox({ timeout: 1500 }).catch(() => null);
    if (b) out[name] = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
  }
  return out;
}

const COMMON = {
  column: '.vq-agent',
  hero: '.vq-agent-hero',
  composer: '.vq-composer',
  modal: '.mantine-Modal-content',
  toast: '.mantine-Notification-root',
};

async function shoot(page, name, extra = {}, { fullPage = false } = {}) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
  const size = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
  const b = await boxes(page, { ...COMMON, ...extra });
  await writeFile(path.join(OUT, `${name}.json`), JSON.stringify({ viewport: page.viewportSize(), dpr: DPR, page: size, boxes: b }, null, 2));
  console.log(`  ✓ ${name}`);
}

/** Types the question, sends it, then plays the stream step by step with a capture after each. */
async function streamTurn(page, turn, prefix, { ask = turn.ask, typed = true, reply, beforeSend } = {}) {
  if (ask != null) {
    const box = page.locator('.vq-composer textarea');
    await box.click();
    await box.pressSequentially(ask, { delay: 8 });
    await rest(page);
    if (typed) await shoot(page, `${prefix}-typed`, { input: '.vq-composer__box' });
    if (beforeSend) await beforeSend();
    await box.press('Enter');
  }
  await page.waitForFunction(() => window.__sse && window.__sse.ctrl);
  await page.waitForTimeout(500);
  const steps = turn.steps;
  for (let i = 0; i < steps.length; i++) {
    if (i > 0) await page.evaluate((s) => window.__ssePush('step', { ...s, status: 'done' }), steps[i - 1]);
    await page.evaluate((s) => window.__ssePush('step', { ...s, status: 'running', detail: undefined }), steps[i]);
    await page.waitForTimeout(700);
    await shoot(page, `${prefix}-step${i + 1}`, { steps: '.vq-steps' });
  }
  await page.evaluate((s) => window.__ssePush('step', { ...s, status: 'done' }), steps.at(-1));
  await page.waitForTimeout(250);
  const msgs = reply || [{ id: `u-${prefix}`, role: 'user', text: ask ?? '', blocks: [], createdAt: new Date().toISOString(), day: DAY }, turn.reply()];
  await page.evaluate((m) => window.__ssePush('message', { messages: m }), msgs);
  await page.waitForTimeout(650);
  await rest(page);
  await shoot(page, `${prefix}-typing`);
  await page.waitForTimeout(2600);
  await rest(page);
}

const SHOTS = {
  /** Morning Edition: top of the page (hero, Focus strip, masthead) and the whole edition. */
  async edition(browser) {
    const state = initialState({ who: 'saurabh' });
    const { ctx, page } = await open(browser, state, { seen: false });
    const ed = {
      edition: '.vq-edition', focus: '.vq-focus', directive: '.vq-edition .vq-card', voice: '.vq-voice',
    };
    await shoot(page, 'm-edition-top', ed);
    await ctx.close();
    // Tall render: the whole day page in one image (the film scrolls it like a newspaper).
    const tall = await open(browser, initialState({ who: 'saurabh' }), { seen: false, view: { width: VIEW.width, height: 3000 } });
    await shoot(tall.page, 'm-edition-tall', {
      ...ed,
      plan: tall.page.locator('.vq-edition__section').nth(2),
      waiting: tall.page.locator('.vq-edition__section').nth(3),
      pulse: tall.page.locator('.vq-edition__section').nth(4),
      recap: tall.page.locator('.vq-edition__section').nth(5),
      chips: tall.page.locator('.vq-edition__section').nth(6),
      directiveLeads: tall.page.locator('.vq-edition__section').nth(1),
      directiveCard: tall.page.locator('.vq-edition__section').nth(0),
    });
    await tall.ctx.close();
  },

  /** Live thinking → answer with a lead card → Call popup → outcome saved. */
  async think(browser) {
    const state = initialState({ who: 'saurabh', callSaved: true });
    const { ctx, page } = await open(browser, state);
    await shoot(page, 'm-chat-start');
    await streamTurn(page, TURNS.whoFirst, 'm-ask');
    const card = page.locator('.vq-card--focus').last();
    await shoot(page, 'm-answer', {
      card, pill: card.locator('.vq-health').first(), brief: card.locator('.mantine-Box-root').filter({ hasText: 'Why now' }).first(),
      callBtn: card.getByRole('button', { name: /^Call/ }).first(),
      reply: page.locator('.vq-bubble--assistant').last(),
    });
    await card.getByRole('button', { name: /^Call/ }).first().click();
    await page.locator('.mantine-Modal-content').waitFor();
    await page.waitForTimeout(700);
    await rest(page);
    const modal = page.locator('.mantine-Modal-content');
    await shoot(page, 'm-call', {
      modal, brief: modal.getByText('Why now', { exact: false }).first(),
      callBack: modal.getByRole('button', { name: /call back/i }),
      dial: modal.getByRole('link', { name: /call/i }).first(),
    });
    await modal.getByRole('button', { name: /call back/i }).hover();
    await shoot(page, 'm-call-hover', { callBack: modal.getByRole('button', { name: /call back/i }) });
    await modal.getByRole('button', { name: /call back/i }).click();
    await page.waitForTimeout(900);
    await rest(page);
    await shoot(page, 'm-call-saved-typing');
    await page.waitForTimeout(2200);
    await shoot(page, 'm-call-saved', { done: page.locator('.vq-done, [class*="done"]').last() });
    await ctx.close();
  },

  /** Autopilot: plan card → one draft opened → Approve all → progress → finished. */
  async autopilot(browser) {
    const state = initialState({ who: 'saurabh', gateRunItems: true });
    const { ctx, page } = await open(browser, state);
    const btn = page.locator('.vq-agent-hero').getByRole('button', { name: /autopilot/i });
    await shoot(page, 'm-ap-start', { apBtn: btn });
    await btn.click();
    await page.getByText('I prepared 7 things', { exact: false }).waitFor();
    await page.waitForTimeout(1800);
    await rest(page);
    const card = page.locator('.mantine-Paper-root').filter({ hasText: 'I prepared 7 things' }).last();
    await shoot(page, 'm-ap-plan', { card, approve: card.getByRole('button', { name: /approve/i }) });
    await card.locator('button[aria-label="See message"]').first().click();
    await page.waitForTimeout(700);
    await rest(page);
    await shoot(page, 'm-ap-open', { card, draft: card.locator('textarea').first(), approve: card.getByRole('button', { name: /approve/i }) });
    await card.locator('button[aria-label="Hide message"]').first().click();
    await page.waitForTimeout(400);
    await card.getByRole('button', { name: /approve/i }).click();
    const release = async (n) => {
      for (let i = 0; i < n; i++) {
        await page.waitForFunction(() => true);
        for (let k = 0; k < 40 && !state.pending.length; k++) await page.waitForTimeout(100);
        const g = state.pending.shift();
        if (g) g.resolve();
        await page.waitForTimeout(450);
        // A call item opens the call popup: tap "Talked" like the member would.
        const modal = page.locator('.mantine-Modal-content');
        if (await modal.isVisible().catch(() => false)) {
          await page.waitForTimeout(500);
          await rest(page);
          await shoot(page, `m-ap-call-${i}`, { card, modal });
          await modal.getByRole('button', { name: /talked/i }).click();
          await page.waitForTimeout(500);
        }
      }
    };
    await page.waitForTimeout(300);
    await rest(page);
    await shoot(page, 'm-ap-run0', { card });
    await release(2);
    await rest(page);
    await shoot(page, 'm-ap-run2', { card });
    await release(2);
    await rest(page);
    await shoot(page, 'm-ap-run4', { card });
    await release(3);
    await page.waitForTimeout(250);
    await shoot(page, 'm-ap-done-burst', { card });
    await page.waitForTimeout(450);
    await shoot(page, 'm-ap-done-burst2', { card });
    await page.waitForTimeout(2500);
    await rest(page);
    await shoot(page, 'm-ap-done', { card });
    await ctx.close();
  },

  /** Smart reply draft on a waiting customer, then the product picker with preselected products. */
  async draft(browser) {
    const state = initialState({ who: 'saurabh', thread: [editionFor('saurabh'), ...RAHUL_THREAD_TAIL()], draftDelay: 1200 });
    const { ctx, page } = await open(browser, state);
    const card = page.locator('.vq-card--focus').last();
    await shoot(page, 'm-rahul', { card, draftBtn: card.getByRole('button', { name: /draft/i }) });
    await card.getByRole('button', { name: /draft/i }).click();
    await page.waitForTimeout(500);
    await rest(page);
    await shoot(page, 'm-draft-loading', { modal: '.mantine-Modal-content' });
    await page.waitForTimeout(1300);
    await rest(page);
    await shoot(page, 'm-draft', { modal: '.mantine-Modal-content', text: page.locator('.mantine-Modal-content textarea') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    await streamTurn(page, TURNS.products, 'm-prod');
    await page.locator('.mantine-Modal-content').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(2200);
    await rest(page);
    await shoot(page, 'm-products', { modal: '.mantine-Modal-content' });
    await ctx.close();
  },

  /** Slip photo → camera sheet → reading → filled form (rows) → submitted. */
  async slip(browser) {
    const state = initialState({ who: 'saurabh' });
    const { ctx, page } = await open(browser, state);
    await streamTurn(page, TURNS.slip, 'm-slip', { typed: false });
    await page.locator('.mantine-Modal-content').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(700);
    await rest(page);
    await shoot(page, 'm-camera', { modal: '.mantine-Modal-content' });
    await page.locator('.mantine-Modal-content input[type=file]').last().setInputFiles(SLIP);
    await page.waitForTimeout(1500);
    await rest(page);
    await shoot(page, 'm-camera-photo', { modal: '.mantine-Modal-content' });
    await page.locator('.mantine-Modal-content').getByRole('button', { name: /send/i }).last().click();
    const turn = TURNS.slipRead;
    await streamTurn(page, turn, 'm-read', {
      ask: null,
      reply: [
        { id: 'u-slip', role: 'user', text: 'Read this slip and fill Packing entry', blocks: [], createdAt: new Date().toISOString(), day: DAY, imageUrl: null },
        turn.reply(),
      ],
    });
    await page.waitForTimeout(1500);
    await rest(page);
    const form = page.locator('.vq-card--focus').last();
    await form.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await shoot(page, 'm-form', { form, submit: form.getByRole('button', { name: /submit/i }) });
    // Tall window: the whole filled form (3 rows) in one picture.
    await page.setViewportSize({ width: VIEW.width, height: 2300 });
    await page.waitForTimeout(800);
    await page.evaluate(() => document.querySelector('.vq-thread__end')?.scrollIntoView({ block: 'end' }));
    await page.waitForTimeout(800);
    await rest(page);
    const formBoxes = () => ({
      form, submit: form.getByRole('button', { name: /submit/i }), photo: page.locator('.vq-agent img').last(),
      userMsg: page.locator('.vq-bubble--user').last(),
    });
    await shoot(page, 'm-form-tall', formBoxes());
    await form.getByRole('button', { name: /submit/i }).click();
    await page.waitForTimeout(350);
    await shoot(page, 'm-form-burst', { form });
    await page.waitForTimeout(2600);
    await rest(page);
    await shoot(page, 'm-form-done', { form, toast: '.mantine-Notification-root' });
    await ctx.close();
  },

  /** Owner: "Give the UAE leads to Ankit…" → confirm card → done. Plus the owner's edition. */
  async owner(browser) {
    const state = initialState({ who: 'harshit' });
    const { ctx, page } = await open(browser, state);
    await shoot(page, 'o-start');
    await streamTurn(page, TURNS.assignUae, 'o-ask');
    const confirm = page.getByRole('button', { name: /^confirm/i }).last();
    await shoot(page, 'o-confirm', { confirmBtn: confirm, summary: page.getByText('Move 3 leads to Ankit', { exact: false }).last() });
    await confirm.click();
    await page.waitForTimeout(900);
    await rest(page);
    await shoot(page, 'o-done-typing');
    await page.waitForTimeout(2400);
    await rest(page);
    await shoot(page, 'o-done');
    await ctx.close();
    const tall = await open(browser, initialState({ who: 'harshit' }), { seen: false, view: { width: VIEW.width, height: 2600 } });
    await shoot(tall.page, 'o-edition-tall', {
      focus: '.vq-focus',
      pulse: tall.page.locator('.vq-edition__section').nth(1),
      team: tall.page.locator('.vq-edition__section').nth(2),
    });
    await tall.ctx.close();
  },

  async directives(browser) {
    const state = initialState({ who: 'harshit' });
    const waitFor = (page) => page.getByText('call these UAE leads today', { exact: false }).first().waitFor({ timeout: 180_000 });
    const { ctx, page } = await open(browser, state, { route: '/dashboard/agent/directives', waitFor });
    await shoot(page, 'o-directives');
    await ctx.close();
    const tall = await open(browser, initialState({ who: 'harshit' }), { route: '/dashboard/agent/directives', waitFor, view: { width: VIEW.width, height: 2200 } });
    await shoot(tall.page, 'o-directives-tall');
    await tall.ctx.close();
  },

  async impact(browser) {
    const state = initialState({ who: 'harshit' });
    const waitFor = (page) => page.getByText('Saurabh').first().waitFor({ timeout: 180_000 });
    const { ctx, page } = await open(browser, state, { route: '/dashboard/agent/impact', waitFor, view: { width: VIEW.width, height: 1500 } });
    await page.waitForTimeout(1200);
    await shoot(page, 'o-impact');
    await ctx.close();
  },
};

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const wanted = process.argv.slice(2);
try {
  for (const [name, fn] of Object.entries(SHOTS)) {
    if (wanted.length && !wanted.includes(name)) continue;
    console.log(name);
    try {
      await fn(browser);
    } catch (e) {
      console.log(`  ✗ ${name}: ${e.message.split('\n')[0]}`);
    }
  }
} finally {
  await browser.close();
}
