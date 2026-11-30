/**
 * Agent cursor ("agent takes control") on a plain fixture page — no app server needed:
 *   npx playwright test tests/desktop-os/agent-cursor.spec.ts --trace off
 *
 * The engine is framework-free, so the test serves its TypeScript (transpiled on the fly) and gsap
 * from node_modules through page.route, and runs the real demo script on a page that looks like
 * Leads / Tasks.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import ts from 'typescript';
import { MESSAGES } from '../../src/i18n/app/webDesktopAgentCursor';

const ROOT = resolve(__dirname, '../..');
const ORIGIN = 'http://fixture.test';

const ENGLISH: Record<string, string> = {
  ...Object.fromEntries(Object.entries(MESSAGES).map(([k, v]) => [k, v.english])),
  'webSales.leads.searchLeads': 'Search Leads',
  'app.today': 'Today',
};

const FIXTURE = `<!doctype html><html><head><meta charset="utf-8"><title>fixture</title>
<style>
:root { --color-action-primary:#16296B; --color-action-primary-faint:#eef; --color-action-primary-soft:#ccd;
  --color-text-inverse:#fff; --color-text-primary:#111; --color-text-on-primary:#fff; --color-bg-inverse:#111;
  --color-bg-card:#fff; --color-bg-subtle:#f4f4f4; --color-bg-hover:#eee; --color-border-default:#ddd;
  --color-border-strong:#bbb; --color-overlay-scrim:rgba(0,0,0,.3); --color-hud-cyan:#7cc; --color-hud-cyan-glow:rgba(118,175,181,.35);
  --color-status-danger-fg:#b00; --color-status-danger-bg:#fee; --color-status-danger-border:#f99; --color-action-focus-ring:#36f;
  --motion-loop-breathe:4200ms; --motion-effects-fast:120ms; --motion-curve-standard:ease; }
body { font-family: sans-serif; margin: 0; padding: 120px 40px; }
.card { border: 1px solid #ccc; padding: 12px; margin: 8px 0; cursor: pointer; width: 320px; }
section[hidden] { display: none; }
</style></head><body>
<nav><button id="open-leads">Leads</button> <button id="open-tasks">Tasks</button></nav>
<section id="leads" hidden>
  <label for="q">Search Leads</label> <input id="q" placeholder="Search name, email, phone, messages...">
  <div id="list">
    <div class="card" data-city="Delhi">Amit — Delhi</div>
    <div class="card" data-city="Jaipur">Ramesh — Jaipur</div>
    <div class="card" data-city="Jaipur">Sita — Jaipur</div>
  </div>
  <p id="opened"></p>
</section>
<section id="tasks" hidden>
  <div class="card" role="button" tabindex="0" data-seg="today">Today <b>3</b> <small>Open, due today</small></div>
  <div class="card" role="button" tabindex="0" data-seg="overdue">Overdue <b>1</b></div>
  <p id="segment">segment: none</p>
  <div style="height: 2000px"></div>
</section>
<script>
  window.typed = [];
  const q = document.getElementById('q');
  q.addEventListener('input', (e) => {
    window.typed.push(e.data);
    for (const c of document.querySelectorAll('#list .card'))
      c.hidden = !!q.value && !c.textContent.toLowerCase().includes(q.value.toLowerCase());
  });
  for (const c of document.querySelectorAll('#list .card'))
    c.addEventListener('click', () => (document.getElementById('opened').textContent = 'Opened: ' + c.textContent));
  for (const c of document.querySelectorAll('#tasks .card'))
    c.addEventListener('click', () => (document.getElementById('segment').textContent = 'segment: ' + c.dataset.seg));
  window.openApp = (id) => {
    for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id;
  };
</script>
<script type="importmap">{ "imports": { "gsap": "/nm/gsap/index.js", "@/": "/src/" } }</script>
<script type="module">
  import { agentCursor } from '/src/components/desktop/agent-cursor/engine';
  import { demoScript } from '/src/components/desktop/agent-cursor/demoScripts';
  window.agentCursor = agentCursor;
  window.demoScript = demoScript;
  window.cursorReady = true;
</script></body></html>`;

function transpile(file: string): string {
  return ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
    fileName: file,
  }).outputText;
}

async function openFixture(page: Page) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: FIXTURE });
    if (path.startsWith('/nm/')) {
      return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(ROOT, 'node_modules', path.slice(4)), 'utf8') });
    }
    if (path.startsWith('/src/')) {
      const base = join(ROOT, path);
      const file = ['.ts', '.tsx', '/index.ts'].map((ext) => base + ext).find(existsSync);
      if (file) return route.fulfill({ contentType: 'text/javascript', body: transpile(file) });
    }
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => (window as any).cursorReady === true);
  await page.evaluate((english) => {
    const w = window as any;
    w.t = (key: string, params: Record<string, string> = {}) =>
      (english[key] ?? key).replace(/\{(\w+)\}/g, (_: string, n: string) => params[n] ?? '');
    w.agentCursor.configure({
      translate: (s: string, p: Record<string, string>) => (s in english ? w.t(s, p) : s),
      openApp: (id: string) => w.openApp(id),
      appName: (id: string) => id,
    });
    w.says = [];
    w.agentCursor.on('say', (e: { text: string }) => w.says.push(e.text));
  }, ENGLISH);
}

/** Starts a demo; its result lands on window.result. */
async function startDemo(page: Page, name: string, opts: Record<string, string> = {}) {
  await page.evaluate(
    ([n, o]) => {
      const w = window as any;
      w.result = null;
      w.agentCursor.run(w.demoScript(n, w.t, o)).then((r: unknown) => (w.result = r));
    },
    [name, opts] as const,
  );
}

