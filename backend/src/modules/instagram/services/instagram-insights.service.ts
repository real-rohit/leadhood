import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { metaGraphVersion } from '../../evolution/providers/meta-cloud-env.js';
import { HttpService } from '@nestjs/axios';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { lastValueFrom } from 'rxjs';
import { and, asc, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  instagramAccountDaily,
  instagramInstances,
  instagramMedia,
} from '../../../core/database/schema/instagram.js';
import {
  graphApiErrorMessage,
  instagramGraphBase,
  instagramMePath,
  isInstagramLoginToken,
  isInstagramTokenInvalidError,
} from '../utils/instagram-token.util.js';
import {
  filterInstagramInstances,
  hasInstagramAccountRef,
  type InstagramAccountRef,
} from '../utils/instagram-instance-pick.util.js';
import {
  INSTAGRAM_INSIGHTS_QUEUE,
  IG_ACCOUNT_METRICS,
  IG_MEDIA_FIRST_SYNC_LIMIT,
  IG_MEDIA_REFRESH_DAYS,
  addDays,
  daysToSync,
  engagementRate,
  mediaMetricsFor,
  metaDayOf,
  metaDayStart,
  parseDailySeries,
  parseInsightTotals,
  rejectedMetric,
  summarizeDaily,
} from '../utils/instagram-insights.util.js';

type InstanceRow = typeof instagramInstances.$inferSelect;

export type InstagramInsightsSyncResult = {
  instanceId: string;
  username: string | null;
  days: number;
  posts: number;
  error: string | null;
};

@Injectable()
export class InstagramInsightsService {
  private readonly logger = new Logger(InstagramInsightsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly http: HttpService,
    @InjectQueue(INSTAGRAM_INSIGHTS_QUEUE)
    private readonly queue: Queue,
  ) {}

