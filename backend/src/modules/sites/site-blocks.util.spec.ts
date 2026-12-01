import {
  SITE_THEMES,
  normalizeBlock,
  normalizeBlocks,
  normalizeCta,
  normalizePageSlug,
  safeHref,
  safeImageUrl,
  subdomainError,
  suggestSubdomain,
} from './site-blocks.util.js';
import {
  mergeCopy,
  stockPhraseFields,
  templateCopy,
} from './site-generator.service.js';

describe('site blocks', () => {
  it('only allows safe links and https images', () => {
    expect(safeHref('/products')).toBe('/products');
    expect(safeHref('https://maps.google.com/?q=x')).toBe(
      'https://maps.google.com/?q=x',
    );
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('//evil.com')).toBeUndefined();
    expect(safeHref('data:text/html,hi')).toBeUndefined();
    expect(safeImageUrl('http://cdn/x.jpg')).toBeUndefined();
    expect(safeImageUrl('https://cdn/x.jpg')).toBe('https://cdn/x.jpg');
  });

  it('validates CTAs', () => {
    expect(
      normalizeCta({ label: 'Chat', action: 'whatsapp', href: 'ignored' }),
    ).toEqual({ label: 'Chat', action: 'whatsapp' });
    expect(
      normalizeCta({ label: 'Go', action: 'link', href: 'javascript:x' }),
    ).toBeUndefined();
    expect(normalizeCta({ label: '', action: 'call' })).toBeUndefined();
    expect(normalizeCta({ label: 'x', action: 'sms' })).toBeUndefined();
  });

  it('cleans and bounds every block type, dropping empty or unknown ones', () => {
    const blocks = normalizeBlocks([
      {
        type: 'hero',
        heading: 'Stone Studio',
        imageUrl: 'http://insecure/x.jpg',
        primaryCta: { label: 'Chat', action: 'whatsapp' },
      },
      { type: 'hero', heading: '' },
      { type: 'script', html: '<script>' },
      {
        type: 'features',
        items: [
          { title: 'A', text: 'x' },
          { title: '' },
          ...Array.from({ length: 10 }, (_, i) => ({ title: `F${i}` })),
        ],
      },
      {
        type: 'products',
        source: 'weird',
        limit: 999,
        productIds: ['not-a-uuid'],
      },
      { type: 'faq', items: [{ q: 'Q?', a: '' }] },
      { type: 'cta', heading: 'Talk', cta: { label: 'Call', action: 'call' } },
      { type: 'contact' },
    ]);
    expect(blocks.map((b) => b.type)).toEqual([
      'hero',
      'features',
      'products',
      'cta',
      'contact',
    ]);
    expect(blocks[0].imageUrl).toBeUndefined();
    expect((blocks[1].items as unknown[]).length).toBe(8);
    expect(blocks[2]).toMatchObject({
      source: 'featured',
      limit: 24,
      productIds: [],
    });
    expect(blocks[4]).toMatchObject({
      heading: 'Get in touch',
      showForm: true,
    });
    expect(new Set(blocks.map((b) => b.id)).size).toBe(5);
  });

  it('keeps valid ids, replaces bad or duplicate ones, and caps text', () => {
    const [a, b] = normalizeBlocks([
      { id: 'block-1', type: 'text', body: 'x'.repeat(9000) },
      { id: 'block-1', type: 'text', body: 'y' },
    ]);
    expect(a.id).toBe('block-1');
    expect(b.id).not.toBe('block-1');
    expect((a.body as string).length).toBe(5000);
    expect(
      normalizeBlock({ id: '<bad>', type: 'text', body: 'z' })!.id,
    ).not.toBe('<bad>');
  });

  it('builds slugs and subdomains for any script or name', () => {
    expect(normalizePageSlug(' Our Services & Prices ')).toBe(
      'our-services-prices',
    );
    expect(normalizePageSlug('Café Menu')).toBe('cafe-menu');
    expect(normalizePageSlug('/about/')).toBe('about');
    expect(suggestSubdomain('Shree Ram Marble & Granite Pvt. Ltd.')).toBe(
      'shree-ram-marble-granite-pvt-ltd',
    );
    expect(suggestSubdomain('मार्बल हाउस')).toBe('');
    expect(subdomainError('ab')).toMatch(/3–40/);
    expect(subdomainError('www')).toBe('That name is reserved.');
    expect(subdomainError('-bad')).not.toBeNull();
    expect(subdomainError('a--b')).toBe('Use single hyphens only.');
    expect(subdomainError('stone-studio')).toBeNull();
  });
});

