import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';
import { pack } from '../../src/components/desktop/widgets/grid';
import type { WidgetSize } from '../../src/components/desktop/widgets/types';

// Owner feedback: a big screen (65-inch TV, 4K) shows bigger widgets with more in them; when there
// are more widgets than fit, the page scrolls with widgets on both sides and the agent floats in the
// middle; small screens stay flexible. Demo mock API (fixtures.mjs), a seeded desktop of 14 widgets.
type Mocks = { installMocks: (page: Page, opts?: { desks?: boolean }) => Promise<void> };
const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<Mocks>;
const mocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

const KEY = 'vq.desktop.widgets.v2:org-demo-1:user-owner-1';
const SEED: { kind: string; size: WidgetSize }[] = [
  { kind: 'today', size: 'medium' },
  { kind: 'unreadChats', size: 'medium' },
  { kind: 'aiEmployees', size: 'medium' },
  { kind: 'factory', size: 'medium' },
  { kind: 'calls', size: 'medium' },
  { kind: 'needsYou', size: 'small' },
  { kind: 'clock', size: 'small' },
  { kind: 'tasks', size: 'large' },
  { kind: 'followups', size: 'large' },
  { kind: 'funnel', size: 'medium' },
  { kind: 'calendar', size: 'medium' },
  { kind: 'target', size: 'small' },
  { kind: 'escalations', size: 'small' },
  { kind: 'aiSpend', size: 'medium' },
];

async function seedAndOpen(page: Page, width: number, height: number) {
  const m = await mocks();
  await page.setViewportSize({ width, height });
  await m.installMocks(page);
  const items = SEED.map((s, n) => ({ i: `${s.kind}-seed${n}`, kind: s.kind, size: s.size }));
  const input = items.map((it) => ({ i: it.i, size: it.size }));
  const saved = { v: 1, items, layouts: { lg: pack(input, 'lg'), md: pack(input, 'md'), sm: pack(input, 'sm') } };
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(saved)] as const);
  await page.goto(`${E2E.webBase}/dashboard`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-widget="clock"]')).toBeVisible({ timeout: 120_000 });
  await expect(async () => {
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  }).toPass({ timeout: 30_000 });
  await page.waitForTimeout(800);
}

/** Scrolls every scrolling box around the widgets (and the window) to the bottom. */
async function scrollToEnd(page: Page) {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    let el: HTMLElement | null = document.querySelector('[data-testid="desktop-widgets"]');
    while (el) {
      if (el.scrollHeight > el.clientHeight + 2) el.scrollTop = el.scrollHeight;
      el = el.parentElement;
    }
  });
  await page.waitForTimeout(400);
}

const rects = (page: Page) =>
  page.evaluate(() => {
    const r = (el: Element) => {
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, right: b.right, bottom: b.bottom, w: b.width, h: b.height };
    };
    const agent = document.querySelector('[data-testid="desktop-agent-float"]');
    return {
      agent: agent ? r(agent) : null,
      widgets: [...document.querySelectorAll('[data-widget]')].map((el) => ({ kind: el.getAttribute('data-widget'), ...r(el) })),
      wide: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

for (const vp of [
  { name: 'laptop 1440x900', width: 1440, height: 900, minSmall: 140 },
  { name: '65-inch TV at 2560x1440', width: 2560, height: 1440, minSmall: 260 },
  { name: '4K at 3840x2160', width: 3840, height: 2160, minSmall: 330 },
]) {
  test(`${vp.name}: widgets grow with the screen, both sides scroll past a floating agent`, async ({ page }) => {
    await seedAndOpen(page, vp.width, vp.height);
    const before = await rects(page);
    expect(before.wide).toBeLessThanOrEqual(1);
    const clock = before.widgets.find((w) => w.kind === 'clock')!;
    expect(clock.w, 'small widget width').toBeGreaterThanOrEqual(vp.minSmall);
    expect(Math.abs(clock.w - clock.h)).toBeLessThan(2);

    const agent = before.agent!;
    // Widgets sit on both sides of the agent, never under it.
    expect(before.widgets.some((w) => w.right <= agent.x + 1)).toBe(true);
    expect(before.widgets.some((w) => w.x >= agent.right - 1)).toBe(true);
    for (const w of before.widgets) {
      const overlapsX = w.x < agent.right - 1 && w.right > agent.x + 1;
      const overlapsY = w.y < agent.bottom - 1 && w.bottom > agent.y + 1;
      expect(overlapsX && overlapsY, `${w.kind} over the agent`).toBe(false);
    }

    // 14 widgets do not fit in the first 6 rows: the page scrolls and the agent stays in view.
    const lowest = Math.max(...before.widgets.map((w) => w.bottom));
    expect(lowest).toBeGreaterThan(vp.height);
    await scrollToEnd(page);
    const after = await rects(page);
    expect(Math.max(...after.widgets.map((w) => w.bottom))).toBeLessThanOrEqual(vp.height + 2);
    expect(after.agent!.y).toBeGreaterThanOrEqual(-1);
    expect(after.agent!.bottom).toBeLessThanOrEqual(vp.height + 1);
    await page.screenshot({ path: `test-results/desktop-os/bigscreen-${vp.width}x${vp.height}.png` });
  });
}

test('phone 390x844: one column, full width, nothing wider than the screen', async ({ page }) => {
  await seedAndOpen(page, 390, 844);
  const { widgets, wide } = await rects(page);
  expect(wide).toBeLessThanOrEqual(1);
  const shown = widgets.filter((w) => w.w > 0);
  expect(shown.length).toBeGreaterThan(0);
  for (const w of shown) {
    expect(w.x).toBeGreaterThanOrEqual(-1);
    expect(w.right).toBeLessThanOrEqual(391);
  }
});
