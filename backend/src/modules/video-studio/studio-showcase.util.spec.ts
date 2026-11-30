import {
  STUDIO_ASPECT_SIZE,
  STUDIO_ASPECTS,
  type StudioScript,
} from './studio.types';
import {
  SHOWCASE_DEFAULT_SECONDS,
  buildShowcaseComposition,
  pickShowcaseProducts,
  showcasePrice,
  showcasePriceAllowed,
  showcaseSeconds,
  showcaseSpecs,
  type ShowcaseCompositionInput,
} from './studio-showcase.util';

const base = (
  over: Partial<ShowcaseCompositionInput> = {},
): ShowcaseCompositionInput => ({
  product: {
    name: 'Statuario Gold',
    category: 'Italian Marble',
    image: 'photo.jpg',
    specs: [
      { label: 'Finish', value: 'Polished' },
      { label: 'Size', value: '124 X 39' },
      { label: 'Origin', value: 'Italy' },
    ],
  },
  brand: { primary: '#1f6feb', accent: '#f2a541' },
  width: 1080,
  height: 1920,
  seconds: 4,
  ...over,
});

const script = (
  lines: Array<{ id: string; text: string; role?: 'hook' | 'body' | 'cta' }>,
  slots: StudioScript['brollSlots'] = [],
): Pick<StudioScript, 'lines' | 'brollSlots'> => ({
  lines: lines.map((l) => ({ ...l, estSeconds: 3 })),
  brollSlots: slots,
});

describe('showcaseSeconds', () => {
  it('keeps a clip between 3 and 5 seconds', () => {
    expect(showcaseSeconds(1)).toBe(3);
    expect(showcaseSeconds(4.2)).toBe(4.2);
    expect(showcaseSeconds(12)).toBe(5);
    expect(showcaseSeconds('5.000')).toBe(5);
  });

  it('uses the default for a missing or unreadable length', () => {
    expect(showcaseSeconds(null)).toBe(SHOWCASE_DEFAULT_SECONDS);
    expect(showcaseSeconds('abc')).toBe(SHOWCASE_DEFAULT_SECONDS);
    expect(showcaseSeconds(0)).toBe(SHOWCASE_DEFAULT_SECONDS);
  });
});

describe('showcaseSpecs', () => {
  it('picks finish, size and origin first, in that order', () => {
    expect(
      showcaseSpecs({
        color: 'White',
        origin: 'Italy',
        slab_thickness: '18 mm',
        slab_dimension: '124 X 39',
        finish: 'Polished',
      }),
    ).toEqual([
      { label: 'Finish', value: 'Polished' },
      { label: 'Size', value: '124 X 39' },
      { label: 'Origin', value: 'Italy' },
    ]);
  });

  it('fills up with thickness, colour and material when a first one is missing', () => {
    expect(
      showcaseSpecs({
        'Slab Thickness': 18,
        Colour: 'Beige',
        material: 'Granite',
      }),
    ).toEqual([
      { label: 'Thickness', value: '18' },
      { label: 'Colour', value: 'Beige' },
      { label: 'Material', value: 'Granite' },
    ]);
  });

  it('never reads prices, costs or empty values', () => {
    expect(
      showcaseSpecs({
        price: 120,
        purchase_cost: 80,
        vendor: 'ABC',
        finish: ' N/A ',
        size: '',
        origin: { country: 'India' },
        thickness: 'x'.repeat(60),
      }),
    ).toEqual([]);
    expect(showcaseSpecs(null)).toEqual([]);
  });

  it('respects a smaller limit and never returns more than three', () => {
    const meta = {
      finish: 'Honed',
      size: '2x2',
      origin: 'India',
      thickness: '20 mm',
    };
    expect(showcaseSpecs(meta, 1)).toEqual([
      { label: 'Finish', value: 'Honed' },
    ]);
    expect(showcaseSpecs(meta, 9)).toHaveLength(3);
  });
});

describe('showcase price', () => {
  it('is off unless the clip asks for it', () => {
    expect(showcasePriceAllowed({}, { exportPricingEnabled: false })).toBe(
      false,
    );
    expect(showcasePriceAllowed(null, null)).toBe(false);
    expect(showcasePriceAllowed({ showPrice: 'true' }, {})).toBe(false);
    expect(showcasePriceAllowed({ showPrice: true }, {})).toBe(true);
  });

  it('is off while export pricing is on', () => {
    expect(
      showcasePriceAllowed({ showPrice: true }, { exportPricingEnabled: true }),
    ).toBe(false);
  });

  it('formats the saved price only when allowed and above zero', () => {
    const product = {
      basePrice: '120.00',
      currency: 'INR',
      unit: 'sq ft',
      pricingType: 'unit',
    };
    expect(showcasePrice(product, true)).toBe('INR 120 / sq ft');
    expect(showcasePrice(product, false)).toBeUndefined();
    expect(
      showcasePrice({ ...product, basePrice: '0.00' }, true),
    ).toBeUndefined();
    expect(showcasePrice({ basePrice: null }, true)).toBeUndefined();
  });
});