describe('site copy', () => {
  const facts = {
    name: 'Glow Salon',
    industry: 'beauty salon',
    description: 'Bridal and party makeup studio in Jaipur. Open since 2015.',
    audience: 'Brides and families in Jaipur',
    address: '12 MI Road, Jaipur, Rajasthan',
    categories: ['Makeup', 'Hair'],
    whatsapp: '919800000000',
  };

  it('writes template copy only from the profile', () => {
    const t = templateCopy(facts);
    expect(t.heroHeading).toBe('Glow Salon');
    expect(t.heroSubheading).toBe('Bridal and party makeup studio in Jaipur.');
    expect(t.features.map((f) => f.title)).toEqual([
      'What we offer',
      'Who we work with',
      'Where to find us',
      'Talk to a person',
    ]);
    expect(t.faq[1]).toEqual({
      q: 'Where are you located?',
      a: '12 MI Road, Jaipur, Rajasthan',
    });
    expect(t.seoTitle).toBe('Glow Salon | beauty salon');
  });

  it('works for an org with almost no data', () => {
    const t = templateCopy({
      name: 'Acme',
      industry: null,
      description: null,
      audience: null,
      address: null,
      categories: [],
      whatsapp: null,
    });
    expect(t.heroSubheading).toBe('Products and services.');
    expect(t.features).toHaveLength(1);
    expect(t.ctaText).toMatch(/Send us a message/);
  });

  it('takes sane AI fields and falls back per field', () => {
    const merged = mergeCopy(
      {
        heroHeading: '  Bridal makeup in Jaipur ',
        features: [{ title: 'x', text: '' }],
        faq: [],
      },
      templateCopy(facts),
    );
    expect(merged.heroHeading).toBe('Bridal makeup in Jaipur');
    expect(merged.features[0].title).toBe('What we offer');
    expect(merged.faq.length).toBeGreaterThan(0);
  });

  it('flags fields with stock phrases', () => {
    expect(
      stockPhraseFields(
        { heroHeading: 'Look no further', about: 'We do bridal makeup.' },
        ['cheap'],
      ),
    ).toEqual(['heroHeading']);
    expect(stockPhraseFields({ about: 'Cheap rates' }, ['cheap'])).toEqual([
      'about',
    ]);
  });
});

describe('section layouts and styles (G3.1)', () => {
  it('keeps a layout the section offers and drops anything else', () => {
    expect(
      normalizeBlock({ type: 'hero', heading: 'Hi', variant: 'cover' }),
    ).toMatchObject({ variant: 'cover' });
    expect(
      normalizeBlock({ type: 'hero', heading: 'Hi', variant: 'masonry' }),
    ).not.toHaveProperty('variant');
    expect(
      normalizeBlock({ type: 'gallery', materialIds: [], variant: 'strip' }),
    ).toMatchObject({ variant: 'strip' });
    // Sections without layouts never carry one.
    expect(
      normalizeBlock({ type: 'contact', variant: 'band' }),
    ).not.toHaveProperty('variant');
    expect(
      normalizeBlock({
        type: 'cta',
        heading: 'Visit',
        cta: { label: 'Go', action: 'call' },
        variant: 'auto',
      }),
    ).not.toHaveProperty('variant');
  });

  it('offers ten styles, old ones unchanged', () => {
    expect(SITE_THEMES).toEqual([
      'classic',
      'modern',
      'bold',
      'elegant',
      'fresh',
      'minimal',
      'luxe',
      'studio',
      'heritage',
      'industrial',
    ]);
  });
});

describe('form and CTA blocks (workstream D)', () => {
  const FORM = '33333333-3333-4333-8333-333333333333';
  it('keeps a form block only with a form id', () => {
    expect(normalizeBlock({ type: 'form', formId: FORM, heading: 'Get a quote' })).toMatchObject({ type: 'form', formId: FORM });
    expect(normalizeBlock({ type: 'form', formId: 'x' })).toBeNull();
  });

  it('keeps up to four safe buttons, with download links and form targets', () => {
    const block = normalizeBlock({
      type: 'cta_buttons',
      buttons: [
        { label: 'Call', action: 'call' },
        { label: 'Brochure', action: 'download', href: 'https://cdn.x.in/b.pdf' },
        { label: 'Bad', action: 'download', href: 'javascript:alert(1)' },
        { label: 'Quote', action: 'form', formId: FORM },
        { label: 'Chat', action: 'whatsapp' },
        { label: 'More', action: 'call' },
      ],
    });
    expect(block?.buttons).toEqual([
      { label: 'Call', action: 'call' },
      { label: 'Brochure', action: 'download', href: 'https://cdn.x.in/b.pdf' },
      { label: 'Quote', action: 'form', formId: FORM },
      { label: 'Chat', action: 'whatsapp' },
    ]);
    expect(normalizeBlock({ type: 'cta_buttons', buttons: [] })).toBeNull();
  });
});
