import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray, lte } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { SocialPostsService } from '../social-posts.service.js';
import { MarketingLinksService } from './marketing-links.service.js';
import { SocialPerformanceService } from './social-performance.service.js';
import { SocialGrowthService } from './social-growth.service.js';

// Explicit, fully migrated test DB only.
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

describeDb('G1 growth loop (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const ownerId = randomUUID();
  const fbId = randomUUID();
  const igId = randomUUID();
  const wonStageId = randomUUID();
  const openStageId = randomUUID();

  const claimed = new Set<string>();
  const redis = {
    setIfNotExists: async (key: string) => {
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    },
  };
  const config = {
    get: (k: string) =>
      k === 'API_PUBLIC_URL' ? 'https://api.example.com' : undefined,
  };
  const links = new MarketingLinksService(
    { db } as any,
    redis as any,
    config as any,
  );
  const performance = new SocialPerformanceService({ db } as any);
  const publisher = {
    publishFacebook: jest
      .fn()
      .mockResolvedValue({ externalId: 'FB_1', permalink: 'https://fb/1' }),
    publishInstagram: jest.fn().mockResolvedValue({
      externalId: 'IG_MEDIA_1',
      permalink: 'https://ig/1',
    }),
  };
  const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
  const service = new SocialPostsService(
    { db } as any,
    publisher as any,
    notifications as any,
    {} as any,
    {} as any,
    links,
  );
  const owner = { userId: ownerId, role: 'owner' };

  const publishNow = async (
    caption: string,
    extra: Record<string, unknown> = {},
  ) => {
    const post = await service.create(orgId, owner, {
      caption,
      targets: [
        { channel: 'facebook', instanceId: fbId },
        { channel: 'instagram', instanceId: igId },
      ],
      media: [],
      ...extra,
    } as any);
    // Instagram needs media; give the post a JPEG straight in the row.
    await db
      .update(schema.socialPosts)
      .set({
        media: [
          {
            url: 'https://cdn/a.jpg',
            mediaType: 'image',
            mimeType: 'image/jpeg',
          },
        ],
      })
      .where(eq(schema.socialPosts.id, post.id));
    await service.submit(orgId, owner, post.id);
    await claimOwn(db, orgId);
    await service.publishPost(post.id);
    return post.id;
  };

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES
      (${orgId}, ${'growth-' + orgId}), (${otherOrgId}, ${'growth-' + otherOrgId})`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${ownerId}, ${orgId}, 'owner')`;
    await client`INSERT INTO business_profiles (organization_id, company_name) VALUES (${orgId}, 'Stone Expert')`;
    await client`INSERT INTO messenger_instances (id, organization_id, name, page_id, page_access_token, status)
      VALUES (${fbId}, ${orgId}, 'Page', 'PAGE1', 'tok', 'CONNECTED')`;
    await client`INSERT INTO instagram_instances (id, organization_id, name, instagram_account_id, page_access_token, status)
      VALUES (${igId}, ${orgId}, 'IG', 'IGU', 'tok', 'CONNECTED')`;
    await client`INSERT INTO lead_stages (id, organization_id, name, kind) VALUES
      (${openStageId}, ${orgId}, 'New', 'open'), (${wonStageId}, ${orgId}, 'Won', 'won')`;
    await client`UPDATE organizations SET settings = '{"social":{"whatsappNumber":"98765 43210"}}'::jsonb WHERE id = ${orgId}`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client`DELETE FROM users WHERE id = ${ownerId}`;
    await client.end();
  });

  let postId = '';
  let fbCode = '';
  let igCode = '';

  it('adds a tracked WhatsApp line to each channel at publish (number written out on Instagram)', async () => {
    postId = await publishNow('New Statuario slabs in the yard');
    const fbCaption = publisher.publishFacebook.mock.calls[0][1] as string;
    const igCaption = publisher.publishInstagram.mock.calls[0][1] as string;
    expect(fbCaption).toMatch(
      /^New Statuario slabs in the yard\n\nChat with us on WhatsApp: https:\/\/api\.example\.com\/api\/r\/[A-Z2-9]{5}$/,
    );
    expect(igCaption).toMatch(
      /WhatsApp us on \+91 98765 43210 and mention ref [A-Z2-9]{5}$/,
    );

    const rows = await db
      .select()
      .from(schema.marketingLinks)
      .where(eq(schema.marketingLinks.socialPostId, postId));
    expect(rows).toHaveLength(2);
    fbCode = rows.find((r) => r.channel === 'facebook')!.code;
    igCode = rows.find((r) => r.channel === 'instagram')!.code;
    expect(rows[0]).toMatchObject({
      phoneDigits: '919876543210',
      kind: 'social_post',
    });
    expect(rows[0].message).toMatch(
      /^Hi Stone Expert, I saw your (Facebook|Instagram) post/,
    );
  });

  it('counts a click once per visitor and opens WhatsApp with the ref kept in the message', async () => {
    const target = await links.click(fbCode.toLowerCase(), {
      ip: '1.2.3.4',
      userAgent: 'phone',
    });
    expect(target).toContain('https://wa.me/919876543210?text=');
    expect(decodeURIComponent(target!.split('text=')[1])).toMatch(
      new RegExp(`\\(ref ${fbCode}\\)$`),
    );
    await links.click(fbCode, { ip: '1.2.3.4', userAgent: 'phone' }); // same visitor
    await links.click(fbCode, { ip: '5.6.7.8', userAgent: 'other' });
    const [link] = await db
      .select()
      .from(schema.marketingLinks)
      .where(eq(schema.marketingLinks.code, fbCode));
    expect(link.clicks).toBe(2);
    expect(await links.click('ZZZZZ', { ip: 'x' })).toBeNull();
  });

  it('attributes the first message carrying the ref, once, and only within the same org', async () => {
    const [lead] = await db
      .insert(schema.leads)
      .values({
        organizationId: orgId,
        name: 'Anil',
        stageId: openStageId,
        value: '0.00',
      })
      .returning({ id: schema.leads.id });
    const [otherLead] = await db
      .insert(schema.leads)
      .values({ organizationId: otherOrgId, name: 'Other' })
      .returning({ id: schema.leads.id });

    expect(
      await links.attributeFromMessage({
        organizationId: otherOrgId,
        leadId: otherLead.id,
        text: `hi (ref ${fbCode})`,
        isNewLead: true,
      }),
    ).toBe(false);
    expect(
      await links.attributeFromMessage({
        organizationId: orgId,
        leadId: lead.id,
        text: 'just hi',
        isNewLead: true,
      }),
    ).toBe(false);
    expect(
      await links.attributeFromMessage({
        organizationId: orgId,
        leadId: lead.id,
        text: `Hi Stone Expert, I saw your Facebook post (ref ${fbCode})`,
        isNewLead: true,
      }),
    ).toBe(true);
    // A later message with another ref doesn't move the first touch.
    expect(
      await links.attributeFromMessage({
        organizationId: orgId,
        leadId: lead.id,
        text: `ref ${igCode}`,
        isNewLead: false,
      }),
    ).toBe(false);

    const [attr] = await db
      .select()
      .from(schema.marketingAttributions)
      .where(eq(schema.marketingAttributions.leadId, lead.id));
    expect(attr).toMatchObject({
      code: fbCode,
      channel: 'facebook',
      socialPostId: postId,
      leadState: 'new_lead',
    });

    // The deal is won for ₹1,20,000.
    await db
      .update(schema.leads)
      .set({ stageId: wonStageId, value: '120000.00' })
      .where(eq(schema.leads.id, lead.id));
  });

  it('shows clicks, enquiries, won deals and revenue per post, with Instagram reach', async () => {
    await client`INSERT INTO instagram_media (organization_id, instance_id, media_id, reach, likes, saves, total_interactions)
      VALUES (${orgId}, ${igId}, 'IG_MEDIA_1', 900, 40, 12, 60)`;
    const out = await performance.overview(orgId, 30);
    expect(out.totals).toMatchObject({
      posts: 1,
      clicks: 2,
      enquiries: 1,
      won: 1,
      revenue: 120000,
      reach: 900,
      interactions: 60,
    });
    expect(out.byChannel[0]).toMatchObject({
      channel: 'facebook',
      enquiries: 1,
      revenue: 120000,
    });
    const ig = out.posts[0].channels.find((c) => c.channel === 'instagram')!;
    expect(ig).toMatchObject({ reach: 900, saves: 12, linkCode: igCode });
    expect(out.hasInstagramInsights).toBe(true);
    expect((await performance.overview(otherOrgId, 30)).totals.posts).toBe(0);
  });

  it('publishes without the link when the post or the org turns it off', async () => {
    publisher.publishFacebook.mockClear();
    await publishNow('No link here', { trackedLink: false });
    expect(publisher.publishFacebook.mock.calls[0][1]).toBe('No link here');

    publisher.publishFacebook.mockClear();
    await service.updateSettings(orgId, owner, { trackedLinks: false });
    await publishNow('Org switched it off');
    expect(publisher.publishFacebook.mock.calls[0][1]).toBe(
      'Org switched it off',
    );
    await service.updateSettings(orgId, owner, { trackedLinks: true });
    await expect(
      service.updateSettings(orgId, owner, { whatsappNumber: '12' }),
    ).rejects.toThrow(/country code/);
  });

  it('gives the website one ref code and counts its chats and form leads', async () => {
    const code = await links.siteRefCode(orgId);
    expect(await links.siteRefCode(orgId)).toBe(code);
    const [chatLead] = await db
      .insert(schema.leads)
      .values({ organizationId: orgId, name: 'Site chat' })
      .returning({ id: schema.leads.id });
    await links.attributeFromMessage({
      organizationId: orgId,
      leadId: chatLead.id,
      text: `Hi, I found you on your website (Home). (ref ${code})`,
      isNewLead: true,
    });
    await db
      .insert(schema.leads)
      .values({ organizationId: orgId, name: 'Form', source: 'website' });
    const out = await performance.overview(orgId, 30);
    expect(out.website.enquiries).toBe(2);
  });

  it("counts chats from the button on the business's own website separately", async () => {
    const link = await links.ownWebsiteLink(orgId, 'Stone Co');
    expect((await links.ownWebsiteLink(orgId, 'Stone Co'))?.code).toBe(
      link?.code,
    );
    const [lead] = await db
      .insert(schema.leads)
      .values({ organizationId: orgId, name: 'Own site chat' })
      .returning({ id: schema.leads.id });
    await links.attributeFromMessage({
      organizationId: orgId,
      leadId: lead.id,
      text: `Hi (ref ${link!.code})`,
      isNewLead: true,
    });
    const out = await performance.overview(orgId, 30);
    expect(out.ownWebsite.enquiries).toBe(1);
    expect(out.website.enquiries).toBe(2);
    // The enquiry form on their own site (G7.5) counts there too, not as the Leadhood site.
    await db.insert(schema.leads).values({
      organizationId: orgId,
      name: 'Own form',
      source: 'own_website',
    });
    const after = await performance.overview(orgId, 30);
    expect(after.ownWebsite.enquiries).toBe(2);
    expect(after.website.enquiries).toBe(2);
  });

  describe('learning, account check and weekly brief (G1.3–G1.4)', () => {
    const ai = { generateStructured: jest.fn() };
    const content = {
      assertBudget: jest.fn().mockResolvedValue(undefined),
      getProfile: jest
        .fn()
        .mockResolvedValue({ strategy: { language: 'Hinglish' } }),
    };
    const growth = new SocialGrowthService(
      { db } as any,
      redis as any,
      ai as any,
      notifications as any,
      service,
      content as any,
      links,
      performance,
    );

    it('learns from this business: its best post becomes a writer example', async () => {
      const learned = await performance.learning(orgId);
      expect(learned.measuredPosts).toBeGreaterThanOrEqual(1);
      expect(learned.topPosts[0]).toMatchObject({
        caption: 'New Statuario slabs in the yard',
        enquiries: 1,
        won: 1,
      });
      expect(learned.formatFactors).toEqual({}); // too few posts to move weights yet
      expect(learned.timeZone).toBeTruthy();
    });

    it('checks the account and says what to fix', async () => {
      const audit = await growth.audit(orgId);
      const ids = audit.findings.map((f) => f.id);
      expect(ids).not.toContain('no_accounts');
      expect(ids).toEqual(
        expect.arrayContaining([
          'profile_missing',
          'no_product_photos',
          'no_website',
        ]),
      );
      expect(audit.score).toBeLessThan(100);
    });

    it('words the brief with the org AI, in its language, from real numbers only', async () => {
      ai.generateStructured.mockResolvedValueOnce({
        headline: 'Is hafte 1 enquiry aur 1 sale aayi.',
        worked: ['Statuario post'],
        improve: [],
        actions: ['Customer story daalo', 'x', 'y', 'z'],
      });
      const brief = await growth.generateBrief(orgId);
      expect(brief).toMatchObject({
        source: 'ai',
        summary: { headline: 'Is hafte 1 enquiry aur 1 sale aayi.' },
      });
      expect(brief!.summary.actions).toHaveLength(3);
      const [, op, prompt] = ai.generateStructured.mock.calls[0];
      expect(op).toBe('marketing_weekly_brief');
      expect(prompt).toContain('Language: Hinglish');
      expect(prompt).toContain('"revenue":120000');
      expect(brief!.metrics.current).toMatchObject({
        enquiries: 1,
        won: 1,
        revenue: 120000,
      });
    });

    it('falls back to plain wording when the AI is unavailable, and keeps one brief per week', async () => {
      ai.generateStructured.mockRejectedValueOnce(new Error('provider down'));
      const brief = await growth.generateBrief(orgId);
      expect(brief!.source).toBe('template');
      expect(brief!.summary.headline).toContain('1 enquiry');
      const rows = await db
        .select()
        .from(schema.socialWeeklyBriefs)
        .where(eq(schema.socialWeeklyBriefs.organizationId, orgId));
      expect(rows).toHaveLength(1);
      expect((await growth.latestBrief(orgId))?.source).toBe('template');
    });

    it('lets only owners/admins refresh, and not more than every 10 minutes', async () => {
      await expect(
        growth.refreshBrief(orgId, { role: 'manager' }),
      ).rejects.toThrow(/owner or an admin/);
      ai.generateStructured.mockClear();
      ai.generateStructured.mockResolvedValue({
        headline: 'H',
        worked: [],
        improve: [],
        actions: [],
      });
      await growth.refreshBrief(orgId, { role: 'owner' });
      await growth.refreshBrief(orgId, { role: 'owner' });
      expect(ai.generateStructured).toHaveBeenCalledTimes(1);
    });

    it('Monday job: briefs and notifies orgs with activity, skips the rest', async () => {
      notifications.createNotification.mockClear();
      expect(await growth.generateBrief(otherOrgId)).toBeNull();
      const made = await growth.weeklyBriefsDue();
      expect(made).toBeGreaterThanOrEqual(1);
      expect(notifications.createNotification).toHaveBeenCalledWith(
        orgId,
        ownerId,
        'Your weekly marketing brief',
        expect.any(String),
        'workflow_alert',
        expect.objectContaining({ link: '/dashboard/social?tab=performance' }),
      );
      const other = await db
        .select()
        .from(schema.socialWeeklyBriefs)
        .where(eq(schema.socialWeeklyBriefs.organizationId, otherOrgId));
      expect(other).toHaveLength(0);
    });
  });
});
