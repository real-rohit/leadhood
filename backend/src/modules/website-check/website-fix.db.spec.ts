import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { WebsiteFixService } from './website-fix.service.js';
import type { WebsiteReport } from './website-check.util.js';

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('website fix pack (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const ai = { generateStructured: jest.fn() };
  const content = {
    assertBudget: jest.fn().mockResolvedValue(undefined),
    buildContext: jest.fn().mockResolvedValue({
      businessName: 'Stone Expert',
      industry: 'Natural stone',
      description: 'Marble and granite showroom in Kishangarh.',
      bannedPhrases: [],
      facts: [
        {
          id: 'P1',
          kind: 'product',
          label: 'Statuario Marble',
          text: 'Italian white marble, ₹450 per sq ft',
        },
        {
          id: 'B1',
          kind: 'business',
          label: 'About',
          text: 'Showroom in Kishangarh, open 10–7',
        },
      ],
    }),
  };
  const links = new MarketingLinksService(
    { db } as any,
    { setIfNotExists: jest.fn().mockResolvedValue(true) } as any,
    {
      get: (k: string) =>
        k === 'API_PUBLIC_URL' ? 'https://api.test' : undefined,
    } as any,
  );
  const fixes = new WebsiteFixService(
    { db } as any,
    ai as any,
    content as any,
    links,
  );

  const report: WebsiteReport = {
    url: 'https://stone.test/',
    finalUrl: 'https://stone.test/',
    checkedAt: new Date().toISOString(),
    score: 60,
    pagesChecked: 3,
    stoppedEarly: false,
    speed: null,
    findings: [
      {
        id: 'missing_descriptions',
        level: 'warn',
        params: { n: 2 },
        examples: ['https://stone.test/', 'https://stone.test/granite'],
      },
      {
        id: 'questions_unanswered',
        level: 'warn',
        params: { n: 2 },
        examples: ['Statuario price', 'Delivery to Jaipur'],
      },
      {
        id: 'products_missing',
        level: 'tip',
        params: { n: 1, total: 2 },
        examples: ['Dholpur Sandstone'],
      },
    ],
    pages: [
      {
        url: 'https://stone.test/',
        status: 200,
        title: 'Home',
        words: 300,
        description: '',
        h1: 'Stone Expert',
        excerpt: 'Marble and granite in Kishangarh.',
        missingAlt: [
          'https://stone.test/img/statuario-slab.jpg',
          'https://stone.test/img/IMG_1234.jpg',
        ],
      },
      {
        url: 'https://stone.test/granite',
        status: 200,
        title: 'Granite',
        words: 200,
        description: '',
        h1: 'Granite',
        excerpt: 'Black Galaxy and Absolute Black granite for kitchen tops.',
        missingAlt: [],
      },
      {
        url: 'https://stone.test/about',
        status: 200,
        title: 'About us',
        words: 200,
        description: 'About Stone Expert, family run since 1998.',
        h1: 'About',
        excerpt: 'Family run since 1998.',
        missingAlt: [],
      },
    ],
    competitors: [],
  };
  let checkId = '';

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES (${orgId}, ${'fix-' + orgId}, '{"businessProfile":{"address":"Kishangarh, Rajasthan 305801"}}'::jsonb)`;
    await client`INSERT INTO whatsapp_instances (organization_id, name, phone_number, provider_instance_id) VALUES (${orgId}, 'Main', '9876543210', ${'pi-' + orgId})`;
    await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type, unit, description)
      VALUES (${orgId}, 'product', 'Dholpur Sandstone', ${'d-' + orgId}, 95, 'unit', 'sq ft', 'Beige sandstone for facades and landscaping, cut to size.')`;
    const [row] =
      await client`INSERT INTO website_checks (organization_id, url, status, score, report)
      VALUES (${orgId}, 'https://stone.test/', 'done', 60, ${JSON.stringify(report)}::jsonb) RETURNING id`;
    checkId = row.id;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });

  it('writes checked fixes from the page text and the business facts', async () => {
    ai.generateStructured
      .mockResolvedValueOnce({
        pages: [
          {
            url: 'https://stone.test/',
            title: 'Marble and granite in Kishangarh',
            description:
              'Italian marble and Indian granite at our Kishangarh showroom. See the slabs and ask for today’s price on WhatsApp.',
          },
          {
            url: 'https://stone.test/granite',
            title: 'Your one-stop shop for granite',
            description:
              'Black Galaxy and Absolute Black granite for kitchen tops, cut to size. Message us on WhatsApp for sizes and prices.',
          },
        ],
      })
      .mockResolvedValueOnce({
        answers: [
          {
            question: 'Statuario price',
            answer: 'Statuario is ₹450 per sq ft.',
            factIds: ['P1'],
          },
          {
            question: 'Delivery to Jaipur',
            answer: 'Yes, we deliver in 2 days.',
            factIds: ['Z9'],
            fillIn: 'which cities you deliver to',
          },
        ],
      });
    const pack = await fixes.generate(orgId, checkId);

    // Home (always) and the page missing a description; the fine About page is left alone.
    expect(pack.pages.map((p) => p.url)).toEqual([
      'https://stone.test/',
      'https://stone.test/granite',
    ]);
    expect(pack.pages[0]).toMatchObject({
      title: 'Marble and granite in Kishangarh | Stone Expert',
      source: 'ai',
      reasons: ['missing_descriptions'],
    });
    // The cliché title was replaced by the plain template; the good description kept.
    expect(pack.pages[1].title).toBe('Granite | Stone Expert');
    expect(pack.pages[1].source).toBe('template');
    expect(pack.pages[1].description).toMatch(
      /^Black Galaxy and Absolute Black granite/,
    );

    // An answer must cite a real fact; the made-up one is left for the owner.
    expect(pack.faqs).toEqual([
      {
        question: 'Statuario price',
        answer: 'Statuario is ₹450 per sq ft.',
        factIds: ['P1'],
        fillIn: null,
      },
      {
        question: 'Delivery to Jaipur',
        answer: null,
        factIds: [],
        fillIn: 'which cities you deliver to',
      },
    ]);
    expect(pack.schema.faq).toContain('Statuario is ₹450 per sq ft.');
    expect(pack.schema.faq).not.toContain('2 days');
    expect(pack.schema.localBusiness).toContain(
      '"telephone": "+91 98765 43210"',
    );
    expect(pack.schema.localBusiness).toContain('305801');

    expect(pack.altTexts).toEqual([
      {
        page: 'https://stone.test/',
        image: 'https://stone.test/img/statuario-slab.jpg',
        suggestion: 'Statuario slab — Stone Expert',
      },
      {
        page: 'https://stone.test/',
        image: 'https://stone.test/img/IMG_1234.jpg',
        suggestion: null,
      },
    ]);
    expect(pack.products[0]).toMatchObject({
      name: 'Dholpur Sandstone',
      description: 'Beige sandstone for facades and landscaping, cut to size.',
    });

    // A tracked WhatsApp button for their own site, the same link every time.
    expect(pack.whatsapp?.url).toMatch(
      /^https:\/\/api\.test\/api\/r\/[A-Z2-9]{5}$/,
    );
    const [saved] =
      await client`SELECT fix_pack FROM website_checks WHERE id = ${checkId}`;
    expect(saved.fix_pack.whatsapp.code).toBe(pack.whatsapp!.code);
  });

  it('still gives a usable pack without the AI, and the same tracked link', async () => {
    const first = (
      await client`SELECT fix_pack FROM website_checks WHERE id = ${checkId}`
    )[0].fix_pack;
    ai.generateStructured.mockRejectedValue(new Error('no key'));
    const pack = await fixes.generate(orgId, checkId);
    expect(pack.source).toBe('template');
    const descriptions = pack.pages.map((p) => p.description.toLowerCase());
    expect(new Set(descriptions).size).toBe(descriptions.length);
    // ...and none repeats the About page's, which the pack leaves alone.
    expect(descriptions).not.toContain(
      'about stone expert, family run since 1998.',
    );
    expect(pack.pages[0].title).toBe('Stone Expert | Natural stone');
    expect(pack.faqs.every((f) => f.answer === null)).toBe(true);
    expect(pack.whatsapp!.code).toBe(first.whatsapp.code);
  });

  it('refuses old reports and other businesses’ checks', async () => {
    const old = {
      ...report,
      pages: report.pages.map(({ url: u, status, title, words }) => ({
        url: u,
        status,
        title,
        words,
      })),
    };
    const [row] =
      await client`INSERT INTO website_checks (organization_id, url, status, report)
      VALUES (${orgId}, 'https://stone.test/', 'done', ${JSON.stringify(old)}::jsonb) RETURNING id`;
    await expect(fixes.generate(orgId, row.id)).rejects.toThrow(
      /Run the check again/,
    );
    await expect(fixes.generate(randomUUID(), checkId)).rejects.toThrow(
      'not found',
    );
  });
});
