import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { TruthCardRepository } from '../truth-card/truth-card.repository.js';
import { TruthCardService } from '../truth-card/truth-card.service.js';
import type { TruthActor } from '../truth-card/truth-card.types.js';
import { CatalogIndexService } from './catalog-index.service.js';
import { DiscoveryV2Repository } from './discovery-v2.repository.js';
import { DiscoveryV2Service } from './discovery-v2.service.js';

// Needs a DB with migrations 0455 (catalog knowledge) and 0457 (truth cards): DISCOVERY_V2_TEST_DATABASE_URL
// or TRUTH_TEST_DATABASE_URL (e.g. the local one on :5433). Writes only its own test orgs and products
// and deletes them at the end.
const url =
  process.env.DISCOVERY_V2_TEST_DATABASE_URL ||
  process.env.TRUTH_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('discovery engine v2 (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const truthRepo = new TruthCardRepository(database);
  const cards = new TruthCardService(truthRepo, database, {
    enqueueTextReembed: jest.fn(async () => {}),
  } as any);
  const repo = new DiscoveryV2Repository(database);
  const knowledge = {
    lookup: jest.fn(async (_o: string, phrase: string) => ({
      phrase,
      kind: 'none',
      notStocked: [],
      aliases: [],
      preview: null,
      includesDrafts: false,
    })),
  } as any;
  const moduleRef = {
    get: () => {
      throw new Error('none');
    },
  } as any;
  const engine = new DiscoveryV2Service(repo, knowledge, moduleRef);
  const index = new CatalogIndexService(repo);

  const orgA = randomUUID();
  const orgB = randomUUID();
  const owner: TruthActor = { userId: null, role: 'owner', via: 'web' };
  const lotA = randomUUID(); // white marble 18 mm, org A
  const lotA2 = randomUUID(); // black granite 20 mm, org A
  const lotB = randomUUID(); // white marble 18 mm, org B (must never show for A)
  const convB = randomUUID();
  const meta = (m: Record<string, unknown>) => JSON.stringify(m);

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'dv2-' + orgA}, '{"discoveryV2":{"enabled":true,"reranker":"rules"}}'::jsonb), (${orgB}, ${'dv2-' + orgB}, '{}'::jsonb)`;
    await client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type, unit, images, metadata) VALUES
      (${lotA}, ${orgA}, 'product', 'Statuario (Italian Marble - Block 1)', ${'s-' + lotA}, '325', 'unit', 'sqft', '[]'::jsonb,
        ${meta({ color: 'White', category_name: 'Italian Marble', price: 325, show_price: true, slab_thickness: '18 mm', total_slabs: 90, stock_status: 'available' })}::text::jsonb),
      (${lotA2}, ${orgA}, 'product', 'Black Galaxy (Normal Granite - Block 2)', ${'s-' + lotA2}, '120', 'unit', 'sqft', '[]'::jsonb,
        ${meta({ color: 'Black', category_name: 'Normal Granite', price: 120, show_price: true, slab_thickness: '20 mm', total_slabs: 40 })}::text::jsonb),
      (${lotB}, ${orgB}, 'product', 'Statuario (Italian Marble - Block 9)', ${'s-' + lotB}, '100', 'unit', 'sqft', '[]'::jsonb,
        ${meta({ color: 'White', category_name: 'Italian Marble', price: 100, show_price: true, slab_thickness: '18 mm', total_slabs: 10 })}::text::jsonb)`;
    await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${convB}, ${orgB}, '+910000000000')`;
    await client`INSERT INTO messages (organization_id, conversation_id, sender_type, content) VALUES (${orgB}, ${convB}, 'customer', 'secret org B message')`;
    for (const org of [orgA, orgB])
      await cards.installPreset(org, owner, 'natural_stone');
    await cards.fillFromFeed(orgA, lotA);
    await cards.fillFromFeed(orgA, lotA2);
    await cards.fillFromFeed(orgB, lotB);
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    await client.end();
  });

  it("hard filters in SQL see only the org's own lots", async () => {
    const musts: any[] = [
      {
        id: 'c1',
        kind: 'facet',
        key: 'base_colour',
        label: 'Base colour',
        values: ['white'],
        level: 'must',
        standing: 'said',
        source: 'search_args',
        text: 'white',
      },
    ];
    const opts = {
      inStockOnly: true,
      priceOnRequestWithBudget: false,
      allowUnknown: false,
      hiddenCategoryIds: [],
    };
    expect(
      (await repo.loadLots(orgA, musts, opts)).map((l) => l.productId),
    ).toEqual([lotA]);
    expect(
      (await repo.loadLots(orgB, musts, opts)).map((l) => l.productId),
    ).toEqual([lotB]);
    expect((await repo.countWithout(orgA, musts, 'c1', opts)).lots).toBe(2);
    const names = await repo.catalogNames(orgA);
    expect(names.varieties.flatMap((v) => v.productIds).sort()).toEqual(
      [lotA, lotA2].sort(),
    );
  });

  it('the engine answers from org A only; a chat of org B is not readable from A', async () => {
    const r = await engine.search({
      organizationId: orgA,
      query: 'white marble 18mm',
    });
    expect(r.answerType).toBe('exact_match');
    expect(r.trace.candidates.map((c) => c.productId)).not.toContain(lotB);
    const chat = await repo.chatLines(orgA, convB);
    expect(chat.lines).toEqual([]);
    expect((await repo.chatLines(orgB, convB)).lines).toHaveLength(1);
  });

  it('a must-have that nothing meets is never relaxed silently', async () => {
    const r = await engine.search({
      organizationId: orgA,
      query: 'white marble',
      price: { maxPrice: 200 },
    });
    expect(r.answerType).toBe('nothing_fits');
    expect(r.lots).toEqual([]);
    expect(r.relaxations[0]).toMatchObject({ newMax: 330 });
    expect(r.question).toContain('up to 330');
  });

  it('catalog index: every live lot of the org, nothing of another org', async () => {
    await repo.saveSettings(orgA, {
      enabled: true,
      reranker: 'rules',
      catalogIndexEnabled: true,
    });
    const a = await index.getForPrompt(orgA, { force: true });
    expect(a).toMatchObject({ enabled: true, lots: 2 });
    expect(a.text).toContain('Statuario');
    expect(a.text).not.toContain('Block 9');
    const b = await index.getForPrompt(orgB, { force: true });
    expect(b).toMatchObject({ enabled: false, reason: 'off', text: '' });
  });
});