  /** "Sync now": runs in the background (a first sync reads ~100 posts, too slow for a request). */
  async queueOrganizationSync(organizationId: string) {
    const instances = await this.db.db
      .select({ id: instagramInstances.id })
      .from(instagramInstances)
      .where(eq(instagramInstances.organizationId, organizationId));
    if (!instances.length) {
      throw new NotFoundException('No Instagram account is connected');
    }
    await this.queue.add(
      'sync-org',
      { organizationId },
      {
        // One pending sync per org; repeated clicks don't stack.
        jobId: `instagram-insights-org-${organizationId}`,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
    return {
      ok: true,
      queued: true,
      message:
        'Instagram insights sync started. It takes a minute or two; read get_instagram_insights after that.',
    };
  }

  /** Daily job: every connected Instagram account in every org. */
  async syncAll(now = new Date()): Promise<InstagramInsightsSyncResult[]> {
    const rows = await this.db.db
      .select()
      .from(instagramInstances)
      .where(eq(instagramInstances.status, 'CONNECTED'));
    const results: InstagramInsightsSyncResult[] = [];
    for (const row of rows) {
      results.push(await this.syncInstance(row, now));
    }
    this.logger.log(
      `Instagram insights sync: ${results.length} account(s), ${results.filter((r) => r.error).length} failed`,
    );
    return results;
  }

  async syncOrganization(
    organizationId: string,
    now = new Date(),
  ): Promise<InstagramInsightsSyncResult[]> {
    const rows = await this.db.db
      .select()
      .from(instagramInstances)
      .where(eq(instagramInstances.organizationId, organizationId));
    if (!rows.length) {
      throw new NotFoundException('No Instagram account is connected');
    }
    const results: InstagramInsightsSyncResult[] = [];
    for (const row of rows) results.push(await this.syncInstance(row, now));
    return results;
  }

  async syncInstance(
    instance: InstanceRow,
    now = new Date(),
  ): Promise<InstagramInsightsSyncResult> {
    const token = instance.pageAccessToken?.trim();
    const result: InstagramInsightsSyncResult = {
      instanceId: instance.id,
      username: null,
      days: 0,
      posts: 0,
      error: null,
    };
    if (!token) {
      result.error = 'No access token saved';
      return result;
    }

    try {
      const profile = await this.get<Record<string, unknown>>(
        instagramMePath(token, instance.instagramAccountId),
        token,
        {
          // user_id exists only on graph.instagram.com (Instagram-login token); a Page token
          // (Connect Meta) reads the account on graph.facebook.com, where it is id.
          fields: `${isInstagramLoginToken(token) ? 'user_id' : 'id'},username,followers_count,follows_count,media_count`,
        },
      );
      result.username = profile.username ? String(profile.username) : null;

      result.days = await this.syncAccountDays(instance, token, profile, now);
      result.posts = await this.syncMedia(instance, token, now);
    } catch (err) {
      result.error = graphApiErrorMessage(err);
      this.logger.warn(
        `Instagram insights sync failed for ${instance.id}: ${result.error}`,
      );
    }

    await this.stampInstance(instance, now, result);
    return result;
  }

  private async syncAccountDays(
    instance: InstanceRow,
    token: string,
    profile: Record<string, unknown>,
    now: Date,
  ): Promise<number> {
    const [{ count }] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(instagramAccountDaily)
      .where(eq(instagramAccountDaily.instanceId, instance.id));
    const days = daysToSync(now, Number(count) > 0);
    const today = metaDayOf(now);

    // follower_count is a 30-day time series (Meta omits it under 100 followers).
    let followerGain: Record<string, number | null> = {};
    try {
      const res = await this.get<{ data?: any[] }>(
        `${instagramMePath(token, instance.instagramAccountId)}/insights`,
        token,
        {
          metric: 'follower_count',
          period: 'day',
          since: unix(metaDayStart(days[0])),
          until: unix(metaDayStart(addDays(today, 1))),
        },
      );
      followerGain = parseDailySeries(res.data?.[0]);
    } catch (err) {
      this.rethrowIfTokenInvalid(err);
    }

    let metrics: string[] = [...IG_ACCOUNT_METRICS];
    for (const day of days) {
      const { values, supported } = await this.fetchTotals(
        `${instagramMePath(token, instance.instagramAccountId)}/insights`,
        token,
        metrics,
        {
          metric_type: 'total_value',
          period: 'day',
          since: unix(metaDayStart(day)),
          until: unix(metaDayStart(addDays(day, 1))),
        },
      );
      metrics = supported;
      const isToday = day === today;
      const row = {
        organizationId: instance.organizationId,
        instanceId: instance.id,
        day,
        followerGain: followerGain[day] ?? null,
        reach: values.reach ?? null,
        views: values.views ?? null,
        accountsEngaged: values.accounts_engaged ?? null,
        totalInteractions: values.total_interactions ?? null,
        likes: values.likes ?? null,
        comments: values.comments ?? null,
        shares: values.shares ?? null,
        saves: values.saves ?? null,
        replies: values.replies ?? null,
        profileLinksTaps: values.profile_links_taps ?? null,
        raw: { ...values, partialDay: isToday },
        syncedAt: now,
        ...(isToday
          ? {
              followersCount: intOrNull(profile.followers_count),
              followsCount: intOrNull(profile.follows_count),
              mediaCount: intOrNull(profile.media_count),
            }
          : {}),
      };
      const { organizationId: _o, instanceId: _i, day: _d, ...update } = row;
      await this.db.db
        .insert(instagramAccountDaily)
        .values(row)
        .onConflictDoUpdate({
          target: [instagramAccountDaily.instanceId, instagramAccountDaily.day],
          set: update,
        });
    }
    return days.length;
  }

  private async syncMedia(
    instance: InstanceRow,
    token: string,
    now: Date,
  ): Promise<number> {
    const cutoff = new Date(now.getTime() - IG_MEDIA_REFRESH_DAYS * 86400000);
    const fields =
      'id,caption,media_type,media_product_type,permalink,thumbnail_url,media_url,timestamp,like_count,comments_count';

    const items: any[] = [];
    let next: string | null = null;
    let page = await this.get<{ data?: any[]; paging?: { next?: string } }>(
      `${instagramMePath(token, instance.instagramAccountId)}/media`,
      token,
      { fields, limit: 50 },
    );
    for (;;) {
      const batch = page.data || [];
      let reachedOld = false;
      for (const m of batch) {
        const posted = m.timestamp ? new Date(m.timestamp) : null;
        // Always take the newest posts on a first sync, then stop at the refresh window.
        if (posted && posted < cutoff && items.length >= 12) {
          reachedOld = true;
          break;
        }
        items.push(m);
      }
      next = page.paging?.next || null;
      if (reachedOld || !next || items.length >= IG_MEDIA_FIRST_SYNC_LIMIT) {
        break;
      }
      page = await this.getUrl(next);
    }

    for (const m of items) {
      const metrics = mediaMetricsFor(m.media_product_type);
      let values: Record<string, number | null> = {};
      try {
        values = (
          await this.fetchTotals(`/${m.id}/insights`, token, metrics, {})
        ).values;
      } catch (err) {
        this.rethrowIfTokenInvalid(err);
        // A single post failing (e.g. too new, copyright-muted) must not stop the rest.
      }
      const row = {
        organizationId: instance.organizationId,
        instanceId: instance.id,
        mediaId: String(m.id),
        mediaType: m.media_type || null,
        productType: m.media_product_type || null,
        caption: m.caption || null,
        permalink: m.permalink || null,
        thumbnailUrl: m.thumbnail_url || m.media_url || null,
        postedAt: m.timestamp ? new Date(m.timestamp) : null,
        likes: values.likes ?? intOrNull(m.like_count),
        comments: values.comments ?? intOrNull(m.comments_count),
        views: values.views ?? null,
        reach: values.reach ?? null,
        shares: values.shares ?? null,
        saves: values.saved ?? null,
        totalInteractions: values.total_interactions ?? null,
        follows: values.follows ?? null,
        profileVisits: values.profile_visits ?? null,
        avgWatchTimeMs: values.ig_reels_avg_watch_time ?? null,
        raw: values,
        syncedAt: now,
      };
      const {
        organizationId: _o,
        instanceId: _i,
        mediaId: _m,
        ...update
      } = row;
      await this.db.db
        .insert(instagramMedia)
        .values(row)
        .onConflictDoUpdate({
          target: [instagramMedia.instanceId, instagramMedia.mediaId],
          set: update,
        });
    }
    return items.length;
  }

  /**
   * Requests all metrics in one call; if Meta rejects one, drops it and retries.
   * Returns the metrics that worked so later calls skip the rejected ones.
   */
  private async fetchTotals(
    path: string,
    token: string,
    metrics: string[],
    params: Record<string, string | number>,
  ): Promise<{ values: Record<string, number | null>; supported: string[] }> {
    let remaining = [...metrics];
    while (remaining.length) {
      try {
        const res = await this.get<{ data?: any[] }>(path, token, {
          ...params,
          metric: remaining.join(','),
        });
        return { values: parseInsightTotals(res.data), supported: remaining };
      } catch (err) {
        this.rethrowIfTokenInvalid(err);
        const bad = rejectedMetric(graphApiErrorMessage(err), remaining);
        if (!bad) throw err;
        remaining = remaining.filter((m) => m !== bad);
      }
    }
    return { values: {}, supported: [] };
  }

  /** What dashboards and MCP read. Range defaults to the last 30 Meta days. */
  async getInsights(
    organizationId: string,
    opts: { from?: string; to?: string; postsLimit?: number } & InstagramAccountRef = {},
  ) {
    const all = await this.db.db
      .select()
      .from(instagramInstances)
      .where(eq(instagramInstances.organizationId, organizationId));
    if (!all.length) {
      return {
        connected: false,
        message: 'No Instagram account is connected in Settings → Instagram.',
      };
    }
    // A named account (instance id or Instagram account id) is read alone; never another one.
    const instances = filterInstagramInstances(all, opts);
    if (!instances.length && hasInstagramAccountRef(opts)) {
      throw new NotFoundException('That Instagram account is not connected in this workspace');
    }

    const to = opts.to || metaDayOf(new Date());
    const from = opts.from || addDays(to, -29);
    const postsLimit = Math.min(Math.max(opts.postsLimit || 50, 1), 200);

    const accounts = [];
    for (const inst of instances) {
      const daily = await this.db.db
        .select()
        .from(instagramAccountDaily)
        .where(
          and(
            eq(instagramAccountDaily.instanceId, inst.id),
            gte(instagramAccountDaily.day, from),
            lte(instagramAccountDaily.day, to),
          ),
        )
        .orderBy(asc(instagramAccountDaily.day));

      const [latest] = await this.db.db
        .select()
        .from(instagramAccountDaily)
        .where(
          and(
            eq(instagramAccountDaily.instanceId, inst.id),
            sql`${instagramAccountDaily.followersCount} is not null`,
          ),
        )
        .orderBy(desc(instagramAccountDaily.day))
        .limit(1);

      const posts = await this.db.db
        .select()
        .from(instagramMedia)
        .where(
          and(
            eq(instagramMedia.instanceId, inst.id),
            gte(instagramMedia.postedAt, metaDayStart(from)),
            lte(instagramMedia.postedAt, metaDayStart(addDays(to, 1))),
          ),
        )
        .orderBy(desc(instagramMedia.postedAt))
        .limit(postsLimit);

      const meta = (inst.metadata || {}) as Record<string, unknown>;
      const dailyOut = daily.map((d) => ({
        day: d.day,
        followersCount: d.followersCount,
        followerGain: d.followerGain,
        reach: d.reach,
        views: d.views,
        accountsEngaged: d.accountsEngaged,
        totalInteractions: d.totalInteractions,
        likes: d.likes,
        comments: d.comments,
        shares: d.shares,
        saves: d.saves,
        replies: d.replies,
        profileLinksTaps: d.profileLinksTaps,
        partialDay: Boolean((d.raw as any)?.partialDay),
      }));

      accounts.push({
        instanceId: inst.id,
        username: (meta.insightsUsername || meta.igUsername || null) as
          string | null,
        followers: latest?.followersCount ?? null,
        following: latest?.followsCount ?? null,
        postsCount: latest?.mediaCount ?? null,
        lastSyncedAt: (meta.insightsSyncedAt as string) || null,
        lastSyncError: (meta.insightsSyncError as string) || null,
        summary: summarizeDaily(dailyOut),
        daily: dailyOut,
        posts: posts.map((p) => ({
          mediaId: p.mediaId,
          type: p.productType === 'REELS' ? 'REEL' : p.mediaType,
          postedAt: p.postedAt?.toISOString() ?? null,
          caption: p.caption,
          permalink: p.permalink,
          thumbnailUrl: p.thumbnailUrl,
          views: p.views,
          reach: p.reach,
          likes: p.likes,
          comments: p.comments,
          shares: p.shares,
          saves: p.saves,
          totalInteractions: p.totalInteractions,
          follows: p.follows,
          profileVisits: p.profileVisits,
          avgWatchTimeSec:
            p.avgWatchTimeMs != null
              ? Math.round(p.avgWatchTimeMs / 100) / 10
              : null,
          engagementRate: engagementRate(p.totalInteractions, p.reach),
          postedHourIst: p.postedAt ? istHour(p.postedAt) : null,
          postedWeekdayIst: p.postedAt ? istWeekday(p.postedAt) : null,
        })),
      });
    }

    return {
      connected: true,
      range: { from, to },
      notes: [
        'Days are Meta days (US Pacific time). The newest day is partial until it ends.',
        'reach / accountsEngaged are unique people per day, so the summary gives daily average and peak instead of a sum.',
        'Post numbers are lifetime totals, refreshed daily for posts from the last 90 days.',
        'engagementRate = totalInteractions / reach × 100.',
      ],
      accounts,
    };
  }

  private async stampInstance(
    instance: InstanceRow,
    now: Date,
    result: InstagramInsightsSyncResult,
  ) {
    const current = await this.db.db.query.instagramInstances.findFirst({
      where: eq(instagramInstances.id, instance.id),
    });
    const meta = { ...((current?.metadata || {}) as Record<string, unknown>) };
    if (result.error) {
      meta.insightsSyncError = result.error;
      meta.insightsSyncFailedAt = now.toISOString();
    } else {
      meta.insightsSyncedAt = now.toISOString();
      meta.insightsSyncError = null;
      if (result.username) meta.insightsUsername = result.username;
    }
    await this.db.db
      .update(instagramInstances)
      .set({ metadata: meta })
      .where(eq(instagramInstances.id, instance.id));
  }

  private rethrowIfTokenInvalid(err: unknown) {
    if (isInstagramTokenInvalidError(graphApiErrorMessage(err))) throw err;
  }

  private async get<T>(
    path: string,
    token: string,
    params: Record<string, string | number>,
  ): Promise<T> {
    const res = await lastValueFrom(
      this.http.get(`${instagramGraphBase(token, metaGraphVersion())}${path}`, {
        params: { ...params, access_token: token },
        timeout: 30000,
      }),
    );
    return res.data as T;
  }

  /** Paging links already carry the token. */
  private async getUrl<T>(url: string): Promise<T> {
    const res = await lastValueFrom(this.http.get(url, { timeout: 30000 }));
    return res.data as T;
  }
}

function unix(d: Date): number {
  return Math.floor(d.getTime() / 1000);
}

function intOrNull(v: unknown): number | null {
  const n = Number(v);
  return v == null || !Number.isFinite(n) ? null : Math.round(n);
}

function istHour(d: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(d),
  );
}

function istWeekday(d: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  }).format(d);
}
