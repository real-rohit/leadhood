import { checkableUrl, isBlockedIp } from './safe-fetch.util.js';
import {
  extractPage,
  normalizeLink,
  parseRobots,
} from './page-extract.util.js';
import {
  speedFromPageSpeed,
  topicWords,
  websiteFindings,
  websiteScore,
  type CrmFacts,
  type SiteFacts,
} from './website-check.util.js';

const SITE: SiteFacts = {
  startUrl: 'https://stone.test/',
  finalUrl: 'https://stone.test/',
  https: true,
  homeStatus: 200,
  robotsTxt: true,
  homeBlocked: false,
  sitemap: true,
  stoppedEarly: false,
};
const CRM: CrmFacts = {
  businessName: null,
  phones: [],
  pinCode: null,
  products: [],
  questions: [],
};

const HOME = `<!doctype html><html lang="en"><head>
  <title>Stone Expert — Marble and Granite in Kishangarh</title>
  <meta name="description" content="Italian marble and Indian granite, cut to size.">
  <meta name="viewport" content="width=device-width">
  <meta property="og:image" content="https://stone.test/og.jpg">
  <link rel="canonical" href="https://stone.test/">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"LocalBusiness","name":"Stone Expert"}]}</script>
</head><body>
  <h1>Stone Expert</h1>
  <p>Statuario marble and Black Galaxy granite slabs. Call +91 98765 43210. Kishangarh 305801.</p>
  <a href="/about?utm_source=x#team">About</a> <a href="https://www.stone.test/products/">Products</a>
  <a href="/brochure.pdf">Brochure</a> <a href="https://elsewhere.test/">Partner</a>
  <a href="https://wa.me/919876543210">WhatsApp</a> <a href="tel:+919876543210">Call</a>
  <a href="https://maps.app.goo.gl/abc">Map</a>
  <img src="a.jpg" alt="Slab"><img src="b.jpg">
  <script>var hidden = "not text";</script>
</body></html>`;