const result = (page: Page) => page.waitForFunction(() => (window as any).result, null, { timeout: 30_000 }).then((h) => h.jsonValue());

test.describe('agent cursor', () => {
  test('runs the Leads demo: opens Leads, types the city, opens a lead', async ({ page }) => {
    await openFixture(page);
    await startDemo(page, 'leadsSearch', { city: 'Jaipur' });

    await expect(page.getByTestId('agent-cursor-bar')).toBeVisible();
    await expect(page.getByTestId('agent-cursor-say')).toHaveText('Searching Jaipur…', { timeout: 10_000 });
    const r: any = await result(page);
    expect(r).toMatchObject({ status: 'done', completed: r.total });

    await expect(page.locator('#q')).toHaveValue('Jaipur');
    // One input event per character, each carrying that character.
    expect(await page.evaluate(() => (window as any).typed.join(''))).toBe('Jaipur');
    await expect(page.locator('#list .card[data-city="Delhi"]')).toBeHidden();
    await expect(page.locator('#opened')).toHaveText('Opened: Ramesh — Jaipur');
    const says: string[] = await page.evaluate(() => (window as any).says);
    expect(says).toEqual(expect.arrayContaining(['Opening Leads…', 'Searching Jaipur…', 'Opening this lead…', 'All done!']));
  });

  test('real user input pauses with "You took control — Resume?", Resume finishes the run', async ({ page }) => {
    await openFixture(page);
    await startDemo(page, 'tasksToday');
    await expect(page.getByTestId('agent-cursor-say')).toHaveText('Opening Tasks…');
    await page.mouse.click(5, 5);
    await expect.poll(() => page.evaluate(() => (window as any).agentCursor.state)).toBe('paused');
    await expect(page.getByTestId('agent-cursor-bar')).toContainText('You took control — Resume?');

    await page.getByRole('button', { name: 'Resume' }).click();
    const r: any = await result(page);
    expect(r.status).toBe('done');
    await expect(page.locator('#segment')).toHaveText('segment: today');
  });

  test('Esc stops at once and keeps what was done', async ({ page }) => {
    await openFixture(page);
    await startDemo(page, 'leadsSearch', { city: 'Jaipur' });
    await expect(page.locator('#q')).toHaveValue(/J/, { timeout: 10_000 });
    await page.keyboard.press('Escape');
    const r: any = await result(page);
    expect(r.status).toBe('stopped');
    expect(r.completed).toBeLessThan(r.total);
    // Leads stayed open and the typed part stays: nothing is rolled back.
    await expect(page.locator('#leads')).toBeVisible();
    await expect(page.locator('#q')).toHaveValue(/^J/);
    await expect(page.locator('#opened')).toHaveText('');
  });

  test('Stop and Pause buttons on the control bar work', async ({ page }) => {
    await openFixture(page);
    await startDemo(page, 'tasksToday');
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).agentCursor.state)).toBe('paused');
    await page.getByRole('button', { name: 'Stop' }).click();
    const r: any = await result(page);
    expect(r.status).toBe('stopped');
  });

  test('reduced motion: the cursor jumps and the run still completes', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openFixture(page);
    const t0 = Date.now();
    await startDemo(page, 'tasksToday');
    const r: any = await result(page);
    expect(r.status).toBe('done');
    await expect(page.locator('#segment')).toHaveText('segment: today');
    expect(Date.now() - t0).toBeLessThan(15_000);
  });

  test('the narration pill never covers the field being typed into', async ({ page }) => {
    await openFixture(page);
    // Sample the pill and the field every frame while the cursor types into it.
    await page.evaluate(() => {
      const w = window as any;
      w.overlaps = 0;
      const tick = () => {
        const pill = document.querySelector('.ac-pill') as HTMLElement | null;
        const field = document.getElementById('q');
        const typing = document.querySelector('.ac-cursor')?.getAttribute('data-mode') === 'type';
        if (pill && field && typing && getComputedStyle(pill).opacity === '1') {
          const a = pill.getBoundingClientRect();
          const b = field.getBoundingClientRect();
          if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) w.overlaps++;
        }
        if (!w.result) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await startDemo(page, 'leadsSearch', { city: 'Jaipur' });
    const r: any = await result(page);
    expect(r.status).toBe('done');
    expect(await page.evaluate(() => (window as any).overlaps)).toBe(0);
    // The glass control bar shows progress.
    expect(await page.locator('.ac-progress-fill').evaluate((el) => (el as HTMLElement).style.width)).toBe('100%');
  });
});
