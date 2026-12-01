import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { loadOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { InstagramInsightsService } from '../../instagram/services/instagram-insights.service.js';
import { addDays, metaDayOf } from '../../instagram/utils/instagram-insights.util.js';
import { SocialPerformanceService } from '../growth/social-performance.service.js';
import { MetaGraphClient, MetaGraphError, facebookGraphBase } from './meta-graph.client.js';
import { MetaPageTokenService, type MetaPageToken } from './meta-page-token.service.js';
import {
  bestTimes,
  dailyValues,
  sumValues,
  topPosts,
  type BestTimes,
  type InsightPost,
} from './social-insights.util.js';

const CACHE_SECONDS = 20 * 60;
const cacheKey = (org: string, days: number) => `social:insights:v1:${org}:${days}`;

export interface InsightDay {
  day: string;
  reach: number | null;
  views: number | null;
  engagement: number | null;
  newFollowers: number | null;
}

export interface InsightAccount {
  channel: 'facebook' | 'instagram';
  instanceId: string;
  name: string;
  followers: number | null;
  newFollowers: number | null;
  /** Sum of the daily unique reach (people can be counted on several days). */
  reach: number | null;
  views: number | null;
  engagement: number | null;
  /** Page visits (Facebook) / profile link taps (Instagram). */
  visits: number | null;
  posts: number;
  daily: InsightDay[];
  lastSyncedAt: string | null;
  /** Why some or all numbers are missing, in plain words. */
  error: string | null;
}

export interface SocialInsightsOverview {
  connected: boolean;
  days: number;
  range: { from: string; to: string };
  timezone: string;
  accounts: InsightAccount[];
  totals: {
    followers: number;
    newFollowers: number;
    reach: number;
    views: number;
    engagement: number;
    posts: number;
  };
  topPosts: InsightPost[];
  bestTimes: BestTimes;
  /** Enquiries and sales that came from posts (tracked links), from Social Media → Performance. */
  attribution: {
    enquiries: number;
    won: number;
    revenue: number;
    clicks: number;
    posts: {
      postId: string;
      caption: string;
      publishedAt: string | null;
      enquiries: number;
      won: number;
      revenue: number;
      clicks: number;
    }[];
  };
  generatedAt: string;
  cached: boolean;
}

/** Page metric → the names Meta has used for it, newest first (older names are tried when one is refused). */
const PAGE_METRICS: Record<'reach' | 'views' | 'engagement' | 'newFollowers' | 'visits', string[]> = {
  reach: ['page_impressions_unique'],
  views: ['page_media_view', 'page_impressions'],
  engagement: ['page_post_engagements'],
  newFollowers: ['page_daily_follows_unique', 'page_fan_adds'],
  visits: ['page_views_total'],
};

const READ_INSIGHTS_HINT =
  'Facebook did not share Page insights for this Page (permission read_insights). Reconnect the Page with "Continue with Facebook" and allow insights. Pages with under 100 followers also get no insights from Meta.';

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

/**
 * Social Insights: Facebook Page insights (read_insights, read live from Meta) and Instagram
 * account + post insights (the stored daily sync) in one overview: reach, views, followers,
 * engagement, top posts, best time to post, and the enquiries / sales posts brought.
 */
@Injectable()
export class SocialInsightsService {
  private readonly logger = new Logger(SocialInsightsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly tokens: MetaPageTokenService,
    private readonly graph: MetaGraphClient,
    private readonly instagram: InstagramInsightsService,
    private readonly performance: SocialPerformanceService,
  ) {}

  async overview(
    organizationId: string,
    opts: { days?: number; refresh?: boolean } = {},
  ): Promise<SocialInsightsOverview> {
    const days = Math.min(Math.max(Math.round(Number(opts.days)) || 28, 7), 90);
    if (!opts.refresh) {
      const hit = await this.redis.get(cacheKey(organizationId, days)).catch(() => null);
      if (hit) {
        try {
          return { ...(JSON.parse(hit) as SocialInsightsOverview), cached: true };
        } catch {
          // fall through and rebuild
        }
      }
    }

    const to = metaDayOf(new Date());
    const from = addDays(to, -(days - 1));
    const timezone = await loadOrgTimezone(this.database.db, organizationId);
    const pages = (await this.tokens.accounts(organizationId)).filter((a) => a.channel === 'facebook');

    const accounts: InsightAccount[] = [];
    const posts: InsightPost[] = [];

    for (const page of pages) {
      const { account, posts: pagePosts } = await this.facebookPage(page, from, to);
      accounts.push(account);
      posts.push(...pagePosts);
    }

    const ig = (await this.instagram.getInsights(organizationId, { from, to, postsLimit: 100 })) as any;
    for (const a of ig?.accounts ?? []) {
      const name = a.username ? `@${a.username}` : 'Instagram';
      accounts.push({
        channel: 'instagram',
        instanceId: a.instanceId,
        name,
        followers: a.followers ?? null,
        newFollowers: a.summary?.followerGain ?? null,
        reach: a.daily.some((d: any) => d.reach != null)
          ? a.daily.reduce((s: number, d: any) => s + n(d.reach), 0)
          : null,
        views: a.summary?.views ?? null,
        engagement: a.summary?.totalInteractions ?? null,
        visits: a.summary?.profileLinksTaps ?? null,
        posts: a.posts.length,
        daily: a.daily.map((d: any) => ({
          day: d.day,
          reach: d.reach ?? null,
          views: d.views ?? null,
          engagement: d.totalInteractions ?? null,
          newFollowers: d.followerGain ?? null,
        })),
        lastSyncedAt: a.lastSyncedAt ?? null,
        error:
          a.lastSyncError ||
          (a.lastSyncedAt
            ? null
            : 'Instagram numbers are read once a day and have not been read yet. Press "Refresh from Meta" to read them now.'),
      });
      for (const p of a.posts) {
        const likes = n(p.likes);
        const comments = n(p.comments);
        const shares = n(p.shares);
        const saves = n(p.saves);
        posts.push({
          channel: 'instagram',
          accountName: name,
          id: p.mediaId,
          caption: String(p.caption || '').slice(0, 300),
          type: p.type ?? null,
          permalink: p.permalink ?? null,
          thumbnailUrl: p.thumbnailUrl ?? null,
          postedAt: p.postedAt ?? null,
          reach: p.reach ?? null,
          views: p.views ?? null,
          likes,
          comments,
          shares,
          saves,
          engagement: p.totalInteractions != null ? n(p.totalInteractions) : likes + comments + shares + saves,
        });
      }
    }

    const perf = await this.performance.overview(organizationId, days).catch((err) => {
      this.logger.warn(`Social insights: performance overview failed: ${(err as Error).message}`);
      return null;
    });

    const sum = (pick: (a: InsightAccount) => number | null) =>
      accounts.reduce((s, a) => s + n(pick(a)), 0);
    const out: SocialInsightsOverview = {
      connected: accounts.length > 0,
      days,
      range: { from, to },
      timezone,
      accounts,
      totals: {
        followers: sum((a) => a.followers),
        newFollowers: sum((a) => a.newFollowers),
        reach: sum((a) => a.reach),
        views: sum((a) => a.views),
        engagement: sum((a) => a.engagement),
        posts: posts.length,
      },
      topPosts: topPosts(posts, 10),
      bestTimes: bestTimes(posts, timezone),
      attribution: {
        enquiries: perf?.totals.enquiries ?? 0,
        won: perf?.totals.won ?? 0,
        revenue: perf?.totals.revenue ?? 0,
        clicks: perf?.totals.clicks ?? 0,
        posts: (perf?.posts ?? [])
          .filter((p) => p.totals.enquiries > 0 || p.totals.won > 0 || p.totals.clicks > 0)
          .sort((a, b) => b.totals.won - a.totals.won || b.totals.enquiries - a.totals.enquiries || b.totals.clicks - a.totals.clicks)
          .slice(0, 8)
          .map((p) => ({
            postId: p.postId,
            caption: p.caption.slice(0, 200),
            publishedAt: p.publishedAt,
            enquiries: p.totals.enquiries,
            won: p.totals.won,
            revenue: p.totals.revenue,
            clicks: p.totals.clicks,
          })),
      },
      generatedAt: new Date().toISOString(),
      cached: false,
    };
    await this.redis
      .set(cacheKey(organizationId, days), JSON.stringify(out), CACHE_SECONDS)
      .catch(() => undefined);
    return out;
  }

  /** Read Instagram's numbers from Meta now (normally once a day), then rebuild the overview. */
  async refresh(organizationId: string, days?: number): Promise<SocialInsightsOverview> {
    await this.instagram.syncOrganization(organizationId).catch((err) => {
      this.logger.warn(`Social insights: Instagram sync failed: ${(err as Error).message}`);
    });
    return this.overview(organizationId, { days, refresh: true });
  }

  // ---------------------------------------------------------------- Facebook Page

  private async facebookPage(
    page: MetaPageToken,
    from: string,
    to: string,
  ): Promise<{ account: InsightAccount; posts: InsightPost[] }> {
    const base = `${facebookGraphBase()}/${page.pageId}`;
    const since = Math.floor(new Date(`${from}T00:00:00Z`).getTime() / 1000);
    const until = Math.floor(new Date(`${addDays(to, 1)}T12:00:00Z`).getTime() / 1000);
    let error: string | null = null;

    let followers: number | null = null;
    let name = page.name;
    try {
      const info = await this.graph.get<any>(base, page.token, { fields: 'name,followers_count,fan_count' });
      followers = info.followers_count ?? info.fan_count ?? null;
      name = info.name || name;
    } catch (err) {
      error = this.pageError(err);
    }

    const series: Record<keyof typeof PAGE_METRICS, Record<string, number> | null> = {
      reach: null,
      views: null,
      engagement: null,
      newFollowers: null,
      visits: null,
    };
    let refused = 0;
    await Promise.all(
      (Object.keys(PAGE_METRICS) as (keyof typeof PAGE_METRICS)[]).map(async (key) => {
        for (const metric of PAGE_METRICS[key]) {
          try {
            const res = await this.graph.get<{ data?: { values?: any[] }[] }>(`${base}/insights`, page.token, {
              metric,
              period: 'day',
              since,
              until,
            });
            const values = res.data?.[0]?.values;
            if (values?.length) {
              series[key] = dailyValues(values);
              return;
            }
          } catch (err) {
            if (err instanceof MetaGraphError && err.isPermission) {
              refused += 1;
              return;
            }
            // An unknown / retired metric name: try the older name.
          }
        }
      }),
    );
    if (!error && refused === Object.keys(PAGE_METRICS).length) error = READ_INSIGHTS_HINT;

    const posts = await this.facebookPosts(page, name, since).catch((err) => {
      error ??= this.pageError(err);
      return [] as InsightPost[];
    });

    const days = new Set<string>();
    for (const map of Object.values(series)) for (const d of Object.keys(map ?? {})) days.add(d);
    const daily: InsightDay[] = [...days]
      .filter((d) => d >= from && d <= to)
      .sort()
      .map((day) => ({
        day,
        reach: series.reach?.[day] ?? null,
        views: series.views?.[day] ?? null,
        engagement: series.engagement?.[day] ?? null,
        newFollowers: series.newFollowers?.[day] ?? null,
      }));
    const total = (map: Record<string, number> | null) => (map ? sumValues(map) : null);

    return {
      account: {
        channel: 'facebook',
        instanceId: page.instanceId,
        name,
        followers,
        newFollowers: total(series.newFollowers),
        reach: total(series.reach),
        views: total(series.views),
        // Page insights can lag; fall back to what the posts themselves got.
        engagement: total(series.engagement) ?? (posts.length ? posts.reduce((s, p) => s + p.engagement, 0) : null),
        visits: total(series.visits),
        posts: posts.length,
        daily,
        lastSyncedAt: new Date().toISOString(),
        error,
      },
      posts,
    };
  }

  private async facebookPosts(page: MetaPageToken, name: string, since: number): Promise<InsightPost[]> {
    const url = `${facebookGraphBase()}/${page.pageId}/published_posts`;
    const fields =
      'id,message,created_time,permalink_url,full_picture,status_type,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)';
    let res: { data?: any[] };
    try {
      res = await this.graph.get(url, page.token, {
        fields: `${fields},insights.metric(post_impressions_unique,post_media_view)`,
        since,
        limit: 50,
      });
    } catch {
      // Post insights are refused for small Pages or without read_insights; the counts still help.
      res = await this.graph.get(url, page.token, { fields, since, limit: 50 });
    }
    return (res.data ?? []).map((p) => {
      const metric = (metricName: string): number | null => {
        const hit = (p.insights?.data ?? []).find((m: any) => m?.name === metricName);
        const v = hit?.values?.[0]?.value;
        return typeof v === 'number' ? v : null;
      };
      const likes = n(p.reactions?.summary?.total_count);
      const comments = n(p.comments?.summary?.total_count);
      const shares = n(p.shares?.count);
      return {
        channel: 'facebook' as const,
        accountName: name,
        id: String(p.id),
        caption: String(p.message || '').slice(0, 300),
        type: p.status_type ?? null,
        permalink: p.permalink_url ?? null,
        thumbnailUrl: p.full_picture ?? null,
        postedAt: p.created_time ? new Date(p.created_time).toISOString() : null,
        reach: metric('post_impressions_unique'),
        views: metric('post_media_view'),
        likes,
        comments,
        shares,
        saves: 0,
        engagement: likes + comments + shares,
      };
    });
  }

  private pageError(err: unknown): string {
    if (err instanceof MetaGraphError) {
      if (err.code === 190) {
        return 'The Facebook connection has expired. Reconnect the Page in Social Media → Settings.';
      }
      if (err.isPermission) return READ_INSIGHTS_HINT;
    }
    return ((err as Error)?.message || 'Facebook did not answer').slice(0, 300);
  }
}
