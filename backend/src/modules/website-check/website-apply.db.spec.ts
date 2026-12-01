import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../core/database/schema/index.js';
import { encryptToken } from '../social/accounts/social-crypto.util.js';
import { WebsiteApplyService } from './website-apply.service.js';
import type { FixPack } from './website-fix.util.js';

const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

const readBody = (req: http.IncomingMessage) =>
  new Promise<string>((resolve) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => resolve(body));
  });

const listen = (server: http.Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );

/** A WordPress site with Rank Math, as far as the REST API and its pages show it. */
function fakeWordPress() {
  const state = {
    base: '',
    pages: {
      1: { slug: 'home', title: 'Home', seoTitle: '', seoDescription: '' },
      2: {
        slug: 'about',
        title: 'About',
        seoTitle: '',
        seoDescription: 'Old about text',
      },
    } as Record<
      number,
      { slug: string; title: string; seoTitle: string; seoDescription: string }
    >,
    media: [
      { id: 7, file: 'statuario-slab.jpg', alt: '' },
      { id: 8, file: 'showroom.jpg', alt: 'Our showroom' },
    ],
    writes: [] as string[],
    drafts: [] as Record<string, any>[],
    uploads: [] as { id: number; file: string; type: string; bytes: string }[],
    mediaMeta: {} as Record<number, Record<string, any>>,
    uploadsForbidden: false,
    // G10.6: tags/categories, the posts sent (status there), their Rank Math fields.
    terms: {
      tags: [{ id: 5, name: 'Granite' }],
      categories: [] as { id: number; name: string }[],
    } as Record<string, { id: number; name: string }[]>,
    posts: {} as Record<number, { status: string }>,
    postSeo: {} as Record<number, Record<string, any>>,
    updates: [] as Record<string, any>[],
  };
  const auth = `Basic ${Buffer.from('owner:abcd efgh ijkl').toString('base64')}`;
  const link = (id: number) =>
    id === 1 ? `${state.base}/` : `${state.base}/${state.pages[id].slug}/`;
  const html = (id: number) => {
    const p = state.pages[id];
    return `<html><head><title>${p.seoTitle || `${p.title} – Stone Expert`}</title>${p.seoDescription ? `<meta name="description" content="${p.seoDescription}">` : ''}<link rel="https://api.w.org/" href="${state.base}/wp-json/"></head><body><h1>${p.title}</h1></body></html>`;
  };
  const handler = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    const u = new URL(req.url ?? '/', state.base);
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (!u.pathname.startsWith('/wp-json')) {
      const id = Number(
        Object.entries(state.pages).find(
          ([pid]) => link(Number(pid)) === `${state.base}${u.pathname}`,
        )?.[0],
      );
      if (!id) return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/html' });
      return void res.end(html(id));
    }
    const path = u.pathname.replace(/^\/wp-json/, '');
    if (path === '/' || path === '') {
      return json(200, {
        home: state.base,
        url: state.base,
        namespaces: ['wp/v2', 'rankmath/v1'],
      });
    }
    if (req.headers.authorization !== auth)
      return json(401, { code: 'invalid', message: 'Wrong password' });
    // A photo upload (G10.1): the body is the file itself.
    if (path === '/wp/v2/media' && req.method === 'POST') {
      if (state.uploadsForbidden)
        return json(403, {
          code: 'rest_cannot_create',
          message: 'Not allowed',
        });
      const file = /filename="([^"]+)"/.exec(
        String(req.headers['content-disposition']),
      )![1];
      const bytes = await readBody(req);
      const id = 100 + state.uploads.length;
      state.uploads.push({
        id,
        file,
        type: String(req.headers['content-type']),
        bytes,
      });
      state.media.push({ id, file, alt: '' });
      return json(201, {
        id,
        source_url: `${state.base}/wp-content/uploads/${file}`,
      });
    }
    const body =
      req.method === 'POST'
        ? (JSON.parse((await readBody(req)) || '{}') as Record<string, any>)
        : {};
    if (path === '/wp/v2/users/me') {
      return json(200, {
        name: 'Owner',
        capabilities: {
          edit_pages: true,
          edit_posts: true,
          upload_files: true,
        },
      });
    }
    if (path === '/wp/v2/settings') return json(200, { page_on_front: 1 });
    const one = path.match(/^\/wp\/v2\/pages\/(\d+)$/);
    if (one)
      return json(200, {
        id: Number(one[1]),
        title: { rendered: state.pages[Number(one[1])].title },
      });
    if (path === '/wp/v2/pages') {
      const hit = Object.entries(state.pages).filter(
        ([, p]) => p.slug === u.searchParams.get('slug'),
      );
      return json(
        200,
        hit.map(([id, p]) => ({
          id: Number(id),
          link: link(Number(id)),
          title: { rendered: p.title },
        })),
      );
    }
    if (path === '/wp/v2/posts' && req.method === 'POST') {
      state.drafts.push(body);
      state.posts[99] = { status: body.status };
      return json(201, {
        id: 99,
        status: body.status,
        link: `${state.base}/?p=99`,
      });
    }
    const post = path.match(/^\/wp\/v2\/posts\/(\d+)$/);
    if (post) {
      const id = Number(post[1]);
      if (!state.posts[id])
        return json(404, { code: 'rest_post_invalid_id', message: 'No post' });
      if (req.method === 'POST') {
        state.updates.push(body);
        // G11.4: publish / schedule / back to draft.
        if (typeof body.status === 'string')
          state.posts[id].status = body.status;
      }
      return json(200, {
        id,
        status: state.posts[id].status,
        link: `${state.base}/?p=${id}`,
      });
    }
    const terms = path.match(/^\/wp\/v2\/(tags|categories)$/);
    if (terms) {
      const list = state.terms[terms[1]];
      if (req.method === 'POST') {
        const made = { id: 200 + list.length, name: body.name };
        list.push(made);
        return json(201, made);
      }
      const q = (u.searchParams.get('search') ?? '').toLowerCase();
      return json(
        200,
        list.filter((t) => t.name.toLowerCase().includes(q)),
      );
    }
    if (path === '/wp/v2/posts') return json(200, []);
    if (path === '/rankmath/v1/updateMeta' && state.posts[body.objectID]) {
      state.postSeo[body.objectID] = body.meta;
      return json(200, { slug: 'post' });
    }
    if (path === '/rankmath/v1/updateMeta') {
      const page = state.pages[body.objectID];
      if (!page || body.objectType !== 'post')
        return json(400, { message: 'Bad object' });
      if ('rank_math_title' in body.meta)
        page.seoTitle = body.meta.rank_math_title;
      if ('rank_math_description' in body.meta)
        page.seoDescription = body.meta.rank_math_description;
      state.writes.push(
        `rankmath:${body.objectID}:${JSON.stringify(body.meta)}`,
      );
      return json(200, { slug: page.slug });
    }
    if (path === '/wp/v2/media') {
      const q = (u.searchParams.get('search') ?? '').toLowerCase();
      return json(
        200,
        state.media
          .filter((m) => m.file.includes(q))
          .map((m) => ({
            id: m.id,
            source_url: `${state.base}/wp-content/uploads/${m.file}`,
            alt_text: m.alt,
          })),
      );
    }
    const media = path.match(/^\/wp\/v2\/media\/(\d+)$/);
    if (media) {
      const m = state.media.find((x) => x.id === Number(media[1]))!;
      if (req.method === 'POST') {
        m.alt = body.alt_text;
        state.writes.push(`alt:${m.id}:${m.alt}`);
        if (body.caption !== undefined) state.mediaMeta[m.id] = body;
      }
      return json(200, { id: m.id, alt_text: m.alt });
    }
    return json(404, { code: 'rest_no_route', message: 'No route' });
  };
  const server = http.createServer((req, res) => void handler(req, res));
  return { server, state };
}

