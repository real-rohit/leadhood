import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../../core/database/schema/index.js';
import { TruthCardExtractionService } from './truth-card-extraction.service.js';
import { TruthCardRepository } from './truth-card.repository.js';
import { TruthCardService } from './truth-card.service.js';
import type { TruthActor } from './truth-card.types.js';

// Needs a DB with migration 0457 (TRUTH_TEST_DATABASE_URL or MEMORY_TEST_DATABASE_URL, e.g. the
// local one on :5433). Writes only its own test orgs, users and products and deletes them at the end.
const url = process.env.TRUTH_TEST_DATABASE_URL || process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('product truth cards (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const repo = new TruthCardRepository(database);
  const embeddings = { enqueueTextReembed: jest.fn(async () => {}), resolveVisionImageInput: jest.fn() } as any;
  const cards = new TruthCardService(repo, database, embeddings);
  const aiData: { next: any } = { next: null };
  const aiCore = {
    getSettings: async () => ({ photoReadModel: 'gemini-3.5-flash' }),
    generateJsonFromMedia: jest.fn(async () => ({ data: aiData.next, model: 'gemini-3.5-flash' })),
  } as any;
  const runs = new TruthCardExtractionService(repo, cards, aiCore, embeddings);
  runs.photoLoader = async () => ({ mimeType: 'image/jpeg', base64: 'AAAA' });

  const orgA = randomUUID();
  const orgB = randomUUID();
  const ownerId = randomUUID();
  const agentId = randomUUID();
  const lotA = randomUUID(); // white marble, org A
  const lotA2 = randomUUID(); // black granite, org A, price hidden
  const lotB = randomUUID(); // org B
  const owner: TruthActor = { userId: ownerId, role: 'owner', via: 'web' };
  const agent: TruthActor = { userId: agentId, role: 'agent', via: 'app' };
  const ownerB: TruthActor = { userId: ownerId, role: 'owner', via: 'web' };
  const role = `truth_rls_${Date.now()}`;

  const meta = (m: Record<string, unknown>) => JSON.stringify(m);

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'truth-' + orgA}, '{}'::jsonb), (${orgB}, ${'truth-' + orgB}, '{}'::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES
      (${ownerId}, ${ownerId + '@truth.test'}, 'x', 'Owner Test'), (${agentId}, ${agentId + '@truth.test'}, 'x', 'Agent Test')`;
    await client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type, unit, images, metadata) VALUES
      (${lotA}, ${orgA}, 'product', 'Statuario (Italian Marble - Block 1)', ${'s-' + lotA}, '325', 'unit', 'sqft',
        ${JSON.stringify(['https://media.truth.test/a1.jpg', 'https://media.truth.test/a2.jpg', 'https://media.truth.test/a.mp4'])}::text::jsonb,
        ${meta({ color: 'White', category_name: 'Italian Marble', price: 325, show_price: true, slab_thickness: '18 mm', total_slabs: 90, finish: 'Polish', stock_status: 'available' })}::text::jsonb),
      (${lotA2}, ${orgA}, 'product', 'Black Galaxy (Normal Granite - Block 2)', ${'s-' + lotA2}, '0', 'unit', 'sqft',
        '[]'::jsonb,
        ${meta({ color: 'Black', category_name: 'Normal Granite', price: 150, show_price: false, slab_thickness: '2', total_slabs: 0 })}::text::jsonb),
      (${lotB}, ${orgB}, 'product', 'Other org lot', ${'s-' + lotB}, '100', 'unit', 'sqft', '[]'::jsonb,
        ${meta({ color: 'White', category_name: 'Italian Marble', price: 100 })}::text::jsonb)`;
    await client.unsafe(`CREATE ROLE ${role} NOLOGIN`);
    await client.unsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await client.unsafe(`GRANT SELECT ON product_truth_values, product_truth_cards, product_attribute_defs TO ${role}`);
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client`DELETE FROM users WHERE id IN (${ownerId}, ${agentId})`;
    await client.unsafe(`REVOKE ALL ON product_truth_values, product_truth_cards, product_attribute_defs FROM ${role}`);
    await client.unsafe(`REVOKE USAGE ON SCHEMA public FROM ${role}`);
    await client.unsafe(`DROP ROLE IF EXISTS ${role}`);
    await client.end();
  });

  it('adds the stone preset once, only for its org', async () => {
    const r = await cards.installPreset(orgA, owner, 'natural_stone');
    expect(r.added).toBeGreaterThan(20);
    const again = await cards.installPreset(orgA, owner, 'natural_stone');
    expect(again.added).toBe(0);
    expect(await cards.listDefs(orgB)).toHaveLength(0);
    await expect(cards.installPreset(orgA, agent, 'natural_stone')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fills from the feed and keeps the org wall', async () => {
    const r = await cards.fillFromFeed(orgA, lotA);
    expect(r.changed).toBeGreaterThan(5);
    const card = await cards.getCard(orgA, lotA, owner);
    const f = (k: string) => card.fields.find((x) => x.key === k)!;
    expect(f('stone_type')).toMatchObject({ value: 'marble', standing: 'feed' });
    expect(f('finish').value).toBe('polished');
    expect(f('thickness_mm').value).toBe(18);
    expect(card.indexLine).toContain('₹325/sqft');
    // Another org cannot read it, by id or by listing.
    await expect(cards.getCard(orgB, lotA, ownerB)).rejects.toBeInstanceOf(NotFoundException);
    expect((await repo.getValues(orgB, [lotA])).length).toBe(0);
    expect((await cards.getIndex(orgB)).count).toBe(0);
    expect(await cards.filterProducts(orgB, { facets: { stone_type: 'marble' } })).toHaveLength(0);
    expect(await cards.searchFactsFor(orgB, lotA)).toBeNull();
  });

  it('row-level security hides other orgs rows from a non-superuser role', async () => {
    const count = (org: string) =>
      client.begin(async (tx) => {
        await tx`select set_config('app.current_org_id', ${org}, true)`;
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        const [r] = await tx`select count(*)::int as n from public.product_truth_values where product_id = ${lotA}`;
        return r.n as number;
      });
    expect(await count(orgA)).toBeGreaterThan(0);
    expect(await count(orgB)).toBe(0);
  });

  it('reads photos: allowed values only, a person-confirmed value is never overwritten', async () => {
    await expect(runs.start(orgA, owner, { productIds: [lotA] })).rejects.toBeInstanceOf(BadRequestException); // switched off
    await cards.updateSettings(orgA, owner, { enabled: true });
    // A person confirms the tone before the AI reads it.
    await cards.setValue(orgA, owner, lotA, 'tone', 'cool');
    aiData.next = {
      same_product_in_all_photos: true,
      photos: [
        { index: 0, kind: 'full_slab', shows_product: true },
        { index: 1, kind: 'close_up', shows_product: true },
      ],
      attributes: {
        tone: { value: 'warm', confidence: 0.99 },
        base_colour: { value: 'white', confidence: 0.95 },
        lightness: { value: 'light', confidence: 0.92 },
        vein_style: { value: 'linear', confidence: 0.88 },
        vein_colour: { values: ['grey', 'violet'], confidence: 0.8 },
        contrast: { value: 'medium', confidence: 0.45 },
        stone_type: { value: 'lava', confidence: 0.9 },
      },
    };
    const job = await runs.start(orgA, owner, { productIds: [lotA, lotA2], budgetUsd: 1 });
    await runs.waitFor(job.id);
    const done = await runs.get(orgA, job.id);
    expect(done.status).toBe('done');
    expect(done.processed).toBe(2);
    // Only lotA has photos (the video is skipped): one call with 2 photos.
    expect(aiCore.generateJsonFromMedia).toHaveBeenCalledTimes(1);
    expect((aiCore.generateJsonFromMedia.mock.calls[0] as any[])[3]).toHaveLength(2);
    const card = await cards.getCard(orgA, lotA, owner);
    const f = (k: string) => card.fields.find((x) => x.key === k)!;
    expect(f('tone')).toMatchObject({ value: 'cool', standing: 'confirmed', aiValue: 'warm' });
    expect(f('lightness')).toMatchObject({ value: 'light', standing: 'ai' });
    expect(f('vein_colour').value).toEqual(['grey']);
    expect(f('contrast')).toMatchObject({ reviewStatus: 'pending', reviewReason: 'low_confidence' });
    expect(f('stone_type')).toMatchObject({ value: 'marble', standing: 'feed' }); // "lava" not allowed
    expect(f('photo_kinds').value).toEqual(['full_slab', 'close_up']);
    expect(card.status).toBe('needs_review');
    expect(embeddings.enqueueTextReembed).toHaveBeenCalled();
  });

  it('staff suggest, owner confirms; filters and search facts follow', async () => {
    const s = await cards.setValue(orgA, agent, lotA, 'vein_style', 'cloudy', 'Looks cloudy to me');
    expect(s.suggested).toBe(true);
    const q = await cards.reviewQueue(orgA, { reason: 'staff_suggestion' });
    expect(q.items).toHaveLength(1);
    expect(q.items[0]).toMatchObject({ key: 'vein_style', display: 'linear', suggestedDisplay: 'cloudy', suggestedBy: 'Agent Test' });
    expect((await cards.reviewQueue(orgB)).total).toBe(0);
    await expect(cards.confirm(orgA, agent, [{ productId: lotA, key: 'vein_style' }])).rejects.toBeInstanceOf(ForbiddenException);
    expect((await cards.confirm(orgA, owner, [{ productId: lotA, key: 'vein_style', useSuggestion: true }])).confirmed).toBe(1);
    const card = await cards.getCard(orgA, lotA, owner);
    expect(card.fields.find((x) => x.key === 'vein_style')).toMatchObject({ value: 'cloudy', standing: 'confirmed', confirmedBy: 'Owner Test' });
    await expect(cards.setValue(orgA, owner, lotA, 'base_colour', 'purple')).rejects.toBeInstanceOf(BadRequestException);

    // Hard filters.
    const marble = await cards.filterProducts(orgA, { facets: { stone_type: 'marble', base_colour: ['white', 'cream'] }, priceMax: 400, inStock: true });
    expect(marble.map((r) => r.productId)).toEqual([lotA]);
    expect(await cards.filterProducts(orgA, { priceMax: 200 })).toHaveLength(0); // lotA2 is price on request
    expect((await cards.filterProducts(orgA, { priceMax: 200, includePriceOnRequest: true })).map((r) => r.productId)).toEqual([lotA2]);
    expect((await cards.filterProducts(orgA, { measures: { thickness_mm: { min: 20 } } })).map((r) => r.productId)).toEqual([lotA2]);
    expect(await cards.filterProducts(orgA, { facets: { lightness: 'light' } })).toHaveLength(1);

    const facts = await cards.searchFactsFor(orgA, lotA);
    expect(facts!.lines.map((l) => l.label)).toEqual(expect.arrayContaining(['Stone type', 'Base colour', 'Vein style']));
    expect(facts!.lines.find((l) => l.label === 'Contrast')).toBeUndefined(); // low confidence, not confirmed
    await cards.updateSettings(orgA, owner, { useInSearchText: false });
    expect(await cards.searchFactsFor(orgA, lotA)).toBeNull();
    await cards.updateSettings(orgA, owner, { useInSearchText: true });
  });

  it('bulk confirm takes only low-confidence AI values above the bar', async () => {
    expect((await cards.bulkConfirm(orgA, owner, { minConfidence: 0.9 })).confirmed).toBe(0);
    expect((await cards.bulkConfirm(orgA, owner, { minConfidence: 0.4 })).confirmed).toBe(1);
    expect((await cards.reviewQueue(orgA)).total).toBe(0);
  });

  it('dry run writes nothing; a run pauses on its budget and resumes where it stopped', async () => {
    const before = (await repo.getValues(orgA, [lotA, lotA2])).length;
    const dry = await runs.start(orgA, owner, { dryRun: true });
    expect(dry).toMatchObject({ dryRun: true, status: 'done' });
    expect((dry.summary as any).plan.lots).toBe(2);
    expect((dry.summary as any).sample[0].fromFeed.length).toBeGreaterThan(0);
    expect((await repo.getValues(orgA, [lotA, lotA2])).length).toBe(before);

    aiCore.generateJsonFromMedia.mockClear();
    const tiny = await runs.start(orgA, owner, { productIds: [lotA], budgetUsd: 0.01 });
    // Budget far below one lot's estimate → paused before any call.
    await runs.waitFor(tiny.id);
    let j = await runs.get(orgA, tiny.id);
    expect(j).toMatchObject({ status: 'paused', pauseReason: 'budget', remaining: 1 });
    expect(aiCore.generateJsonFromMedia).not.toHaveBeenCalled();
    await expect(runs.resume(orgA, agent, tiny.id)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(runs.get(orgB, tiny.id)).rejects.toBeInstanceOf(NotFoundException);
    await repo.updateJob(orgA, tiny.id, { budgetUsd: '5' });
    await runs.resume(orgA, owner, tiny.id);
    await runs.waitFor(tiny.id);
    j = await runs.get(orgA, tiny.id);
    expect(j).toMatchObject({ status: 'done', remaining: 0, processed: 1 });
    expect(aiCore.generateJsonFromMedia).toHaveBeenCalledTimes(1);
  });
});
