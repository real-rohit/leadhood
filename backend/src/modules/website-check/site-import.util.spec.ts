import { normalizeBlocks } from '../sites/site-blocks.util.js';
import {
  mapForImport,
  parseForImport,
  uniqueSlugs,
  worthImporting,
  type ImportedPage,
} from './site-import.util.js';

const HOME = `<!doctype html><html><head>
  <title>Marble House | Italian Marble in Kishangarh</title>
  <meta name="description" content="Italian marble and Indian granite, cut to size in Kishangarh.">
</head><body>
  <header><img src="/wp-content/uploads/logo.png" alt="Marble House"><nav><a href="/">Home</a><a href="/about-us/">About us</a></nav>
    <a href="tel:+91 98290 12345">Call</a></header>
  <div class="cookie-notice">We use cookies. <button>OK</button></div>
  <main>
    <h1>Marble House</h1>
    <p>Italian marble and Indian granite, cut to size in our Kishangarh yard for homes and builders.</p>
    <img src="/wp-content/uploads/yard.jpg" alt="Our yard" width="1200" height="800">
    <h2>What we supply</h2>
    <ul><li>Italian marble: Statuario, Carrara and Botticino</li><li>Indian granite: Black Galaxy and Absolute Black</li><li>Sandstone for facades</li></ul>
    <h2>Our work</h2>
    <img data-src="/wp-content/uploads/villa-1.jpg" src="data:image/gif;base64,R0lGOD">
    <img srcset="/wp-content/uploads/villa-2-300x200.jpg 300w, /wp-content/uploads/villa-2.jpg 1200w" src="/wp-content/uploads/villa-2-300x200.jpg">
    <img src="/wp-content/uploads/villa-3.jpg"><img src="/wp-content/uploads/icon-check.png"><img src="/wp-content/uploads/tiny.jpg" width="40" height="40">
    <h3>Do you deliver outside Rajasthan?</h3><p>Yes, across India by truck, usually within a week.</p>
    <h3>Can you cut slabs to size?</h3><p>Yes, in our yard, to the millimetre.</p>
    <h2>Visit us</h2><p>Open every day except Sunday, 10 to 7. Ask for Ravi at the gate.</p>
  </main>
  <footer><a href="mailto:hello@marblehouse.test">Email us</a><p>© 2026 Marble House</p></footer>
</body></html>`;

const base = 'https://marblehouse.test/';
const photos = new Map<string, string>();
const photo = (src: string) => {
  if (!photos.has(src))
    photos.set(
      src,
      `00000000-0000-4000-8000-${String(photos.size + 1).padStart(12, '0')}`,
    );
  return photos.get(src);
};

describe('importing an existing website (G7.6)', () => {
  it("reads a page's own content, not its menu, cookie notice, logo or icons", () => {
    const p = parseForImport(HOME, base);
    expect(p).toMatchObject({
      title: 'Marble House | Italian Marble in Kishangarh',
      description:
        'Italian marble and Indian granite, cut to size in Kishangarh.',
      h1: 'Marble House',
      intro:
        'Italian marble and Indian granite, cut to size in our Kishangarh yard for homes and builders.',
      phones: ['+919829012345'],
      emails: ['hello@marblehouse.test'],
    });
    expect(p.sections.map((s) => s.heading)).toEqual([
      '',
      'What we supply',
      'Our work',
      'Do you deliver outside Rajasthan?',
      'Can you cut slabs to size?',
      'Visit us',
    ]);
    // Lazy-loaded and srcset photos at full size; logo, icon, tiny and data: images left out.
    expect(p.images.map((i) => i.src.replace(base, '/'))).toEqual([
      '/wp-content/uploads/yard.jpg',
      '/wp-content/uploads/villa-1.jpg',
      '/wp-content/uploads/villa-2.jpg',
      '/wp-content/uploads/villa-3.jpg',
    ]);
    expect(JSON.stringify(p.sections)).not.toMatch(/cookies|© 2026/);
  });

  it('maps the home page into a hero, a list, a gallery and questions, keeping its Google text', () => {
    photos.clear();
    const page = mapForImport(parseForImport(HOME, base), {
      photo,
      whatsapp: true,
    })!;
    expect(page).toMatchObject({
      slug: '',
      title: 'Home',
      kind: 'home',
      seo: {
        title: 'Marble House | Italian Marble in Kishangarh',
        description:
          'Italian marble and Indian granite, cut to size in Kishangarh.',
      },
    });
    expect(page.blocks.map((b) => b.type)).toEqual([
      'hero',
      'features',
      'gallery',
      'faq',
      'text',
    ]);
    expect(page.blocks[0]).toMatchObject({
      heading: 'Marble House',
      subheading:
        'Italian marble and Indian granite, cut to size in our Kishangarh yard for homes and builders.',
      materialId: photo(`${base}wp-content/uploads/yard.jpg`),
      primaryCta: { label: 'Chat on WhatsApp', action: 'whatsapp' },
    });
    expect(page.blocks[1]).toMatchObject({
      heading: 'What we supply',
      items: [
        { title: 'Italian marble', text: 'Statuario, Carrara and Botticino' },
        { title: 'Indian granite', text: 'Black Galaxy and Absolute Black' },
        { title: 'Sandstone for facades', text: '' },
      ],
    });
    expect(page.blocks[2]).toMatchObject({ heading: 'Our work' });
    expect((page.blocks[2].materialIds as string[]).length).toBe(3);
    expect(page.blocks[3]).toMatchObject({
      items: [
        {
          q: 'Do you deliver outside Rajasthan?',
          a: 'Yes, across India by truck, usually within a week.',
        },
        {
          q: 'Can you cut slabs to size?',
          a: 'Yes, in our yard, to the millimetre.',
        },
      ],
    });
    // Every section is valid for the site editor as it is.
    expect(normalizeBlocks(page.blocks)).toHaveLength(5);
  });

  it('gives other pages their own address and menu name, and contact pages the contact section', () => {
    const contact = mapForImport(
      parseForImport(
        '<html><head><title>Contact – Marble House</title></head><body><main><h1>Reach us</h1><p>Call or visit the yard any day except Sunday.</p></main></body></html>',
        `${base}contact-us/`,
      ),
      { photo, whatsapp: false },
    )!;
    expect(contact).toMatchObject({
      slug: 'contact-us',
      title: 'Contact us',
      kind: 'custom',
    });
    expect(contact.blocks.map((b) => b.type)).toEqual(['text', 'contact']);
    // Nothing to import: no page.
    expect(
      mapForImport(
        parseForImport(
          '<html><body><nav>Home</nav></body></html>',
          `${base}empty/`,
        ),
        { photo, whatsapp: false },
      ),
    ).toBeNull();
  });

  it('skips pages a Leadhood site does not need, and keeps addresses distinct', () => {
    expect(worthImporting(`${base}about-us/`)).toBe(true);
    for (const p of [
      'privacy-policy',
      'terms-and-conditions',
      'cart',
      'my-account',
      'category/news',
      'blog/page/2',
      'about?ref=x',
    ]) {
      expect(worthImporting(`${base}${p}`)).toBe(false);
    }
    const page = (slug: string): ImportedPage => ({
      oldUrl: '',
      slug,
      title: slug,
      kind: 'custom',
      seo: {},
      blocks: [],
    });
    expect(
      uniqueSlugs([page('products'), page('products'), page('')]).map(
        (p) => p.slug,
      ),
    ).toEqual(['products', 'products-2', 'page']);
  });
});