describe('website check rules (G7.1)', () => {
  it('never lets a pasted address reach private networks', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isBlockedIp(ip)).toBe(true);
    }
    for (const ip of ['8.8.8.8', '142.250.1.1', '2606:4700::1111'])
      expect(isBlockedIp(ip)).toBe(false);
    expect(checkableUrl('www.stone.test')?.toString()).toBe(
      'https://www.stone.test/',
    );
    expect(checkableUrl('ftp://stone.test')).toBeNull();
    expect(checkableUrl('http://user:pw@stone.test')).toBeNull();
    expect(checkableUrl('http://169.254.169.254/latest')).toBeNull();
    expect(checkableUrl('http://localhost:3000')).toBeNull();
    expect(checkableUrl('https://stone.test:8443/')).toBeNull();
  });

  it('reads what matters from a page', () => {
    const p = extractPage(HOME, 'https://stone.test/', 200);
    expect(p).toMatchObject({
      title: 'Stone Expert — Marble and Granite in Kishangarh',
      description: 'Italian marble and Indian granite, cut to size.',
      h1: ['Stone Expert'],
      viewport: true,
      noindex: false,
      images: 2,
      imagesWithoutAlt: 1,
      schemaTypes: ['LocalBusiness'],
      whatsapp: true,
      tel: ['+919876543210'],
      googleMaps: true,
      ogImage: true,
    });
    // Same site only (www counts), no PDFs, no tracking parameters or fragments.
    expect(p.links.sort()).toEqual([
      'https://stone.test/about',
      'https://www.stone.test/products',
    ]);
    expect(p.text).not.toContain('not text');
    // Words in separate blocks stay separate; the excerpt leaves out the menu and footer.
    const nav = extractPage(
      '<body><nav><ul><li>Home</li><li>About</li></ul></nav><main><h1>Our marble</h1><p>Cut to size.</p></main><footer>© Stone</footer></body>',
      'https://stone.test/',
      200,
    );
    expect(nav.text).toContain('home about our marble cut to size.');
    expect(nav.words).toBe(9); // "©" counts, as on any page
    expect(nav.excerpt).toBe('Our marble\nCut to size.');
    expect(
      normalizeLink(
        '/x/?gclid=1&page=2#top',
        new URL('https://stone.test'),
      )?.toString(),
    ).toBe('https://stone.test/x?page=2');
  });

  it('follows robots.txt: our group or *, longest rule wins, Allow on a tie', () => {
    const r = parseRobots(
      `User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nAllow: /private/catalogue\nDisallow: /*.php$\nSitemap: https://stone.test/sm.xml`,
    );
    expect(r.isAllowed('/')).toBe(true);
    expect(r.isAllowed('/private/x')).toBe(false);
    expect(r.isAllowed('/private/catalogue/1')).toBe(true);
    expect(r.isAllowed('/index.php')).toBe(false);
    expect(r.isAllowed('/index.php?x=1')).toBe(true);
    expect(r.sitemaps).toEqual(['https://stone.test/sm.xml']);
    expect(parseRobots(null).isAllowed('/anything')).toBe(true);
  });

  it('finds nothing to fix on a sound page, and checks it against the business', () => {
    const home = extractPage(HOME, 'https://stone.test/', 200);
    const clean = websiteFindings(
      SITE,
      [home],
      { score: 95, lcpMs: 1200, cls: 0, tbtMs: 50 },
      CRM,
    );
    // Only what applies: half the images lack alt text (a warning), and one short page (a tip).
    expect(clean.map((x) => x.id)).toEqual(['images_no_alt', 'thin_pages']);
    expect(websiteScore(clean)).toBe(92);

    const crm: CrmFacts = {
      businessName: 'Stone Expert',
      phones: ['+91 99999 11111'],
      pinCode: '305801',
      products: [
        'Statuario Marble',
        'Black Galaxy Granite',
        'Dholpur Sandstone',
      ],
      questions: [
        {
          title: 'Statuario price',
          words: topicWords('Statuario price per square foot'),
        },
        {
          title: 'Delivery to Jaipur',
          words: topicWords('Do you deliver to Jaipur'),
        },
      ],
    };
    const f = websiteFindings(SITE, [home], null, crm);
    const byId = Object.fromEntries(f.map((x) => [x.id, x]));
    expect(byId.phone_mismatch?.params).toEqual({ phone: '9999911111' });
    expect(byId.name_missing).toBeUndefined();
    expect(byId.address_missing).toBeUndefined();
    expect(byId.products_missing).toMatchObject({
      level: 'tip',
      params: { n: 1, total: 3 },
      examples: ['Dholpur Sandstone'],
    });
    // The page names Statuario but says nothing about price per square foot or delivery.
    expect(byId.questions_unanswered?.examples).toEqual([
      'Statuario price',
      'Delivery to Jaipur',
    ]);
    const answered = extractPage(
      HOME.replace(
        'Kishangarh 305801.',
        'Kishangarh 305801. Statuario costs ₹450 per square foot. We deliver to Jaipur.',
      ),
      'https://stone.test/',
      200,
    );
    expect(
      websiteFindings(SITE, [answered], null, crm).find(
        (x) => x.id === 'questions_unanswered',
      ),
    ).toBeUndefined();
  });

  it('puts the serious problems first and scores them', () => {
    const bare = extractPage(
      '<html><body><p>hi</p></body></html>',
      'http://stone.test/',
      200,
    );
    const f = websiteFindings(
      { ...SITE, https: false, sitemap: false, robotsTxt: false },
      [bare],
      { score: 31, lcpMs: 9000, cls: 0.4, tbtMs: 2000 },
      CRM,
    );
    expect(f.slice(0, 5).map((x) => x.level)).toEqual([
      'critical',
      'critical',
      'critical',
      'critical',
      'critical',
    ]);
    expect(f.map((x) => x.id)).toEqual(
      expect.arrayContaining([
        'not_https',
        'not_mobile',
        'slow_mobile',
        'no_title_home',
        'no_contact_route',
        'no_sitemap',
        'no_whatsapp',
      ]),
    );
    expect(websiteScore(f)).toBe(0);
    expect(
      websiteFindings({ ...SITE, homeStatus: 503 }, [], null, CRM),
    ).toEqual([
      { id: 'home_unreachable', level: 'critical', params: { status: 503 } },
    ]);
  });

  it('reads PageSpeed results', () => {
    expect(
      speedFromPageSpeed({
        lighthouseResult: {
          categories: { performance: { score: 0.47 } },
          audits: {
            'largest-contentful-paint': { numericValue: 5321.4 },
            'cumulative-layout-shift': { numericValue: 0.1234 },
            'total-blocking-time': { numericValue: 812.2 },
          },
        },
      }),
    ).toEqual({ score: 47, lcpMs: 5321, cls: 0.123, tbtMs: 812 });
    expect(speedFromPageSpeed({ error: 'quota' })).toBeNull();
  });
});