describe('pickShowcaseProducts', () => {
  const products = [
    { id: 'p1', name: 'Statuario Gold', photos: 2, videos: 1 },
    { id: 'p2', name: 'Black Galaxy', photos: 1, videos: 0 },
    { id: 'p3', name: 'No Photo Stone', photos: 0, videos: 0 },
    { id: 'p4', name: 'Rain Forest', photos: 3, videos: 0 },
  ];

  it('takes the script showcase slots first, in script order', () => {
    const picks = pickShowcaseProducts(
      products,
      script(
        [
          { id: 'l1', text: 'Look at this.', role: 'hook' },
          { id: 'l2', text: 'Rain Forest is here.' },
          { id: 'l3', text: 'And Statuario Gold too.' },
        ],
        [
          {
            id: 's1',
            lineId: 'l2',
            kind: 'showcase',
            description: 'card',
            productId: 'p4',
          },
          {
            id: 's2',
            lineId: 'l3',
            kind: 'showcase',
            description: 'card',
            productId: 'p1',
          },
        ],
      ),
    );
    expect(picks).toEqual([
      { productId: 'p4', lineId: 'l2', slotId: 's1', reason: 'script_slot' },
      { productId: 'p1', lineId: 'l3', slotId: 's2', reason: 'script_slot' },
    ]);
  });

  it('adds a product a line names but nothing shows, on a free line', () => {
    const picks = pickShowcaseProducts(
      products,
      script(
        [
          { id: 'l1', text: 'Black Galaxy is back!', role: 'hook' },
          { id: 'l2', text: 'Our black galaxy slabs are 18 mm.' },
          { id: 'l3', text: 'Statuario Gold shines.' },
        ],
        [
          {
            id: 's1',
            lineId: 'l3',
            kind: 'product_video',
            description: 'slab',
            productId: 'p1',
          },
        ],
      ),
      1,
    );
    expect(picks).toEqual([
      {
        productId: 'p2',
        lineId: 'l2',
        slotId: null,
        reason: 'named_not_shown',
      },
    ]);
  });

  it('skips products without a photo and products already shown', () => {
    const picks = pickShowcaseProducts(
      products,
      script(
        [{ id: 'l1', text: 'Welcome to our showroom.' }],
        [
          {
            id: 's1',
            lineId: 'l1',
            kind: 'product_photo',
            description: 'slab',
            productId: 'p2',
          },
          {
            id: 's2',
            lineId: 'l1',
            kind: 'showcase',
            description: 'card',
            productId: 'p3',
          },
        ],
      ),
      5,
    );
    // p4 has no video of its own, so it comes before p1.
    expect(picks.map((p) => p.productId)).toEqual(['p4', 'p1']);
    expect(
      picks.every((p) => p.reason === 'not_shown' && p.lineId === null),
    ).toBe(true);
  });

  it('respects the limit and never repeats a product', () => {
    const twice = [...products, { id: 'p2', name: 'Black Galaxy', photos: 1 }];
    expect(
      pickShowcaseProducts(twice, null, 10).map((p) => p.productId),
    ).toEqual(['p2', 'p4', 'p1']);
    expect(pickShowcaseProducts(products, null)).toHaveLength(2);
    expect(pickShowcaseProducts(products, null, 0)).toEqual([]);
    expect(pickShowcaseProducts([], null)).toEqual([]);
  });
});

