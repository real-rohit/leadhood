#!/usr/bin/env node
// Agent polish media: screenshots (1440×900 @2x) and one video of the orb states + a takeover.
//
//   cd frontend && npx next dev -p 3000 --webpack      (another terminal)
//   node tests/desktop-os/record-agent-polish.mjs shots → docs/desktop-os/media/agent-polish/after-*.png
//   node tests/desktop-os/record-agent-polish.mjs video → raw .webm in $RAW_DIR (default /tmp/agent-polish-raw)
// Then: ffmpeg -i <raw>.webm -vf "fps=30,format=yuv420p" -c:v libx264 -crf 23 -movflags +faststart -an agent-polish.mp4
//
// The API is mocked (fixtures.mjs); /assistant/chat/stream is faked in the page so the answer
// streams token by token like the real server.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMocks } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../../docs/desktop-os/media/agent-polish');
const RAW = process.env.RAW_DIR || '/tmp/agent-polish-raw';
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const VIEW = { width: 1440, height: 900 };
const PW_CHROME = existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined;
const wait = (page, ms) => page.waitForTimeout(ms);

const ANSWER =
  'This week 27 new leads came in — 9 from Jaipur, 6 from Kishangarh and 12 from ads. ' +
  '11 tasks are due today and 3 chats need a person. Want me to open the Jaipur leads?';

/** Fake the streaming endpoint inside the page: SSE frames, one word every ~45 ms. */
async function fakeStream(page) {
  await page.addInitScript((answer) => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (!/\/assistant\/chat\/stream$/.test(url)) return real(input, init);
      const enc = new TextEncoder();
      const words = answer.split(/(?<= )/);
      const stream = new ReadableStream({
        async start(c) {
          const frame = (event, data) => c.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          await new Promise((r) => setTimeout(r, 1500));
          for (const w of words) {
            frame('text', { delta: w });
            await new Promise((r) => setTimeout(r, 45));
          }
          frame('message', { messages: [{ id: 'a1', role: 'assistant', text: answer }] });
          c.close();
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };
  }, ANSWER);
}

async function open(page) {
  await installMocks(page);
  await fakeStream(page);
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('[data-testid="desktop-agent"]', { timeout: 180_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(VIEW.width / 2, 160);
  await wait(page, 2200);
}

async function centerOf(page, selector) {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`no box for ${selector}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function slowType(page, text, delay = 60) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await wait(page, delay);
  }
}

async function hoverDockAgent(page) {
  const sel = '[data-dock-app="agent"] .vq-dock__btn';
  let c = await centerOf(page, sel);
  await page.mouse.move(c.x, c.y, { steps: 30 });
  for (let i = 0; i < 3; i++) {
    await wait(page, 300);
    c = await centerOf(page, sel);
    await page.mouse.move(c.x, c.y, { steps: 6 });
  }
}

async function story(page, shot) {
  // 1. Idle: the orb breathes.
  if (shot) await shot('after-01-hero-idle');
  await wait(page, 1200);
  // 2. Typing: the orb listens and swells with each key.
  const input = await centerOf(page, '[data-testid="desktop-agent"] [data-testid="agent-input"]');
  await page.mouse.move(input.x, input.y, { steps: 25 });
  await page.mouse.click(input.x, input.y);
  await slowType(page, 'How many new leads came in this week?', 55);
  if (shot) await shot('after-02-hero-typing');
  await page.keyboard.press('Enter');
  // 3. Thinking swirl, then the orb travels into the answer and pulses with the tokens.
  await wait(page, 900);
  if (shot) await shot('after-03-hero-thinking');
  await wait(page, 2200);
  if (shot) await shot('after-04-hero-streaming');
  await page.waitForFunction(() => !document.querySelector('.vq-bubble2[data-streaming]'), null, { timeout: 20_000 });
  await wait(page, 1300);
  if (shot) await shot('after-05-hero-answer');
  // 4. Dock popover with its arrow; a screen task offers "Let agent do it".
  await hoverDockAgent(page);
  await page.waitForSelector('[data-testid="dock-agent-popover"], .vq-pop [data-testid="agent-input"]', { timeout: 5000 });
  await wait(page, 600);
  const pin = await centerOf(page, '.vq-pop [data-testid="agent-input"]');
  await page.mouse.move(pin.x, pin.y, { steps: 20 });
  await page.mouse.click(pin.x, pin.y);
  await slowType(page, 'Find leads from Jaipur', 50);
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="agent-do-it"]', { timeout: 5000 });
  await wait(page, 900);
  if (shot) await shot('after-06-dock-popover');
  const doIt = await centerOf(page, '.vq-pop [data-testid="agent-do-it"]');
  await page.mouse.move(doIt.x, doIt.y, { steps: 18 });
  await wait(page, 250);
  await page.mouse.click(doIt.x, doIt.y);
  // 5. Takeover: hands off the real mouse (moving it would pause the agent).
  await page.waitForSelector('[data-testid="app-window"]', { timeout: 20_000 });
  await page
    .waitForFunction(() => /Jaipur/.test(document.querySelector('[data-testid="agent-cursor-say"]')?.textContent || '') && document.querySelector('.vq-window input[value^="Jai"]'), null, { timeout: 25_000 })
    .catch(() => undefined);
  await wait(page, 350);
  if (shot) await shot('after-07-takeover');
  await page.waitForFunction(() => document.querySelector('.ac-root')?.getAttribute('data-state') === 'idle', null, { timeout: 25_000 }).catch(() => undefined);
  await wait(page, 1500);
}

async function main() {
  const mode = process.argv[2] || 'shots';
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: PW_CHROME });
  if (mode === 'shots') {
    const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await open(page);
    await story(page, (name) => page.screenshot({ path: join(OUT, `${name}.png`) }));
    await ctx.close();
  } else {
    rmSync(RAW, { recursive: true, force: true });
    const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2, recordVideo: { dir: RAW, size: VIEW } });
    const page = await ctx.newPage();
    await open(page);
    await story(page, null);
    await ctx.close();
    for (const f of readdirSync(RAW)) if (f.endsWith('.webm')) renameSync(join(RAW, f), join(RAW, 'agent-polish.webm'));
    console.log(join(RAW, 'agent-polish.webm'));
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
