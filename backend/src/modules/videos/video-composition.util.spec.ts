import {
  buildComposition,
  gridCells,
  frameFor,
  kenBurnsFor,
  scheduleScenes,
  transitionFor,
  type CompositionInput,
  type CompositionScene,
} from './video-composition.util.js';
import { MAX_SCENES } from './video-plan.util.js';

const brand = { name: 'Stone Studio', primary: '#1f3a5f', accent: '#e0a526' };

const product = (title: string, seconds = 3): CompositionScene => ({
  image: `${title.toLowerCase().replace(/\W+/g, '-')}.jpg`,
  backgroundColor: '#111827',
  overlay: {
    layout: 'product',
    title,
    price: 'INR 450 / sqft',
    subtitle: 'Polished, 18 mm',
    badge: 'Marble',
    footer: 'Stone Studio',
  },
  seconds,
});

const outro: CompositionScene = {
  backgroundColor: '#1f3a5f',
  overlay: {
    layout: 'outro',
    title: 'Stone Studio',
    subtitle: 'Chat with us on WhatsApp',
    footer: 'WhatsApp +91 98290 12345',
  },
  seconds: 3.5,
};

const input = (over: Partial<CompositionInput> = {}): CompositionInput => ({
  template: 'product_spotlight',
  aspect: '9:16',
  scenes: [product('Statuario'), product('Black Galaxy'), outro],
  brand,
  gsap: { src: 'gsap.min.js' },
  ...over,
});

/** Runs the page's timeline script against a recording fake GSAP; returns every tween target. */
function timelineTargets(html: string): string[] {
  const script = html.match(
    /<script>\s*(window\.__timelines[\s\S]*?)<\/script>/,
  )?.[1];
  expect(script).toBeDefined();
  const targets: string[] = [];
  const tl: Record<string, unknown> = {};
  for (const method of ['from', 'fromTo', 'to', 'set']) {
    tl[method] = (target: string) => {
      targets.push(target);
      return tl;
    };
  }
  tl.seek = () => tl;
  const fakeWindow: Record<string, unknown> = {};
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function('window', 'gsap', script!)(fakeWindow, {
    timeline: () => tl,
  });
  expect((fakeWindow.__timelines as Record<string, unknown>).main).toBe(tl);
  return targets;
}

