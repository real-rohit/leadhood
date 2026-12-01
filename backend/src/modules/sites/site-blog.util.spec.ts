import {
  blogRoute,
  cleanBody,
  cleanTags,
  excerptFrom,
  postSlug,
  postState,
  readingMinutes,
  wordCount,
  cleanBodyReport,
  postPhotos,
  safeImageSrc,
} from './site-blog.util.js';

describe('blog posts (G9.1)', () => {
  it('keeps writing and photos, and removes anything that could run', () => {
    const html = cleanBody(
      '<h1>Title</h1><p onclick="x()">Statuario <strong>marble</strong> <a href="javascript:alert(1)">bad</a> <a href="https://stone.test/x" target="_blank">ok</a></p>' +
        '<script>alert(1)</script><img src="https://cdn.test/a.jpg" alt="Slab" onerror="x()"><img src="http://cdn.test/b.jpg"><img src="data:image/png;base64,AAA">' +
        '<iframe src="https://evil.test"></iframe><style>p{}</style><ul><li>One</li></ul>',
    );
    expect(html).toBe(
      '<h2>Title</h2><p>Statuario <strong>marble</strong> <a>bad</a> <a href="https://stone.test/x" target="_blank" rel="noopener noreferrer">ok</a></p>' +
        '<img src="https://cdn.test/a.jpg" alt="Slab" loading="lazy" decoding="async" /><ul><li>One</li></ul>',
    );
    expect(cleanBody(42)).toBe('');
  });

  it('counts words and reading time from the text only', () => {
    const html =
      '<h2>Granite care</h2><p>Wipe spills quickly.</p><ul><li>Seal yearly</li></ul>';
    expect(wordCount(html)).toBe(7);
    expect(readingMinutes(0)).toBe(1);
    expect(readingMinutes(1000)).toBe(5);
    expect(excerptFrom('<p>Short &amp; sweet.</p>')).toBe('Short & sweet.');
    expect(excerptFrom(`<p>${'word '.repeat(60)}</p>`, 40)).toBe(
      'word word word word word word word word…',
    );
  });

  it('makes clean addresses and tags', () => {
    expect(postSlug('Granite vs Marble: Which is better for a kitchen?')).toBe(
      'granite-vs-marble-which-is-better-for-a-kitchen',
    );
    expect(postSlug('Price / sq ft in Jaipur')).toBe('price-sq-ft-in-jaipur');
    expect(
      cleanTags([
        'Granite',
        'granite',
        '  Kitchen  tops ',
        '',
        7,
        'x'.repeat(40),
      ]),
    ).toEqual(['Granite', 'Kitchen tops', '7', 'x'.repeat(30)]);
  });

  it('knows draft, scheduled and published, and which addresses are the blog', () => {
    const now = new Date('2026-11-01T10:00:00Z');
    expect(postState({ status: 'draft', publishedAt: null }, now)).toBe(
      'draft',
    );
    expect(
      postState(
        { status: 'published', publishedAt: new Date('2026-11-02T00:00:00Z') },
        now,
      ),
    ).toBe('scheduled');
    expect(
      postState(
        { status: 'published', publishedAt: new Date('2026-10-30T00:00:00Z') },
        now,
      ),
    ).toBe('published');
    expect(blogRoute('/blog')).toEqual({ kind: 'list' });
    expect(blogRoute('/blog/granite-care')).toEqual({
      kind: 'post',
      slug: 'granite-care',
    });
    expect(blogRoute('/blog/tag/kitchen-tops')).toEqual({
      kind: 'tag',
      tag: 'kitchen-tops',
    });
    expect(blogRoute('/about')).toBeNull();
    expect(blogRoute('/blog/a/b')).toBeNull();
  });
});

describe('photos in posts (G10.1)', () => {
  const OLD = process.env.API_PUBLIC_URL;
  beforeAll(() => {
    process.env.API_PUBLIC_URL = 'http://localhost:4000';
  });
  afterAll(() => {
    process.env.API_PUBLIC_URL = OLD;
  });

  it('keeps https and Leadhood media photos, and says how many others were removed', () => {
    expect(safeImageSrc('https://cdn.test/a.jpg')).toBe(true);
    expect(safeImageSrc('http://localhost:4000/api/media/file/a.jpg')).toBe(
      true,
    );
    expect(safeImageSrc('http://elsewhere.test/a.jpg')).toBe(false);
    expect(safeImageSrc('javascript:alert(1)')).toBe(false);
    const out = cleanBodyReport(
      '<p>x</p><img src="http://elsewhere.test/a.jpg"><img src="https://cdn.test/b.jpg" onerror="x()">',
    );
    expect(out.droppedImages).toBe(1);
    expect(out.html).not.toContain('elsewhere');
    expect(out.html).not.toContain('onerror');
  });

  it('keeps a photo’s size, alignment, caption, library id and description', () => {
    const html = cleanBody(
      '<figure data-size="wide" data-align="left" class="x"><img src="https://cdn.test/k.jpg" alt="Kitchen" title="Kota" data-material-id="m1" data-description="From the yard" style="x"><figcaption>Polished <b>Kota</b></figcaption></figure><figure data-size="huge"><img src="https://cdn.test/z.jpg"></figure>',
    );
    expect(html).toContain('<figure data-size="wide" data-align="left">');
    expect(html).toContain('data-material-id="m1"');
    expect(html).not.toContain('data-size="huge"');
    expect(html).not.toContain('style=');
    expect(postPhotos(html)).toEqual([
      {
        src: 'https://cdn.test/k.jpg',
        alt: 'Kitchen',
        title: 'Kota',
        caption: 'Polished Kota',
        description: 'From the yard',
        materialId: 'm1',
      },
      {
        src: 'https://cdn.test/z.jpg',
        alt: '',
        title: '',
        caption: '',
        description: '',
        materialId: null,
      },
    ]);
  });
});
