import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import { ConflictException } from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { SitesService } from './sites.service.js';
import { SiteGeneratorService } from './site-generator.service.js';
import { SiteArtService } from './site-art.service.js';

// Explicit, fully migrated test DB + a Redis (db 15 is flushed!) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl =
  process.env.SITES_TEST_REDIS_URL || 'redis://127.0.0.1:6379/15';
const describeDb = url ? describe : describe.skip;

describeDb('Sites (database + redis)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, {
    lazyConnect: false,
    maxRetriesPerRequest: 1,
  });
  const redis = {
    getClient: () => redisClient,
    get: (k: string) => redisClient.get(k),
    set: (k: string, v: string, ttl?: number) =>
      ttl ? redisClient.set(k, v, 'EX', ttl) : redisClient.set(k, v),
    setIfNotExists: async (k: string, v: string, ttl: number) =>
      (await redisClient.set(k, v, 'EX', ttl, 'NX')) === 'OK',
  };
  const storage = { getPublicUrl: (key: string) => `https://cdn.test/${key}` };
  const config = { get: () => 'test-secret-for-previews-1234567890' };
  const leadsService = { create: jest.fn() };
  const sites = new SitesService(
    { db } as any,
    redis as any,
    storage as any,
    config as any,
    leadsService as any,
  );
  const ai = { generateStructured: jest.fn() };
  const content = {
    assertBudget: jest.fn(),
    buildContext: jest.fn(),
  };
  const generator = new SiteGeneratorService(
    { db } as any,
    ai as any,
    content as any,
  );

  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const productId = randomUUID();
  const owner = { userId: null, role: 'owner' };
  const manager = { userId: null, role: 'manager' };
  let subdomain = '';

  beforeAll(async () => {
    await redisClient.flushdb();
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgId}, ${'sites-' + orgId}, '{"businessProfile":{"address":"12 MI Road, Jaipur"}}'::jsonb),
      (${otherOrgId}, ${'sites-' + otherOrgId}, '{}'::jsonb)`;
    await client`INSERT INTO business_profiles (organization_id, company_name, industry, description)
      VALUES (${orgId}, ${'Stone Studio ' + orgId.slice(0, 6)}, 'natural stone', 'Marble and granite showroom in Kishangarh. Family run since 1998.')`;
    await client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type, unit, images)
      VALUES (${productId}, ${orgId}, 'product', 'Statuario Marble', ${'statuario-' + orgId}, 450, 'unit', 'sqft', '["products/org/statuario.jpg"]'::jsonb)`;
    await client`INSERT INTO testimonials (organization_id, title, content) VALUES (${orgId}, 'Mehta family', 'Perfect finish')`;
    await client`INSERT INTO marketing_materials (organization_id, name, media_type, url) VALUES (${orgId}, 'Showroom', 'image', 'https://cdn.test/showroom.jpg')`;
    await client`INSERT INTO whatsapp_instances (organization_id, name, phone_number, provider_instance_id)
      VALUES (${orgId}, 'Main', '+91 98000 00000', ${'pi-' + orgId})`.catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client.end();
    await redisClient.flushdb();
    redisClient.disconnect();
  });

  beforeEach(() => jest.clearAllMocks());

  it('generates a full draft site with templated copy when AI is unavailable', async () => {
    content.assertBudget.mockRejectedValue(new Error('budget is 0'));
    const result = await generator.generate(orgId, { theme: 'modern' });
    expect(result.usedAi).toBe(false);
    expect(ai.generateStructured).not.toHaveBeenCalled();
    subdomain = result.subdomain;
    expect(subdomain).toMatch(/^stone-studio-/);

    const mine = (await sites.getMine(orgId))!;
    expect(mine.site).toMatchObject({ theme: 'modern', status: 'draft' });
    expect(mine.site.contact.address).toBe('12 MI Road, Jaipur');
    expect(mine.pages.map((p) => p.slug)).toEqual([
      '',
      'products',
      'about',
      'contact',
    ]);
    const home = mine.pages[0];
    expect(home.blocks.map((b) => b.type)).toEqual([
      'hero',
      'features',
      'products',
      'applications',
      'testimonials',
      'gallery',
      'story',
      'faq',
      'cta',
    ]);
    expect(home.blocks[0].heading).toMatch(/^Stone Studio/);
    // Stone pack (G3.3): where stone is used, how ordering works, and a table from the products.
    const uses = home.blocks.find((b) => b.type === 'applications')!;
    expect((uses.items as { title: string }[]).map((i) => i.title)).toContain(
      'Kitchen tops',
    );
    const specs = mine.pages[1].blocks.find((b) => b.type === 'specs')!;
    expect(specs).toMatchObject({
      columns: ['Stone', 'Finish', 'Thickness', 'Sizes'],
      rows: [['Statuario Marble', '', '', '']],
    });
    await expect(generator.generate(orgId)).rejects.toThrow(
      'already has a website',
    );
  });

  it('uses AI copy when allowed, keeping template fields the AI got wrong', async () => {
    const aiOrg = randomUUID();
    await client`INSERT INTO organizations (id, slug) VALUES (${aiOrg}, 'acme-tiles')`;
    content.assertBudget.mockResolvedValue(undefined);
    content.buildContext.mockResolvedValue({
      facts: [
        { id: 'B1', kind: 'business', label: 'Acme Tiles', text: 'Tiles' },
      ],
      bannedPhrases: [],
      strategy: {
        maxHashtags: 5,
        maxEmoji: 3,
        language: 'English',
        voiceNotes: '',
      },
      businessName: 'Acme Tiles',
    });
    ai.generateStructured
      .mockResolvedValueOnce({
        heroHeading: 'Look no further for tiles',
        heroSubheading: 'Tiles for Jaipur homes.',
        features: [],
        about: 'We sell tiles.',
        faq: [],
        ctaHeading: 'Visit us',
        ctaText: 'Come by.',
        seoTitle: 'Acme Tiles',
        seoDescription: 'Tiles.',
      })
      .mockResolvedValueOnce({
        heroHeading: 'Look no further, again',
        heroSubheading: 'Tiles for Jaipur homes.',
        features: [],
        about: 'We sell tiles.',
        faq: [],
        ctaHeading: 'Visit us',
        ctaText: 'Come by.',
        seoTitle: 'Acme Tiles',
        seoDescription: 'Tiles.',
      });
    try {
      const r = await generator.generate(aiOrg, {});
      expect(r.usedAi).toBe(true);
      expect(r.subdomain).toBe('acme-tiles');
      expect(ai.generateStructured).toHaveBeenCalledTimes(2); // one retry for the stock phrase
      const mine = (await sites.getMine(aiOrg))!;
      const hero = mine.pages[0].blocks[0];
      expect(hero.heading).toBe('Acme Tiles'); // stock phrase → template
      expect(hero.subheading).toBe('Tiles for Jaipur homes.'); // clean AI field kept
      expect(hero.primaryCta).toEqual({ label: 'Contact us', action: 'form' }); // no WhatsApp number
      // No products: no products page or block.
      expect(mine.pages.map((p) => p.slug)).toEqual(['', 'about', 'contact']);
      // No style picked: the one that suits a tiles business (G3.2).
      expect(mine.site.theme).toBe('industrial');
    } finally {
      await client`DELETE FROM organizations WHERE id = ${aiOrg}`;
    }
  });

  it('validates subdomains, including other orgs’ names', async () => {
    expect(await sites.isSubdomainAvailable('www')).toEqual({
      available: false,
      reason: 'That name is reserved.',
    });
    expect(
      (await sites.isSubdomainAvailable(subdomain, otherOrgId)).available,
    ).toBe(false);
    expect((await sites.isSubdomainAvailable(subdomain, orgId)).available).toBe(
      true,
    );
    await expect(
      sites.updateSite(orgId, { subdomain: 'Bad Name' }),
    ).rejects.toThrow();
    await expect(
      sites.updateSite(orgId, { brand: { primaryColor: 'red' } }),
    ).rejects.toThrow('colour');
  });

  it('only owner/admin publish, and a way to reach the business is required', async () => {
    await expect(sites.publish(orgId, manager)).rejects.toThrow(
      'owner or an admin',
    );
    await sites.updateSite(orgId, { contact: { whatsapp: '' } });
    const site = (await sites.getMine(orgId))!.site;
    if (!site.contact.whatsapp && !site.contact.phone && !site.contact.email) {
      await expect(sites.publish(orgId, owner)).rejects.toThrow(
        'WhatsApp number, phone or email',
      );
    }
    await sites.updateSite(orgId, {
      contact: { whatsapp: '+91 98000 11111', hours: 'Mon–Sat 10–7' },
      brand: { primaryColor: '#1f6feb' },
    });
    const published = (await sites.publish(orgId, owner))!;
    expect(published.site).toMatchObject({ status: 'published', version: 1 });
    expect(published.hasUnpublishedChanges).toBe(false);
  });

  it('resolves the photos picked for applications, portfolio and story items (G3.3)', async () => {
    const [mine] =
      await client`INSERT INTO marketing_materials (organization_id, name, media_type, url, is_active)
        VALUES (${orgId}, 'Lobby', 'image', 'https://cdn.test/lobby.jpg', false) RETURNING id`;
    const [theirs] =
      await client`INSERT INTO marketing_materials (organization_id, name, media_type, url)
        VALUES (${otherOrgId}, 'Not ours', 'image', 'https://cdn.test/theirs.jpg') RETURNING id`;
    const resolved = await sites.resolveBlocks(orgId, [
      {
        id: 'p1aaaaaa',
        type: 'portfolio',
        items: [
          { title: 'Hotel lobby', materialIds: [mine.id, theirs.id] },
          { title: 'No photo yet', materialIds: [] },
        ],
      },
      {
        id: 'a1aaaaaa',
        type: 'applications',
        items: [{ title: 'Flooring', materialId: theirs.id }],
      },
    ]);
    // A picked photo shows even if it's kept out of the sales AI's library (inactive);
    // another business's photo never does.
    expect(resolved[0].items).toMatchObject([
      { title: 'Hotel lobby', images: ['https://cdn.test/lobby.jpg'] },
      { title: 'No photo yet', images: [] },
    ]);
    expect(resolved[1].items).toMatchObject([
      { title: 'Flooring', imageUrl: null },
    ]);
  });

  it('serves published pages from one cached payload with resolved CRM data', async () => {
    const page = await sites.publicPage(subdomain.toUpperCase(), '/');
    expect(page.site).toMatchObject({
      subdomain,
      theme: 'modern',
      brand: { primaryColor: '#1f6feb' },
    });
    expect(page.site.contact.whatsapp).toBe('919800011111');
    expect(page).not.toHaveProperty('_ids');
    expect(page.nav.map((n) => n.path)).toEqual([
      '/',
      '/products',
      '/about',
      '/contact',
    ]);
    const products = page.page.blocks.find((b) => b.type === 'products')!;
    expect(products.items).toEqual([
      expect.objectContaining({
        name: 'Statuario Marble',
        price: 'INR 450 / sqft',
        imageUrl: 'https://cdn.test/products/org/statuario.jpg',
      }),
    ]);
    expect(page.page.blocks.find((b) => b.type === 'hero')!.imageUrl).toBe(
      'https://cdn.test/showroom.jpg',
    );
    expect(await redisClient.exists(`site:pub:v1:${subdomain}`)).toBe(1);
    await expect(sites.publicPage(subdomain, '/nope')).rejects.toThrow(
      'Page not found',
    );
    await expect(sites.publicPage('no-such-site', '/')).rejects.toThrow(
      'Site not found',
    );
    expect(await redisClient.get('site:pub:v1:no-such-site')).toBe('null');
  });

  it('renders a draft for the visual editor without saving it (G3.4)', async () => {
    const mine = (await sites.getMine(orgId))!;
    const home = mine.pages[0];
    const before = home.blocks;
    const out = await sites.editorPage(orgId, home.id, [
      { id: 'vis00001', type: 'text', heading: 'Edited live', body: 'Hi' },
      {
        id: 'vis00002',
        type: 'products',
        heading: 'Ours',
        source: 'featured',
        limit: 2,
      },
      { type: 'script', body: '<script>' },
    ]);
    expect(out.preview).toBe(true);
    expect(out.page.blocks.map((b) => b.type)).toEqual(['text', 'products']);
    expect(out.page.blocks[1].items).toEqual([
      expect.objectContaining({ name: 'Statuario Marble' }),
    ]);
    // Nothing saved.
    expect((await sites.getMine(orgId))!.pages[0].blocks).toEqual(before);
    // Without sections it shows the saved draft; another business's page is not found.
    const saved = await sites.editorPage(orgId, home.id);
    expect(saved.page.title).toBe(home.title);
    expect(saved.page.blocks[0].type).toBe(before[0].type);
    await expect(sites.editorPage(otherOrgId, home.id)).rejects.toThrow();
  });

  it('keeps drafts private until publish; preview shows them with a signed token', async () => {
    const mine = (await sites.getMine(orgId))!;
    const about = mine.pages.find((p) => p.slug === 'about')!;
    await sites.updatePage(orgId, about.id, {
      blocks: [{ type: 'text', heading: 'Our story', body: 'Draft text' }],
    });
    expect((await sites.getMine(orgId))!.hasUnpublishedChanges).toBe(true);
    expect(
      (await sites.publicPage(subdomain, '/about')).page.blocks[0].heading,
    ).not.toBe('Our story');

    const { token } = await sites.previewToken(orgId);
    const preview = await sites.previewPage(subdomain, '/about', token);
    expect(preview.page.blocks[0]).toMatchObject({
      heading: 'Our story',
      body: 'Draft text',
    });
    await expect(
      sites.previewPage(subdomain, '/about', `${token}x`),
    ).rejects.toThrow('expired');
    const [siteId] = token.split('.');
    await expect(
      sites.previewPage(subdomain, '/about', `${siteId}.${Date.now() - 1}.sig`),
    ).rejects.toThrow();

    await sites.publish(orgId, owner);
    expect(
      (await sites.publicPage(subdomain, '/about')).page.blocks[0].heading,
    ).toBe('Our story');
  });

  it('hides pages, protects the home page, and blocks duplicate addresses', async () => {
    const mine = (await sites.getMine(orgId))!;
    const home = mine.pages.find((p) => p.slug === '')!;
    await expect(sites.deletePage(orgId, home.id)).rejects.toThrow(
      "can't be deleted",
    );
    await expect(sites.createPage(orgId, { title: 'About' })).rejects.toThrow(
      ConflictException,
    );
    await sites.createPage(orgId, { title: 'Price List' });
    const priceList = (await sites.getMine(orgId))!.pages.find(
      (p) => p.slug === 'price-list',
    )!;
    await sites.updatePage(orgId, priceList.id, { hidden: true });
    await sites.publish(orgId, owner);
    await expect(sites.publicPage(subdomain, '/price-list')).rejects.toThrow(
      'Page not found',
    );
    expect(
      (await sites.publicSitemap(subdomain)).map((s) => s.path),
    ).not.toContain('/price-list');
  });

  it('counts visits in Redis and flushes them to daily stats without double counting', async () => {
    for (let i = 0; i < 3; i += 1)
      await sites.recordEvent(subdomain, '/', 'view', '1.1.1.1');
    await sites.recordEvent(subdomain, '/about', 'whatsapp_click', '1.1.1.1');
    await sites.recordEvent(subdomain, '/not-a-page', 'view', '1.1.1.1');
    // Other test files count visits on the same Redis at the same time: check this site's own
    // numbers, not how many rows a flush wrote.
    expect(await sites.flushStats()).toBeGreaterThanOrEqual(2);
    await sites.flushStats();
    expect((await sites.stats(orgId, 7)).totals).toEqual({
      view: 3,
      whatsapp_click: 1,
    });
    await sites.recordEvent(subdomain, '/', 'view', '2.2.2.2');
    await sites.flushStats();
    const stats = await sites.stats(orgId, 7);
    expect(stats.totals).toEqual({ view: 4, whatsapp_click: 1 });
    expect(stats.topPages).toEqual([{ path: '/', views: 4 }]);
  });

  it('counts visits AI answers sent, per engine, with the contacts made on them (G12.3)', async () => {
    // A visit from ChatGPT (referrer) and one from Perplexity (utm_source) that then clicked WhatsApp.
    await sites.recordEvent(subdomain, '/', 'view', '4.4.4.4', {
      ref: 'https://chatgpt.com/',
    });
    await sites.recordEvent(subdomain, '/about', 'view', '4.4.4.5', {
      utm: 'perplexity',
    });
    await sites.recordEvent(subdomain, '/about', 'whatsapp_click', '4.4.4.5', {
      utm: 'perplexity',
    });
    // Google search is not an AI answer.
    await sites.recordEvent(subdomain, '/', 'view', '4.4.4.6', {
      ref: 'https://www.google.com/',
    });
    await sites.flushStats();
    const stats = await sites.stats(orgId, 7);
    expect(stats.totals).toMatchObject({
      view: 7,
      whatsapp_click: 2,
      'ai:chatgpt': 1,
      'ai:perplexity': 1,
      'ai_lead:perplexity': 1,
    });
    expect(stats.ai).toEqual({
      visits: 2,
      contacts: 1,
      engines: [
        { engine: 'chatgpt', visits: 1, contacts: 0 },
        { engine: 'perplexity', visits: 1, contacts: 1 },
      ],
      pages: expect.arrayContaining([
        { path: '/', visits: 1 },
        { path: '/about', visits: 1 },
      ]),
    });
  });

  it("serves llms.txt from the site's pages and facts, and the owner's AI training choice (G12.1)", async () => {
    const ai = await sites.publicAi(subdomain);
    expect(ai.aiTraining).toBe('allow');
    expect(ai.llms).toMatch(/^# Stone Studio /);
    expect(ai.llms).toContain('> ');
    expect(ai.llms).toContain('## Pages');
    expect(ai.llms).toMatch(/- \[[^\]]+\]\(https?:\/\/[^)]+\/\)/);
    // Hidden pages are not listed.
    expect(ai.llms).not.toContain('/price-list');
    await sites.updateSite(orgId, { seo: { aiTraining: 'block' } });
    expect((await sites.publicAi(subdomain)).aiTraining).toBe('block');
    expect((await sites.aiSearch(orgId)).aiTraining).toBe('block');
    // A site save without the field keeps the choice.
    await sites.updateSite(orgId, { seo: { title: 'Stone Studio' } });
    expect((await sites.publicAi(subdomain)).aiTraining).toBe('block');
    await sites.updateSite(orgId, { seo: { aiTraining: 'allow' } });
  });

  it('turns contact forms into website leads, with honeypot, validation and rate limits', async () => {
    leadsService.create.mockResolvedValue({ id: 'lead' });
    await expect(
      sites.submitLead(
        subdomain,
        { name: 'Bot', phone: '9800000000', website: 'http://spam' },
        '3.3.3.3',
      ),
    ).resolves.toEqual({ ok: true });
    expect(leadsService.create).not.toHaveBeenCalled();
    await expect(
      sites.submitLead(subdomain, { name: 'Asha', phone: '12' }, '3.3.3.3'),
    ).rejects.toThrow('valid phone');

    await sites.submitLead(
      subdomain,
      {
        name: ' Asha ',
        phone: '+91 98290-12345',
        message: 'Need 500 sqft',
        path: '/products',
      },
      '3.3.3.3',
    );
    expect(leadsService.create).toHaveBeenCalledWith(
      orgId,
      null,
      expect.objectContaining({
        name: 'Asha',
        phone: '919829012345',
        source: 'website',
        customerData: expect.objectContaining({
          websiteMessage: 'Need 500 sqft',
          websitePage: '/products',
        }),
      }),
    );
    // Phone already owned by an agent's lead: still a success for the visitor.
    leadsService.create.mockRejectedValueOnce(new ConflictException('owned'));
    await expect(
      sites.submitLead(
        subdomain,
        { name: 'Asha', phone: '919829012345' },
        '3.3.3.3',
      ),
    ).resolves.toEqual({ ok: true });
    for (let i = 0; i < 3; i += 1)
      await sites
        .submitLead(subdomain, { name: 'A', phone: '9800000001' }, '3.3.3.3')
        .catch(() => undefined);
    await expect(
      sites.submitLead(
        subdomain,
        { name: 'A', phone: '9800000001' },
        '3.3.3.3',
      ),
    ).rejects.toThrow('Too many');
    // A different visitor isn't affected.
    await expect(
      sites.submitLead(
        subdomain,
        { name: 'B', phone: '9800000002' },
        '4.4.4.4',
      ),
    ).resolves.toEqual({ ok: true });
  });

  it('proposes and applies an art direction, re-checking what comes back (G3.5)', async () => {
    // No real downloads in tests: photos just go unread.
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('offline'));
    const art = new SiteArtService(
      { db } as any,
      sites,
      ai as any,
      content as any,
    );
    try {
      const mine = (await sites.getMine(orgId))!;
      const home = mine.pages[0];
      const ids = home.blocks.map((b) => b.id);
      const heroId = home.blocks.find((b) => b.type === 'hero')!.id;
      ai.generateStructured.mockResolvedValueOnce({
        theme: 'luxe',
        reason: 'Marble looks best on dark, quiet pages.',
        pages: [
          {
            pageId: home.id,
            order: [...ids].reverse(),
            variants: [{ sectionId: heroId, layout: 'cover' }],
            heroPhotoId: randomUUID(),
          },
        ],
      });
      const proposal = await art.propose(orgId);
      expect(proposal).toMatchObject({ source: 'ai', theme: 'luxe' });
      const plan = proposal.pages.find((p) => p.pageId === home.id)!;
      expect(plan.order[0]).toBe(heroId); // banner stays first
      expect(plan.order.slice().sort()).toEqual(ids.slice().sort());
      expect(plan.variants[heroId]).toBe('cover');

      const updated = await art.apply(orgId, {
        ...proposal,
        focus: {
          'https://cdn.test/showroom.jpg': '30% 40%',
          'https://elsewhere.test/x.jpg': '1% 1%',
          'https://cdn.test/other.jpg': 'url(javascript:1)',
        },
      });
      expect(updated!.site.theme).toBe('luxe');
      const after = updated!.pages.find((p) => p.id === home.id)!;
      expect(after.blocks.map((b) => b.id)).toEqual(plan.order);
      expect(after.blocks[0]).toMatchObject({ type: 'hero', variant: 'cover' });
      // Only this business's photos, only real positions.
      expect(updated!.site.brand.photoFocus).toEqual({
        'https://cdn.test/showroom.jpg': '30% 40%',
      });

      // No AI (or it fails): the rules still give a usable proposal.
      ai.generateStructured.mockRejectedValueOnce(new Error('no key'));
      expect(await art.propose(orgId)).toMatchObject({
        source: 'rules',
        theme: 'luxe',
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('refreshes published data nightly without publishing drafts, and unpublishes', async () => {
    await client`UPDATE products SET base_price = 520 WHERE id = ${productId}`;
    const mine = (await sites.getMine(orgId))!;
    const about = mine.pages.find((p) => p.slug === 'about')!;
    await sites.updatePage(orgId, about.id, {
      blocks: [{ type: 'text', heading: 'Unpublished edit', body: 'x' }],
    });
    expect(await sites.refreshPublishedSnapshots(1)).toBeGreaterThanOrEqual(1);
    const home = await sites.publicPage(subdomain, '/');
    expect(home.page.blocks.find((b) => b.type === 'products')!.items).toEqual([
      expect.objectContaining({ price: 'INR 520 / sqft' }),
    ]);
    expect(
      (await sites.publicPage(subdomain, '/about')).page.blocks[0].heading,
    ).toBe('Our story');

    await expect(sites.unpublish(orgId, manager)).rejects.toThrow();
    await sites.unpublish(orgId, owner);
    await expect(sites.publicPage(subdomain, '/')).rejects.toThrow(
      'Site not found',
    );
  });
});
