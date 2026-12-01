import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import postgres from 'postgres';
import sharp from 'sharp';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { SiteImportService } from './site-import.service.js';
import { WebsiteCheckService } from './website-check.service.js';

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

/** The business's current website (a typical small WordPress site), served locally. */
async function startOldSite(meta: () => string) {
  const photo = await sharp({
    create: {
      width: 480,
      height: 320,
      channels: 3,
      background: { r: 0, g: 0, b: 0 },
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
    },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
  const page = (title: string, body: string, description = '') =>
    `<!doctype html><html><head><title>${title}</title>${description ? `<meta name="description" content="${description}">` : ''}${meta()}</head><body><header><nav><a href="/">Home</a><a href="/about-us/">About us</a><a href="/contact/">Contact</a><a href="/privacy-policy/">Privacy</a></nav></header><main>${body}</main><footer><a href="tel:+919829012345">Call</a> <a href="mailto:hello@marble.test">Email</a></footer></body></html>`;
  const routes = (): Record<string, string> => ({
    '/': page(
      'Marble House | Kishangarh',
      '<h1>Marble House</h1><p>Italian marble and Indian granite, cut to size in our Kishangarh yard.</p><img src="/img/yard.jpg" alt="Our yard"><h2>Our work</h2><img src="/img/villa-1.jpg"><img src="/img/villa-2.jpg"><img src="/img/villa-3.jpg"><img src="/img/icon.png"><img src="/img/swatch.png">',
      'Italian marble and Indian granite, cut to size in Kishangarh.',
    ),
    '/about-us/': page(
      'About us',
      '<h1>About us</h1><p>A family stone business since 1998, with over 400 slabs ready to cut.</p>',
    ),
    '/contact/': page(
      'Contact',
      '<h1>Contact</h1><p>Visit the yard any day except Sunday, 10 to 7.</p>',
    ),
    '/privacy-policy/': page(
      'Privacy',
      '<h1>Privacy</h1><p>We keep your details safe and never sell them to anyone.</p>',
    ),
  });
  const server = http.createServer((req, res) => {
    const path = (req.url || '/').split('?')[0];
    if (path.startsWith('/img/') && path.endsWith('.jpg')) {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      return void res.end(photo);
    }
    if (path === '/img/icon.png' || path === '/img/swatch.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      return void res.end(Buffer.alloc(300));
    }
    const all = routes();
    const html = all[path] ?? all[`${path}/`];
    if (!html) return void res.writeHead(404).end('Not found');
    if (all[`${path}/`] && !all[path])
      return void res.writeHead(301, { location: `${path}/` }).end();
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(html);
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => server.close(),
  };
}

describeDb(
  'importing the business website into its Leadhood site (database)',
  () => {
    const client = postgres(url || '', { max: 2 });
    const db = drizzle(client, { schema });
    const orgId = randomUUID();
    const ownerId = randomUUID();
    const config = {
      get: (k: string) => (k === 'JWT_SECRET' ? 'test-secret' : undefined),
    };
    const materials = { create: jest.fn(async () => ({ id: randomUUID() })) };
    const links = {
      businessWhatsapp: jest.fn().mockResolvedValue('919876543210'),
    };
    // The site generator is tested on its own; here it makes a small site like it would.
    const generator = {
      generate: jest.fn(async (org: string) => {
        const [site] = await db
          .insert(schema.sites)
          .values({
            organizationId: org,
            subdomain: `imp-${org.slice(0, 8)}`,
            contact: { whatsapp: '919876543210' },
          })
          .returning();
        await db.insert(schema.sitePages).values([
          {
            siteId: site.id,
            organizationId: org,
            slug: '',
            title: 'Home',
            kind: 'home',
            blocks: [{ id: 'gen-hero', type: 'hero', heading: 'Generated' }],
            sortOrder: 0,
          },
          {
            siteId: site.id,
            organizationId: org,
            slug: 'contact',
            title: 'Contact',
            kind: 'contact',
            blocks: [
              { id: 'gen-contact', type: 'contact', heading: 'Get in touch' },
            ],
            sortOrder: 1,
          },
        ]);
        return { subdomain: site.subdomain, usedAi: false };
      }),
    };
    const imports = new SiteImportService(
      { db } as any,
      config as any,
      new WebsiteCheckService({ db } as any),
      generator as any,
      materials as any,
      links as any,
    );
    let showTag = false;
    let old: Awaited<ReturnType<typeof startOldSite>>;

    beforeAll(async () => {
      process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
      old = await startOldSite(() =>
        showTag
          ? `<meta name="ventaiq-verification" content="${imports.verificationToken(orgId)}">`
          : '',
      );
      await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner')`;
      await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'import-' + orgId})`;
    });

    afterAll(async () => {
      delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
      old.close();
      await client`DELETE FROM organizations WHERE id = ${orgId}`;
      await client`DELETE FROM users WHERE id = ${ownerId}`;
      await client.end();
    });

    it('imports only with consent, and only a website the owner has shown is theirs', async () => {
      expect(await imports.ownership(orgId, old.base)).toMatchObject({
        verified: false,
        proof: null,
      });
      await expect(
        imports.start(orgId, ownerId, old.base, false),
      ).rejects.toThrow(/Confirm that this is your website/);
      await expect(
        imports.start(orgId, ownerId, old.base, true),
      ).rejects.toThrow(/show that this website is yours/);
      // Another business's tag doesn't count; this business's does.
      expect(imports.verificationToken(randomUUID())).not.toBe(
        imports.verificationToken(orgId),
      );
      showTag = true;
      expect(await imports.ownership(orgId, old.base)).toMatchObject({
        verified: true,
        proof: 'meta_tag',
      });
    });

    it("maps the pages, copies the photos and fills the Leadhood site's working copy only", async () => {
      const [row] =
        await client`INSERT INTO site_imports (organization_id, url, proof, consent_by, consent_at) VALUES (${orgId}, ${old.base + '/'}, 'meta_tag', ${ownerId}, now()) RETURNING id`;
      await imports.run(row.id, orgId, ownerId, new URL(`${old.base}/`));
      const done = await imports.latest(orgId);
      expect(done).toMatchObject({ status: 'done', error: null });
      const report = done!.report!;
      // No Leadhood site yet: one was made first.
      expect(report.createdSite).toBe(true);
      expect(
        report.pages.map((p) => [
          new URL(p.oldUrl).pathname,
          p.newPath,
          p.action,
        ]),
      ).toEqual([
        ['/', '/', 'updated'],
        ['/about-us/', '/about-us', 'added'],
        ['/contact/', '/contact', 'updated'],
      ]);
      expect(
        report.skippedPages.map((p) => [new URL(p.url).pathname, p.reason]),
      ).toEqual([['/privacy-policy', 'not_needed']]);
      // Four photos copied (inactive, tagged); the icon left out unread, the tiny swatch skipped.
      expect(report.photos).toEqual({ copied: 4, skipped: 1 });
      expect(materials.create).toHaveBeenCalledWith(
        orgId,
        ownerId,
        expect.objectContaining({
          isActive: false,
          tags: ['website-import'],
          mimeType: 'image/jpeg',
          name: 'Our yard',
        }),
      );
      expect(report.contactFilled).toEqual(['phone', 'email']);

      const pages =
        await client`SELECT slug, title, blocks, seo, published_blocks FROM site_pages WHERE organization_id = ${orgId} ORDER BY sort_order`;
      const home = pages.find((p) => p.slug === '')!;
      expect(home.blocks.map((b: { type: string }) => b.type)).toEqual([
        'hero',
        'gallery',
      ]);
      expect(home.blocks[0]).toMatchObject({
        heading: 'Marble House',
        subheading:
          'Italian marble and Indian granite, cut to size in our Kishangarh yard.',
      });
      expect(home.seo).toEqual({
        title: 'Marble House | Kishangarh',
        description:
          'Italian marble and Indian granite, cut to size in Kishangarh.',
      });
      expect(pages.find((p) => p.slug === 'about-us')).toMatchObject({
        title: 'About us',
      });
      expect(
        pages
          .find((p) => p.slug === 'contact')!
          .blocks.map((b: { type: string }) => b.type),
      ).toEqual(['text', 'contact']);
      // Nothing is published by the import.
      expect(pages.every((p) => p.published_blocks === null)).toBe(true);
      const [site] =
        await client`SELECT contact, seo FROM sites WHERE organization_id = ${orgId}`;
      expect(site.contact).toEqual({
        whatsapp: '919876543210',
        phone: '+919829012345',
        email: 'hello@marble.test',
      });
    });

    it('undo puts the site back as it was, keeping anything already published', async () => {
      const last = (await imports.latest(orgId))!;
      // The owner had published since: the import's site and pages stay live, the working copy goes back.
      await client`UPDATE sites SET published_at = now(), status = 'published' WHERE organization_id = ${orgId}`;
      await client`UPDATE site_pages SET published_at = now() WHERE organization_id = ${orgId} AND slug = 'about-us'`;
      await imports.undo(orgId, last.id);
      const pages =
        await client`SELECT slug, blocks FROM site_pages WHERE organization_id = ${orgId} ORDER BY sort_order`;
      expect(pages.map((p) => p.slug)).toEqual(['', 'contact', 'about-us']);
      expect(pages[0].blocks).toEqual([
        { id: 'gen-hero', type: 'hero', heading: 'Generated' },
      ]);
      expect((await imports.latest(orgId))!.status).toBe('undone');
      await expect(imports.undo(orgId, last.id)).rejects.toThrow(
        /Only a finished import/,
      );
      await expect(imports.undo(randomUUID(), last.id)).rejects.toThrow(
        /not found/,
      );
    });

    it('undo removes a Leadhood site the import made, if it was never published', async () => {
      await client`DELETE FROM sites WHERE organization_id = ${orgId}`;
      const [row] =
        await client`INSERT INTO site_imports (organization_id, url, proof, consent_by, consent_at) VALUES (${orgId}, ${old.base + '/'}, 'meta_tag', ${ownerId}, now()) RETURNING id`;
      await imports.run(row.id, orgId, ownerId, new URL(`${old.base}/`));
      expect((await imports.latest(orgId))!.report!.createdSite).toBe(true);
      await imports.undo(orgId, row.id);
      expect(
        await client`SELECT id FROM sites WHERE organization_id = ${orgId}`,
      ).toHaveLength(0);
    });
  },
);
