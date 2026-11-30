// Capture real VentaIQ web screens (the actual Next.js frontend, running locally) for the
// launch video. Data comes from ./fixtures.mjs. Output: 2x PNGs + element boxes (JSON).
//
//   cd frontend && npx next dev -p 3100     # in another shell
//   node marketing/launch-video/capture/web/capture.mjs [shotName ...]
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { installDemoApi, initialState, NOW, STORY_STEPS } from './fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../../../frontend/package.json'));
const { chromium } = require('playwright');

const BASE = process.env.WEB_BASE || 'http://localhost:3100';
const OUT = path.resolve(here, '../../assets/screens/web');
const VIEW = { width: 1920, height: 1080 };
const DPR = Number(process.env.DPR || 2);

const HIDE_DEV_CHROME = `
  nextjs-portal, [data-nextjs-toast], [data-next-badge-root] { display: none !important; }
  * { caret-color: transparent !important; }
`;

async function openInbox(browser, state) {
  const ctx = await browser.newContext({
    viewport: VIEW,
    deviceScaleFactor: DPR,
    colorScheme: 'light',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('accessToken', 'demo');
    localStorage.setItem('refreshToken', 'demo');
    localStorage.setItem('organizationId', 'org-demo');
  });
  await installDemoApi(ctx, state);
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date(NOW));
  page.on('pageerror', (e) => console.log('  pageerror:', e.message.slice(0, 160)));
  await page.goto(`${BASE}/dashboard/inbox`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await page.addStyleTag({ content: HIDE_DEV_CHROME });
  await page.getByText('Ramesh Granite').first().waitFor({ timeout: 120_000 });
  await page.mouse.move(VIEW.width - 2, VIEW.height - 2);
  return { ctx, page };
}

async function selectRamesh(page, state) {
  state.selected = true;
  await page.getByText('Ramesh Granite').first().click();
  await page.locator('.inbox-pane-side').getByText('AI', { exact: true }).first().waitFor({ timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await page.mouse.move(VIEW.width - 2, VIEW.height - 2);
  await page.waitForTimeout(400);
}

async function boxes(page, selectors) {
  const out = {};
  for (const [name, sel] of Object.entries(selectors)) {
    const loc = typeof sel === 'string' ? page.locator(sel).first() : sel;
    const b = await loc.boundingBox().catch(() => null);
    if (b) out[name] = { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
  }
  return out;
}

const commonBoxes = (page) => ({
  list: '.inbox-pane-list',
  chat: '.inbox-pane-chat',
  side: '.inbox-pane-side',
  nav: 'nav',
});

// Geometry the animation needs: list rows, chat bubbles, AI-panel sections and a few
// phrases (for annotations that sit on top of the real pixels, never replacing them).
const MEASURE = {
  bubbles: {
    m1: 'Bhai black galaxy slab rate?',
    m2: 'Ji! Black Galaxy polished slabs available.',
    m3: 'Polished finish. Site is in Jaipur.',
    m4: 'Noted — polished Black Galaxy for your Jaipur site.',
    m5: 'Photos + price list shared.',
  },
  phrases: {
    m3Polished: ['Polished finish. Site is in Jaipur.', 'Polished finish'],
    m3Jaipur: ['Polished finish. Site is in Jaipur.', 'Jaipur'],
    m4Polished: ['Noted — polished Black Galaxy for your Jaipur site.', 'polished Black Galaxy'],
    m4Jaipur: ['Noted — polished Black Galaxy for your Jaipur site.', 'Jaipur site'],
    m2Ask: ['Ji! Black Galaxy polished slabs available.', 'Share size & city'],
  },
  sideTitles: ['BUYING SIGNALS', 'KNOWN INFO', 'NEXT STAGE', 'STILL TO COLLECT'],
};

async function measure(page) {
  return page.evaluate((M) => {
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const textEl = (root, text) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) if (n.nodeValue && n.nodeValue.includes(text)) return n;
      return null;
    };
    const out = { rows: [], bubbles: {}, phrases: {}, sections: {} };
    document.querySelectorAll('.inbox-conv-row').forEach((r) => out.rows.push(box(r)));
    const chat = document.querySelector('.inbox-pane-chat');
    if (chat) {
      for (const [k, text] of Object.entries(M.bubbles)) {
        const n = textEl(chat, text);
        if (!n) continue;
        let el = n.parentElement;
        while (el && el !== chat) {
          const cs = getComputedStyle(el);
          const bg = cs.backgroundColor;
          if ((bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') || cs.borderTopWidth !== '0px') break;
          el = el.parentElement;
        }
        out.bubbles[k] = box(el);
      }
      for (const [k, [full, part]] of Object.entries(M.phrases)) {
        const n = textEl(chat, full);
        if (!n) continue;
        const i = n.nodeValue.indexOf(part);
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + part.length);
        out.phrases[k] = [...range.getClientRects()].map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }));
      }
    }
    const side = document.querySelector('.inbox-pane-side');
    if (side) {
      const items = side.querySelectorAll('.inbox-side-sections .mantine-Accordion-item');
      items.forEach((it) => {
        const label = it.querySelector('.mantine-Accordion-control')?.textContent?.trim();
        if (label) out.sections[`item:${label}`] = box(it);
      });
      for (const t of M.sideTitles) {
        const n = textEl(side, t);
        if (n) out.sections[t] = box(n.parentElement?.parentElement);
      }
      const sum = textEl(side, 'Lead asked for Black Galaxy');
      if (sum) out.sections.summary = box(sum.parentElement);
      const summaryTop = side.querySelector('.inbox-side-sections')?.previousElementSibling;
      if (summaryTop) out.sections.profile = box(summaryTop);
    }
    const toasts = document.querySelectorAll('.mantine-Notification-root');
    out.toasts = [...toasts].map(box);
    const header = document.querySelector('header');
    out.appHeader = box(header);
    return out;
  }, MEASURE);
}

