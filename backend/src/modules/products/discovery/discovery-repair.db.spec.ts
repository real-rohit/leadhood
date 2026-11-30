/**
 * Discovery data repair (D0) against a real Postgres with pgvector: document format on text
 * vectors, idempotent re-embed (content hash), dead vectors never searched and purged, tenant
 * isolation, the re-embed run (dry run, stop, resume, finish = cutover) and the colour tidy.
 * Creates two throwaway orgs and deletes them. Skipped unless SMOKE_DB_URL points at a LOCAL
 * database with migration 0454 applied:
 *   SMOKE_DB_URL=postgres://postgres:<pw>@localhost:5433/whatsapp_crm npx jest discovery-repair.db --forceExit
 */
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { ProductEmbeddingService } from '../product-embedding.service';
import { DiscoveryRepairService } from './discovery-repair.service';

const URL = process.env.SMOKE_DB_URL;
const LOCAL = !!URL && /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(URL);
const d = LOCAL ? describe : describe.skip;

const dim = 3072;
const vec = (seed: number) =>
  Array.from({ length: dim }, (_, i) => Math.sin(seed * 7.3 + i * 0.37));
const vstr = (v: number[]) => `[${v.join(',')}]`;

d('discovery data repair on a real DB', () => {
  const client = postgres(URL || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const embedCalls: Array<{
    text?: string;
    image?: string;
    inputType?: string;
    title?: string | null;
  }> = [];
  let failNext = '';
  const aiCore = {
    multimodalEmbeddingModel: async () => 'gemini-embedding-2',
    generateMultimodalEmbedding: async (_o: string, input: any) => {
      embedCalls.push(input);
      if (failNext) {
        const m = failNext;
        failNext = '';
        throw new Error(m);
      }
      return vec(input.inputType === 'query' ? 5 : 5);
    },
    generateEmbedding: async () => vec(5),
    assertSpendCapNotExceeded: async () => undefined,
  } as any;
  const storage = {
    resolveProviderMediaPayload: async () => ({}),
    getPublicUrl: (k: string) => k,
  } as any;
  const jobs: any[] = [];
  const queue = {
    add: async (_n: string, data: any, opts: any) => {
      jobs.push({ data, opts });
    },
    getJob: async () => null,
  } as any;
  const embeddings = new ProductEmbeddingService(
    database,
    aiCore,
    storage,
    queue,
  );
  const repair = new DiscoveryRepairService(database, embeddings, queue);
  const owner = { userId: null, role: 'owner' };
  const noSleep = async () => undefined;

  let orgA = '';
  let orgB = '';
  const ids: Record<string, string> = {};

  const addProduct = async (
    org: string,
    name: string,
    extra: Record<string, unknown> = {},
  ) => {
    const [p] = await db
      .insert(schema.products)
      .values({
        organizationId: org,
        type: 'product',
        name,
        slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${Math.random().toString(36).slice(2, 7)}`,
        basePrice: '100',
        pricingType: 'unit',
        unit: 'sqft',
        currency: 'INR',
        images: [],
        isActive: true,
        ...extra,
      } as any)
      .returning();
    return p.id;
  };
  const addVector = async (
    org: string,
    productId: string,
    kind: string,
    seed: number,
    version: string | null = null,
  ) => {
    await db.execute(sql`
      INSERT INTO product_embeddings (organization_id, product_id, kind, embedding, model, model_version)
      VALUES (${org}, ${productId}, ${kind}, ${vstr(vec(seed))}::vector, 'gemini-embedding-2', ${version})`);
  };

  beforeAll(async () => {
    const [a] = await db
      .insert(schema.organizations)
      .values({ name: 'D0 A', slug: `d0a-${Date.now()}` } as any)
      .returning();
    const [b] = await db
      .insert(schema.organizations)
      .values({ name: 'D0 B', slug: `d0b-${Date.now()}` } as any)
      .returning();
    orgA = a.id;
    orgB = b.id;
    ids.live = await addProduct(orgA, 'Statuario', {
      metadata: { color: 'White' },
    });
    ids.white2 = await addProduct(orgA, 'Carrara', {
      metadata: { color: 'white' },
    });
    ids.white3 = await addProduct(orgA, 'Thassos', {
      metadata: { color: 'White' },
    });
    ids.blank = await addProduct(orgA, 'Kota Blue', {
      metadata: {},
      basePrice: '0',
    });
    for (let i = 0; i < 9; i++)
      ids[`bulk${i}`] = await addProduct(orgA, `Lot ${i}`, {
        metadata: { color: 'Grey' },
      });
    ids.deleted = await addProduct(orgA, 'Gone Marble', {
      isActive: false,
      deletedAt: new Date(),
    });
    ids.inactive = await addProduct(orgA, 'Sleeping Granite', {
      isActive: false,
    });
    ids.otherOrg = await addProduct(orgB, 'Statuario', {
      metadata: { color: 'WHITE' },
    });

    // Old (pre-D0) text vectors everywhere; dead products also have photo and label vectors. The
    // dead and other-org vectors are the CLOSEST to the query vector (seed 5), so a leak would win.
    await addVector(orgA, ids.live, 'text', 5);
    await addVector(orgA, ids.deleted, 'text', 5);
    await addVector(orgA, ids.deleted, 'image', 5);
    await addVector(orgA, ids.deleted, 'label:x', 5);
    await addVector(orgA, ids.inactive, 'image', 5);
    await addVector(orgB, ids.otherOrg, 'text', 5);
    await addVector(orgB, ids.otherOrg, 'image', 5);
  });

  afterAll(async () => {
    for (const o of [orgA, orgB].filter(Boolean)) {
      await db.execute(
        sql`DELETE FROM product_reembed_runs WHERE organization_id = ${o}`,
      );
      await db.execute(
        sql`DELETE FROM product_embeddings WHERE organization_id = ${o}`,
      );
      await db.execute(sql`DELETE FROM products WHERE organization_id = ${o}`);
      await db.execute(sql`DELETE FROM organizations WHERE id = ${o}`);
    }
    await client.end();
  });

  it('search never returns vectors of deleted / inactive products or another org', async () => {
    const photo = await embeddings.searchByPhotoVectors(orgA, [vec(5)], 20, 2);
    expect(photo.map((h) => h.productId)).not.toEqual(
      expect.arrayContaining([ids.deleted]),
    );
    for (const h of photo)
      expect([ids.deleted, ids.inactive, ids.otherOrg]).not.toContain(
        h.productId,
      );

    const meaning = await embeddings.meaningScores(orgA, 'white marble');
    for (const id of [ids.deleted, ids.inactive, ids.otherOrg])
      expect(meaning.has(id)).toBe(false);
    expect(meaning.has(ids.live)).toBe(true);

    const hybrid = await embeddings.hybridSearchByText(orgA, 'zzqx', {
      limit: 20,
    });
    for (const h of hybrid)
      expect([ids.deleted, ids.inactive, ids.otherOrg]).not.toContain(
        h.productId,
      );

    // Searches embed with the query format.
    expect(
      embedCalls.filter((c) => c.text).every((c) => c.inputType === 'query'),
    ).toBe(true);
  });

  it('text vectors are embedded as documents and a repeat costs nothing', async () => {
    embedCalls.length = 0;
    expect(
      await embeddings.embedProductText(orgA, ids.live, { noProfile: true }),
    ).toBe('embedded');
    expect(embedCalls).toHaveLength(1);
    expect(embedCalls[0]).toMatchObject({
      inputType: 'document',
      title: 'Statuario',
    });
    const [row] = (await db.execute(sql`
      SELECT model_version, content_hash FROM product_embeddings WHERE product_id = ${ids.live} AND kind = 'text'`)) as any[];
    expect(row.model_version).toBe('f2');
    expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/);

    expect(
      await embeddings.embedProductText(orgA, ids.live, { noProfile: true }),
    ).toBe('unchanged');
    expect(embedCalls).toHaveLength(1);

    // A colour change changes the text: embedded again.
    await db
      .update(schema.products)
      .set({ metadata: { color: 'Off White' } })
      .where(eq(schema.products.id, ids.live));
    expect(
      await embeddings.embedProductText(orgA, ids.live, { noProfile: true }),
    ).toBe('embedded');
    await db
      .update(schema.products)
      .set({ metadata: { color: 'White' } })
      .where(eq(schema.products.id, ids.live));
    // Back to the old text: the stored hash is of the "Off White" text, so it is stale and re-embedded.
    expect(
      await embeddings.embedProductText(orgA, ids.live, { noProfile: true }),
    ).toBe('embedded');
    // A dead product gets no new vector.
    expect(
      await embeddings.embedProductText(orgA, ids.inactive, {
        noProfile: true,
      }),
    ).toBe('missing');
  });

  it('the trigger only queues when a searchable field changed (debounced job)', async () => {
    jobs.length = 0;
    const before = {
      name: 'Statuario',
      description: null,
      categoryId: null,
      metadata: { color: 'White', price: 1 },
    };
    expect(
      await embeddings.enqueueTextReembedIfChanged(orgA, ids.live, before, {
        ...before,
        metadata: { color: 'White', price: 9 },
      }),
    ).toBe(false);
    expect(
      await embeddings.enqueueTextReembedIfChanged(orgA, ids.live, before, {
        ...before,
        metadata: { color: 'Grey' },
      }),
    ).toBe(true);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].opts.jobId).toBe(`text-${ids.live}`);
    expect(jobs[0].opts.delay).toBeGreaterThan(0);
    expect(jobs[0].data).toMatchObject({
      organizationId: orgA,
      productId: ids.live,
      textOnly: true,
    });
  });

  it('report counts only this org, with colours, blanks and prices', async () => {
    const r = await repair.dataReport(orgA);
    expect(r.liveProducts).toBe(13);
    expect(r.textVectors.current).toBe(1);
    expect(r.textVectors.missing).toBe(12);
    expect(r.deadVectors).toEqual({ vectors: 3, products: 2 }); // label kept, other org not counted
    expect(r.colourClusters).toEqual([
      { keep: 'White', others: [{ value: 'white', count: 1 }], count: 1 },
    ]);
    expect(r.blankColour.map((b) => b.id)).toEqual([ids.blank]);
    expect(r.noPriceItems.map((b) => b.id)).toEqual([ids.blank]);
    const rb = await repair.dataReport(orgB);
    expect(rb.liveProducts).toBe(1);
    expect(rb.deadVectors.vectors).toBe(0);
  });

  it('only owner / admin may change anything', async () => {
    await expect(
      repair.startReembed(
        orgA,
        { userId: null, role: 'agent' },
        { confirm: true },
      ),
    ).rejects.toThrow(/owner or admin/);
    await expect(
      repair.purgeDeadVectors(
        orgA,
        { userId: null, role: 'agent' },
        { confirm: true },
      ),
    ).rejects.toThrow(/owner or admin/);
    await expect(
      repair.fixColours(orgA, { userId: null, role: 'agent' }),
    ).rejects.toThrow(/owner or admin/);
  });

  it('runs a re-embed: dry run, stop, resume, finish = cutover and purge', async () => {
    const dry = await repair.startReembed(orgA, owner, {});
    expect(dry).toMatchObject({ started: false, dryRun: true, toEmbed: 12 });
    expect((dry as any).estimatedUsd).toBeGreaterThan(0);

    jobs.length = 0;
    embedCalls.length = 0;
    const started: any = await repair.startReembed(orgA, owner, {
      confirm: true,
      perMinute: 120,
    });
    expect(started.started).toBe(true);
    const runId = started.run.id;
    await expect(
      repair.startReembed(orgA, owner, { confirm: true }),
    ).rejects.toThrow(/already going/);
    // Another org cannot see the run.
    await expect(repair.getRun(orgB, runId)).rejects.toThrow(/not found/);
    expect(jobs[0].data).toEqual({ organizationId: orgA, runId, cursor: 0 });

    // First batch (10), then stop before the second.
    expect(await repair.runBatch(jobs[0].data, noSleep)).toBe('more');
    expect(embedCalls).toHaveLength(10);
    await repair.stopReembed(orgA, owner, runId);
    expect(await repair.runBatch(jobs[1].data, noSleep)).toBe('stopped');
    expect((await repair.getRun(orgA, runId)).run).toMatchObject({
      status: 'stopped',
      done: 10,
    });
    expect(await embeddings.textFormatCutover(orgA)).toBe(false);

    // Resume: only the remaining 2 are embedded; a stale job for an old cursor does nothing.
    jobs.length = 0;
    await repair.resumeReembed(orgA, owner, runId);
    expect(jobs[0].data.cursor).toBe(10);
    expect(
      await repair.runBatch(
        { organizationId: orgA, runId, cursor: 0 },
        noSleep,
      ),
    ).toBe('skipped');
    expect(await repair.runBatch(jobs[0].data, noSleep)).toBe('done');
    expect(embedCalls).toHaveLength(12);
    expect(embedCalls.every((c) => c.inputType === 'document')).toBe(true);

    const run = (await repair.getRun(orgA, runId)).run as any;
    expect(run).toMatchObject({
      status: 'done',
      done: 12,
      embedded: 12,
      failed: 0,
    });
    expect(run.reportBefore.textVectors.current).toBe(1);
    expect(run.reportAfter.textVectors.current).toBe(13);
    expect(run.reportAfter.purgedVectors).toBe(3);

    // Dead vectors are gone, the label stays, the other org is untouched.
    const left = (await db.execute(sql`
      SELECT organization_id, kind FROM product_embeddings WHERE product_id IN (${ids.deleted}, ${ids.inactive}, ${ids.otherOrg})`)) as any[];
    expect(
      left
        .map((r) => `${r.organization_id === orgA ? 'A' : 'B'}:${r.kind}`)
        .sort(),
    ).toEqual(['A:label:x', 'B:image', 'B:text']);

    // Cutover: an old-format text vector is ignored by search from now on.
    expect(await embeddings.textFormatCutover(orgA)).toBe(true);
    await db.execute(
      sql`UPDATE product_embeddings SET model_version = NULL WHERE product_id = ${ids.white2} AND kind = 'text'`,
    );
    const meaning = await embeddings.meaningScores(orgA, 'white');
    expect(meaning.has(ids.white2)).toBe(false);
    expect(meaning.has(ids.white3)).toBe(true);
    // Org B has no finished run: its old vectors still count.
    expect(await embeddings.textFormatCutover(orgB)).toBe(false);
  });

  it('a spend-cap error fails the run (resumable) instead of failing every product', async () => {
    await db.execute(
      sql`UPDATE product_embeddings SET content_hash = 'x' WHERE organization_id = ${orgA} AND kind = 'text'`,
    );
    jobs.length = 0;
    const started: any = await repair.startReembed(orgA, owner, {
      confirm: true,
      perMinute: 120,
    });
    failNext = 'AI spend cap reached for this month';
    expect(await repair.runBatch(jobs[0].data, noSleep)).toBe('failed');
    const run = (await repair.getRun(orgA, started.run.id)).run;
    expect(run).toMatchObject({ status: 'failed', done: 1, failed: 1 });
    expect(run.lastError).toMatch(/spend cap/);
    jobs.length = 0;
    await repair.resumeReembed(orgA, owner, started.run.id);
    expect(await repair.runBatch(jobs[0].data, noSleep)).toBe('more');
  });

  it('colour tidy previews, then saves the map and changes only this org', async () => {
    await db.execute(
      sql`UPDATE product_reembed_runs SET status = 'stopped' WHERE organization_id = ${orgA} AND status IN ('running','stopping')`,
    );
    const preview: any = await repair.fixColours(orgA, owner, {});
    expect(preview.preview).toBe(true);
    expect(preview.changes).toEqual([
      {
        id: ids.white2,
        name: 'Carrara',
        before: 'white',
        after: 'White',
        synced: false,
      },
    ]);
    const applied: any = await repair.fixColours(orgA, owner, {
      confirm: true,
    });
    expect(applied).toMatchObject({ preview: false, changed: 1 });
    expect(applied.colourMap).toMatchObject({ white: 'White' });
    const [p] = await db
      .select()
      .from(schema.products)
      .where(eq(schema.products.id, ids.white2));
    expect((p.metadata as any).color).toBe('White');
    const [o] = await db
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgA));
    expect((o.settings as any).catalogDataFixes.colourMap.white).toBe('White');
    const [other] = await db
      .select()
      .from(schema.products)
      .where(eq(schema.products.id, ids.otherOrg));
    expect((other.metadata as any).color).toBe('WHITE');
  });
});