/** A Shopify shop's Admin GraphQL API, enough for SEO fields and photo descriptions. */
function fakeShopify(
  scopes = ['write_products', 'write_content', 'write_files'],
) {
  const state = {
    product: {
      id: 'gid://shopify/Product/1',
      handle: 'statuario-marble',
      title: 'Statuario Marble',
      seo: { title: '', description: 'Kept description' },
    },
    page: {
      id: 'gid://shopify/Page/5',
      handle: 'faq',
      title: 'FAQ',
      metafields: {} as Record<string, string>,
    },
    calls: [] as string[],
    hasBlog: true,
    articles: [] as Record<string, any>[],
    // G10.6
    articleUpdates: [] as Record<string, any>[],
    articleGone: false,
    articlePublished: false,
    articleMeta: {} as Record<string, string>,
  };
  const handler = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    const reply = (status: number, data: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.headers['x-shopify-access-token'] !== 'shpat_test')
      return reply(401, { errors: 'Invalid API key or access token' });
    const { query, variables } = JSON.parse(await readBody(req)) as {
      query: string;
      variables: Record<string, any>;
    };
    const ok = (data: unknown) => reply(200, { data });
    if (query.includes('currentAppInstallation')) {
      return ok({
        shop: {
          name: 'Stone Expert',
          myshopifyDomain: 'stone-expert.myshopify.com',
          primaryDomain: { url: 'https://stone.test', host: 'stone.test' },
        },
        currentAppInstallation: {
          accessScopes: scopes.map((handle) => ({ handle })),
        },
      });
    }
    if (query.includes('blogs(')) {
      return ok({
        blogs: {
          nodes: state.hasBlog ? [{ id: 'gid://shopify/Blog/3' }] : [],
        },
      });
    }
    if (query.includes('articleUpdate')) {
      state.articleUpdates.push(variables.article);
      return ok({
        articleUpdate: {
          article: { id: variables.id, isPublished: state.articlePublished },
          userErrors: [],
        },
      });
    }
    if (query.includes('article(id')) {
      return ok({
        article: state.articleGone
          ? null
          : {
              isPublished: state.articlePublished,
              handle: 'x',
              blog: { handle: 'news' },
            },
      });
    }
    if (
      query.includes('metafieldsSet') &&
      String(variables.m[0].ownerId).includes('/Article/')
    ) {
      for (const m of variables.m) state.articleMeta[m.key] = m.value;
      return ok({ metafieldsSet: { userErrors: [] } });
    }
    if (query.includes('articleCreate')) {
      state.articles.push(variables.article);
      return ok({
        articleCreate: {
          article: { id: 'gid://shopify/Article/77' },
          userErrors: [],
        },
      });
    }
    if (query.includes('productByIdentifier')) {
      return ok({
        productByIdentifier:
          variables.h === state.product.handle
            ? { id: state.product.id, title: state.product.title }
            : null,
      });
    }
    if (query.includes('pages(')) {
      return ok({
        pages: {
          nodes:
            variables.q === `handle:${state.page.handle}` ? [state.page] : [],
        },
      });
    }
    if (query.includes('productUpdate')) {
      state.calls.push(`productUpdate:${JSON.stringify(variables.p.seo)}`);
      state.product.seo = variables.p.seo;
      return ok({ productUpdate: { userErrors: [] } });
    }
    if (query.includes('metafieldsSet')) {
      for (const m of variables.m) state.page.metafields[m.key] = m.value;
      state.calls.push(`metafieldsSet:${variables.m[0].key}`);
      return ok({ metafieldsSet: { userErrors: [] } });
    }
    if (query.includes('metafieldsDelete')) {
      for (const m of variables.m) delete state.page.metafields[m.key];
      state.calls.push(`metafieldsDelete:${variables.m[0].key}`);
      return ok({ metafieldsDelete: { userErrors: [] } });
    }
    if (query.includes('node(id')) {
      if (variables.id === state.page.id) {
        const mf = (k: string) =>
          state.page.metafields[k] ? { value: state.page.metafields[k] } : null;
        return ok({ node: { t: mf('title_tag'), d: mf('description_tag') } });
      }
      return ok({ node: { seo: state.product.seo } });
    }
    return reply(200, {
      errors: [{ message: `Unexpected query: ${query.slice(0, 60)}` }],
    });
  };
  const server = http.createServer((req, res) => void handler(req, res));
  return { server, state };
}

