import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, inArray } from 'drizzle-orm';
import { of, throwError } from 'rxjs';
import * as schema from '../../core/database/schema/index.js';
import { ReviewRequestSettingsDto } from './dto/social-post.dto.js';
import {
  DEFAULT_REVIEW_MESSAGE,
  SocialPostsService,
} from './social-posts.service.js';
import { SocialPublishError } from './social-publisher.service.js';
import { SOCIAL_MAX_ATTEMPTS } from './social.util.js';
import { SocialAccountsService } from './accounts/social-accounts.service.js';
import { encryptToken } from './accounts/social-crypto.util.js';

// Explicit, fully migrated test DB only (e.g. `drizzle-kit migrate` on a scratch database).
const url = process.env.SOCIAL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('SocialPostsService (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const ownerId = randomUUID();
  const managerId = randomUUID();
  const fbId = randomUUID();
  const igId = randomUUID();
  const jpgId = randomUUID();
  const pngId = randomUUID();

  const publisher = {
    publishFacebook: jest.fn(),
    publishInstagram: jest.fn(),
  };
  const notifications = { createNotification: jest.fn().mockResolvedValue({}) };
  const oauthPublisher = {
    publishLinkedIn: jest.fn(),
    publishYouTube: jest.fn(),
  };
  const counters = new Map<string, number>();
  const kv = new Map<string, string>();
  const fakeRedis = {
    set: async (k: string, v: string) => {
      kv.set(k, v);
      return 'OK';
    },
    get: async (k: string) => kv.get(k) ?? null,
    del: async (k: string) => (kv.delete(k) ? 1 : 0),
    getClient: () => ({
      incr: async (k: string) => {
        counters.set(k, (counters.get(k) ?? 0) + 1);
        return counters.get(k);
      },
      decr: async (k: string) => {
        counters.set(k, (counters.get(k) ?? 0) - 1);
        return counters.get(k);
      },
      expire: async () => 1,
    }),
  };
  const env: Record<string, string> = {
    YOUTUBE_CLIENT_ID: 'yt-id',
    YOUTUBE_CLIENT_SECRET: 'yt-secret',
    YOUTUBE_DAILY_UPLOAD_LIMIT: '1',
    LINKEDIN_CLIENT_ID: 'li-id',
    LINKEDIN_CLIENT_SECRET: 'li-secret',
    LINKEDIN_SCOPES: 'openid profile w_member_social w_organization_social',
    API_PUBLIC_URL: 'https://api.example.com',
    FRONTEND_URL: 'https://app.example.com',
  };
  const tokenHttp = { post: jest.fn(), get: jest.fn() };
  const accounts = new SocialAccountsService(
    { db } as any,
    fakeRedis as any,
    tokenHttp as any,
    { get: (k: string) => env[k] } as any,
    notifications as any,
  );
  const service = new SocialPostsService(
    { db } as any,
    publisher as any,
    notifications as any,
    accounts,
    oauthPublisher as any,
  );
  const owner = { userId: ownerId, role: 'owner' };
  const manager = { userId: managerId, role: 'manager' };

  /** Make every scheduled post of this org due now, as if the clock moved on. */
  const makeDue = () =>
    client`UPDATE social_posts SET scheduled_at = now() - interval '1 second'
      WHERE organization_id = ${orgId} AND status = 'scheduled'`;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES
      (${orgId}, ${'social-' + orgId}), (${otherOrgId}, ${'social-' + otherOrgId})`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES
      (${ownerId}, ${ownerId + '@t.io'}, 'x', 'Owner'),
      (${managerId}, ${managerId + '@t.io'}, 'x', 'Manager')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES
      (${ownerId}, ${orgId}, 'owner'), (${managerId}, ${orgId}, 'manager')`;
    await client`INSERT INTO messenger_instances (id, organization_id, name, page_id, page_access_token, status)
      VALUES (${fbId}, ${orgId}, 'Shop Page', 'PAGE1', 'fb-token', 'CONNECTED')`;
    await client`INSERT INTO instagram_instances (id, organization_id, name, instagram_account_id, page_access_token, status, metadata)
      VALUES (${igId}, ${orgId}, 'Shop IG', 'IGU1', 'ig-token', 'CONNECTED', '{"igUsername":"shop"}'::jsonb)`;
    await client`INSERT INTO marketing_materials (id, organization_id, name, media_type, url, mime_type) VALUES
      (${jpgId}, ${orgId}, 'Showroom', 'image', 'https://cdn/showroom.jpg', 'image/jpeg'),
      (${pngId}, ${orgId}, 'Logo', 'image', 'https://cdn/logo.png', 'image/png')`;
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client`DELETE FROM users WHERE id IN (${ownerId}, ${managerId})`;
    await client.end();
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists connected Facebook Pages and Instagram accounts without tokens', async () => {
    const channels = await service.listChannels(orgId);
    expect(channels).toEqual([
      {
        channel: 'facebook',
        instanceId: fbId,
        name: 'Shop Page',
        handle: 'PAGE1',
        status: 'CONNECTED',
        connected: true,
      },
      {
        channel: 'instagram',
        instanceId: igId,
        name: 'Shop IG',
        handle: 'shop',
        status: 'CONNECTED',
        connected: true,
      },
    ]);
    expect(await service.listChannels(otherOrgId)).toEqual([]);
  });

  it('rejects accounts and media from another org', async () => {
    await expect(
      service.create(otherOrgId, owner, {
        caption: 'x',
        targets: [{ channel: 'facebook', instanceId: fbId }],
      }),
    ).rejects.toThrow('Unknown facebook account');
    await expect(
      service.create(otherOrgId, owner, {
        caption: 'x',
        media: [{ marketingMaterialId: jpgId }],
      }),
    ).rejects.toThrow('no longer in the marketing library');
  });

  it('runs draft → approval → publish, retrying a transient Instagram failure', async () => {
    const post = await service.create(orgId, manager, {
      caption: 'New marble arrivals',
      media: [{ marketingMaterialId: jpgId }],
      targets: [
        { channel: 'facebook', instanceId: fbId },
        {
          channel: 'instagram',
          instanceId: igId,
          captionOverride: 'New marble #marble',
        },
      ],
    });
    expect(post.status).toBe('draft');
    expect(post.media).toEqual([
      {
        url: 'https://cdn/showroom.jpg',
        mediaType: 'image',
        mimeType: 'image/jpeg',
        marketingMaterialId: jpgId,
      },
    ]);

    // Manager submissions wait for an owner/admin; the owner is notified.
    const submitted = await service.submit(orgId, manager, post.id);
    expect(submitted.status).toBe('pending_approval');
    expect(notifications.createNotification).toHaveBeenCalledWith(
      orgId,
      ownerId,
      'Social post waiting for approval',
      expect.any(String),
      'workflow_alert',
      expect.objectContaining({ socialPostId: post.id }),
    );
    await expect(service.approve(orgId, manager, post.id)).rejects.toThrow(
      'Only the owner or an admin',
    );

    const approved = await service.approve(orgId, owner, post.id);
    expect(approved.status).toBe('scheduled');
    expect(approved.approvedBy).toBe(ownerId);

    // First run: Facebook succeeds, Instagram has a transient error.
    publisher.publishFacebook.mockResolvedValueOnce({
      externalId: 'FB1',
      permalink: 'https://fb/1',
    });
    publisher.publishInstagram.mockRejectedValueOnce(
      new SocialPublishError('Service temporarily unavailable', true),
    );
    await makeDue();
    const claimed = await service.claimDuePosts(100);
    expect(claimed).toContain(post.id);
    // The claim is the lock: a second scan gets nothing for this post.
    expect(await service.claimDuePosts(100)).not.toContain(post.id);

    expect(await service.publishPost(post.id)).toEqual({ status: 'scheduled' });
    expect(publisher.publishFacebook).toHaveBeenCalledWith(
      { pageId: 'PAGE1', accessToken: 'fb-token' },
      'New marble arrivals',
      post.media,
      expect.objectContaining({ placement: 'feed' }),
    );
    const igCall = publisher.publishInstagram.mock.calls[0];
    expect(igCall[0]).toEqual({ igUserId: 'IGU1', accessToken: 'ig-token' });
    expect(igCall[1]).toBe('New marble #marble');

    let current = await service.get(orgId, post.id);
    expect(current.scheduledAt!.getTime()).toBeGreaterThan(Date.now() + 60_000);
    expect(current.targets.find((t) => t.channel === 'facebook')).toMatchObject(
      { status: 'published', externalId: 'FB1' },
    );
    expect(
      current.targets.find((t) => t.channel === 'instagram'),
    ).toMatchObject({ status: 'failed', attempts: 1 });

    // Retry: only Instagram is attempted; it saves its container first, then succeeds.
    publisher.publishInstagram.mockImplementationOnce(
      async (_a, _c, _m, _p, save) => {
        await save({ containerId: 'C9' });
        return { externalId: 'IG1', permalink: 'https://ig/1' };
      },
    );
    await makeDue();
    await service.claimDuePosts(100);
    expect(await service.publishPost(post.id)).toEqual({ status: 'published' });
    expect(publisher.publishFacebook).toHaveBeenCalledTimes(1);

    current = await service.get(orgId, post.id);
    expect(current.status).toBe('published');
    expect(current.publishedAt).not.toBeNull();
    const ig = current.targets.find((t) => t.channel === 'instagram')!;
    expect(ig).toMatchObject({
      status: 'published',
      externalId: 'IG1',
      attempts: 2,
    });
    const [igRow] = await db
      .select()
      .from(schema.socialPostTargets)
      .where(eq(schema.socialPostTargets.id, ig.id));
    expect(igRow.metadata).toEqual({ containerId: 'C9' });

    // Published posts are locked.
    await expect(
      service.update(orgId, post.id, { caption: 'edit' }),
    ).rejects.toThrow('can’t be edited');
  });

  it('owner submissions skip approval; permanent errors fail at once and notify', async () => {
    const post = await service.create(orgId, owner, {
      caption: 'Diwali offer',
      targets: [{ channel: 'facebook', instanceId: fbId }],
    });
    expect((await service.submit(orgId, owner, post.id)).status).toBe(
      'scheduled',
    );

    publisher.publishFacebook.mockRejectedValueOnce(
      new Error('(#200) Requires pages_manage_posts permission'),
    );
    await makeDue();
    await service.claimDuePosts(100);
    expect(await service.publishPost(post.id)).toEqual({ status: 'failed' });

    const failed = await service.get(orgId, post.id);
    expect(failed.targets[0].attempts).toBe(SOCIAL_MAX_ATTEMPTS);
    expect(failed.targets[0].error).toMatch(
      /Reconnect it in Social Media → Settings → Facebook.*pages_manage_posts/,
    );
    expect(notifications.createNotification).toHaveBeenCalledWith(
      orgId,
      ownerId,
      'Social post failed to publish',
      expect.stringContaining('facebook:'),
      'workflow_alert',
      expect.objectContaining({ event: 'social_post_failed' }),
    );

    // Manual retry resets only the failed target.
    publisher.publishFacebook.mockResolvedValueOnce({
      externalId: 'FB2',
      permalink: null,
    });
    expect((await service.retry(orgId, post.id)).status).toBe('scheduled');
    await service.claimDuePosts(100);
    expect(await service.publishPost(post.id)).toEqual({ status: 'published' });
  });

  it('validates channel rules on submit and sends edited posts back to draft', async () => {
    const post = await service.create(orgId, owner, {
      caption: 'Logo',
      media: [],
      targets: [{ channel: 'instagram', instanceId: igId }],
    });
    await expect(service.submit(orgId, owner, post.id)).rejects.toThrow(
      'Instagram posts need at least one photo or video',
    );

    const fixed = await service.update(orgId, post.id, {
      media: [{ marketingMaterialId: jpgId }],
    });
    expect(fixed.media[0].marketingMaterialId).toBe(jpgId);
    // A picked time that already passed (7:00 meant as 7 PM) is refused, not published right away.
    await expect(
      service.submit(orgId, owner, post.id, new Date(Date.now() - 3 * 3600_000).toISOString()),
    ).rejects.toThrow('Pick a time in the future');
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const scheduled = await service.submit(orgId, owner, post.id, future);
    expect(scheduled.status).toBe('scheduled');
    expect(scheduled.scheduledAt!.toISOString()).toBe(future);
    expect(await service.claimDuePosts(100)).not.toContain(post.id);

    const edited = await service.update(orgId, post.id, { caption: 'Logo v2' });
    expect(edited.status).toBe('draft');
    expect(edited.approvedBy).toBeNull();

    // Calendar range filter finds it by its scheduled time.
    const inRange = await service.list(orgId, {
      from: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      to: new Date(Date.now() + 4 * 86_400_000).toISOString(),
    });
    expect(inRange.map((p) => p.id)).toEqual([post.id]);
  });

  it('managers draft straight to the schedule when approval is switched off', async () => {
    await expect(
      service.updateSettings(orgId, manager, { requireApproval: false }),
    ).rejects.toThrow();
    expect(
      await service.updateSettings(orgId, owner, { requireApproval: false }),
    ).toEqual({
      requireApproval: false,
      trackedLinks: true,
      weeklyReport: true,
      whatsappNumber: null,
      opsDraftForms: [],
      reviewRequests: {
        enabled: false,
        delayDays: 3,
        message: DEFAULT_REVIEW_MESSAGE,
        templateId: null,
      },
    });
    // Only this org's operations forms can feed posts.
    await expect(
      service.updateSettings(orgId, owner, { opsDraftForms: [randomUUID()] }),
    ).rejects.toThrow('Unknown operations form');
    // Review requests: merged with what's saved; a template must be this org's and approved.
    const reviews = await service.updateSettings(orgId, owner, {
      reviewRequests: { enabled: true, delayDays: 5 },
    });
    expect(reviews.reviewRequests).toMatchObject({
      enabled: true,
      delayDays: 5,
    });
    await expect(
      service.updateSettings(orgId, owner, {
        reviewRequests: { templateId: randomUUID() },
      }),
    ).rejects.toThrow('approved WhatsApp template');
    await service.updateSettings(orgId, owner, {
      reviewRequests: { enabled: false },
    });
    const [org] = await db
      .select()
      .from(schema.organizations)
      .where(eq(schema.organizations.id, orgId));
    expect(org.settings.social).toMatchObject({ requireApproval: false });

    const post = await service.create(orgId, manager, {
      caption: 'Weekend sale',
      targets: [{ channel: 'facebook', instanceId: fbId }],
    });
    expect((await service.submit(orgId, manager, post.id)).status).toBe(
      'scheduled',
    );
    expect((await service.unschedule(orgId, post.id)).status).toBe('draft');
    await service.updateSettings(orgId, owner, { requireApproval: true });
  });

  it('fails posts stuck in publishing without re-posting them', async () => {
    const post = await service.create(orgId, owner, {
      caption: 'Crash test',
      targets: [{ channel: 'facebook', instanceId: fbId }],
    });
    await client`UPDATE social_posts SET status = 'publishing', updated_at = now() - interval '2 hours' WHERE id = ${post.id}`;
    await client`UPDATE social_post_targets SET status = 'publishing', updated_at = now() - interval '2 hours' WHERE post_id = ${post.id}`;
    expect(await service.recoverStalePublishing()).toBeGreaterThanOrEqual(1);

    const after = await service.get(orgId, post.id);
    expect(after.status).toBe('failed');
    expect(after.targets[0].error).toMatch(/interrupted/);
    expect(publisher.publishFacebook).not.toHaveBeenCalled();
    await expect(service.remove(orgId, post.id)).resolves.toEqual({
      success: true,
    });
    const left = await db
      .select()
      .from(schema.socialPostTargets)
      .where(inArray(schema.socialPostTargets.postId, [post.id]));
    expect(left).toEqual([]);
  });

  it('requeues a claimed post whose job never ran, and never double-posts a target', async () => {
    const post = await service.create(orgId, owner, {
      caption: 'Lost job',
      targets: [{ channel: 'facebook', instanceId: fbId }],
    });
    await service.submit(orgId, owner, post.id);
    expect(await service.claimDuePosts(100)).toContain(post.id);
    // The job was lost: the post sits in 'publishing' with nothing in flight.
    await client`UPDATE social_posts SET updated_at = now() - interval '2 hours' WHERE id = ${post.id}`;
    await service.recoverStalePublishing();
    expect((await service.get(orgId, post.id)).status).toBe('scheduled');

    // Re-claimed, and two jobs race for it: the target is published exactly once.
    expect(await service.claimDuePosts(100)).toContain(post.id);
    publisher.publishFacebook.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return { externalId: 'FB-ONCE', permalink: null };
    });
    const results = await Promise.all([
      service.publishPost(post.id),
      service.publishPost(post.id),
    ]);
    expect(publisher.publishFacebook).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.status)).toContain('published');
    expect((await service.get(orgId, post.id)).status).toBe('published');
    publisher.publishFacebook.mockReset();
  });

  it('enforces the per-account daily cap', async () => {
    // 25 posts already published to this Page in the last 24h.
    for (let i = 0; i < 25; i += 1) {
      const p = await service.create(orgId, owner, {
        caption: `p${i}`,
        targets: [],
      });
      await db.insert(schema.socialPostTargets).values({
        organizationId: orgId,
        postId: p.id,
        channel: 'facebook',
        instanceId: fbId,
        status: 'published',
        publishedAt: new Date(),
      });
    }
    const post = await service.create(orgId, owner, {
      caption: 'one too many',
      targets: [{ channel: 'facebook', instanceId: fbId }],
    });
    await service.submit(orgId, owner, post.id);
    await service.claimDuePosts(100);
    expect(await service.publishPost(post.id)).toEqual({ status: 'failed' });
    const after = await service.get(orgId, post.id);
    expect(after.targets[0].error).toMatch(/Daily limit reached/);
    expect(publisher.publishFacebook).not.toHaveBeenCalled();
  });

  describe('LinkedIn and YouTube', () => {
    const liId = randomUUID();
    const ytId = randomUUID();
    const videoId = randomUUID();
    const hour = 60 * 60 * 1000;

    beforeAll(async () => {
      await db.insert(schema.socialAccounts).values([
        {
          id: liId,
          organizationId: orgId,
          provider: 'linkedin',
          externalId: 'urn:li:organization:42',
          kind: 'organization',
          name: 'Shop Co',
          handle: 'shop-co',
          grantKey: 'urn:li:person:abc',
          accessTokenEnc: encryptToken('li-token'),
          tokenExpiresAt: new Date(Date.now() + 50 * 24 * hour),
        },
        {
          id: ytId,
          organizationId: orgId,
          provider: 'youtube',
          externalId: 'UC123',
          kind: 'channel',
          name: 'Shop TV',
          grantKey: 'yt:UC123',
          // Already expired: publishing has to refresh it first.
          accessTokenEnc: encryptToken('old-yt-token'),
          refreshTokenEnc: encryptToken('yt-refresh'),
          tokenExpiresAt: new Date(Date.now() - hour),
        },
      ]);
      await client`INSERT INTO marketing_materials (id, organization_id, name, media_type, url, mime_type) VALUES
        (${videoId}, ${orgId}, 'Reel', 'video', 'https://cdn/reel.mp4', 'video/mp4')`;
    });

    it('lists LinkedIn pages and YouTube channels next to Meta accounts', async () => {
      const channels = await service.listChannels(orgId);
      expect(channels).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            channel: 'linkedin',
            instanceId: liId,
            name: 'Shop Co',
            connected: true,
          }),
          expect.objectContaining({
            channel: 'youtube',
            instanceId: ytId,
            name: 'Shop TV',
            connected: true,
          }),
        ]),
      );
      const listed = await accounts.list(orgId);
      expect(JSON.stringify(listed)).not.toMatch(/token/i);
    });

    it('refuses YouTube posts without exactly one video', async () => {
      const post = await service.create(orgId, owner, {
        caption: 'Title line',
        media: [{ marketingMaterialId: jpgId }],
        targets: [{ channel: 'youtube', instanceId: ytId }],
      });
      await expect(service.submit(orgId, owner, post.id)).rejects.toThrow(
        /exactly one video/,
      );
    });

    it('publishes to LinkedIn as the page and to YouTube after refreshing the token', async () => {
      oauthPublisher.publishLinkedIn.mockResolvedValue({
        externalId: 'urn:li:share:1',
        permalink: 'https://www.linkedin.com/feed/update/urn:li:share:1/',
      });
      oauthPublisher.publishYouTube.mockImplementation(
        async (_a, _c, _m, _p, save) => {
          await save({ youtubeVideoId: 'vid1' });
          return { externalId: 'vid1', permalink: 'https://youtu.be/vid1' };
        },
      );
      tokenHttp.post.mockReturnValue(
        of({
          data: { access_token: 'new-yt-token', expires_in: 3600 },
        }),
      );

      const post = await service.create(orgId, owner, {
        caption: 'Monsoon offer on marble\nCome see the new slabs #marble',
        media: [{ marketingMaterialId: videoId }],
        targets: [
          { channel: 'linkedin', instanceId: liId },
          { channel: 'youtube', instanceId: ytId },
        ],
      });
      await service.submit(orgId, owner, post.id);
      await service.claimDuePosts(100);
      expect(await service.publishPost(post.id)).toEqual({
        status: 'published',
      });

      expect(oauthPublisher.publishLinkedIn).toHaveBeenCalledWith(
        expect.objectContaining({
          authorUrn: 'urn:li:organization:42',
          accessToken: 'li-token',
        }),
        expect.stringContaining('Monsoon offer'),
        [expect.objectContaining({ mediaType: 'video' })],
        {},
        expect.any(Function),
      );
      expect(oauthPublisher.publishYouTube).toHaveBeenCalledWith(
        expect.objectContaining({
          accessToken: 'new-yt-token',
          privacyStatus: 'public',
        }),
        expect.any(String),
        expect.any(Array),
        {},
        expect.any(Function),
      );
      const body = String(tokenHttp.post.mock.calls[0][1]);
      expect(body).toContain('grant_type=refresh_token');
      expect(body).toContain('refresh_token=yt-refresh');

      const [yt] = await db
        .select()
        .from(schema.socialAccounts)
        .where(eq(schema.socialAccounts.id, ytId));
      expect(yt.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
      const after = await service.get(orgId, post.id);
      const ytTarget = after.targets.find((t: any) => t.channel === 'youtube')!;
      expect(ytTarget.permalink).toBe('https://youtu.be/vid1');
      const [row] = await db
        .select({ metadata: schema.socialPostTargets.metadata })
        .from(schema.socialPostTargets)
        .where(eq(schema.socialPostTargets.id, ytTarget.id));
      expect(row.metadata).toEqual({ youtubeVideoId: 'vid1' });
    });

    it('stops at the shared YouTube daily upload limit', async () => {
      // The previous test used today's single upload.
      const post = await service.create(orgId, owner, {
        caption: 'Second video today',
        media: [{ marketingMaterialId: videoId }],
        targets: [{ channel: 'youtube', instanceId: ytId }],
      });
      await service.submit(orgId, owner, post.id);
      await service.claimDuePosts(100);
      expect(await service.publishPost(post.id)).toEqual({ status: 'failed' });
      const after = await service.get(orgId, post.id);
      expect(after.targets[0].error).toMatch(/YouTube daily limit reached/);
      expect(after.targets[0].attempts).toBe(SOCIAL_MAX_ATTEMPTS);
      expect(oauthPublisher.publishYouTube).not.toHaveBeenCalled();
    });

    it('marks a LinkedIn sign-in expired and asks for a reconnect instead of retrying', async () => {
      await db
        .update(schema.socialAccounts)
        .set({ tokenExpiresAt: new Date(Date.now() - hour) })
        .where(eq(schema.socialAccounts.id, liId));
      const post = await service.create(orgId, owner, {
        caption: 'Text only update',
        targets: [{ channel: 'linkedin', instanceId: liId }],
      });
      await service.submit(orgId, owner, post.id);
      await service.claimDuePosts(100);
      expect(await service.publishPost(post.id)).toEqual({ status: 'failed' });
      const after = await service.get(orgId, post.id);
      expect(after.targets[0].error).toMatch(/reconnect/);
      expect(after.targets[0].attempts).toBe(SOCIAL_MAX_ATTEMPTS);
      const [li] = await db
        .select()
        .from(schema.socialAccounts)
        .where(eq(schema.socialAccounts.id, liId));
      expect(li.status).toBe('expired');
      expect(oauthPublisher.publishLinkedIn).not.toHaveBeenCalled();
    });

    it('warns owners a week before a LinkedIn sign-in runs out, once', async () => {
      await db
        .update(schema.socialAccounts)
        .set({
          status: 'connected',
          tokenExpiresAt: new Date(Date.now() + 3 * 24 * hour),
          expiryNotifiedAt: null,
        })
        .where(eq(schema.socialAccounts.id, liId));
      const first = await accounts.sweepExpiring();
      expect(first.warned).toBeGreaterThanOrEqual(1);
      expect(notifications.createNotification).toHaveBeenCalledWith(
        orgId,
        ownerId,
        'Reconnect your social account soon',
        expect.stringContaining('LinkedIn “Shop Co”'),
        'workflow_alert',
        expect.any(Object),
      );
      notifications.createNotification.mockClear();
      await accounts.sweepExpiring();
      expect(notifications.createNotification).not.toHaveBeenCalledWith(
        orgId,
        ownerId,
        'Reconnect your social account soon',
        expect.any(String),
        'workflow_alert',
        expect.any(Object),
      );
      // A week later it has run out: marked expired, owners told.
      const later = await accounts.sweepExpiring(
        new Date(Date.now() + 4 * 24 * hour),
      );
      expect(later.expired).toBeGreaterThanOrEqual(1);
    });

    it('connects LinkedIn: one sign-in adds the profile and every page the member runs', async () => {
      await expect(
        accounts.connectUrl(orgId, manager, 'linkedin'),
      ).rejects.toThrow(/owner or an admin/);
      const { url } = await accounts.connectUrl(orgId, owner, 'linkedin');
      const auth = new URL(url);
      expect(auth.origin + auth.pathname).toBe(
        'https://www.linkedin.com/oauth/v2/authorization',
      );
      expect(auth.searchParams.get('redirect_uri')).toBe(
        'https://api.example.com/api/social/oauth/linkedin/callback',
      );
      expect(auth.searchParams.get('scope')).toBe(
        'openid profile w_member_social w_organization_social',
      );
      const state = auth.searchParams.get('state')!;

      tokenHttp.post.mockReturnValue(
        of({
          data: {
            access_token: 'fresh-li',
            expires_in: 5184000,
            scope: 'openid,profile,w_member_social,w_organization_social',
          },
        }),
      );
      tokenHttp.get.mockImplementation((u: string) => {
        if (u.endsWith('/v2/userinfo'))
          return of({ data: { sub: 'abc', name: 'Asha Rao' } });
        if (u.includes('organizationAcls'))
          return of({
            data: {
              elements: [
                {
                  organization: 'urn:li:organization:42',
                  role: 'ADMINISTRATOR',
                  state: 'APPROVED',
                },
                {
                  organization: 'urn:li:organization:77',
                  role: 'ANALYST',
                  state: 'APPROVED',
                },
              ],
            },
          });
        if (u.endsWith('/organizations/42'))
          return of({
            data: { localizedName: 'Shop Co Pvt Ltd', vanityName: 'shop-co' },
          });
        throw new Error(`unexpected ${u}`);
      });

      const back = await accounts.handleCallback('linkedin', {
        code: 'CODE',
        state,
      });
      expect(back).toBe(
        'https://app.example.com/dashboard/social?tab=settings&connected=linkedin&count=2',
      );
      const form = new URLSearchParams(String(tokenHttp.post.mock.calls[0][1]));
      expect(form.get('grant_type')).toBe('authorization_code');
      expect(form.get('code')).toBe('CODE');

      const rows = await db
        .select()
        .from(schema.socialAccounts)
        .where(eq(schema.socialAccounts.organizationId, orgId));
      const li = rows.filter((r) => r.provider === 'linkedin');
      expect(li.map((r) => r.externalId).sort()).toEqual([
        'urn:li:organization:42',
        'urn:li:person:abc',
      ]);
      // The existing page row was updated in place (same id), re-activated with the new token.
      const page = li.find((r) => r.externalId === 'urn:li:organization:42')!;
      expect(page).toMatchObject({
        id: liId,
        name: 'Shop Co Pvt Ltd',
        status: 'connected',
      });
      expect(page.accessTokenEnc).not.toContain('fresh-li');

      // The state is single use.
      const replay = await accounts.handleCallback('linkedin', {
        code: 'CODE',
        state,
      });
      expect(replay).toContain('connect_error=');
    });

    it('sends the owner back with a message when they cancel sign-in', async () => {
      const { url } = await accounts.connectUrl(orgId, owner, 'youtube');
      const auth = new URL(url);
      expect(auth.searchParams.get('access_type')).toBe('offline');
      expect(auth.searchParams.get('prompt')).toBe('consent');
      const back = await accounts.handleCallback('youtube', {
        state: auth.searchParams.get('state')!,
        error: 'access_denied',
      });
      expect(new URL(back).searchParams.get('connect_error')).toBe(
        'YouTube sign-in was cancelled.',
      );
    });

    it('disconnect wipes the tokens and hides the account from the composer', async () => {
      tokenHttp.post.mockReturnValue(of({ data: {} }));
      await expect(
        accounts.disconnect(orgId, { role: 'manager' }, ytId),
      ).rejects.toThrow(/owner or an admin/);
      await accounts.disconnect(orgId, { role: 'owner' }, ytId);
      const [yt] = await db
        .select()
        .from(schema.socialAccounts)
        .where(eq(schema.socialAccounts.id, ytId));
      expect(yt).toMatchObject({
        status: 'disconnected',
        accessTokenEnc: null,
        refreshTokenEnc: null,
      });
      const channels = await service.listChannels(orgId);
      expect(channels.some((c) => c.instanceId === ytId)).toBe(false);
    });

    it('lets an org bring its own app: keys checked, used for sign-in, refresh and its own quota', async () => {
      const appErr = (status: number, error: string) =>
        Object.assign(new Error('fail'), {
          response: { status, data: { error } },
        });
      // Wrong keys: the token endpoint says invalid_client.
      tokenHttp.post.mockReturnValue(
        throwError(() => appErr(401, 'invalid_client')),
      );
      await expect(
        accounts.saveOrgApp(orgId, owner, 'youtube', {
          clientId: 'own-id',
          clientSecret: 'bad',
        }),
      ).rejects.toThrow(/rejected this Client ID/);
      await expect(
        accounts.saveOrgApp(orgId, manager, 'youtube', {
          clientId: 'own-id',
          clientSecret: 'x',
        }),
      ).rejects.toThrow(/owner or an admin/);

      // Right keys: the dummy code is refused, which proves the client is valid.
      tokenHttp.post.mockReturnValue(
        throwError(() => appErr(400, 'invalid_grant')),
      );
      expect(
        await accounts.saveOrgApp(orgId, owner, 'youtube', {
          clientId: 'own-id',
          clientSecret: 'own-secret',
        }),
      ).toEqual({ ok: true, verified: true });
      const [saved] = await db
        .select()
        .from(schema.socialOAuthApps)
        .where(eq(schema.socialOAuthApps.organizationId, orgId));
      expect(saved.clientSecretEnc).not.toContain('own-secret');

      const providers = await accounts.providers(orgId);
      expect(providers.youtube).toMatchObject({
        configured: true,
        source: 'org',
        platformAvailable: true,
        ownApp: expect.objectContaining({ clientId: 'own-id' }),
        redirectUri:
          'https://api.example.com/api/social/oauth/youtube/callback',
      });
      expect(providers.linkedin.source).toBe('platform');

      // Connect goes through the org's app and the channel remembers that.
      const { url } = await accounts.connectUrl(orgId, owner, 'youtube');
      expect(new URL(url).searchParams.get('client_id')).toBe('own-id');
      tokenHttp.post.mockReturnValue(
        of({
          data: {
            access_token: 'own-at',
            refresh_token: 'own-rt',
            expires_in: 1,
          },
        }),
      );
      tokenHttp.get.mockReturnValue(
        of({
          data: { items: [{ id: 'UCOWN', snippet: { title: 'Own TV' } }] },
        }),
      );
      await accounts.handleCallback('youtube', {
        code: 'C',
        state: new URL(url).searchParams.get('state')!,
      });
      const [own] = await db
        .select()
        .from(schema.socialAccounts)
        .where(eq(schema.socialAccounts.externalId, 'UCOWN'));
      expect(own.clientSource).toBe('org');

      // Publishing refreshes with the org's keys and counts against the org's own quota.
      tokenHttp.post.mockReturnValue(
        of({ data: { access_token: 'own-at-2', expires_in: 3600 } }),
      );
      oauthPublisher.publishYouTube.mockResolvedValue({
        externalId: 'v2',
        permalink: 'https://youtu.be/v2',
      });
      const post = await service.create(orgId, owner, {
        caption: 'Own channel video',
        media: [{ marketingMaterialId: videoId }],
        targets: [{ channel: 'youtube', instanceId: own.id }],
      });
      await service.submit(orgId, owner, post.id);
      await service.claimDuePosts(100);
      // The shared platform limit (1) was used up earlier; the org's own project has its own.
      expect(await service.publishPost(post.id)).toEqual({
        status: 'published',
      });
      const refreshForm = new URLSearchParams(
        String(tokenHttp.post.mock.calls.at(-1)[1]),
      );
      expect(refreshForm.get('client_id')).toBe('own-id');
      expect(refreshForm.get('client_secret')).toBe('own-secret');

      // Removing the keys expires the channels that depend on them.
      await accounts.removeOrgApp(orgId, owner, 'youtube');
      const [after] = await db
        .select()
        .from(schema.socialAccounts)
        .where(eq(schema.socialAccounts.id, own.id));
      expect(after.status).toBe('expired');
      expect((await accounts.providers(orgId)).youtube.source).toBe('platform');
    });

    it('needs at least one LinkedIn product ticked', async () => {
      await expect(
        accounts.saveOrgApp(orgId, owner, 'linkedin', {
          clientId: 'a',
          clientSecret: 'b',
        }),
      ).rejects.toThrow(/at least one LinkedIn product/);
    });
  });

  it('creates scheduled Story posts from automations, leaving out accounts that cannot take the media', async () => {
    const png = await service.createAutoPost(orgId, {
      placement: 'story',
      marketingMaterialId: pngId,
      caption: 'Shown in the list',
      targets: [
        { channel: 'instagram', instanceId: igId },
        { channel: 'facebook', instanceId: fbId },
      ],
      origin: { origin: 'whatsapp_status' },
    });
    expect(png?.targets).toBe(1); // Instagram skipped: PNG
    const [row] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, png!.postId));
    expect(row).toMatchObject({ status: 'scheduled', caption: 'Shown in the list' });
    expect(row.metadata).toMatchObject({ placement: 'story', origin: 'whatsapp_status' });

    publisher.publishFacebook.mockResolvedValueOnce({ externalId: 'ST1', permalink: null });
    // Earlier tests used up the page's daily cap; move them out of the 24-hour window.
    await client`UPDATE social_post_targets SET published_at = now() - interval '2 days' WHERE organization_id = ${orgId}`;
    await makeDue();
    for (const id of await service.claimDuePosts(50)) await service.publishPost(id);
    const storyCall = publisher.publishFacebook.mock.calls.find((c: any[]) => c[3]?.placement === 'story');
    expect(storyCall).toBeTruthy();

    // A video we don't know is vertical never becomes a Reel.
    const wideId = randomUUID();
    await db.insert(schema.marketingMaterials).values({ id: wideId, organizationId: orgId, name: 'Wide', mediaType: 'video', url: 'https://cdn/w.mp4', mimeType: 'video/mp4', tags: ['16:9'] } as any);
    expect(
      await service.createAutoPost(orgId, {
        placement: 'reel',
        marketingMaterialId: wideId,
        caption: 'x',
        targets: [{ channel: 'facebook', instanceId: fbId }],
        origin: {},
      }),
    ).toBeNull();

    // A photo can't be a Reel.
    expect(
      await service.createAutoPost(orgId, {
        placement: 'reel',
        marketingMaterialId: jpgId,
        caption: 'x',
        targets: [{ channel: 'facebook', instanceId: fbId }],
        origin: {},
      }),
    ).toBeNull();
  });
});