describe('buildShowcaseComposition', () => {
  it('follows the HyperFrames page contract at every studio aspect', () => {
    for (const aspect of STUDIO_ASPECTS) {
      const { width, height } = STUDIO_ASPECT_SIZE[aspect];
      const html = buildShowcaseComposition(base({ width, height }));
      expect(html).toContain(
        `id="root" data-composition-id="main" data-start="0" data-duration="4" data-width="${width}" data-height="${height}"`,
      );
      expect(html).toContain(
        'class="clip" id="card" data-start="0" data-duration="4" data-track-index="0"',
      );
      expect(html).toContain('window.__timelines["main"] = tl;');
      expect(html).toContain('gsap.timeline({ paused: true })');
      expect(html).toContain('<script src="gsap.min.js"></script>');
      expect(html).not.toMatch(/https?:\/\//);
    }
  });

  it('pushes the photo in slowly for the whole clip', () => {
    const html = buildShowcaseComposition(base({ seconds: 5 }));
    expect(html).toContain(
      '<img class="kb" id="photo" src="photo.jpg" alt="" />',
    );
    expect(html).toContain(
      'tl.fromTo("#photo", {"scale":1}, {"scale":1.12,"duration":5,"ease":"none"}, 0);',
    );
  });

  it('keeps the clip between 3 and 5 seconds', () => {
    expect(buildShowcaseComposition(base({ seconds: 30 }))).toContain(
      'data-duration="5"',
    );
    expect(buildShowcaseComposition(base({ seconds: 0.5 }))).toContain(
      'data-duration="3"',
    );
  });

  it('shows the name, the category and at most three details', () => {
    const html = buildShowcaseComposition(
      base({
        product: {
          name: 'Statuario Gold',
          category: 'Italian Marble',
          image: 'photo.jpg',
          specs: [
            { label: 'Finish', value: 'Polished' },
            { label: 'Size', value: '124 X 39' },
            { label: 'Origin', value: 'Italy' },
            { label: 'Thickness', value: '18 mm' },
          ],
        },
      }),
    );
    expect(html).toContain(
      '<h1 class="name clamp2" id="name">Statuario Gold</h1>',
    );
    expect(html).toContain(
      '<div class="badge" id="badge">Italian Marble</div>',
    );
    expect(html).toContain(
      '<span class="chip" id="spec0"><b>Finish</b>Polished</span>',
    );
    expect(html).toContain('id="spec2"');
    expect(html).not.toContain('id="spec3"');
    expect(html).not.toContain('18 mm');
    // Text is in early: a B-roll slot can be shorter than the clip.
    const starts = [
      ...html.matchAll(/tl\.fromTo\("#(?!photo)[^"]+", .*, ([\d.]+)\);/g),
    ].map((m) => Number(m[1]));
    expect(starts.length).toBeGreaterThan(4);
    expect(Math.max(...starts)).toBeLessThan(1.5);
  });

  it('shows a price only when one is passed', () => {
    const without = buildShowcaseComposition(base());
    expect(without).not.toContain('id="price"');
    expect(without).not.toContain('"#price"');
    const withPrice = buildShowcaseComposition(
      base({ product: { name: 'Statuario Gold', price: 'INR 120 / sq ft' } }),
    );
    expect(withPrice).toContain(
      '<div class="price" id="price">INR 120 / sq ft</div>',
    );
    expect(withPrice).toContain('tl.fromTo("#price"');
  });

  it('makes a brand-colour card when there is no photo', () => {
    const html = buildShowcaseComposition(
      base({ product: { name: 'Black Galaxy', image: null } }),
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('"#photo"');
    expect(html).toContain('<div class="ring" id="ring"></div>');
    expect(html).toContain('tl.fromTo("#ring"');
    expect(html).not.toContain('id="badge"');
    expect(html).not.toContain('class="specs"');
  });

  it('escapes every text and the photo src', () => {
    const html = buildShowcaseComposition(
      base({
        product: {
          name: '<script>alert(1)</script>',
          category: `"Tiles" & 'Slabs'`,
          image: 'a"b<c>.jpg',
          specs: [{ label: '<b>', value: '</span><img src=x>' }],
          price: '<i>₹500</i>',
        },
      }),
    );
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&quot;Tiles&quot; &amp; &#39;Slabs&#39;');
    expect(html).toContain('src="a&quot;b&lt;c&gt;.jpg"');
    expect(html).toContain('&lt;/span&gt;&lt;img src=x&gt;');
    expect(html).toContain('&lt;i&gt;₹500&lt;/i&gt;');
  });

  it('uses the brand colours and falls back when they are not hex colours', () => {
    const brand = buildShowcaseComposition(
      base({ brand: { primary: '#0f766e', accent: '#111111' } }),
    );
    expect(brand).toContain('#0f766e');
    // Dark accent: light text on it.
    expect(brand).toMatch(
      /\.badge \{[^}]*color: #ffffff; *\n? *background: #111111/,
    );
    const bad = buildShowcaseComposition(
      base({ brand: { primary: 'red;}body{display:none', accent: 'url(x)' } }),
    );
    expect(bad).not.toContain('display:none');
    expect(bad).not.toContain('url(x)');
    expect(bad).toContain('#1f6feb');
    expect(bad).toContain('#f2a541');
  });

  it('puts the text at the top by default, clear of the captions', () => {
    expect(buildShowcaseComposition(base())).toContain('class="info top"');
    expect(buildShowcaseComposition(base())).toMatch(
      /\.info \{[^}]*top: 230px/,
    );
    const bottom = buildShowcaseComposition(base({ textPosition: 'bottom' }));
    expect(bottom).toContain('class="info bottom"');
    expect(bottom).toMatch(/\.info \{[^}]*bottom: 360px/);
  });

  it('shortens a very long name and shrinks its font', () => {
    const long =
      'Imported Italian Statuario Gold Premium Bookmatch Marble Slab '.repeat(
        3,
      );
    const html = buildShowcaseComposition(base({ product: { name: long } }));
    expect(html).toContain('…</h1>');
    const size = (h: string) =>
      Number(/\.name \{ font-size: (\d+)px/.exec(h)?.[1]);
    expect(size(html)).toBeLessThan(size(buildShowcaseComposition(base())));
  });
});
