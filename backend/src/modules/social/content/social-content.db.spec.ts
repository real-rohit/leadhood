import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { SocialPostsService } from '../social-posts.service.js';
import {
  SocialContentService,
  MARKETING_OPS,
} from './social-content.service.js';
import { SocialSpendService } from './social-spend.service.js';

// Explicit, fully migrated test DB only (e.g. `drizzle-kit migrate` on a scratch database).
const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

/**
 * A 3072-d one-hot embedding as the provider returns it. Seeds are taken mod 256 so the
 * stored 256-d prefix keeps them apart: same seed → cosine 1, different seeds → cosine 0.
 */
const vec = (seed: number) => {
  const v = new Array<number>(3072).fill(0);
  v[seed % 256] = 1;
  return v;
};
/** The stored (prefix) form of `vec(seed)`. */
const short = (seed: number) => vec(seed).slice(0, 256);

describeDb('SocialContentService (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const ownerId = randomUUID();
  const fbId = randomUUID();
  const igId = randomUUID();
  const jpgId = randomUUID();
  const pngId = randomUUID();

  const ai = {
    generateStructured: jest.fn(),
    generateEmbedding: jest.fn(),
    // Platform AI settings (System Console): none here, so the org's own settings apply.
    getSettings: jest.fn().mockResolvedValue(null),
  };
  const queue = { add: jest.fn().mockResolvedValue({}) };
  const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
  /** In-memory stand-in for RedisService (get / set NX / the incr-if-exists script). */
  const store = new Map<string, string>();
  const fakeRedis = {
    get: (k: string) => Promise.resolve(store.get(k) ?? null),
    setIfNotExists: (k: string, v: string) => {
      if (store.has(k)) return Promise.resolve(false);
      store.set(k, v);
      return Promise.resolve(true);
    },
    getClient: () => ({
      eval: (_script: string, _n: number, k: string, by: string) => {
        if (!store.has(k)) return Promise.resolve(null);
        store.set(k, String(Number(store.get(k)) + Number(by)));
        return Promise.resolve(store.get(k));
      },
    }),
  };
  const spend = new SocialSpendService({ db } as any, fakeRedis as any);
  const posts = new SocialPostsService(
    { db } as any,
    {} as any,
    notifications as any,
    {} as any,
    {} as any,
  );
  const content = new SocialContentService(
    { db } as any,
    ai as any,
    posts,
    {
      recentInstagramCaptions: jest.fn(),
      recentFacebookPosts: jest.fn(),
    } as any,
    queue as any,
    spend,
  );
  const owner = { userId: ownerId, role: 'owner' };
  const manager = { userId: randomUUID(), role: 'manager' };

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgId}, ${'content-' + orgId}, '{"timezone":"Asia/Kolkata","aiSettings":{"provider":"gemini"}}'::jsonb),
      (${otherOrgId}, ${'content-' + otherOrgId}, '{"aiSettings":{"provider":"gemini"}}'::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${ownerId}, ${orgId}, 'owner')`;
    await client`INSERT INTO business_profiles (organization_id, company_name, industry, description)
      VALUES (${orgId}, 'Stone Studio', 'natural stone', 'Marble and granite showroom in Kishangarh since 1998')`;
    await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type, description)
      VALUES (${orgId}, 'product', 'Statuario Marble 18mm', ${'statuario-' + orgId}, 450, 'unit', 'Italian white marble, polished')`;
    await client`INSERT INTO testimonials (organization_id, title, content)
      VALUES (${orgId}, 'Mehta family kitchen', 'The countertop finish is perfect, installed in two days')`;
    await client`INSERT INTO marketing_materials (id, organization_id, name, media_type, url, mime_type) VALUES
      (${jpgId}, ${orgId}, 'Showroom floor', 'image', 'https://cdn/showroom.jpg', 'image/jpeg'),
      (${pngId}, ${orgId}, 'Logo card', 'image', 'https://cdn/logo.png', 'image/png')`;
    await client`INSERT INTO messenger_instances (id, organization_id, name, page_id, page_access_token, status)
      VALUES (${fbId}, ${orgId}, 'Page', 'PAGE', 'tok', 'CONNECTED')`;
    await client`INSERT INTO instagram_instances (id, organization_id, name, page_access_token, status)
      VALUES (${igId}, ${orgId}, 'IG', 'tok', 'CONNECTED')`;
    // An owner-written published post: the strongest voice signal, and a repetition source.
    await client`INSERT INTO social_posts (organization_id, status, caption, source)
      VALUES (${orgId}, 'published', 'Our Kishangarh showroom is open on Sundays now, 10am to 6pm. Come walk the slabs.', 'user')`;
    // Another org's AI draft that will collide with a "generic" draft below.
    await client`INSERT INTO social_posts (organization_id, status, caption, source, embedding, embedding_model)
      VALUES (${otherOrgId}, 'published', 'generic', 'ai', ${`[${short(7).join(',')}]`}::vector, 'gemini-embedding-2')`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client`DELETE FROM users WHERE id = ${ownerId}`;
    await client.end();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    queue.add.mockResolvedValue({});
  });

  it('returns defaults, lets only owner/admin change the strategy, and normalises it', async () => {
    const profile = await content.getProfile(orgId);
    expect(profile.strategy.postsPerWeek).toBe(3);
    expect(profile.monthlyBudgetUsd).toBe(5);
    expect(
      profile.formats.find((f) => f.id === 'customer_story')?.available,
    ).toBe(true);
    expect(
      profile.formats.find((f) => f.id === 'project_showcase')?.available,
    ).toBe(false);
    expect(profile.formats.find((f) => f.id === 'offer')?.available).toBe(
      false,
    );

    await expect(
      content.updateProfile(orgId, manager, { autoPlan: true }),
    ).rejects.toThrow('owner or an admin');
    const updated = await content.updateProfile(orgId, owner, {
      strategy: {
        hashtags: ['marble', '#Granite', ' #marble '],
        formats: ['product_spotlight', 'nope'],
        postsPerWeek: 2,
      },
      bannedPhrases: ['cheapest', ' cheapest ', ''],
    });
    expect(updated.strategy.hashtags).toEqual(['#marble', '#Granite']);
    expect(updated.strategy.formats).toEqual(['product_spotlight']);
    expect(updated.strategy.postsPerWeek).toBe(2);
    expect(updated.bannedPhrases).toEqual(['cheapest']);
    await content.updateProfile(orgId, owner, { strategy: { formats: [] } });
  });

  it('builds grounded context from the org’s own data only', async () => {
    const ctx = await content.buildContext(orgId);
    expect(ctx.businessName).toBe('Stone Studio');
    expect(ctx.facts.map((f) => `${f.id}:${f.kind}`)).toEqual([
      'B1:business',
      'P1:product',
      'T1:testimonial',
      'M1:material',
      'M2:material',
    ]);
    expect(ctx.facts[1].text).toContain('Price: INR 450/pcs');
    expect(ctx.media.find((m) => m.id === pngId)?.instagramReady).toBe(true);
    expect(ctx.voiceExamples[0]).toMatch(/open on Sundays/);
    expect(ctx.timeZone).toBe('Asia/Kolkata');
    expect(ctx.embeddingModel).toBe('gemini-embedding-2');
  });

  it('drops slop, ungrounded, repeated and cross-org-generic drafts; keeps fixed ones', async () => {
    const ctx = await content.buildContext(orgId);
    ai.generateStructured.mockImplementation((_org: string, op: string) => {
      if (op === MARKETING_OPS.draft) {
        return {
          posts: [
            {
              index: 1,
              caption:
                'Statuario just landed: 18mm, polished, Italian white. Walk the slabs at our showroom this week or message us on WhatsApp.',
              factIds: ['P1'],
              mediaIds: [jpgId],
            },
            {
              index: 2,
              caption:
                'Look no further! Elevate your home with Statuario marble from our showroom, the finest around.',
              factIds: ['P1'],
              mediaIds: [],
            },
            {
              index: 3,
              caption:
                'Quality you can trust, service that makes a difference. Visit us today and see why customers love us.',
              factIds: ['P1'],
              mediaIds: [],
            },
            {
              index: 4,
              caption:
                'Our Kishangarh showroom is open on Sundays now, 10am to 6pm. Come walk the slabs!',
              factIds: ['B1'],
              mediaIds: [],
            },
            {
              index: 5,
              caption:
                'The Mehta family kitchen countertop went in within two days. Their words: the finish is perfect.',
              factIds: ['T1'],
              mediaIds: [],
            },
          ],
        };
      }
      // Critic: fix #2 cleanly; #3 can't be fixed (rewrite still cites nothing it mentions).
      return {
        reviews: [
          { index: 1, specificity: 5, naturalness: 4 },
          {
            index: 2,
            specificity: 3,
            naturalness: 2,
            rewrite:
              'Statuario marble, 18mm and polished, is on the floor at our showroom. Message us on WhatsApp to see a slab.',
          },
          {
            index: 3,
            specificity: 1,
            naturalness: 2,
            rewrite: 'Come visit us today, you will love it.',
          },
          { index: 4, specificity: 4, naturalness: 4 },
          { index: 5, specificity: 5, naturalness: 5 },
        ],
      };
    });
    // #5 embeds onto the other org's vector → "generic".
    ai.generateEmbedding.mockImplementation((_org: string, text: string) =>
      text.includes('Mehta') ? vec(7) : vec(text.length),
    );

    const { drafts, dropped } = await content.generateDrafts(orgId, ctx, [
      { index: 1, format: 'product_spotlight', hook: 'h' },
      { index: 2, format: 'product_spotlight', hook: 'h' },
      { index: 3, format: 'faq_answer', hook: 'h' },
      { index: 4, format: 'team_intro', hook: 'h' },
      { index: 5, format: 'customer_story', hook: 'h' },
    ]);

    expect(drafts.map((d) => d.index)).toEqual([1, 2]);
    expect(drafts[1].caption).toMatch(/^Statuario marble, 18mm/);
    expect(drafts[0].factLabels).toEqual(['Statuario Marble 18mm']);
    expect(drafts[0].mediaIds).toEqual([jpgId]);
    expect(dropped.map((d) => d.format)).toEqual([
      'faq_answer',
      'team_intro',
      'customer_story',
    ]);
    expect(dropped[0].reason).toMatch(/concrete detail/);
    expect(dropped[1].reason).toBe('Too close to a recent post');
    expect(dropped[2].reason).toBe(
      'Reads like a generic post other businesses publish',
    );
    // Org data and rules reach the writer; the critic runs on the cheaper model.
    const [, , writerPrompt, , system] = ai.generateStructured.mock.calls[0];
    expect(writerPrompt).toContain('[P1] (product) Statuario Marble 18mm');
    expect(writerPrompt).toContain('open on Sundays');
    expect(system).toContain('"look no further"');
    expect(system).toContain('"cheapest"');
    expect(ai.generateStructured.mock.calls[1][5]).toBe('low');
  });

  it('plans a run: saves approved-format drafts as pending posts on the accounts that can take them', async () => {
    const run = await content.startPlanRun(orgId, { days: 7, count: 2 });
    expect(run).toMatchObject({ status: 'running', requested: 2 });
    expect(queue.add).toHaveBeenCalledWith(
      'plan',
      { organizationId: orgId, runId: run.id, days: 7, count: 2 },
      expect.objectContaining({ jobId: `social-plan-${run.id}` }),
    );
    await expect(content.startPlanRun(orgId, {})).rejects.toThrow(
      'already being written',
    );

    ai.generateStructured.mockImplementation((_org: string, op: string) =>
      op === MARKETING_OPS.draft
        ? {
            posts: [
              {
                index: 1,
                caption:
                  'Statuario 18mm slabs, polished, now on our showroom floor. Message us to book a viewing this week.',
                factIds: ['P1'],
                mediaIds: [jpgId],
              },
              {
                index: 2,
                caption:
                  'The Mehta family kitchen: countertop installed in two days, and they call the finish perfect.',
                factIds: ['T1'],
                mediaIds: [pngId],
              },
            ],
          }
        : { reviews: [] },
    );
    ai.generateEmbedding.mockImplementation((_org: string, text: string) =>
      vec(100 + text.length),
    );

    await content.runPlan(orgId, run.id, 7, 2);

    const saved = await db
      .select()
      .from(schema.socialPosts)
      .where(
        and(
          eq(schema.socialPosts.organizationId, orgId),
          eq(schema.socialPosts.source, 'ai'),
        ),
      );
    expect(saved).toHaveLength(2);
    for (const p of saved) {
      expect(p.status).toBe('pending_approval');
      expect(p.metadata).toMatchObject({
        aiOriginal: p.caption,
        runId: run.id,
      });
      expect(p.embeddingModel).toBe('gemini-embedding-2');
      expect(p.scheduledAt!.getTime()).toBeGreaterThan(Date.now());
    }
    const targetsOf = async (caption: string) => {
      const post = saved.find((p) => p.caption.startsWith(caption))!;
      return (
        await db
          .select()
          .from(schema.socialPostTargets)
          .where(eq(schema.socialPostTargets.postId, post.id))
      )
        .map((t) => t.channel)
        .sort();
    };
    expect(await targetsOf('Statuario')).toEqual(['facebook', 'instagram']);
    // PNG photo: converted to JPEG when it is published, so Instagram takes it too.
    expect(await targetsOf('The Mehta')).toEqual(['facebook', 'instagram']);

    const profile = await content.getProfile(orgId);
    expect(profile.lastRun).toMatchObject({
      id: run.id,
      status: 'done',
      created: 2,
      dropped: [],
    });
    expect(notifications.createNotification).toHaveBeenCalledWith(
      orgId,
      ownerId,
      'AI drafted social posts',
      '2 new posts are waiting for your approval.',
      'workflow_alert',
      expect.objectContaining({ event: 'social_ai_drafts' }),
    );
  });

  it('records a failed run instead of throwing', async () => {
    await client`UPDATE social_content_profiles SET last_run = NULL WHERE organization_id = ${orgId}`;
    const run = await content.startPlanRun(orgId, { count: 1 });
    ai.generateStructured.mockRejectedValue(new Error('provider down'));
    await content.runPlan(orgId, run.id, 7, 1);
    expect((await content.getProfile(orgId)).lastRun).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('The AI did not respond'),
    });
  });

  it('enforces the monthly marketing budget from logged AI cost', async () => {
    await client`INSERT INTO ai_usage_logs (organization_id, provider, model, operation_type, cost_estimate)
      VALUES (${orgId}, 'gemini', 'm', ${MARKETING_OPS.draft}, '3.10'),
             (${orgId}, 'gemini', 'm', ${MARKETING_OPS.critic}, '2.00'),
             (${orgId}, 'gemini', 'm', 'ai_reply', '50')`;
    // Earlier tests already cached this month's total (0); logged usage arrives as events.
    expect(await content.monthSpend(orgId)).toBe(0);
    for (const [op, cost] of [
      [MARKETING_OPS.draft, '3.10'],
      [MARKETING_OPS.critic, '2.00'],
      ['ai_reply', '50'],
    ]) {
      await spend.onUsageLogged({
        organizationId: orgId,
        log: { operationType: op, costEstimate: cost },
      });
    }
    expect(await content.monthSpend(orgId)).toBeCloseTo(5.1);
    // Cache lost (Redis restart): re-seeded from the usage logs.
    store.clear();
    expect(await content.monthSpend(orgId)).toBeCloseTo(5.1);
    await expect(content.draftOne(orgId, {})).rejects.toThrow(
      'budget is used up',
    );
    await content.updateProfile(orgId, owner, { monthlyBudgetUsd: 0 });
    await expect(content.startPlanRun(orgId, {})).rejects.toThrow(
      'budget is 0',
    );
    await content.updateProfile(orgId, owner, { monthlyBudgetUsd: 20 });
  });

  it('writes one composer draft from a brief and lint-checks rewrites', async () => {
    ai.generateStructured.mockImplementation((_org: string, op: string) => {
      if (op === MARKETING_OPS.draft) {
        return {
          posts: [
            {
              index: 1,
              caption:
                'Sunday hours at the Kishangarh showroom are 10 to 6 from this week — bring your floor plan.',
              factIds: ['B1'],
              mediaIds: [],
            },
          ],
        };
      }
      if (op === MARKETING_OPS.rewrite)
        return { caption: 'Look no further: Sunday hours, 10 to 6.' };
      return { reviews: [] };
    });
    ai.generateEmbedding.mockResolvedValue(vec(2000));
    const draft = await content.draftOne(orgId, {
      brief: 'new Sunday timings',
      format: 'team_intro',
    });
    expect(draft).toMatchObject({
      format: 'team_intro',
      factLabels: ['Stone Studio'],
    });
    expect(ai.generateStructured.mock.calls[0][2]).toContain(
      "Owner's brief: new Sunday timings",
    );

    const rewritten = await content.rewrite(orgId, {
      caption: draft.caption,
      instruction: 'shorter',
    });
    expect(rewritten.issues[0]).toMatch(/look no further/);
  });

  it('shows a composer draft that fails the checks with the reason, instead of refusing', async () => {
    ai.generateStructured.mockImplementation((_org: string, op: string) =>
      op === MARKETING_OPS.draft
        ? {
            posts: [
              {
                index: 1,
                caption:
                  'Our Kishangarh showroom is open on Sundays now, 10am to 6pm. Come walk the slabs!',
                factIds: ['B1'],
                mediaIds: [jpgId],
              },
            ],
          }
        : { reviews: [] },
    );
    const draft = await content.draftOne(orgId, { format: 'team_intro' });
    expect(draft).toMatchObject({
      format: 'team_intro',
      mediaIds: [jpgId],
      issues: ['Too close to a recent post'],
    });
  });

  it('works for a services business with no profile and no connected accounts', async () => {
    const svcOrg = randomUUID();
    await client`INSERT INTO organizations (id, slug) VALUES (${svcOrg}, 'glow-salon-jaipur')`;
    await client`INSERT INTO products (organization_id, type, name, slug, base_price, pricing_type, unit, description)
      VALUES (${svcOrg}, 'service', 'Bridal makeup package', ${'bridal-' + svcOrg}, 15000, 'fixed', 'hour', 'HD makeup with trial'),
             (${svcOrg}, 'service', 'Hair spa membership', ${'spa-' + svcOrg}, 2500, 'recurring', 'month', 'Four sessions a month')`;
    try {
      const ctx = await content.buildContext(svcOrg);
      expect(ctx.businessName).toBe('Glow Salon Jaipur');
      expect(ctx.timeZone).toBe('Asia/Kolkata');
      const texts = ctx.facts.map((f) => f.text).join(' | ');
      expect(texts).toContain('Price: INR 15000');
      expect(texts).not.toContain('15000/hour');
      expect(texts).toContain('Price: INR 2500 (recurring, per month)');
      const profile = await content.getProfile(svcOrg);
      expect(
        profile.formats.filter((f) => f.available).map((f) => f.id),
      ).toEqual([
        'product_spotlight',
        'how_to_tip',
        'myth_vs_fact',
        'faq_answer',
      ]);
      // No Facebook/Instagram connected: refuse before spending anything on AI.
      await expect(content.startPlanRun(svcOrg, {})).rejects.toThrow(
        'Connect a Facebook Page',
      );
      expect(queue.add).not.toHaveBeenCalled();
    } finally {
      await client`DELETE FROM organizations WHERE id = ${svcOrg}`;
    }
  });

  it('keeps manual voice examples deduplicated and owner-only', async () => {
    await expect(
      content.addVoiceExamples(orgId, manager, ['x'.repeat(30)], 'manual'),
    ).rejects.toThrow();
    const r = await content.addVoiceExamples(
      orgId,
      owner,
      [
        'We cut every slab to your drawing.',
        'we cut every slab to your drawing.',
        'short',
      ],
      'manual',
    );
    expect(r).toEqual({ added: 1, total: 1 });
    const after = await content.removeVoiceExample(orgId, owner, 0);
    expect(after.voiceExamples).toEqual([]);
  });
  it('drafts an operations update as a post with the update’s own photos, never internal details', async () => {
    const photoId = randomUUID();
    await client`INSERT INTO marketing_materials (id, organization_id, name, media_type, url, mime_type, is_active)
      VALUES (${photoId}, ${orgId}, 'Block arrival 2026-10-25', 'image', 'https://cdn/block.jpg', 'image/jpeg', false)`;
    const submissionId = randomUUID();
    ai.generateStructured.mockImplementation(
      (_org: string, op: string, prompt: string) =>
        op === MARKETING_OPS.draft
          ? {
              posts: [
                {
                  index: 1,
                  caption:
                    `A fresh 42 cft Statuario block just reached our Kishangarh yard. Message us to see it before it is cut. ${prompt.includes('Do not mention what we paid') ? '' : 'x'}`.trim(),
                  factIds: ['U1'],
                  mediaIds: [jpgId],
                },
              ],
            }
          : { reviews: [] },
    );
    ai.generateEmbedding.mockImplementation(() => vec(201));

    const out = await content.draftFromOperations(orgId, {
      formName: 'Block arrival',
      lines: ['Stone name: Statuario', 'Block size: 42 cft'],
      materialIds: [photoId],
      submissionId,
      formId: randomUUID(),
    });
    expect(out.postId).toBeTruthy();
    const [prompt] = ai.generateStructured.mock.calls
      .filter(([, op]) => op === MARKETING_OPS.draft)
      .map(([, , p]) => p as string);
    expect(prompt).toContain('Stone name: Statuario; Block size: 42 cft');
    const [post] = await db
      .select()
      .from(schema.socialPosts)
      .where(eq(schema.socialPosts.id, out.postId!));
    expect(post.status).toBe('pending_approval');
    expect(post.caption).toMatch(/^A fresh 42 cft Statuario block/);
    // The update's photo, not the library photo the AI picked.
    expect(post.media.map((m) => m.marketingMaterialId)).toEqual([photoId]);
    expect(post.metadata).toMatchObject({
      origin: 'operations',
      submissionId,
      runId: `ops:${submissionId}`,
    });
    expect(notifications.createNotification).toHaveBeenCalled();
  });
});
