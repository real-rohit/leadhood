import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../../core/database/schema/index.js';
import { FakeMetaGraph, digits } from '../../../meta360/fake-meta-graph.js';
import { MetaAdsDashboardService } from '../meta-ads-dashboard.service.js';
import { CreativeGraphReader } from './creative-graph.reader.js';
import { CreativeLearningRepository } from './creative-learning.repository.js';
import {
  CreativeLearningService,
  type CreativeActor,
} from './creative-learning.service.js';
import { CreativeSyncService } from './creative-sync.service.js';

/**
 * Package M3 on a real (local) Postgres; every Graph call answered by FakeMetaGraph (nothing leaves
 * the process). Needs migration 0475 (+ 0464 sales, 0471 M0, 0467 lost reasons, 0457 truth cards):
 * CREATIVE_LEARNING_TEST_DATABASE_URL. Writes only its own two organizations and deletes them.
 */
const url = process.env.CREATIVE_LEARNING_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

describeDb('M3 creative learning (database, fake Graph API)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const dbService = { db } as any;
  const graph = new FakeMetaGraph();
  const orgA = randomUUID();
  const orgB = randomUUID();
  const ACT = `act_${digits(12)}`;
  const AD_VIDEO = digits(18);
  const AD_FORM = digits(18);
  const AD_B = digits(18);
  const ADSET = digits(18);
  const day = 86400_000;
  const ago = (d: number) => new Date(Date.now() - d * day);
  const ids: Record<string, string> = {};

  const accounts = {
    account: jest.fn(async (org: string) =>
      org === orgA
        ? {
            act: ACT,
            token: 'TEST',
            currency: 'INR',
            pageId: null,
            metadata: {},
            audiences: {},
          }
        : null,
    ),
  };
  const ai = {
    generateStructured: jest.fn(),
    generateJsonFromMedia: jest.fn(),
  };
  const builder = {
    createDraft: jest.fn(async () => ({ id: randomUUID(), status: 'draft' })),
  };
  const repo = new CreativeLearningRepository(dbService);
  const sync = new CreativeSyncService(
    repo,
    new CreativeGraphReader(graph.http as any),
    accounts as any,
    ai as any,
  );
  const service = new CreativeLearningService(
    repo,
    sync,
    new MetaAdsDashboardService(dbService),
    builder as any,
    accounts as any,
    ai as any,
  );

  const owner: CreativeActor = {
    userId: randomUUID(),
    role: 'owner',
    source: 'web',
  };
  const agent: CreativeActor = {
    userId: randomUUID(),
    role: 'agent',
    source: 'web',
  };
  const auto: CreativeActor = { userId: null, role: 'owner', source: 'auto' };

  async function seedOrg(id: string) {
    await db
      .insert(schema.organizations)
      .values({ id, name: `M3 ${id.slice(0, 6)}`, slug: `m3-${id}` } as any);
    const [q] = await db
      .insert(schema.leadStages)
      .values({
        organizationId: id,
        name: 'Qualified',
        countsAsQualified: true,
      } as any)
      .returning({ id: schema.leadStages.id });
    const [n] = await db
      .insert(schema.leadStages)
      .values({ organizationId: id, name: 'New' } as any)
      .returning({ id: schema.leadStages.id });
    ids[`${id}:q`] = q.id;
    ids[`${id}:n`] = n.id;
  }

  async function leadsFor(
    org: string,
    adId: string,
    count: number,
    qualified: number,
    opts: { referral?: boolean; spam?: number; daysAgo?: number } = {},
  ) {
    for (let i = 0; i < count; i++) {
      const [l] = await db
        .insert(schema.leads)
        .values({
          organizationId: org,
          name: `Lead ${i}`,
          phone: `9${digits(9)}`,
          stageId: i < qualified ? ids[`${org}:q`] : ids[`${org}:n`],
          source: opts.referral ? 'meta_ctwa' : 'meta_form',
        } as any)
        .returning({ id: schema.leads.id });
      await db.insert(schema.metaAdAttributions).values({
        organizationId: org,
        leadId: l.id,
        adId,
        adName: opts.referral ? 'WC | Ad2 Rate Video' : 'Lead - Form Ad',
        adsetId: ADSET,
        adsetName: 'Ad set one',
        source: opts.referral ? 'referral' : 'lead_ads',
        metaLeadId: digits(16),
        formId: opts.referral ? null : digits(15),
        createdTime: ago(opts.daysAgo ?? 10 + (i % 20)),
        qualityFlags: i < (opts.spam ?? 0) ? { spam: true } : {},
        rawPayload: opts.referral
          ? {
              headline: 'Alaska Granite ₹110/sqft se, Ready Stock',
              body: 'Alaska Granite ka rate kya chal raha hai?\nAlaska ₹110/sqft se shuru.',
              media_type: 'video',
              video_url: 'https://cdn.test/v.mp4',
              thumbnail_url: 'https://cdn.test/t.jpg',
            }
          : {},
      });
    }
  }

  beforeAll(async () => {
    await seedOrg(orgA);
    await seedOrg(orgB);
    const [cat] = await db
      .insert(schema.productCategories)
      .values({
        organizationId: orgA,
        name: 'Alaska Granite',
        slug: `alaska-${orgA.slice(0, 6)}`,
      } as any)
      .returning({ id: schema.productCategories.id });
    const [p] = await db
      .insert(schema.products)
      .values({
        organizationId: orgA,
        type: 'product',
        name: 'Alaska Gold',
        slug: `alaska-gold-${orgA.slice(0, 6)}`,
        basePrice: '110',
        pricingType: 'unit',
        unit: 'sqft',
        categoryId: cat.id,
        images: ['https://cdn.test/alaska.jpg'],
        isActive: true,
      } as any)
      .returning({ id: schema.products.id });
    ids.product = p.id;
    await db.insert(schema.productTruthCards).values({
      organizationId: orgA,
      productId: p.id,
      inStock: true,
      stockQty: '40',
      priceAmount: '110',
    });
    await db.insert(schema.businessProfiles).values({
      organizationId: orgA,
      companyName: 'Stone Test',
      description: 'Granite factory, we sell direct from our factory.',
    });
    for (let i = 0; i < 3; i++) {
      await db.insert(schema.sales).values({
        organizationId: orgA,
        saleDate: ago(20 + i)
          .toISOString()
          .slice(0, 10),
        value: '100000',
        valueStanding: 'exact',
        items: [
          {
            productId: p.id,
            name: 'Alaska Gold',
            family: 'Alaska Granite',
            amount: 100000,
          },
        ],
        productFamily: 'Alaska Granite',
        status: 'dispatched',
        source: 'manual',
        sourceId: randomUUID(),
      } as any);
    }
    await leadsFor(orgA, AD_VIDEO, 30, 9, { referral: true });
    await leadsFor(orgA, AD_FORM, 30, 1, { spam: 14 });
    await leadsFor(orgB, AD_B, 25, 5, { referral: true });
    for (const [org, ad, spend] of [
      [orgA, AD_VIDEO, '300'],
      [orgA, AD_FORM, '200'],
      [orgB, AD_B, '100'],
    ] as const) {
      for (let d = 1; d <= 28; d++) {
        await db.insert(schema.metaAdInsightsDaily).values({
          organizationId: org,
          date: ago(d).toISOString().slice(0, 10),
          level: 'ad',
          objectId: ad,
          objectName: 'x',
          spend,
          impressions: 2000,
          clicks: 40,
        });
      }
    }
    graph
      .on('GET', `/${ACT}/ads`, {
        data: [
          {
            id: AD_VIDEO,
            name: 'WC | Ad2 Rate Video',
            status: 'ACTIVE',
            adset_id: ADSET,
            adset: { id: ADSET, name: 'Ad set one' },
            creative: {
              id: digits(15),
              object_type: 'VIDEO',
              video_id: digits(15),
              title: 'Alaska Granite ₹110/sqft se, Ready Stock',
              body: 'Alaska Granite ka rate kya chal raha hai?',
              call_to_action_type: 'WHATSAPP_MESSAGE',
              thumbnail_url: 'https://cdn.test/t.jpg',
            },
          },
        ],
      })
      .on('GET', `/${ACT}/insights`, (call: any) => {
        expect(call.params.time_increment).toBe(7);
        return {
          data: [
            {
              ad_id: AD_VIDEO,
              date_start: '2026-11-16',
              spend: '700',
              impressions: '14000',
              reach: '4000',
              frequency: '3.5',
              clicks: '200',
            },
          ],
        };
      });
  });

  afterAll(async () => {
    for (const org of [orgA, orgB]) {
      await db.execute(
        sql`select set_config('app.current_org_id', ${org}, false)`,
      );
      for (const t of [
        'meta_ad_creatives',
        'meta_creative_weekly',
        'meta_creative_proposals',
        'meta_creative_reports',
        'meta_creative_settings',
        'sales',
        'meta_ad_attributions',
        'meta_ad_insights_daily',
        'product_truth_cards',
        'business_profiles',
        'products',
        'product_categories',
        'leads',
        'lead_stages',
      ]) {
        await db.execute(
          sql`delete from ${sql.identifier(t)} where organization_id = ${org}`,
        );
      }
      await db.execute(sql`delete from organizations where id = ${org}`);
    }
    await client.end();
  });

  it('sync: one creative per ad with tag standings; Meta weekly reach / frequency kept', async () => {
    const r = await service.runSync(orgA, owner);
    expect(r.fromGraph).toBe(true);
    expect(r.ads).toBe(2);
    const video = await repo.creative(orgA, AD_VIDEO);
    expect(video?.tags.format).toMatchObject({
      value: 'video',
      standing: 'source',
      detail: 'graph',
    });
    expect(video?.tags.destination).toMatchObject({
      value: 'whatsapp',
      standing: 'source',
    });
    expect(video?.tags.family).toMatchObject({
      value: 'Alaska Granite',
      standing: 'ai',
    });
    expect(video?.sources).toEqual(
      expect.arrayContaining(['graph', 'referral', 'insights']),
    );
    const form = await repo.creative(orgA, AD_FORM);
    expect(form?.tags.destination).toMatchObject({
      value: 'form',
      standing: 'source',
      detail: 'lead_form',
    });
    const weeks = await repo.weekly(orgA, ago(60));
    expect(
      weeks.find((w) => w.adId === AD_VIDEO && w.weekStart === '2026-11-16'),
    ).toMatchObject({ reach: 4000, frequency: 3.5 });
    expect(ai.generateStructured).not.toHaveBeenCalled();
    expect(graph.calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('a person tag survives the next sync; agents and AI jobs cannot set one', async () => {
    await service.setTag(orgA, owner, AD_FORM, 'format', 'image');
    await expect(
      service.setTag(orgA, agent, AD_FORM, 'format', 'video'),
    ).rejects.toThrow(/owner or admin/);
    await expect(
      service.setTag(orgA, auto, AD_FORM, 'format', 'video'),
    ).rejects.toThrow(/person/);
    await service.runSync(orgA, owner);
    expect((await repo.creative(orgA, AD_FORM))?.tags.format).toMatchObject({
      value: 'image',
      standing: 'person',
      by: owner.userId,
    });
  });

  it('outcomes: spend from the ROI dashboard, funnel milestones, junk, verdicts with minimum samples', async () => {
    const o = await service.overview(orgA, owner);
    const v = o.creatives.find((r) => r.adId === AD_VIDEO)!;
    const f = o.creatives.find((r) => r.adId === AD_FORM)!;
    expect(v.outcome).toMatchObject({ leads: 30, qualified: 9, junk: 0 });
    expect(f.outcome).toMatchObject({ leads: 30, qualified: 1, junk: 14 });
    expect(v.outcome.spend).toBeGreaterThan(7000);
    expect(f.vsRest.junk.verdict).toBe('clearly_worse');
    expect(v.vsRest.qualified.verdict).toMatch(/better/);
    expect(v.vsRest.sale.verdict).toBe('not_enough_data');
    expect(
      o.attributes.some(
        (g) => g.key === 'destination' && g.value === 'whatsapp',
      ),
    ).toBe(true);
    await expect(service.overview(orgA, agent)).rejects.toThrow();
  });

  it('report and proposals: open only, nothing drafted or sent, no model call with the switches off', async () => {
    const r = await service.runReport(orgA, owner, { sync: false });
    expect(r.proposals.made).toBeGreaterThan(0);
    const list = (await service.listProposals(orgA, owner, 'open')).proposals;
    const brief = list.find((p) => p.kind === 'new_creative');
    expect(brief?.brief).toMatchObject({
      productId: ids.product,
      family: 'Alaska Granite',
    });
    expect(list.find((p) => p.kind === 'pause')?.adId).toBe(AD_FORM);
    expect(builder.createDraft).not.toHaveBeenCalled();
    expect(ai.generateStructured).not.toHaveBeenCalled();
    expect(graph.calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    const again = await service.runReport(orgA, owner, { sync: false });
    expect(again.proposals.created).toBe(0);
    expect((await service.latestReport(orgA, owner)).report).toBeTruthy();
  });

  it('accept: only an owner or admin person; makes one Leadhood draft through the builder; once', async () => {
    const p = (await service.listProposals(orgA, owner, 'open')).proposals.find(
      (x) => x.kind === 'new_creative',
    )!;
    await expect(service.accept(orgA, agent, p.id)).rejects.toThrow(
      /owner or admin/,
    );
    await expect(service.accept(orgA, auto, p.id)).rejects.toThrow(/person/);
    const res = await service.accept(orgA, owner, p.id, {
      primaryText: 'Alaska Gold in stock.\nRated 5 stars by every customer.',
    });
    expect(res.draftId).toBeTruthy();
    expect(builder.createDraft).toHaveBeenCalledTimes(1);
    const [, actor, input] = builder.createDraft.mock.calls[0] as any;
    expect(actor).toMatchObject({ userId: owner.userId, role: 'owner' });
    expect(input.spec.creative).toMatchObject({
      sourceType: 'product',
      sourceId: ids.product,
    });
    expect(input.spec.creative.primaryText).not.toMatch(/Rated/);
    await expect(service.accept(orgA, owner, p.id)).rejects.toThrow(
      /already decided/,
    );
    const pause = (
      await service.listProposals(orgA, owner, 'open')
    ).proposals.find((x) => x.kind === 'pause')!;
    const pr = await service.accept(orgA, owner, pause.id);
    expect(pr.draftId).toBeNull();
    expect(builder.createDraft).toHaveBeenCalledTimes(1);
  });

  it("tenant isolation: org B sees only its own ads, never A's proposals", async () => {
    await service.runSync(orgB, owner);
    const o = await service.overview(orgB, owner);
    expect(o.creatives.map((r) => r.adId)).toEqual([AD_B]);
    const aProposal = (await service.listProposals(orgA, owner)).proposals[0];
    await expect(service.accept(orgB, owner, aProposal.id)).rejects.toThrow(
      /not found/,
    );
    await expect(service.dismiss(orgB, owner, aProposal.id)).rejects.toThrow(
      /not found/,
    );
    expect(
      (await service.listProposals(orgB, owner)).proposals.every(
        (p) => p.organizationId === orgB,
      ),
    ).toBe(true);
  });

  it('row-level security: a non-superuser sees only the org in app.current_org_id', async () => {
    const role = 'm3_rls_check';
    await db.execute(
      sql.raw(
        `do $$ begin create role ${role} nologin; exception when duplicate_object then null; end $$`,
      ),
    );
    await db.execute(sql.raw(`grant usage on schema public to ${role}`));
    await db.execute(
      sql.raw(
        `grant select, insert on public.meta_ad_creatives, public.meta_creative_proposals to ${role}`,
      ),
    );
    const rows = await client.begin(async (tx: any) => {
      await tx.unsafe(`set local role ${role}`);
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      const seen =
        await tx`select organization_id from public.meta_ad_creatives`;
      return { seen: seen.map((r: any) => r.organization_id) };
    });
    expect(new Set(rows.seen)).toEqual(new Set([orgB]));
    await expect(
      client.begin(async (tx: any) => {
        await tx.unsafe(`set local role ${role}`);
        await tx`select set_config('app.current_org_id', ${orgB}, true)`;
        await tx`insert into public.meta_ad_creatives (organization_id, ad_id) values (${orgA}, 'x')`;
      }),
    ).rejects.toThrow(/row-level security/);
  });
});
