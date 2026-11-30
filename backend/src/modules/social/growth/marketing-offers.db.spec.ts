import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray, lte } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { SocialPostsService } from '../social-posts.service.js';
import { SocialContentService } from '../content/social-content.service.js';
import {
  SocialSpendService,
  MARKETING_OPS,
} from '../content/social-spend.service.js';
import {
  MarketingOffersService,
  isLiveAt,
  offerFactText,
  offerState,
} from './marketing-offers.service.js';

const url = process.env.SOCIAL_TEST_DATABASE_URL;

/**
 * claimDuePosts() takes every org's due posts; with test files running in parallel on one
 * database that would grab another file's posts. Claim only this file's org's posts instead.
 */
async function claimOwn(database: any, organizationId: string): Promise<void> {
  await database
    .update(schema.socialPosts)
    .set({ status: 'publishing', updatedAt: new Date() })
    .where(
      and(
        eq(schema.socialPosts.organizationId, organizationId),
        inArray(schema.socialPosts.status, ['scheduled', 'publishing']),
        lte(schema.socialPosts.scheduledAt, new Date()),
      ),
    );
}
const describeDb = url ? describe : describe.skip;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('offer rules', () => {
  const base = {
    status: 'active' as const,
    startsAt: new Date('2026-10-01'),
    endsAt: new Date('2026-10-31'),
  };
  it('knows when an offer is on', () => {
    expect(offerState(base, new Date('2026-09-30'))).toBe('upcoming');
    expect(offerState(base, new Date('2026-10-15'))).toBe('live');
    expect(offerState(base, new Date('2026-10-31'))).toBe('ended');
    expect(
      offerState({ ...base, status: 'archived' }, new Date('2026-10-15')),
    ).toBe('archived');
    expect(isLiveAt({ ...base, endsAt: null }, new Date('2030-01-01'))).toBe(
      true,
    );
  });

  it('tells the AI the end date and flags the last days', () => {
    const offer = {
      title: '10% off Statuario',
      details: 'Min 500 sq ft',
      occasion: 'Diwali',
      endsAt: new Date('2026-10-31T18:00:00Z'),
    };
    expect(
      offerFactText(offer, new Date('2026-10-20T00:00:00Z'), 'Asia/Kolkata'),
    ).toBe(
      '10% off Statuario. Min 500 sq ft. Occasion: Diwali. Valid till 31 Oct',
    );
    expect(
      offerFactText(offer, new Date('2026-10-30T00:00:00Z'), 'Asia/Kolkata'),
    ).toContain('last 2 day(s)');
  });
});