describeDb('applying fixes on the business website (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const ownerId = randomUUID();
  const apply = new WebsiteApplyService({ db } as any);
  const wp = fakeWordPress();
  const shop = fakeShopify();
  let shopBase = '';

  const pack = (base: string): FixPack => ({
    createdAt: new Date().toISOString(),
    source: 'ai',
    pages: [
      {
        url: `${base}/`,
        current: { title: 'Home – Stone Expert', description: '' },
        title: 'Marble and granite in Kishangarh | Stone Expert',
        description: 'Home',
        reasons: [],
        source: 'ai',
      },
      {
        url: `${base}/about/`,
        current: {
          title: 'About – Stone Expert',
          description: 'Old about text',
        },
        title: 'About – Stone Expert',
        description:
          'A family stone business in Kishangarh since 1998, with a yard of 400 slabs.',
        reasons: [],
        source: 'ai',
      },
      {
        url: `${base}/contact/`,
        current: { title: '', description: '' },
        title: 'Contact | Stone Expert',
        description:
          'Visit the yard or message us on WhatsApp for prices and stock.',
        reasons: [],
        source: 'ai',
      },
    ],
    faqs: [],
    altTexts: [
      {
        page: `${base}/`,
        image: `${base}/wp-content/uploads/statuario-slab-800x600.jpg`,
        suggestion: 'Statuario slab',
      },
      {
        page: `${base}/`,
        image: `${base}/wp-content/uploads/showroom.jpg`,
        suggestion: 'Showroom',
      },
      {
        page: `${base}/`,
        image: `${base}/wp-content/uploads/unknown-photo.jpg`,
        suggestion: 'Unknown photo',
      },
    ],
    products: [],
    schema: { localBusiness: null, faq: null },
    whatsapp: null,
  });

  const addCheck = async (
    org: string,
    base: string,
    fixPack: FixPack | null,
  ) => {
    const [row] =
      await client`INSERT INTO website_checks (organization_id, url, status, score, report, fix_pack)
      VALUES (${org}, ${base}, 'done', 60, ${JSON.stringify({ finalUrl: `${base}/`, pages: [] })}::jsonb, ${fixPack ? JSON.stringify(fixPack) : null}::jsonb) RETURNING id`;
    return row.id as string;
  };

  beforeAll(async () => {
    process.env.WEBSITE_CHECK_ALLOW_PRIVATE = 'true';
    wp.state.base = await listen(wp.server);
    shopBase = await listen(shop.server);
    process.env.SHOPIFY_ADMIN_BASE_URL = shopBase;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner')`;
    for (const id of [orgId, otherOrgId]) {
      await client`INSERT INTO organizations (id, slug) VALUES (${id}, ${'apply-' + id})`;
    }
  });

  afterAll(async () => {
    delete process.env.WEBSITE_CHECK_ALLOW_PRIVATE;
    delete process.env.SHOPIFY_ADMIN_BASE_URL;
    wp.server.close();
    shop.server.close();
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client`DELETE FROM users WHERE id = ${ownerId}`;
    await client.end();
  });

  it('connects WordPress only with a working login, and keeps the password encrypted', async () => {
    await expect(
      apply.connect(orgId, ownerId, {
        platform: 'wordpress',
        siteUrl: wp.state.base,
        username: 'owner',
        password: 'wrong',
      }),
    ).rejects.toThrow(/did not accept/);
    const conn = await apply.connect(orgId, ownerId, {
      platform: 'wordpress',
      siteUrl: wp.state.base,
      username: 'owner',
      password: 'abcd efgh ijkl',
    });
    expect(conn).toMatchObject({
      platform: 'wordpress',
      seoPlugin: 'rankmath',
      status: 'connected',
      account: 'owner',
    });
    expect(conn).not.toHaveProperty('secretEnc');
    const [row] =
      await client`SELECT secret_enc FROM website_connections WHERE organization_id = ${orgId}`;
    expect(row.secret_enc).not.toContain('abcd');
  });

  it('prepares, applies and undoes changes, and lists what must be pasted by hand', async () => {
    const checkId = await addCheck(orgId, wp.state.base, pack(wp.state.base));
    const prepared = await apply.prepare(orgId, checkId);
    const by = (field: string, path: string) =>
      prepared.find((c) => c.field === field && c.url.endsWith(path));

    // The home page is WordPress's front page; its title changes.
    expect(by('title', '/')).toMatchObject({
      status: 'proposed',
      before: 'Home – Stone Expert',
    });
    // The About title is unchanged, so only its description is proposed.
    expect(by('title', '/about/')).toBeUndefined();
    expect(by('description', '/about/')).toMatchObject({
      status: 'proposed',
      before: 'Old about text',
    });
    // A page WordPress doesn't have, and a photo it doesn't have: paste by hand.
    expect(by('title', '/contact/')).toMatchObject({
      status: 'skipped',
      error: 'not_found',
    });
    expect(by('alt', 'unknown-photo.jpg')).toMatchObject({
      status: 'skipped',
      error: 'image_not_found',
    });
    // An empty photo description is filled; one the owner wrote is left alone.
    expect(by('alt', 'statuario-slab-800x600.jpg')).toMatchObject({
      status: 'proposed',
      before: null,
      target: { id: '7' },
    });
    expect(by('alt', 'showroom.jpg')).toBeUndefined();
    expect(wp.state.writes).toEqual([]); // nothing changes before approval

    const ids = prepared
      .filter((c) => c.status === 'proposed')
      .map((c) => c.id);
    const applied = await apply.apply(orgId, ownerId, ids);
    expect(
      applied.every((c) => c.status === 'applied' && c.appliedBy === ownerId),
    ).toBe(true);
    expect(wp.state.pages[1].seoTitle).toBe(
      'Marble and granite in Kishangarh | Stone Expert',
    );
    expect(wp.state.pages[2].seoDescription).toMatch(
      /^A family stone business/,
    );
    expect(wp.state.media[0].alt).toBe('Statuario slab');

    // Undo puts the old text back.
    const about = applied.find(
      (c) => c.field === 'description' && c.url.endsWith('/about/'),
    )!;
    await expect(apply.undo(orgId, ownerId, about.id)).resolves.toMatchObject({
      status: 'undone',
      undoneBy: ownerId,
    });
    expect(wp.state.pages[2].seoDescription).toBe('Old about text');

    // Changed on the site since: undo leaves it alone.
    wp.state.media[0].alt = 'Written by the owner';
    const alt = applied.find((c) => c.field === 'alt')!;
    await expect(apply.undo(orgId, ownerId, alt.id)).rejects.toThrow(
      /changed on the website since/,
    );
    expect(wp.state.media[0].alt).toBe('Written by the owner');

    // Another business can't apply or undo these.
    expect(await apply.apply(otherOrgId, ownerId, ids)).toEqual([]);
    await expect(apply.undo(otherOrgId, ownerId, about.id)).rejects.toThrow(
      /not found/,
    );
  });

  it('makes one page title from the Google numbers at once (G7.4), undoable', async () => {
    const page = `${wp.state.base}/about/`;
    const done = await apply.applyForPage(orgId, ownerId, page, {
      title: 'Marble and granite yard in Kishangarh | Stone Expert',
      description: wp.state.pages[2].seoDescription,
    });
    // Only the title differs, so only the title changes.
    expect(done.map((c) => [c.field, c.status, c.checkId])).toEqual([
      ['title', 'applied', null],
    ]);
    expect(wp.state.pages[2].seoTitle).toBe(
      'Marble and granite yard in Kishangarh | Stone Expert',
    );
    await apply.undo(orgId, ownerId, done[0].id);
    expect(wp.state.pages[2].seoTitle).toBe('About – Stone Expert');
    await expect(
      apply.applyForPage(orgId, ownerId, 'https://someone-else.test/x', {
        title: 'X title for a page',
        description: '',
      }),
    ).rejects.toThrow(/not on the connected website/);
    await expect(
      apply.applyForPage(otherOrgId, ownerId, page, {
        title: 'X title for a page',
        description: '',
      }),
    ).rejects.toThrow(/Connect your WordPress or Shopify website first/);
  });

  it('refuses a check of a different website, and a check without fixes', async () => {
    const other = await addCheck(
      orgId,
      'https://someone-else.test',
      pack('https://someone-else.test'),
    );
    await expect(apply.prepare(orgId, other)).rejects.toThrow(
      /connected website is/,
    );
    const noPack = await addCheck(orgId, wp.state.base, null);
    await expect(apply.prepare(orgId, noPack)).rejects.toThrow(
      /Write the fixes first/,
    );
  });

  it('saves a blog article as a WordPress draft, never published (G9.7)', async () => {
    const out = await apply.sendDraftArticle(orgId, {
      media: [],
      title: 'Granite or marble?',
      html: '<p>Granite for busy kitchens.</p>',
      excerpt: 'Which to pick.',
      author: 'Stone Expert',
      tags: ['Granite'],
      imageUrl: 'https://cdn.test/k.jpg',
      imageAlt: 'Kitchen',
    });
    expect(out).toMatchObject({
      platform: 'wordpress',
      id: '99',
      editUrl: `${wp.state.base}/wp-admin/post.php?post=99&action=edit`,
    });
    expect(wp.state.drafts).toEqual([
      {
        status: 'draft',
        title: 'Granite or marble?',
        content: '<p>Granite for busy kitchens.</p>',
        excerpt: 'Which to pick.',
        tags: [5],
      },
    ]);
    await expect(
      apply.sendDraftArticle(randomUUID(), {
        media: [],
        title: 'Granite or marble?',
        html: '<p>Granite for busy kitchens.</p>',
        excerpt: 'Which to pick.',
        author: 'Stone Expert',
        tags: ['Granite'],
        imageUrl: 'https://cdn.test/k.jpg',
        imageAlt: 'Kitchen',
      }),
    ).rejects.toThrow(/Connect your website first/);
  });

  it('uploads the photos to the WordPress media library, with the cover as featured image (G10.1)', async () => {
    const photo = (featured: boolean, src: string | null, file: string) => ({
      key: `${featured ? 'cover' : 'photo'}:${file}`,
      src,
      bytes: Buffer.from(`bytes-of-${file}`),
      mimeType: 'image/jpeg',
      fileName: file,
      alt: `Alt of ${file}`,
      title: `Title of ${file}`,
      caption: featured ? '' : 'Polished Statuario in a kitchen',
      description: 'From our yard',
      featured,
    });
    const out = await apply.sendDraftArticle(orgId, {
      media: [
        photo(true, null, 'cover.jpg'),
        photo(false, 'https://cdn.test/kitchen.jpg', 'kitchen.jpg'),
      ],
      title: 'With photos',
      html: '<figure><img src="https://cdn.test/kitchen.jpg" alt="x" /><figcaption>Polished Statuario in a kitchen</figcaption></figure>',
      excerpt: null,
      author: null,
      tags: [],
      imageUrl: null,
      imageAlt: null,
    });
    expect(out).toMatchObject({
      photosUploaded: 2,
      featuredImage: true,
      warnings: [],
    });
    const [cover, kitchen] = wp.state.uploads.slice(-2);
    expect(cover).toMatchObject({
      file: 'cover.jpg',
      type: 'image/jpeg',
      bytes: 'bytes-of-cover.jpg',
    });
    expect(wp.state.mediaMeta[kitchen.id]).toEqual({
      alt_text: 'Alt of kitchen.jpg',
      title: 'Title of kitchen.jpg',
      caption: 'Polished Statuario in a kitchen',
      description: 'From our yard',
    });
    const draft = wp.state.drafts.at(-1)!;
    expect(draft.featured_media).toBe(cover.id);
    expect(draft.content).toContain(
      `src="${wp.state.base}/wp-content/uploads/kitchen.jpg"`,
    );
    expect(draft.content).not.toContain('cdn.test');

    // A user who may not upload: the text still goes, photos stay linked, and it says why.
    wp.state.uploadsForbidden = true;
    const plain = await apply.sendDraftArticle(orgId, {
      media: [photo(true, null, 'cover.jpg')],
      title: 'No uploads',
      html: '<p>Text</p>',
      excerpt: null,
      author: null,
      tags: [],
      imageUrl: null,
      imageAlt: null,
    });
    wp.state.uploadsForbidden = false;
    expect(plain).toMatchObject({ photosUploaded: 0, featuredImage: false });
    expect(plain.warnings[0]).toMatch(/may not upload photos/);
    expect(wp.state.drafts.at(-1)!.featured_media).toBeUndefined();
  });

  it('sends the SEO fields to Rank Math, the slug, category and tags; sending again updates the same post (G10.6)', async () => {
    const article = {
      media: [],
      title: 'Granite or marble?',
      html: '<p>Granite for busy kitchens.</p>',
      excerpt: 'Which to pick.',
      author: 'Stone Expert',
      tags: ['granite', 'Kitchen tops'],
      imageUrl: null,
      imageAlt: null,
      slug: 'granite-or-marble',
      category: 'Kitchen guides',
      siteName: 'Stone Expert',
      seo: {
        title: '%title% %sep% %site%',
        description: 'Granite or marble for a kitchen top: what lasts.',
        focusKeyphrase: 'granite kitchen top',
        canonical: 'https://stone.test/blog/granite-or-marble',
        noindex: false,
      },
    };
    const first = await apply.sendDraftArticle(orgId, article);
    expect(first).toMatchObject({ updated: false, published: false });
    expect(first.seoSent).toEqual([
      'title',
      'description',
      'keyphrase',
      'canonical',
    ]);
    const draft = wp.state.drafts.at(-1)!;
    expect(draft).toMatchObject({
      status: 'draft',
      slug: 'granite-or-marble',
      tags: [5, 201],
      categories: [200],
    });
    expect(wp.state.terms.categories).toEqual([
      { id: 200, name: 'Kitchen guides' },
    ]);
    expect(wp.state.postSeo[99]).toEqual({
      rank_math_title: 'Granite or marble? %sep% %sitename%',
      rank_math_description: 'Granite or marble for a kitchen top: what lasts.',
      rank_math_focus_keyword: 'granite kitchen top',
      rank_math_canonical_url: 'https://stone.test/blog/granite-or-marble',
    });

    // Published there since; sending again updates it (and keeps it published).
    wp.state.posts[99].status = 'publish';
    const drafts = wp.state.drafts.length;
    const again = await apply.sendDraftArticle(orgId, {
      ...article,
      title: 'Granite or marble? (2026)',
      existingId: first.id,
    });
    expect(again).toMatchObject({ id: '99', updated: true, published: true });
    expect(wp.state.drafts).toHaveLength(drafts);
    expect(wp.state.updates.at(-1)).toMatchObject({
      title: 'Granite or marble? (2026)',
    });
    expect(wp.state.updates.at(-1)!.status).toBeUndefined();
    expect(await apply.articleStatus(orgId, '99')).toEqual({
      published: true,
      link: `${wp.state.base}/?p=99`,
    });
    // Deleted there: a new draft next time.
    delete wp.state.posts[99];
    expect(await apply.articleStatus(orgId, '99')).toBeNull();
    const fresh = await apply.sendDraftArticle(orgId, {
      ...article,
      existingId: '99',
    });
    expect(fresh).toMatchObject({ updated: false });
    expect(wp.state.drafts).toHaveLength(drafts + 1);
  });

  it('marks the connection failed when the password stops working', async () => {
    const checkId = await addCheck(orgId, wp.state.base, pack(wp.state.base));
    await client`UPDATE website_connections SET secret_enc = ${encryptToken('revoked')} WHERE organization_id = ${orgId}`;
    await expect(apply.prepare(orgId, checkId)).rejects.toThrow(
      /did not answer/,
    );
    expect(await apply.connection(orgId)).toMatchObject({ status: 'failed' });
  });

  it('Shopify: needs the right permissions, writes product and page SEO, and undo clears an empty field', async () => {
    await expect(
      apply.connect(otherOrgId, ownerId, {
        platform: 'shopify',
        shop: 'stone-expert',
        token: 'bad',
      }),
    ).rejects.toThrow(/did not accept/);
    const conn = await apply.connect(otherOrgId, ownerId, {
      platform: 'shopify',
      shop: 'stone-expert',
      token: 'shpat_test',
    });
    expect(conn).toMatchObject({
      platform: 'shopify',
      siteUrl: 'https://stone.test',
      account: 'Stone Expert',
    });

    const base = 'https://stone.test';
    const shopPack: FixPack = {
      ...pack(base),
      pages: [
        {
          url: `${base}/`,
          current: { title: 'Stone Expert', description: '' },
          title: 'Stone Expert | Marble',
          description: 'Marble and granite slabs.',
          reasons: [],
          source: 'ai',
        },
        {
          url: `${base}/products/statuario-marble`,
          current: { title: 'Statuario', description: 'Kept description' },
          title: 'Statuario Marble slabs | Stone Expert',
          description: 'Kept description',
          reasons: [],
          source: 'ai',
        },
        {
          url: `${base}/en-in/pages/faq`,
          current: { title: 'FAQ', description: '' },
          title: 'Questions about marble | Stone Expert',
          description:
            'Delivery, sizes and care of marble and granite, answered.',
          reasons: [],
          source: 'ai',
        },
      ],
      altTexts: [],
    };
    const checkId = await addCheck(otherOrgId, base, shopPack);
    const prepared = await apply.prepare(otherOrgId, checkId);
    expect(
      prepared.filter((c) => c.url === `${base}/`).map((c) => c.error),
    ).toEqual(['shopify_home', 'shopify_home']);
    const proposed = prepared.filter((c) => c.status === 'proposed');
    expect(proposed.map((c) => `${c.target.type}:${c.field}`).sort()).toEqual([
      'page:description',
      'page:title',
      'product:title',
    ]);

    await apply.apply(
      otherOrgId,
      ownerId,
      proposed.map((c) => c.id),
    );
    // Both SEO fields go together, so the product's description is kept.
    expect(shop.state.product.seo).toEqual({
      title: 'Statuario Marble slabs | Stone Expert',
      description: 'Kept description',
    });
    expect(shop.state.page.metafields).toEqual({
      title_tag: 'Questions about marble | Stone Expert',
      description_tag:
        'Delivery, sizes and care of marble and granite, answered.',
    });

    const pageTitle = proposed.find(
      (c) => c.target.type === 'page' && c.field === 'title',
    )!;
    await apply.undo(otherOrgId, ownerId, pageTitle.id);
    expect(shop.state.page.metafields.title_tag).toBeUndefined();
    expect(shop.state.calls).toContain('metafieldsDelete:title_tag');
  });

  it('Shopify: saves a blog article unpublished in the first blog (G9.7)', async () => {
    const out = await apply.sendDraftArticle(otherOrgId, {
      media: [],
      title: 'Granite or marble?',
      html: '<p>Granite for busy kitchens.</p>',
      excerpt: 'Which to pick.',
      author: 'Stone Expert',
      tags: ['Granite'],
      imageUrl: 'https://cdn.test/k.jpg',
      imageAlt: 'Kitchen',
    });
    expect(out).toMatchObject({
      platform: 'shopify',
      id: 'gid://shopify/Article/77',
      editUrl:
        'https://admin.shopify.com/store/stone-expert/content/articles/77',
    });
    expect(shop.state.articles[0]).toMatchObject({
      blogId: 'gid://shopify/Blog/3',
      isPublished: false,
      body: '<p>Granite for busy kitchens.</p>',
      summary: 'Which to pick.',
      tags: ['Granite'],
      author: { name: 'Stone Expert' },
      image: { url: 'https://cdn.test/k.jpg', altText: 'Kitchen' },
    });
    shop.state.hasBlog = false;
    await expect(
      apply.sendDraftArticle(otherOrgId, {
        media: [],
        title: 'Granite or marble?',
        html: '<p>Granite for busy kitchens.</p>',
        excerpt: 'Which to pick.',
        author: 'Stone Expert',
        tags: ['Granite'],
        imageUrl: 'https://cdn.test/k.jpg',
        imageAlt: 'Kitchen',
      }),
    ).rejects.toThrow(/no blog yet/);
    shop.state.hasBlog = true;
  });

  it('Shopify: SEO title and description as metafields, category as a tag; sending again updates (G10.6)', async () => {
    const article = {
      media: [],
      title: 'Granite or marble?',
      html: '<p>Granite for busy kitchens.</p>',
      excerpt: null,
      author: 'Stone Expert',
      tags: ['Granite'],
      imageUrl: null,
      imageAlt: null,
      slug: 'granite-or-marble',
      category: 'Kitchen guides',
      siteName: 'Stone Expert',
      seo: {
        title: '%title% %sep% %site%',
        description: 'What lasts in a kitchen.',
        focusKeyphrase: 'granite kitchen top',
      },
    };
    const out = await apply.sendDraftArticle(otherOrgId, article);
    expect(out).toMatchObject({
      updated: false,
      seoSent: ['title', 'description'],
    });
    expect(shop.state.articles.at(-1)).toMatchObject({
      handle: 'granite-or-marble',
      tags: ['Granite', 'Kitchen guides'],
    });
    expect(shop.state.articleMeta).toEqual({
      title_tag: 'Granite or marble? | Stone Expert',
      description_tag: 'What lasts in a kitchen.',
    });
    expect(out.warnings[0]).toMatch(/no place for a focus keyphrase/);
    shop.state.articlePublished = true;
    const again = await apply.sendDraftArticle(otherOrgId, {
      ...article,
      existingId: out.id,
    });
    expect(again).toMatchObject({ updated: true, published: true });
    expect(shop.state.articleUpdates.at(-1)).not.toHaveProperty('isPublished');
    shop.state.articleGone = true;
    expect(await apply.articleStatus(otherOrgId, out.id)).toBeNull();
    shop.state.articleGone = false;
    shop.state.articlePublished = false;
  });

  it('Shopify: refuses a token without the needed permissions', async () => {
    const limited = fakeShopify(['write_products']);
    process.env.SHOPIFY_ADMIN_BASE_URL = await listen(limited.server);
    try {
      await expect(
        apply.connect(otherOrgId, ownerId, {
          platform: 'shopify',
          shop: 'stone-expert',
          token: 'shpat_test',
        }),
      ).rejects.toThrow(/write_content, write_files/);
    } finally {
      limited.server.close();
      process.env.SHOPIFY_ADMIN_BASE_URL = shopBase;
    }
  });

  it('publishes, schedules and unpublishes on WordPress when asked (G11.4)', async () => {
    // An earlier test revoked the password: connect again.
    await apply.connect(orgId, ownerId, {
      platform: 'wordpress',
      siteUrl: wp.state.base,
      username: 'owner',
      password: 'abcd efgh ijkl',
    });
    const base = {
      media: [],
      title: 'Kota care',
      html: '<p>Kota is hard.</p>',
      excerpt: null,
      author: null,
      tags: [],
      imageUrl: null,
      imageAlt: null,
    };
    const live = await apply.sendDraftArticle(orgId, {
      ...base,
      publish: { mode: 'publish' },
    });
    expect(wp.state.drafts.at(-1)).toMatchObject({ status: 'publish' });
    expect(live).toMatchObject({ published: true, scheduled: false });
    const at = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const later = await apply.sendDraftArticle(orgId, {
      ...base,
      publish: { mode: 'publish', at },
    });
    expect(wp.state.drafts.at(-1)).toMatchObject({
      status: 'future',
      date_gmt: at.slice(0, 19),
    });
    expect(later).toMatchObject({ published: false, scheduled: true });
    // Sent again as a draft: it keeps its status there.
    await apply.sendDraftArticle(orgId, { ...base, existingId: live.id });
    expect(wp.state.updates.at(-1)!.status).toBeUndefined();
    expect(await apply.unpublishArticle(orgId, live.id)).toBe(true);
    expect(wp.state.posts[Number(live.id)].status).toBe('draft');
  });
});