describe('video composition', () => {
  it('escapes all user text and keeps Devanagari as is', () => {
    const { html } = buildComposition(
      input({
        scenes: [
          product('<script>alert(1)</script> & "Co"'),
          {
            ...product('फिनिश एकदम परफेक्ट'),
            overlay: {
              layout: 'quote',
              title: 'फिनिश एकदम परफेक्ट',
              subtitle: "O'Neil <b>",
            },
          },
          outro,
        ],
        ctaText: '<img src=x onerror=alert(1)>',
      }),
    );
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Co&quot;',
    );
    expect(html).toContain('O&#39;Neil &lt;b&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('फिनिश एकदम परफेक्ट');
  });

  it('overlaps scenes by the transition and sets clip timings', () => {
    const out = buildComposition(input());
    expect(out.scenes.map((s) => [s.start, s.duration])).toEqual([
      [0, 3],
      [2.5, 3],
      [5, 3.5],
    ]);
    expect(out.durationSeconds).toBe(8.5);
    expect(out.html).toContain(
      'id="root" data-composition-id="main" data-start="0" data-duration="8.5" data-width="1080" data-height="1920"',
    );
    expect(out.html).toContain(
      'id="s1" data-start="2.5" data-duration="3" data-track-index="1"',
    );
    expect(out.assets).toEqual(['statuario.jpg', 'black-galaxy.jpg']);
  });

  it('clamps scene lengths and keeps at most MAX_SCENES with the end card last', () => {
    const many = Array.from({ length: 14 }, (_, i) => product(`P${i}`, 20));
    const out = buildComposition(input({ scenes: [...many, outro] }));
    expect(out.scenes).toHaveLength(MAX_SCENES);
    expect(out.scenes[MAX_SCENES - 1].layout).toBe('outro');
    expect(out.scenes.slice(0, -1).every((s) => s.duration === 6)).toBe(true);
    expect(() => buildComposition(input({ scenes: [] }))).toThrow('Nothing');
  });

  it('sizes every aspect and keeps grid cells inside the frame', () => {
    for (const [aspect, w, h] of [
      ['9:16', 1080, 1920],
      ['1:1', 1080, 1080],
      ['4:5', 1080, 1350],
      ['16:9', 1920, 1080],
    ] as const) {
      const out = buildComposition(input({ aspect }));
      expect([out.width, out.height]).toEqual([w, h]);
      expect(out.html).toContain(`data-width="${w}" data-height="${h}"`);
      const f = frameFor(aspect);
      for (const n of [2, 3, 4, 6]) {
        const cells = gridCells(n, f);
        expect(cells).toHaveLength(n);
        for (const c of cells) {
          expect(c.x).toBeGreaterThanOrEqual(0);
          expect(c.y).toBeGreaterThanOrEqual(f.top);
          expect(c.x + c.w).toBeLessThanOrEqual(w);
          expect(c.y + c.h).toBeLessThanOrEqual(h - f.bottom + 1);
        }
      }
    }
  });

  it('keeps the catalogue grid on screen under its cells, which do not overlap', () => {
    const grid: CompositionScene = {
      kind: 'grid',
      images: ['a.jpg', 'b.jpg', 'c.jpg'],
      backgroundColor: brand.primary,
      overlay: { layout: 'intro', title: 'Our collection' },
      seconds: 2.5,
    };
    const cells = ['A', 'B', 'C'].map((t) => ({
      ...product(t, 3),
      kind: 'cell' as const,
    }));
    const timings = scheduleScenes([grid, ...cells, outro]);
    expect(timings).toEqual([
      { start: 0, duration: 11.5 },
      { start: 2.5, duration: 3 },
      { start: 5.5, duration: 3 },
      { start: 8.5, duration: 3 },
      { start: 11, duration: 3.5 },
    ]);
    const out = buildComposition(
      input({ template: 'catalogue', scenes: [grid, ...cells, outro] }),
    );
    expect(out.html).toContain('id="s0c2"');
    // Zoom out of the cell, and back in before the next product (not after the last one).
    expect(out.html.match(/immediateRender":false/g)).toHaveLength(2);
    const targets = timelineTargets(out.html);
    expect(targets).toContain('#s0c0');
    expect(targets).toContain('#s1');
  });

  it('builds a before/after slider', () => {
    const out = buildComposition(
      input({
        template: 'before_after',
        scenes: [
          {
            kind: 'compare',
            images: ['before.jpg', 'after.jpg'],
            backgroundColor: '#111827',
            overlay: { layout: 'caption', title: '' },
            seconds: 5,
          },
          outro,
        ],
        headline: 'Old floor, new floor',
      }),
    );
    expect(out.html).toContain('class="before" src="before.jpg"');
    expect(out.html).toContain('<div class="after"><img src="after.jpg"');
    expect(out.html).toContain('Old floor, new floor');
    expect(timelineTargets(out.html)).toEqual(
      expect.arrayContaining(['#s0 .after', '#s0 .divider']),
    );
  });

  it('hides the price and shows the logo watermark by option', () => {
    const withLogo = buildComposition(
      input({ brand: { ...brand, logoSrc: 'data:image/png;base64,AAAA' } }),
    );
    expect(withLogo.html).toContain(
      'class="wm" src="data:image/png;base64,AAAA"',
    );
    expect(withLogo.html).toContain('class="logo"');
    expect(withLogo.html).toContain('INR 450 / sqft');
    expect(withLogo.assets).toContain('data:image/png;base64,AAAA');

    const plain = buildComposition(
      input({
        showPrice: false,
        showLogo: false,
        brand: { ...brand, logoSrc: 'data:image/png;base64,AAAA' },
      }),
    );
    expect(plain.html).not.toContain('INR 450');
    expect(plain.html).not.toContain('class="wm"');
    expect(plain.html).toContain('class="brandname"');
  });

  it('loads GSAP from the project folder when rendering and inline in previews, never a CDN', () => {
    const render = buildComposition(input());
    expect(render.html).toContain('<script src="gsap.min.js"></script>');
    expect(render.html).not.toMatch(/https?:\/\//);
    expect(render.html).not.toContain('requestAnimationFrame');

    const preview = buildComposition(
      input({
        gsap: { inline: 'window.gsap = {}; "</script>";' },
        preview: true,
      }),
    );
    expect(preview.html).not.toContain('<script src=');
    expect(preview.html).toContain('"<\\/script>"');
    expect(preview.html).toContain('requestAnimationFrame');
    expect(preview.html).toContain('var W = 1080, H = 1920, D = 8.5;');
  });

  it('runs a valid timeline whose targets exist, for every style and transition', () => {
    for (const style of ['bold', 'elegant', 'minimal'] as const) {
      for (const transition of [
        'wipe',
        'slide',
        'zoom',
        'fade',
        'mix',
      ] as const) {
        const { html } = buildComposition(input({ style, transition }));
        for (const target of timelineTargets(html)) {
          const id = target.match(/^#(s\d+(?:c\d+)?)/)?.[1];
          expect(html).toContain(`id="${id}"`);
          const cls = target.match(/\.([\w-]+)$/)?.[1];
          if (cls)
            expect(html).toMatch(new RegExp(`class="([\\w ]* )?${cls}[ "]`));
        }
      }
    }
  });

  it('picks varied Ken Burns moves and cycles transitions in mix', () => {
    const moves = [0, 1, 2, 3].map((i) => kenBurnsFor(i, 'showcase'));
    expect(new Set(moves).size).toBe(4);
    expect([1, 2, 3, 4, 5].map((i) => transitionFor('mix', i))).toEqual([
      'wipe',
      'zoom',
      'slide',
      'fade',
      'wipe',
    ]);
    expect(transitionFor('fade', 3)).toBe('fade');
  });
});
