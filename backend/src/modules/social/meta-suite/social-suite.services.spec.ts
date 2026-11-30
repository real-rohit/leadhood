import { BadRequestException } from '@nestjs/common';
import {
  parseInstagramMentionChange,
} from '../comments/social-comment.events.js';
import { MetaGraphError } from './meta-graph.client.js';
import { SocialDiscoveryService, discoveryErrorHint } from './social-discovery.service.js';
import { SocialEngagementService, moderationErrorHint } from './social-engagement.service.js';
import { SocialInsightsService } from './social-insights.service.js';
import { SHOP_REASON, SocialShoppingService } from './social-shopping.service.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const PRODUCT = '22222222-2222-4222-8222-222222222222';

const page = {
  channel: 'facebook' as const,
  instanceId: 'fb-inst',
  name: 'Stone Page',
  pageId: 'PAGE',
  igUserId: null,
  token: 'PAGE_TOKEN',
  pageToken: 'PAGE_TOKEN',
};
const igAccount = {
  channel: 'instagram' as const,
  instanceId: 'ig-inst',
  name: 'Stone IG',
  pageId: 'PAGE',
  igUserId: 'IGU',
  token: 'PAGE_TOKEN',
  pageToken: 'PAGE_TOKEN',
};
const igLoginOnly = { ...igAccount, instanceId: 'ig-login', token: 'IGAA-login', pageToken: null };

/** Graph mock: the first route whose key is part of the URL answers. */
function makeGraph(routes: Record<string, (params: any, url: string) => any>) {
  const calls: { method: string; url: string; params?: any }[] = [];
  const run = (method: string) =>
    jest.fn(async (url: string, _token: string, params?: any) => {
      calls.push({ method, url, params });
      const key = Object.keys(routes).find((k) => {
        const [m, part] = k.split(' ');
        return m === method && url.includes(part);
      });
      if (!key) throw new MetaGraphError(`unrouted ${method} ${url}`);
      return routes[key](params, url);
    });
  return { graph: { get: run('GET'), post: run('POST'), delete: run('DELETE') }, calls };
}

function makeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
  };
}

const tokensFor = (accounts: any[]) => ({
  accounts: jest.fn(async () => accounts),
  getPageToken: jest.fn(async (_org: string, id: string) => accounts.find((a) => a.instanceId === id) ?? null),
  instagramWithPageToken: jest.fn(async () => accounts.find((a) => a.channel === 'instagram' && a.pageToken) ?? null),
});

/** Drizzle-shaped fake: every select resolves to the next queued result; writes are recorded. */
function makeDb(selectResults: any[][]) {
  const writes: { kind: string; values?: any }[] = [];
  const queue = [...selectResults];
  const thenable = (rows: any[]) => {
    const chain: any = {
      from: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      then: (ok: any, fail: any) => Promise.resolve(rows).then(ok, fail),
    };
    return chain;
  };
  const db = {
    select: jest.fn(() => thenable(queue.shift() ?? [])),
    update: jest.fn(() => ({
      set: (values: any) => {
        writes.push({ kind: 'update', values });
        return { where: async () => undefined };
      },
    })),
    insert: jest.fn(() => ({
      values: (values: any) => {
        writes.push({ kind: 'insert', values });
        return { onConflictDoNothing: () => ({ returning: async () => [{ id: 'new-row' }] }) };
      },
    })),
  };
  return { database: { db }, writes };
}