async function shoot(page, name, extraBoxes = {}) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  const b = { ...(await boxes(page, { ...commonBoxes(page), ...extraBoxes })), ...(await measure(page)) };
  await writeFile(path.join(OUT, `${name}.json`), JSON.stringify({ viewport: VIEW, dpr: DPR, boxes: b }, null, 2));
  console.log(`  ✓ ${name}`);
}

const MODAL = '.mantine-Modal-content';

// Scrolls the nearest scrollable ancestor of `locator` so the element's top lands at `y` (CSS px).
// Landing crops (marketing/site-redesign/tools/make_assets.py) are measured at fixed offsets; the
// *-ai / *-nav shots keep those offsets stable when the panels above them grow.
async function alignTop(page, locator, y) {
  await locator.first().evaluate((el, ty) => {
    let p = el.parentElement;
    while (p && !(p.scrollHeight > p.clientHeight + 2 && /(auto|scroll)/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
    if (!p) throw new Error('alignTop: no scroll container');
    p.scrollTop += el.getBoundingClientRect().top - ty;
  }, y);
  await page.waitForTimeout(300);
}

async function openFollowupModal(page) {
  await page.locator('.inbox-pane-side').getByRole('button', { name: 'Follow-up', exact: true }).click();
  await page.locator(MODAL).getByLabel('Notes for yourself').waitFor();
  await page.waitForTimeout(350);
}

const followupBoxes = (page) => ({
  modal: MODAL,
  modalTitle: page.locator(MODAL).getByText('Next Follow up'),
  notes: page.locator(MODAL).getByLabel('Notes for yourself'),
  planned: page.locator(MODAL).getByLabel('Planned message (optional)'),
  due: page.locator(MODAL).getByLabel('Follow-up date & time'),
  material: page.locator(MODAL).getByLabel('Send a marketing material (optional)'),
  helper: page.locator(MODAL).getByText(/At this time/),
  save: page.locator(MODAL).getByRole('button', { name: 'Save follow-up' }),
});

const PLAN = {
  notes: 'Send rate card + slab photos for the Jaipur site',
  planned: 'Good morning Ramesh ji! Sharing the Black Galaxy rate card and slab photos for your Jaipur site.',
  due: '2026-10-09T11:30',
};

const SHOTS = {
  async unselected(browser) {
    const state = initialState({ step: STORY_STEPS.enquiry });
    const { ctx, page } = await openInbox(browser, state);
    await page.waitForTimeout(1200);
    await shoot(page, 'inbox-unselected', { rowRamesh: page.locator('.inbox-conv-row').nth(0) });
    await ctx.close();
  },
  async enquiry(browser) {
    const state = initialState({ step: STORY_STEPS.enquiry });
    const { ctx, page } = await openInbox(browser, state);
    await selectRamesh(page, state);
    await shoot(page, 'chat-enquiry');
    await ctx.close();
  },
  async autoReply(browser) {
    const state = initialState({ step: STORY_STEPS.autoReply });
    const { ctx, page } = await openInbox(browser, state);
    await selectRamesh(page, state);
    await shoot(page, 'chat-autoreply');
    await alignTop(page, page.locator('.inbox-side-sections .mantine-Accordion-item').nth(1), 471);
    await shoot(page, 'chat-autoreply-ai');
    await ctx.close();
  },
  async overview(browser) {
    const state = initialState({ step: STORY_STEPS.context });
    const { ctx, page } = await openInbox(browser, state);
    await selectRamesh(page, state);
    await shoot(page, 'inbox-overview', {
      rowRamesh: page.locator('.inbox-conv-row').nth(0),
      aiOn: page.locator('.inbox-pane-chat').getByText('AI on'),
      sideAi: page.locator('.inbox-side-sections .mantine-Accordion-item').nth(1),
      assigned: page.locator('.inbox-pane-side').getByText('Assigned', { exact: true }),
      pauseChip: page.locator('.inbox-pane-side').getByText(/Replying/).first(),
    });
    const sideAi = page.locator('.inbox-side-sections .mantine-Accordion-item').nth(1);
    await alignTop(page, sideAi, 517);
    await shoot(page, 'inbox-overview-ai', { sideAi });
    const broadcasts = page.locator('nav, .mantine-AppShell-navbar').getByText('Broadcasts', { exact: true });
    await alignTop(page, broadcasts, 650 + 3);
    await shoot(page, 'inbox-overview-nav', { broadcasts, catalogues: page.locator('nav, .mantine-AppShell-navbar').getByText('Catalogues', { exact: true }) });
    await ctx.close();
  },
  async followup(browser) {
    const state = initialState({ step: STORY_STEPS.context });
    const { ctx, page } = await openInbox(browser, state);
    await selectRamesh(page, state);
    // Follow-up now lives in the side panel's action buttons (the old "More actions" menu is gone).
    const item = page.locator('.inbox-pane-side').getByRole('button', { name: 'Follow-up', exact: true });
    await item.waitFor();
    await page.waitForTimeout(400);
    await shoot(page, 'menu-open', { menuItem: item, moreActions: item });
    await item.click();
    await page.locator(MODAL).getByLabel('Notes for yourself').waitFor();
    await page.waitForTimeout(700);
    await page.mouse.move(VIEW.width - 2, VIEW.height - 2);
    await shoot(page, 'followup-open', followupBoxes(page));
    await page.locator(MODAL).getByLabel('Notes for yourself').fill(PLAN.notes);
    await page.locator(MODAL).getByLabel('Planned message (optional)').fill(PLAN.planned);
    await page.locator(MODAL).getByLabel('Follow-up date & time').fill(PLAN.due);
    await page.waitForTimeout(300);
    await shoot(page, 'followup-typed', followupBoxes(page));
    await page.locator(MODAL).getByLabel('Send a marketing material (optional)').click();
    const opt = page.getByRole('option', { name: /Black Galaxy/ });
    await opt.waitFor();
    await page.waitForTimeout(300);
    await shoot(page, 'followup-material-open', { ...followupBoxes(page), option: opt });
    await opt.click();
    await page.waitForTimeout(500);
    await page.locator(MODAL).getByLabel('Notes for yourself').blur();
    await page.mouse.move(VIEW.width - 2, VIEW.height - 2);
    await page.waitForTimeout(400);
    await shoot(page, 'followup-filled', followupBoxes(page));
    await page.locator(MODAL).getByRole('button', { name: 'Save follow-up' }).click();
    await page.getByText('Follow-up scheduled successfully').waitFor();
    await page.waitForTimeout(900);
    await page.mouse.move(VIEW.width - 2, VIEW.height - 2);
    await shoot(page, 'followup-saved', { toast: page.locator('.mantine-Notification-root').first() });
    await ctx.close();
  },
  async assign(browser) {
    const state = initialState({ step: STORY_STEPS.handoff });
    const { ctx, page } = await openInbox(browser, state);
    await selectRamesh(page, state);
    const side = page.locator('.inbox-pane-side');
    const select = side.locator('input.mantine-Select-input').nth(2);
    await shoot(page, 'chat-handoff-ankit', { assignSelect: select });
    await select.click();
    const opt = page.getByRole('option', { name: /Priyanka/ });
    await opt.waitFor();
    await page.waitForTimeout(400);
    await shoot(page, 'assign-open', { assignSelect: select, option: opt });
    await ctx.close();
  },
  async handoff(browser) {
    const state = initialState({ step: STORY_STEPS.handoff, assignedTo: 'u-priyanka', nfdDueAt: new Date('2026-10-09T11:30:00+05:30').toISOString() });
    const { ctx, page } = await openInbox(browser, state);
    await selectRamesh(page, state);
    await shoot(page, 'chat-handoff', {
      assignSelect: page.locator('.inbox-pane-side input.mantine-Select-input').nth(2),
      note: page.locator('.inbox-pane-chat').getByText(/Assigning to Priyanka/),
    });
    await ctx.close();
  },
};

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const wanted = process.argv.slice(2);
for (const [name, fn] of Object.entries(SHOTS)) {
  if (wanted.length && !wanted.includes(name)) continue;
  console.log(name);
  await fn(browser);
}
await browser.close();