describeDb('dated offers (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const ownerId = randomUUID();
  const fbId = randomUUID();
  const owner = { userId: ownerId, role: 'owner' };

  const offers = new MarketingOffersService({ db } as any);
  const publisher = {
    publishFacebook: jest
      .fn()
      .mockResolvedValue({ externalId: 'FB', permalink: null }),
  };
  const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
  const posts = new SocialPostsService(
    { db } as any,
    publisher as any,
    notifications as any,
    {} as any,
    {} as any,
    undefined,
    offers,
  );
  const ai = {
    generateStructured: jest.fn(),
    generateEmbedding: jest.fn().mockResolvedValue(null),
  };
  const store = new Map<string, string>();
  const redis = {
    get: (k: string) => Promise.resolve(store.get(k) ?? null),
    setIfNotExists: () => Promise.resolve(true),
    getClient: () => ({ eval: () => Promise.resolve(null) }),
  };
  const content = new SocialContentService(
    { db } as any,
    ai as any,
    posts,
    {
      recentInstagramCaptions: jest.fn(),
      recentFacebookPosts: jest.fn(),
    } as any,
    { add: jest.fn().mockResolvedValue({}) } as any,
    new SocialSpendService({ db } as any, redis as any),
    undefined,
    offers,
  );

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgId}, ${'offers-' + orgId}, '{"timezone":"Asia/Kolkata","aiSettings":{"provider":"gemini"}}'::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${ownerId}, ${orgId}, 'owner')`;
    await client`INSERT INTO business_profiles (organization_id, company_name, industry, description)
      VALUES (${orgId}, 'Stone Studio', 'natural stone', 'Marble showroom in Kishangarh')`;
    await client`INSERT INTO messenger_instances (id, organization_id, name, page_id, page_access_token, status)
      VALUES (${fbId}, ${orgId}, 'Page', 'PAGE', 'tok', 'CONNECTED')`;
    await client`INSERT INTO social_content_profiles (organization_id, strategy)
      VALUES (${orgId}, ${JSON.stringify({ currentOffers: 'Free cutting on all granite orders' })}::jsonb)`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client`DELETE FROM users WHERE id = ${ownerId}`;
    await client.end();
  });

  it('turns the old "Current offers" note into an offer once, then clears the note', async () => {
    const list = await offers.list(orgId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      title: 'Free cutting on all granite orders',
      endsAt: null,
      state: 'live',
    });
    const [profile] = await db
      .select({ strategy: schema.socialContentProfiles.strategy })
      .from(schema.socialContentProfiles)
      .where(eq(schema.socialContentProfiles.organizationId, orgId));
    expect(profile.strategy.currentOffers).toBe('');
    expect(await offers.list(orgId)).toHaveLength(1);
  });

  it('lets only the owner or an admin set offers, and checks the dates', async () => {
    await expect(
      offers.create(orgId, { userId: null, role: 'manager' }, { title: 'x' }),
    ).rejects.toThrow(/owner or an admin/);
    await expect(offers.create(orgId, owner, { title: '' })).rejects.toThrow(
      /title/,
    );
    const now = Date.now();
    await expect(
      offers.create(orgId, owner, {
        title: 'Bad',
        startsAt: new Date(now).toISOString(),
        endsAt: new Date(now - DAY).toISOString(),
      }),
    ).rejects.toThrow(/end after it starts/);

    await offers.create(orgId, owner, {
      title: 'Next month sale',
      startsAt: new Date(now + 20 * DAY).toISOString(),
    });
    const ended = await offers.create(orgId, owner, {
      title: 'Old sale',
      startsAt: new Date(now - 10 * DAY).toISOString(),
      endsAt: new Date(now - DAY).toISOString(),
    });
    expect(ended.state).toBe('ended');
    const live = await offers.liveOffers(orgId);
    expect(live.map((o) => o.title)).toEqual([
      'Free cutting on all granite orders',
    ]);
  });

  it('gives the AI each live offer as a fact with its end date', async () => {
    await offers.create(orgId, owner, {
      title: '10% off Statuario',
      details: 'Minimum 500 sq ft',
      endsAt: new Date(Date.now() + 2 * HOUR).toISOString(),
    });
    const ctx = await content.buildContext(orgId);
    const offerFacts = ctx.facts.filter((f) => f.kind === 'offer');
    expect(offerFacts.map((f) => f.label)).toEqual(
      expect.arrayContaining([
        'Offer: 10% off Statuario',
        'Offer: Free cutting on all granite orders',
      ]),
    );
    expect(offerFacts.find((f) => f.label.includes('Statuario'))!.text).toMatch(
      /Minimum 500 sq ft\. Valid till .* last 1 day/,
    );
    expect(ctx.available.has('offer')).toBe(true);
  });

  it('never schedules an offer post for after the offer ends', async () => {
    const ctx = await content.buildContext(orgId);
    const statuarioFact = ctx.facts.find(
      (f) => f.label === 'Offer: 10% off Statuario',
    )!.id;
    const run = await content.startPlanRun(orgId, { days: 7, count: 1 });
    ai.generateStructured.mockImplementation((_o: string, op: string) =>
      op === MARKETING_OPS.draft
        ? {
            posts: [
              {
                index: 1,
                caption:
                  '10% off Statuario this week at Stone Studio — minimum 500 sq ft. Message us to book.',
                factIds: [statuarioFact],
                mediaIds: [],
              },
            ],
          }
        : { reviews: [] },
    );
    await content.runPlan(orgId, run.id, 7, 1);
    const profile = await content.getProfile(orgId);
    // The first slot is tomorrow or later; the offer ends in 2 hours.
    expect(profile.lastRun).toMatchObject({
      status: 'done',
      created: 0,
      dropped: [
        expect.objectContaining({
          reason: 'The offer ends before this post would go out',
        }),
      ],
    });
  });

  it('stops a scheduled post that announces an offer once the offer is stopped', async () => {
    const [offer] = await offers
      .liveOffers(orgId)
      .then((l) => l.filter((o) => o.title.startsWith('Free cutting')));
    const post = await posts.create(orgId, owner, {
      caption: 'Free cutting on all granite orders this month!',
      targets: [{ channel: 'facebook', instanceId: fbId }],
    });
    await db
      .update(schema.socialPosts)
      .set({ metadata: { offerIds: [offer.id] } })
      .where(eq(schema.socialPosts.id, post.id));

    await offers.archive(orgId, owner, offer.id);
    await posts.submit(orgId, owner, post.id);
    await claimOwn(db, orgId);
    expect(await posts.publishPost(post.id)).toEqual({ status: 'failed' });
    expect(publisher.publishFacebook).not.toHaveBeenCalled();
    const [target] = await db
      .select()
      .from(schema.socialPostTargets)
      .where(and(eq(schema.socialPostTargets.postId, post.id)));
    expect(target.error).toMatch(
      /offer "Free cutting on all granite orders" has ended or was stopped/,
    );
  });
});