describe('SocialDiscoveryService', () => {
  const make = (routes: Record<string, any>, accounts: any[] = [page, igAccount]) => {
    const { graph, calls } = makeGraph(routes);
    const redis = makeRedis();
    const commentAssist = { add: jest.fn(async () => ({ added: true })) };
    const content = { draftOne: jest.fn(async () => ({ caption: 'Our own post' })) };
    const service = new SocialDiscoveryService(
      tokensFor(accounts) as any,
      graph as any,
      redis as any,
      commentAssist as any,
      content as any,
    );
    return { service, calls, redis, commentAssist, content, graph };
  };

  it('searches a hashtag once, then answers from the cache', async () => {
    const { service, calls, graph } = make({
      'GET /ig_hashtag_search': () => ({ data: [{ id: 'H1' }] }),
      'GET /H1/top_media': () => ({
        data: [
          { id: '1', caption: 'Black #granite #kitchen', like_count: 100, comments_count: 10, permalink: 'https://www.instagram.com/p/a/', timestamp: '2026-11-01T10:00:00+0000' },
          { id: '2', caption: '#granite #countertop #kitchen', like_count: 50, comments_count: 0 },
        ],
      }),
    });
    const out = await service.searchHashtag(ORG, { hashtag: '#Granite' });
    expect(out).toMatchObject({ hashtag: 'granite', kind: 'top', avgLikes: 75, avgComments: 5, cached: false });
    expect(out.posts).toHaveLength(2);
    expect(out.relatedHashtags).toEqual([
      { tag: 'kitchen', count: 2 },
      { tag: 'countertop', count: 1 },
    ]);
    expect(calls[0].params).toEqual({ user_id: 'IGU', q: 'granite' });

    const again = await service.searchHashtag(ORG, { hashtag: 'granite' });
    expect(again.cached).toBe(true);
    expect(graph.get).toHaveBeenCalledTimes(2);

    // "recent" reuses the saved hashtag id (Meta counts every new hashtag search).
    await expect(service.searchHashtag(ORG, { hashtag: 'granite', kind: 'recent' })).rejects.toThrow();
    expect(calls.filter((c) => c.url.includes('ig_hashtag_search'))).toHaveLength(1);
  });

  it('rejects a bad hashtag and explains a missing connection', async () => {
    const { service } = make({});
    await expect(service.searchHashtag(ORG, { hashtag: 'two words!' })).rejects.toThrow(/one hashtag/i);
    const none = make({}, [igLoginOnly]);
    await expect(none.service.searchHashtag(ORG, { hashtag: 'granite' })).rejects.toThrow(/Continue with Facebook/);
  });

  it('puts Meta refusals in plain words', () => {
    expect(discoveryErrorHint(new MetaGraphError('(#10) no permission', 10), 'hashtag', 'granite')).toMatch(/Instagram Public Content Access/);
    expect(discoveryErrorHint(new MetaGraphError('limit', 18), 'hashtag', 'granite')).toMatch(/30 different hashtags/);
    expect(discoveryErrorHint(new MetaGraphError('Invalid user id', 110), 'account', 'shop')).toMatch(/@shop was not found/);
    expect(discoveryErrorHint(new MetaGraphError('expired', 190), 'account', 'shop')).toMatch(/expired/);
  });

  it('reads a public account and works out engagement and pace', async () => {
    const { service, calls } = make({
      'GET /IGU': () => ({
        business_discovery: {
          username: 'rival',
          name: 'Rival Stones',
          followers_count: 1000,
          media_count: 2,
          media: {
            data: [
              { id: '1', caption: '#marble', like_count: 40, comments_count: 10, timestamp: '2026-11-08T10:00:00+0000' },
              { id: '2', caption: '#marble #italy', like_count: 60, comments_count: 10, timestamp: '2026-10-25T10:00:00+0000' },
            ],
          },
        },
      }),
    });
    const out = await service.lookupAccount(ORG, { username: 'https://www.instagram.com/Rival/' });
    expect(calls[0].params.fields).toContain('business_discovery.username(rival)');
    expect(out).toMatchObject({
      username: 'rival',
      followers: 1000,
      avgLikes: 50,
      avgComments: 10,
      engagementRate: 6,
      postsPerWeek: 1,
    });
    expect(out.topHashtags[0]).toEqual({ tag: 'marble', count: 2 });
  });

  it('feeds a found post to the comment queue and to an AI draft', async () => {
    const { service, commentAssist, content } = make({});
    await service.queueForComment(ORG, 'user-1', { permalink: 'https://www.instagram.com/p/a/', caption: 'Nice', author: 'rival' });
    expect(commentAssist.add).toHaveBeenCalledWith(ORG, 'user-1', { url: 'https://www.instagram.com/p/a/', caption: 'Nice', author: 'rival' });
    await service.draftFromPost(ORG, { caption: 'Granite kitchen ideas', author: '@rival' });
    const brief = (content.draftOne.mock.calls[0] as any[])[1].brief as string;
    expect(brief).toContain('by @rival');
    expect(brief).toContain('Do not copy');
    await expect(service.draftFromPost(ORG, { caption: '  ' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('SocialShoppingService', () => {
  const make = (routes: Record<string, any>, accounts: any[], known: any[] = []) => {
    const { graph, calls } = makeGraph(routes);
    const { database } = makeDb([known]);
    return { service: new SocialShoppingService(database as any, tokensFor(accounts) as any, graph as any), calls };
  };

  it('explains why product tags are not possible', async () => {
    const loginOnly = await make({}, [igLoginOnly]).service.status(ORG);
    expect(loginOnly).toMatchObject({ connected: true, anyEligible: false });
    expect(loginOnly.accounts[0].reason).toBe(SHOP_REASON.igLoginOnly);

    const noShop = await make({ 'GET /IGU': () => ({ username: 'stone', shopping_product_tag_eligibility: false }) }, [igAccount]).service.status(ORG);
    expect(noShop.accounts[0]).toMatchObject({ name: '@stone', eligible: false, reason: SHOP_REASON.noShop });

    const denied = await make(
      {
        'GET /IGU': () => {
          throw new MetaGraphError('(#10) permission', 10);
        },
      },
      [igAccount],
    ).service.status(ORG);
    expect(denied.accounts[0].reason).toBe(SHOP_REASON.permission);

    expect(await make({}, [page]).service.status(ORG)).toEqual({ connected: false, anyEligible: false, accounts: [] });
  });

  it('lists shop products and links the ones synced from Leadhood', async () => {
    const { service, calls } = make(
      {
        'GET /IGU/available_catalogs': () => ({ data: [{ catalog_id: 'CAT', catalog_name: 'Stones', product_count: 2 }] }),
        'GET /IGU/catalog_product_search': () => ({
          data: [
            { product_id: 'MP1', product_name: 'Black Galaxy', retailer_id: PRODUCT, review_status: 'approved' },
            { product_id: 'MP2', product_name: 'Pending Stone', retailer_id: 'sku-9', review_status: 'pending' },
          ],
        }),
        'GET /IGU': () => ({ username: 'stone', shopping_product_tag_eligibility: true }),
      },
      [igAccount],
      [{ id: PRODUCT }],
    );
    const out = await service.searchProducts(ORG, { query: ' galaxy ' });
    expect(calls[calls.length - 1].params).toMatchObject({ catalog_id: 'CAT', q: 'galaxy' });
    expect(out.products).toEqual([
      { productId: 'MP1', name: 'Black Galaxy', imageUrl: null, retailerId: PRODUCT, crmProductId: PRODUCT, taggable: true },
      { productId: 'MP2', name: 'Pending Stone', imageUrl: null, retailerId: 'sku-9', crmProductId: null, taggable: false },
    ]);
  });

  it('refuses a product search without a shop, with the reason', async () => {
    const { service } = make({ 'GET /IGU': () => ({ shopping_product_tag_eligibility: false }) }, [igAccount]);
    await expect(service.searchProducts(ORG, { query: 'x' })).rejects.toThrow(SHOP_REASON.noShop);
  });
});

describe('SocialEngagementService', () => {
  const comment = (over: Record<string, unknown> = {}) => ({
    id: 'c1',
    organizationId: ORG,
    channel: 'facebook',
    instanceId: 'fb-inst',
    externalId: 'COMMENT_1',
    kind: 'comment',
    status: 'new',
    deletedAt: null,
    ...over,
  });
  const make = (rows: any[][], routes: Record<string, any>, accounts: any[] = [page, igAccount]) => {
    const { graph, calls } = makeGraph(routes);
    const { database, writes } = makeDb(rows);
    return {
      service: new SocialEngagementService(database as any, tokensFor(accounts) as any, graph as any),
      calls,
      writes,
    };
  };

  it('hides and shows a Facebook comment, and uses "hide" on Instagram', async () => {
    const fb = make([[comment()]], { 'POST /COMMENT_1': () => ({ success: true }) });
    expect(await fb.service.setHidden(ORG, 'c1', true)).toEqual({ ok: true, hidden: true });
    expect(fb.calls[0].params).toEqual({ is_hidden: true });
    expect(fb.writes[0].values).toMatchObject({ status: 'handled' });
    expect(fb.writes[0].values.hiddenAt).toBeInstanceOf(Date);

    const igc = make([[comment({ channel: 'instagram', instanceId: 'ig-inst', status: 'handled' })]], {
      'POST /COMMENT_1': () => ({ success: true }),
    });
    await igc.service.setHidden(ORG, 'c1', false);
    expect(igc.calls[0].params).toEqual({ hide: false });
    expect(igc.writes[0].values.hiddenAt).toBeNull();
    expect(igc.writes[0].values.status).toBeUndefined();
  });

  it('deletes on Meta and keeps the row marked deleted, even when Meta already lost it', async () => {
    const ok = make([[comment()]], { 'DELETE /COMMENT_1': () => ({ success: true }) });
    expect(await ok.service.remove(ORG, 'c1')).toEqual({ ok: true, deleted: true });
    expect(ok.writes[0].values.deletedAt).toBeInstanceOf(Date);

    const gone = make([[comment()]], {
      'DELETE /COMMENT_1': () => {
        throw new MetaGraphError('Unsupported delete request. Object does not exist', 100);
      },
    });
    expect(await gone.service.remove(ORG, 'c1')).toEqual({ ok: true, deleted: true });

    const denied = make([[comment()]], {
      'DELETE /COMMENT_1': () => {
        throw new MetaGraphError('(#200) Permissions error', 200);
      },
    });
    await expect(denied.service.remove(ORG, 'c1')).rejects.toThrow(/pages_manage_engagement/);
    expect(denied.writes).toHaveLength(0);
  });

  it('never moderates mentions, deleted comments or unknown ids', async () => {
    await expect(make([[comment({ kind: 'mention' })]], {}).service.setHidden(ORG, 'c1', true)).rejects.toThrow(/other people's posts/);
    await expect(make([[comment({ deletedAt: new Date() })]], {}).service.remove(ORG, 'c1')).rejects.toThrow(/already deleted/);
    await expect(make([[]], {}).service.remove(ORG, 'c1')).rejects.toThrow(/not found/i);
    await expect(make([[comment({ instanceId: 'gone' })]], {}).service.setHidden(ORG, 'c1', true)).rejects.toThrow(/not connected/);
  });

  it('parses the Instagram mentions webhook and files the mention in the inbox', async () => {
    expect(parseInstagramMentionChange({ field: 'comments', value: {} })).toBeNull();
    expect(parseInstagramMentionChange({ field: 'mentions', value: {} })).toBeNull();
    expect(parseInstagramMentionChange({ field: 'mentions', value: { media_id: 'M9' } })).toEqual({ mediaId: 'M9', commentId: null });
    expect(parseInstagramMentionChange({ field: 'mentions', value: { media_id: 'M9', comment_id: 'C9' } })).toEqual({ mediaId: 'M9', commentId: 'C9' });

    const caption = make([], {
      'GET /IGU': (params: any) => {
        expect(params.fields).toContain('mentioned_media.media_id(M9)');
        return { mentioned_media: { id: 'M9', caption: 'Thanks @stone, price for 2000 sq ft?', username: 'buyer', permalink: 'https://www.instagram.com/p/m9/', timestamp: '2026-11-10T10:00:00+0000' } };
      },
    });
    expect(await caption.service.ingestMention({ organizationId: ORG, instanceId: 'ig-inst', mediaId: 'M9', commentId: null })).toBe(true);
    expect(caption.writes[0].values).toMatchObject({
      organizationId: ORG,
      channel: 'instagram',
      instanceId: 'ig-inst',
      externalId: 'media:M9',
      postExternalId: 'M9',
      authorUsername: 'buyer',
      kind: 'mention',
      permalink: 'https://www.instagram.com/p/m9/',
    });

    const inComment = make([], {
      'GET /IGU': (params: any) => {
        expect(params.fields).toContain('mentioned_comment.comment_id(C9)');
        return { mentioned_comment: { id: 'C9', text: '@stone do you deliver?', username: 'buyer', media: { id: 'M9' } } };
      },
    });
    await inComment.service.ingestMention({ organizationId: ORG, instanceId: 'ig-inst', mediaId: 'M9', commentId: 'C9' });
    expect(inComment.writes[0].values).toMatchObject({ externalId: 'C9', postExternalId: 'M9', kind: 'mention' });
  });

  it('pulls tagged posts and reports a refusal per account', async () => {
    const ok = make([], { 'GET /IGU/tags': () => ({ data: [{ id: 'T1', caption: '', username: 'fan' }, { caption: 'no id' }] }) }, [igAccount]);
    expect(await ok.service.syncMentions(ORG)).toEqual({ accounts: 1, found: 1, added: 1, errors: [] });
    expect(ok.writes[0].values).toMatchObject({ externalId: 'media:T1', kind: 'tag', text: 'Tagged you in a post' });

    const denied = make([], {
      'GET /IGU/tags': () => {
        throw new MetaGraphError('(#10) permission', 10);
      },
    }, [igAccount]);
    const out = await denied.service.syncMentions(ORG);
    expect(out.added).toBe(0);
    expect(out.errors[0]).toMatch(/Stone IG: .*instagram_manage_comments/);
  });

  it('describes the Messenger / Instagram reply window', async () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
    const state = async (at: Date | null) =>
      (await make([[{ id: 'conv' }], at ? [{ at }] : []], {}).service.dmWindow(ORG, 'conv')).state;
    expect(await state(hoursAgo(1))).toBe('open');
    expect(await state(hoursAgo(30))).toBe('team_only');
    expect(await state(hoursAgo(24 * 8))).toBe('closed');
    expect(await state(null)).toBe('unknown');
    await expect(make([[]], {}).service.dmWindow(ORG, 'conv')).rejects.toThrow(/not found/i);
  });

  it('gives a useful hint for moderation errors', () => {
    expect(moderationErrorHint(new MetaGraphError('x', 190), 'instagram')).toMatch(/expired/);
    expect(moderationErrorHint(new MetaGraphError('(#10)', 10), 'instagram')).toMatch(/instagram_manage_comments/);
    expect(moderationErrorHint(new Error('Something else'), 'facebook')).toBe('Something else');
  });
});

describe('SocialInsightsService', () => {
  const igInsights = {
    connected: true,
    accounts: [
      {
        instanceId: 'ig-inst',
        username: 'stone',
        followers: 500,
        lastSyncedAt: '2026-11-11T02:00:00Z',
        lastSyncError: null,
        summary: { followerGain: 12, views: 900, totalInteractions: 80, profileLinksTaps: 7 },
        daily: [
          { day: '2026-11-09', reach: 100, views: 400, totalInteractions: 30, followerGain: 5 },
          { day: '2026-11-10', reach: 150, views: 500, totalInteractions: 50, followerGain: 7 },
        ],
        posts: [
          { mediaId: 'IG1', type: 'REEL', postedAt: '2026-11-09T05:00:00.000Z', caption: 'Reel', permalink: 'https://instagram.com/reel/1', thumbnailUrl: null, views: 800, reach: 300, likes: 40, comments: 5, shares: 3, saves: 2, totalInteractions: 50 },
        ],
      },
    ],
  };
  const perf = {
    totals: { posts: 2, reach: 0, interactions: 0, clicks: 9, enquiries: 3, won: 1, revenue: 50000 },
    posts: [
      { postId: 'p1', caption: 'Offer post', publishedAt: '2026-11-08T05:00:00Z', totals: { enquiries: 3, won: 1, revenue: 50000, clicks: 9 } },
      { postId: 'p2', caption: 'Quiet post', publishedAt: null, totals: { enquiries: 0, won: 0, revenue: 0, clicks: 0 } },
    ],
  };
  const values = (a: number, b: number) => ({
    data: [{ values: [{ value: a, end_time: '2026-11-10T08:00:00+0000' }, { value: b, end_time: '2026-11-11T08:00:00+0000' }] }],
  });
  const pageRoutes = {
    'GET /PAGE/insights': (params: any) => {
      if (params.metric === 'page_impressions_unique') return values(200, 300);
      if (params.metric === 'page_media_view') throw new MetaGraphError('(#100) invalid metric', 100);
      if (params.metric === 'page_impressions') return values(700, 800);
      if (params.metric === 'page_post_engagements') return values(20, 25);
      if (params.metric === 'page_daily_follows_unique') return values(2, 3);
      return { data: [] };
    },
    'GET /PAGE/published_posts': (params: any) => {
      if (String(params.fields).includes('insights.metric')) throw new MetaGraphError('(#100) insights', 100);
      return {
        data: [
          { id: 'PAGE_1', message: 'Facebook post', created_time: '2026-11-09T06:00:00+0000', permalink_url: 'https://facebook.com/1', reactions: { summary: { total_count: 9 } }, comments: { summary: { total_count: 1 } }, shares: { count: 2 } },
        ],
      };
    },
    'GET /PAGE': () => ({ name: 'Stone Page', followers_count: 1200 }),
  };
  const make = (routes: Record<string, any>, accounts: any[] = [page, igAccount]) => {
    const { graph, calls } = makeGraph(routes);
    const redis = makeRedis();
    const { database } = makeDb([[{ settings: { timezone: 'Asia/Kolkata' } }], [{ settings: { timezone: 'Asia/Kolkata' } }]]);
    const instagram = { getInsights: jest.fn(async () => igInsights), syncOrganization: jest.fn(async () => []) };
    const performance = { overview: jest.fn(async () => perf) };
    const service = new SocialInsightsService(
      database as any,
      redis as any,
      tokensFor(accounts) as any,
      graph as any,
      instagram as any,
      performance as any,
    );
    return { service, calls, redis, instagram, graph };
  };

  it('joins Facebook Page insights, Instagram insights and attribution into one overview', async () => {
    const { service, graph } = make(pageRoutes);
    const out = await service.overview(ORG, { days: 28 });
    expect(out.connected).toBe(true);
    const fb = out.accounts.find((a) => a.channel === 'facebook')!;
    expect(fb).toMatchObject({
      name: 'Stone Page',
      followers: 1200,
      reach: 500,
      views: 1500, // page_media_view was refused, the older page_impressions answered
      engagement: 45,
      newFollowers: 5,
      visits: null,
      posts: 1,
      error: null,
    });
    expect(fb.daily).toEqual([
      { day: '2026-11-09', reach: 200, views: 700, engagement: 20, newFollowers: 2 },
      { day: '2026-11-10', reach: 300, views: 800, engagement: 25, newFollowers: 3 },
    ]);
    const igOut = out.accounts.find((a) => a.channel === 'instagram')!;
    expect(igOut).toMatchObject({ name: '@stone', followers: 500, newFollowers: 12, reach: 250, views: 900, engagement: 80, visits: 7 });
    expect(out.totals).toEqual({ followers: 1700, newFollowers: 17, reach: 750, views: 2400, engagement: 125, posts: 2 });
    expect(out.topPosts.map((p) => p.id)).toEqual(['IG1', 'PAGE_1']);
    expect(out.topPosts[1]).toMatchObject({ channel: 'facebook', likes: 9, comments: 1, shares: 2, engagement: 12 });
    expect(out.bestTimes).toMatchObject({ basedOnPosts: 2, enough: false, slots: [] });
    expect(out.attribution).toMatchObject({ enquiries: 3, won: 1, revenue: 50000, clicks: 9 });
    expect(out.attribution.posts.map((p) => p.postId)).toEqual(['p1']);
    expect(out.timezone).toBe('Asia/Kolkata');

    const before = graph.get.mock.calls.length;
    expect((await service.overview(ORG, { days: 28 })).cached).toBe(true);
    expect(graph.get.mock.calls.length).toBe(before);
  });

  it('says so when Meta shares no Page insights', async () => {
    const refuse = () => {
      throw new MetaGraphError('(#200) permission', 200);
    };
    const { service } = make({ 'GET /PAGE/insights': refuse, 'GET /PAGE/published_posts': () => ({ data: [] }), 'GET /PAGE': () => ({ name: 'Stone Page', fan_count: 40 }) }, [page]);
    const out = await service.overview(ORG, { days: 7, refresh: true });
    expect(out.accounts[0].followers).toBe(40);
    expect(out.accounts[0].error).toMatch(/read_insights/);
    expect(out.accounts[0].reach).toBeNull();
  });

  it('refresh syncs Instagram first and skips the cache', async () => {
    const { service, instagram, redis } = make(pageRoutes);
    await service.overview(ORG, {});
    const out = await service.refresh(ORG, 28);
    expect(instagram.syncOrganization).toHaveBeenCalledWith(ORG);
    expect(out.cached).toBe(false);
    expect(redis.set).toHaveBeenCalledTimes(2);
  });
});
