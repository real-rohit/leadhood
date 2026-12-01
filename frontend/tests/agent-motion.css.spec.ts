/**
 * Reduced-motion contract of the AI Agent stylesheets (cosmetic plan C4.3), checked on a static
 * page: the real token + agent CSS, a few agent elements, no app server.
 * `npx playwright test tests/agent-motion.css.spec.ts`
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const css = ['src/theme/tokens.generated.css', 'src/components/assistant/motion.css', 'src/components/assistant/assistant.css', 'src/components/assistant/side/side.css']
  .map((f) => readFileSync(join(__dirname, '..', f), 'utf8'))
  .join('\n');

const rise = Array.from({ length: 9 }, (_, i) => `<div class="vq-card vq-rise" data-i="${i}" style="--vq-i:${i}">row ${i}</div>`).join('');
const orb = (attrs: string) =>
  `<button class="vq-orb" ${attrs}><span class="vq-orb__glow"></span><span class="vq-orb__ring"></span><span class="vq-orb__ring"></span><span class="vq-orb__ring"></span><span class="vq-orb__core"></span><span class="vq-orb__bars"><span></span><span></span><span></span><span></span><span></span></span></button>`;

const html = (motionAttr: string) => `<!doctype html><html ${motionAttr}><head><style>${css}</style></head><body>
<div class="vq-agent">
  ${orb('id="hero" data-state="thinking" data-loop="true"')}
  ${orb('id="small" data-state="thinking" data-static="true"')}
  <div class="vq-agent-greeting">Good morning</div>
  <ul class="vq-focus">
    <li id="crit-loop" class="vq-focus__item vq-rise" data-urgency="critical" data-loop="true"><button class="vq-focus__main">a</button></li>
    <li id="crit" class="vq-focus__item vq-rise" data-urgency="critical"><button class="vq-focus__main">b</button></li>
  </ul>
  <section class="vq-edition is-today" data-reveal="true"><div class="vq-masthead">
    <div class="vq-masthead__kicker"><span class="vq-masthead__rule"></span>Edition</div>
    <h2 class="vq-masthead__title">Morning Edition</h2><div class="vq-masthead__double"></div></div>
    <p class="vq-edition__lead">Lead line</p></section>
  <section id="plain-edition" class="vq-edition"><h2 class="vq-masthead__title">Yesterday</h2></section>
  ${rise}
  <span class="vq-health__dot"></span><span class="vq-pulse__dot"></span><span class="vq-plan__now-dot"></span>
  <div class="vq-bubble vq-bubble--assistant vq-steps"><ol class="vq-steps__list"><li class="vq-step vq-step--running"><span class="vq-step__spinner"></span>Reading</li></ol></div>
  <div class="vq-skel vq-skel--bubble"><span class="vq-skel__bar"></span></div>
  <div class="vq-interject"><div class="vq-bubble vq-interject__bubble"><span class="vq-interject__dot"></span>x</div></div>
  <div class="vq-nudge" data-loud="true"><span class="vq-nudge__more">+2 more</span></div>
</div>
<aside id="side" class="vq-side" data-collapsed="false"><div class="vq-side__view"><button class="vq-side__btn">Agent settings <span class="vq-pop">3</span></button></div></aside>
</body></html>`;

type Anim = { name: string; iterations: number; duration: number; target: string };

async function animations(page: Page): Promise<Anim[]> {
  return page.evaluate(() =>
    document.getAnimations().map((a) => {
      const timing = a.effect?.getComputedTiming();
      const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
      return {
        name: (a as CSSAnimation).animationName ?? 'transition',
        iterations: Number(timing?.iterations ?? 1),
        duration: Number(timing?.duration ?? 0),
        target: el?.id || el?.className?.toString() || '',
      };
    }),
  );
}

const hiddenRise = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('.vq-rise, .vq-edition, .vq-masthead__title, .vq-side, .vq-side__view, .vq-pop')].filter((el) => getComputedStyle(el).opacity !== '1').length);

test.describe('AI Agent CSS: motion follows the tokens', () => {
  test('full: capped stagger, loops only with a slot, one-shots end, nothing stays hidden', async ({ page }) => {
    await page.setContent(html(''));
    const sideAnims = (await animations(page)).map((a) => a.name);
    expect(sideAnims).toEqual(expect.arrayContaining(['vq-side-enter', 'vq-side-view', 'vq-pop']));
    const delays = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-i]')].map((el) => getComputedStyle(el).animationDelay),
    );
    expect(delays[1]).toBe('0.06s');
    expect(delays[6]).toBe('0.36s');
    // Items after the 6th appear with the 6th.
    expect(delays[7]).toBe('0.36s');
    expect(delays[8]).toBe('0.36s');

    const running = await animations(page);
    const loops = running.filter((a) => a.iterations === Infinity);
    // The hero orb (slot) and the first critical card (slot) loop; the small orb never does.
    expect(loops.some((a) => a.name === 'vq-orb-spin')).toBe(true);
    expect(loops.some((a) => a.name === 'vq-focus-pulse' && a.target === 'crit-loop')).toBe(true);
    expect(running.find((a) => a.name === 'vq-focus-pulse' && a.target === 'crit')?.iterations).toBe(3);
    const smallOrbLoops = await page.evaluate(() => document.querySelector('#small')!.getAnimations({ subtree: true }).length);
    expect(smallOrbLoops).toBe(0);
    for (const name of ['vq-health-pulse', 'vq-live-dot', 'vq-now-dot']) {
      expect(running.filter((a) => a.name === name).every((a) => a.iterations === 3)).toBe(true);
    }
    expect(running.some((a) => a.name === 'vq-ink')).toBe(true);
    // The plain (older) edition has no reveal.
    expect(await page.evaluate(() => document.querySelector('#plain-edition')!.getAnimations({ subtree: true }).length)).toBe(0);
    // Entrances end and leave everything visible (fill is `backwards`, resting style is the visible one).
    await page.waitForTimeout(1800);
    expect(await hiddenRise(page)).toBe(0);
    expect((await animations(page)).filter((a) => a.name === 'vq-rise' || a.name === 'vq-ink' || a.name === 'vq-paper-in')).toEqual([]);
    // Side panel: slide in, section slide and count pop all end visible.
    expect((await animations(page)).filter((a) => a.name.startsWith('vq-side') || a.name === 'vq-pop')).toEqual([]);
  });

  test('Animations off: nothing animates, everything is visible', async ({ page }) => {
    await page.setContent(html('data-vq-motion="off"'));
    await page.waitForTimeout(100);
    expect(await animations(page)).toEqual([]);
    expect(await hiddenRise(page)).toBe(0);
  });

  test('OS reduced motion: document.getAnimations() is empty', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setContent(html(''));
    await page.waitForTimeout(100);
    expect(await animations(page)).toEqual([]);
    expect(await hiddenRise(page)).toBe(0);
  });

  test('Animations less: no loops, no hero reveal, no stagger; short fades stay', async ({ page }) => {
    await page.setContent(html('data-vq-motion="less"'));
    const running = await animations(page);
    // A loop whose duration is 0ms never moves (it only waits out its delay, then is gone).
    expect(running.filter((a) => a.iterations === Infinity && a.duration > 0)).toEqual([]);
    expect(running.filter((a) => (a.name === 'vq-ink' || a.name === 'vq-paper-in' || a.name === 'vq-orb-spin') && a.duration > 0)).toEqual([]);
    expect(running.some((a) => a.name === 'vq-rise' && a.duration === 220)).toBe(true);
    const delays = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-i]')].map((el) => getComputedStyle(el).animationDelay),
    );
    expect(new Set(delays)).toEqual(new Set(['0s']));
    await page.waitForTimeout(600);
    expect(await animations(page)).toEqual([]);
    expect(await hiddenRise(page)).toBe(0);
  });
});
