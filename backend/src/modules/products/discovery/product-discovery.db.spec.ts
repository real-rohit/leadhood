/**
 * Product Discovery against a real Postgres with pgvector: catalog load, multi-vector photo search,
 * search → log → label → learned vector → replay (no self-match) → undo, field filters, pin rules,
 * versioned save + undo, catalog health and the self-retrieval measurement. Creates one throwaway
 * org and deletes it. Skipped unless SMOKE_DB_URL points at a LOCAL database with all migrations:
 *   SMOKE_DB_URL=postgres://postgres@localhost:5433/postgres npx jest product-discovery.db --forceExit
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { ProductDiscoveryService } from './product-discovery.service';
import { ProductDiscoveryLabelsService } from './product-discovery-labels.service';
import { ProductEmbeddingService } from '../product-embedding.service';
import { OrganizationsService } from '../../organizations/organizations.service';
import { productSearchWeeklyTrend } from './discovery-monitor';

const URL = process.env.SMOKE_DB_URL;
// Never a server: only localhost databases.
const LOCAL = !!URL && /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(URL);
const d = LOCAL ? describe : describe.skip;

const dim = 3072;
const vec = (seed: number, noise = 0) =>
  Array.from(
    { length: dim },
    (_, i) =>
      Math.sin(seed * 7.3 + i * 0.37) +
      (noise ? Math.cos(i * noise) * 0.05 : 0),
  );

d('product discovery on a real DB', () => {
  const client = postgres(URL || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const mem = new Map<string, string>();
  const redis = {
    get: async (k: string) => mem.get(k) ?? null,
    set: async (k: string, v: string) => (mem.set(k, v), 'OK'),
    setIfNotExists: async (k: string, v: string) =>
      mem.has(k) ? false : (mem.set(k, v), true),
  } as any;
  let calls = { embed: 0, compare: 0, locate: 0 };
  const aiCore = {
    multimodalEmbeddingModel: async () => 'gemini-embedding-2',
    generateMultimodalEmbedding: async (
      _o: string,
      input: { image?: string; text?: string },
    ) => {
      calls.embed++;
      return input.image?.includes('CROP')
        ? vec(2)
        : input.text
          ? vec(9)
          : vec(1, 0.5);
    },
    compareProductPhotos: async (
      _o: string,
      _img: string,
      cands: { id: string }[],
    ) => {
      calls.compare++;
      return {
        isProductPhoto: true,
        scores: new Map(cands.map((c, i) => [c.id, 10 - i])),
      };
    },
    locateProductInPhoto: async () => {
      calls.locate++;
      return { isProductPhoto: true, box: [100, 100, 600, 600] };
    },
    assertSpendCapNotExceeded: async () => undefined,
  } as any;
  const storage = {
    resolveProviderMediaPayload: async () => ({
      fromStorage: false,
      media: 'https://example.invalid/customer.jpg',
    }),
    getPublicUrl: (k: string) => `https://cdn.invalid/${k}`,
  } as any;
  const queue = { add: async () => undefined } as any;
  const embeddings = new ProductEmbeddingService(
    database,
    aiCore,
    storage,
    queue,
  );
  const discovery = new ProductDiscoveryService(
    database,
    redis,
    embeddings,
    aiCore,
  );
  const orgs = new OrganizationsService(database, {
    getMobileAppPolicy: async () => ({}),
  } as any);
  const labels = new ProductDiscoveryLabelsService(
    database,
    redis,
    storage,
    discovery,
    embeddings,
    orgs,
  );
  const owner = { userId: null, role: 'owner' };
  let org = '';
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const [o] = await db
      .insert(schema.organizations)
      .values({ name: 'Smoke', slug: `smoke-${Date.now()}` } as any)
      .returning();
    org = o.id;
    const [cat] = await db
      .insert(schema.productCategories)
      .values({
        organizationId: org,
        name: 'Italian marble',
        slug: `im-${Date.now()}`,
      } as any)
      .returning();
    const [cat2] = await db
      .insert(schema.productCategories)
      .values({
        organizationId: org,
        name: 'Granite',
        slug: `gr-${Date.now()}`,
      } as any)
      .returning();
    const rows = [
      [
        'Statuario (Italian Marble - Block 1)',
        cat.id,
        '650',
        {
          color: 'White',
          slab_thickness: '18 mm',
          finish: 'Polished',
          stock_status: 'in stock',
        },
      ],
      [
        'Statuario (Italian Marble - Block 2)',
        cat.id,
        '690',
        { color: 'White', slab_thickness: '20mm', finish: 'Honed' },
      ],
      ['Fandi Blue (Italian Marble - Block 3)', cat.id, '0', { color: 'Blue' }],
      [
        'Fendi Blue (Italian Marble - Block 4)',
        cat.id,
        '900',
        { color: 'Blue', stock_status: 'sold out' },
      ],
      [
        'Fendi Blue (Italian Marble - Block 5)',
        cat.id,
        '910',
        { color: 'Blue' },
      ],
      ['Black Galaxy (Granite - Block 6)', cat2.id, '120', { color: 'Black' }],
    ] as const;
    for (const [i, [name, categoryId, price, metadata]] of rows.entries()) {
      const [p] = await db
        .insert(schema.products)
        .values({
          organizationId: org,
          name,
          slug: `p${i}-${Date.now()}`,
          type: 'product',
          basePrice: price,
          pricingType: 'fixed',
          categoryId,
          metadata,
          images: [
            `https://cdn.invalid/p${i}.jpg`,
            `https://cdn.invalid/p${i}b.jpg`,
          ],
          isActive: true,
          unit: 'sqft',
        } as any)
        .returning();
      ids[`p${i}`] = p.id;
      await db.insert(schema.productEmbeddings).values([
        {
          organizationId: org,
          productId: p.id,
          kind: 'image',
          embedding: vec(10 + i),
          model: i === 5 ? null : 'gemini-embedding-2',
        },
        {
          organizationId: org,
          productId: p.id,
          kind: 'image:1',
          embedding: vec(10 + i, 0.3),
          model: 'gemini-embedding-2',
        },
        {
          organizationId: org,
          productId: p.id,
          kind: 'text',
          embedding: vec(30 + i),
          model: 'old-model',
        },
      ] as any);
    }
  }, 60000);

  afterAll(async () => {
    if (org) await client`DELETE FROM organizations WHERE id = ${org}`;
    await client.end();
  });

  it('loads the catalog with searchable fields and stock', async () => {
    const { rows } = await discovery.loadCatalog(org);
    const s = rows.find((r) =>
      r.name.startsWith('Statuario (Italian Marble - Block 1'),
    )!;
    expect(s.fields).toMatchObject({
      slab_thickness: '18 mm',
      finish: 'Polished',
    });
    expect(s.stockStatus).toBe('in stock');
    expect((await discovery.listFieldKeys(org)).map((f) => f.key)).toEqual(
      expect.arrayContaining(['slab_thickness', 'finish']),
    );
  });

  it('searches photo vectors with several query vectors and exclusions', async () => {
    const hits = await embeddings.searchByPhotoVectors(
      org,
      [vec(10), vec(11)],
      10,
      2,
      { excludeKinds: ['label:x'] },
    );
    expect(hits.length).toBeGreaterThan(1);
    expect([ids.p0, ids.p1]).toContain(hits[0].productId);
    expect(hits[0].distance).toBeLessThan(0.01);
    const self = await embeddings.searchByPhotoVectors(org, [vec(10)], 10, 2, {
      excludeProductKinds: { productId: ids.p0, kinds: ['image%'] },
    });
    expect(self.map((h) => h.productId)).not.toContain(ids.p0);
    const cov = await embeddings.vectorModelCoverage(org);
    expect(cov).toMatchObject({
      model: 'gemini-embedding-2',
      total: 18,
      current: 11,
      unknown: 1,
      other: 6,
    });
  });

  it('runs a full photo search, logs it, labels it, learns, replays and undoes', async () => {
    calls = { embed: 0, compare: 0, locate: 0 };
    const load = async (_o: string, list: string[]) =>
      (
        await db.query.products.findMany({
          where: (p, { inArray }) => inArray(p.id, list),
        })
      ).map((p: any) => ({ ...p }));
    const res = await discovery.search({
      organizationId: org,
      conversationId: '',
      query: '',
      category: '',
      color: '',
      preferredProductIds: [],
      memoryHints: [],
      customerImages: [{ storageKey: 'media/customer-1.jpg' }],
      source: 'ai_chat',
      loadByIds: load,
      filterLiveImages: async (items) => items,
    });
    expect(res.explain.outcome).toBe('photo_match');
    expect(res.explain.photo.aiChecked).toBe(true);
    expect(res.explain.photo.timings).toBeDefined();
    expect(calls.compare).toBe(1);
    await new Promise((r) => setTimeout(r, 300));
    const queue = await labels.queue(org, owner);
    expect(queue.items[0]).toMatchObject({
      kind: 'photo',
      canLearn: true,
      customerImage: 'https://cdn.invalid/media/customer-1.jpg',
    });
    const logId = queue.items[0].id;
    const shownFirst = queue.items[0].shown[0].id;

    // Same photo again: vector and AI verdict come from the cache.
    const before = calls.embed;
    await discovery.search({
      organizationId: org,
      conversationId: '',
      query: '',
      category: '',
      color: '',
      preferredProductIds: [],
      memoryHints: [],
      customerImages: [{ storageKey: 'media/customer-1.jpg' }],
      source: 'test',
      loadByIds: load,
      filterLiveImages: async (i) => i,
    });
    expect(calls.embed).toBe(before);
    expect(calls.compare).toBe(1);

    const wrong = ids.p5;
    const out = await labels.label(org, owner, {
      logId,
      verdict: 'wrong_product',
      correctProductId: wrong,
    });
    expect(out.learned).toBe(true);
    const [v] =
      await client`SELECT product_id FROM product_embeddings WHERE kind = ${`label:${out.label.id}`}`;
    expect(v.product_id).toBe(wrong);
    await expect(
      labels.label(org, owner, { logId, verdict: 'right' }),
    ).rejects.toThrow(/already checked/);

    const acc = await labels.accuracy(org, owner);
    expect(acc.accuracy.photo.labelled).toBe(1);
    expect(acc.accuracy.photo.top1).toBe(0);

    // Replay must not let the label's own vector find itself.
    const replay = await labels.replay(org, owner, {
      patch: { photoStrictness: 'loose' },
    });
    expect(replay.labelled).toBe(1);
    expect(replay.cases[0].after[0]).not.toBe(wrong);
    // No patch: "before" is what the customer got; the replay reuses the cached AI verdict.
    const same = await labels.replay(org, owner, {});
    expect(same.cases[0].after[0]).toBe(shownFirst);
    expect(same.aiCheckSkipped).toBe(0);

    const trend = await productSearchWeeklyTrend(db as any, org, 4);
    expect(trend[0]).toMatchObject({ searches: 1, labelled: 1, right: 0 });

    await labels.undo(org, owner, out.label.id);
    const gone =
      await client`SELECT count(*)::int AS n FROM product_embeddings WHERE kind = ${`label:${out.label.id}`}`;
    expect(gone[0].n).toBe(0);
    expect((await labels.queue(org, owner)).items.map((i) => i.id)).toContain(
      logId,
    );
  });

  it('runs a text search with fields, pin rule and versioned save with undo', async () => {
    const saved = await labels.saveSettings(org, owner, {
      searchableFields: ['slab_thickness', 'finish'],
      pinRules: [
        {
          term: 'statuario',
          productId: ids.p1,
          action: 'pin',
          expiresAt: null,
        },
      ],
    });
    expect(saved.saved).toBe(true);
    const load = async (_o: string, list: string[]) =>
      (
        await db.query.products.findMany({
          where: (p, { inArray }) => inArray(p.id, list),
        })
      ).map((p: any) => ({ ...p }));
    const res = await discovery.search({
      organizationId: org,
      conversationId: '',
      query: 'statuario 18mm polished',
      category: '',
      color: '',
      preferredProductIds: [],
      memoryHints: [],
      customerImages: [],
      source: 'ai_chat',
      loadByIds: load,
      filterLiveImages: async (i) => i,
    });
    expect(res.explain.fieldFilters?.length).toBe(2);
    expect(res.items.map((p: any) => p.id)).toEqual([ids.p0]);
    const pinned = await discovery.search({
      organizationId: org,
      conversationId: '',
      query: 'statuario',
      category: '',
      color: '',
      preferredProductIds: [],
      memoryHints: [],
      customerImages: [],
      source: 'ai_chat',
      loadByIds: load,
      filterLiveImages: async (i) => i,
    });
    expect(pinned.items[0].id).toBe(ids.p1);
    const versions = await labels.listVersions(org);
    expect(versions[0].changed.map((c) => c.key).sort()).toEqual([
      'pinRules',
      'searchableFields',
    ]);
    const undone = await labels.undoVersion(org, owner, versions[0].id);
    expect(undone.saved).toBe(true);
    expect((await discovery.getSettings(org)).pinRules).toEqual([]);
    expect((await labels.listVersions(org))[0].source).toBe('undo');
  });

  it('reports catalog health and previews a spelling merge', async () => {
    const h = await labels.catalogHealth(org);
    expect(h.issues.find((i) => i.key === 'no_price')?.count).toBe(1);
    expect(h.spelling[0]).toMatchObject({
      keep: 'Fendi Blue',
      others: [{ name: 'Fandi Blue', count: 1 }],
    });
    const preview = await labels.fixCatalogHealth(org, owner, {
      action: 'merge_spelling',
      keep: 'Fendi Blue',
      from: ['Fandi Blue'],
    });
    expect(preview).toMatchObject({
      preview: true,
      changes: [{ after: 'Fendi Blue (Italian Marble - Block 3)' }],
    });
    const m = await labels.measurePhotoSearch(org, owner, { sample: 10 });
    expect(m.base.queries).toBe(6);
    expect(m.base.top1Pct).not.toBeNull();
  });

  it('lets an agent check photos from their own chats only, teaches at once, and a manager changes it', async () => {
    const stamp = Date.now();
    const mkUser = async (name: string, role: string) => {
      const [u] = await db.insert(schema.users).values({ email: `${name}-${stamp}@t.invalid`, passwordHash: 'x', name } as any).returning();
      await db.insert(schema.organizationMemberships).values({ userId: u.id, organizationId: org, role } as any);
      return u.id as string;
    };
    const agent = await mkUser('Agent', 'agent');
    const other = await mkUser('Other', 'agent');
    const manager = await mkUser('Boss', 'manager');
    const [convMine] = await db.insert(schema.conversations).values({ organizationId: org, customerPhone: '911', assignedUserId: agent } as any).returning();
    const [convOther] = await db.insert(schema.conversations).values({ organizationId: org, customerPhone: '912', assignedUserId: other } as any).returning();
    const photo = async (conversationId: string, key: string) =>
      (
        await db
          .insert(schema.messages)
          .values({ organizationId: org, conversationId, senderType: 'customer', content: '[image]', metadata: { mediaType: 'image', storageKey: key } } as any)
          .returning()
      )[0].id as string;
    const searchedMsg = await photo(convMine.id, 'media/customer-1.jpg');
    const freshMsg = await photo(convMine.id, 'media/never-searched.jpg');
    const otherMsg = await photo(convOther.id, 'media/other.jpg');
    const asAgent = { userId: agent, role: 'agent' };

    // The earlier test left an unlabelled AI search of media/customer-1.jpg (after its undo).
    const checks: any = await labels.photoChecks(org, asAgent, [searchedMsg, freshMsg, otherMsg]);
    expect(checks[searchedMsg]).toMatchObject({ searched: true, label: null });
    expect(checks[freshMsg]).toMatchObject({ searched: false, label: null });
    expect(checks[otherMsg]).toBeUndefined();

    await expect(labels.labelPhoto(org, asAgent, { messageId: otherMsg, verdict: 'wrong_product', correctProductId: ids.p0 })).rejects.toThrow(/not yours/);
    await expect(labels.labelPhoto(org, asAgent, { messageId: freshMsg, verdict: 'right' })).rejects.toThrow(/did not search/);

    const a = await labels.labelPhoto(org, asAgent, { messageId: searchedMsg, verdict: 'right' });
    expect(a.learned).toBe(true);
    const b = await labels.labelPhoto(org, asAgent, { messageId: freshMsg, verdict: 'wrong_product', correctProductId: ids.p4 });
    expect(b.learned).toBe(true);
    expect((await labels.photoChecks(org, asAgent, [searchedMsg]) as any)[searchedMsg].label).toMatchObject({ verdict: 'right', labelledByName: 'Agent', reviewedAt: null });

    // The photo-only tag teaches but does not count as an AI answer.
    const acc = await labels.accuracy(org, { userId: null, role: 'owner' });
    expect(acc.accuracy.photo.labelled).toBe(1);

    // Agents see only their own checks; a reviewer sees what waits for review.
    expect((await labels.listLabels(org, { userId: other, role: 'agent' })).length).toBe(0);
    const asManager = { userId: manager, role: 'manager' };
    await expect(labels.changeLabel(org, asAgent, a.label.id, { verdict: 'not_have' })).rejects.toThrow(/owner, admin or manager/);
    const unreviewed = await labels.listLabels(org, { userId: null, role: 'owner' }, 30, { unreviewed: true });
    expect(unreviewed.map((l) => l.id).sort()).toEqual([a.label.id, b.label.id].sort());

    const changed = await labels.changeLabel(org, { userId: null, role: 'owner' }, a.label.id, { verdict: 'wrong_product', correctProductId: ids.p5 });
    const vecs = await client`SELECT product_id, kind FROM product_embeddings WHERE kind IN (${`label:${a.label.id}`}, ${`label:${changed.label.id}`})`;
    expect(vecs).toEqual([{ product_id: ids.p5, kind: `label:${changed.label.id}` }]);
    expect((await labels.approveLabels(org, { userId: null, role: 'owner' }, [b.label.id])).approved).toBe(1);
    expect(await labels.unreviewedCount(org, { userId: null, role: 'owner' })).toBe(0);
    // A manager with no team member on these chats sees none of them.
    expect((await labels.listLabels(org, asManager)).length).toBe(0);
    await expect(labels.undo(org, asAgent, b.label.id)).resolves.toMatchObject({ undone: true });
  });
});
