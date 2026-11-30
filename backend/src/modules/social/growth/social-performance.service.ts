import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  CONTENT_FORMATS,
  isValidTimeZone,
} from '../content/content-rules.util.js';
import { timezoneFromSettings } from '../../onboarding/subscription.util.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { eq } from 'drizzle-orm';
import {
  bestHours,
  formatFactors,
  outcomeScore,
  type PostOutcome,
} from './growth-learning.util.js';

const FORMAT_LABELS = new Map(
  CONTENT_FORMATS.map((f) => [f.id as string, f.label]),
);

export interface PerformanceTotals {
  posts: number;
  reach: number;
  interactions: number;
  clicks: number;
  enquiries: number;
  won: number;
  revenue: number;
}

export interface PostPerformance {
  postId: string;
  caption: string;
  format: string | null;
  source: 'user' | 'ai';
  publishedAt: string | null;
  channels: {
    channel: string;
    permalink: string | null;
    reach: number | null;
    likes: number | null;
    comments: number | null;
    saves: number | null;
    shares: number | null;
    views: number | null;
    clicks: number;
    linkCode: string | null;
  }[];
  totals: PerformanceTotals;
}

export interface PerformanceOverview {
  days: number;
  totals: PerformanceTotals;
  byChannel: (PerformanceTotals & { channel: string })[];
  /** format: an AI format id, 'own' (written by the team) or 'ai_other'. */
  byFormat: (PerformanceTotals & { format: string; label: string | null })[];
  website: { enquiries: number; won: number; revenue: number };
  /** Chats from the WhatsApp button (G7.2) and enquiry form (G7.5) on the business's own website. */
  ownWebsite: { enquiries: number; won: number; revenue: number };
  posts: PostPerformance[];
  /** Instagram numbers come from the daily insights sync; false = none synced yet. */
  hasInstagramInsights: boolean;
}

const emptyTotals = (): PerformanceTotals => ({
  posts: 0,
  reach: 0,
  interactions: 0,
  clicks: 0,
  enquiries: 0,
  won: 0,
  revenue: 0,
});

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined ? null : num(v);

/**
 * "Which posts brought enquiries and sales": published posts with their reach (Instagram
 * insights), tracked-link clicks, attributed enquiries, won deals and revenue.
 */
@Injectable()
export class SocialPerformanceService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async overview(
    organizationId: string,
    days = 30,
  ): Promise<PerformanceOverview> {
    const window = Math.min(Math.max(Math.round(days) || 30, 1), 365);
    const from = new Date(Date.now() - window * 24 * 60 * 60 * 1000);
    // Open-ended: a lead saved this very second (by the DB clock) must still count.
    return {
      ...(await this.between(organizationId, from, null)),
      days: window,
    };
  }

  /**
   * Same numbers for any period [from, to), e.g. this week vs last week in the brief.
   * `to` null = up to now with no upper cut-off.
   */
  async between(
    organizationId: string,
    fromDate: Date,
    toDate: Date | null,
  ): Promise<PerformanceOverview> {
    const since = fromDate.toISOString();
    // Far future instead of null keeps one query shape.
    const until = (toDate ?? new Date('9999-12-31T00:00:00Z')).toISOString();
    const end = toDate ?? new Date();

    // One row per published target, with its link, attribution outcome and IG insights.
    const rows = (await this.db.execute(sql`
      SELECT
        p.id AS post_id, p.caption, p.format, p.source, p.published_at,
        t.id AS target_id, t.channel, t.permalink,
        coalesce(l.clicks, 0) AS clicks, l.code AS link_code,
        m.reach, m.likes, m.comments, m.saves, m.shares, m.views, m.total_interactions,
        coalesce(a.enquiries, 0) AS enquiries, coalesce(a.won, 0) AS won,
        coalesce(a.revenue, 0) AS revenue
      FROM social_posts p
      JOIN social_post_targets t ON t.post_id = p.id AND t.status = 'published'
      LEFT JOIN marketing_links l ON l.social_post_target_id = t.id
      LEFT JOIN instagram_media m
        ON t.channel = 'instagram' AND m.instance_id = t.instance_id AND m.media_id = t.external_id
      LEFT JOIN LATERAL (
        SELECT count(*) AS enquiries,
               count(*) FILTER (WHERE s.kind = 'won' OR cp.id IS NOT NULL) AS won,
               coalesce(sum(CASE WHEN s.kind = 'won' OR cp.id IS NOT NULL
                                 THEN coalesce(cp.value, ld.value) END), 0) AS revenue
        FROM marketing_attributions ma
        JOIN leads ld ON ld.id = ma.lead_id AND ld.deleted_at IS NULL
        LEFT JOIN lead_stages s ON s.id = ld.stage_id
        LEFT JOIN customer_purchases cp ON cp.lead_id = ld.id
        WHERE ma.link_id = l.id
      ) a ON true
      WHERE p.organization_id = ${organizationId}
        AND p.published_at >= ${since}::timestamptz
        AND p.published_at < ${until}::timestamptz
      ORDER BY p.published_at DESC, t.channel
    `)) as unknown as Record<string, unknown>[];

    const posts = new Map<string, PostPerformance>();
    const byChannel = new Map<
      string,
      PerformanceTotals & { channel: string }
    >();
    const byFormat = new Map<
      string,
      PerformanceTotals & { format: string; label: string | null }
    >();
    const totals = emptyTotals();

    const add = (into: PerformanceTotals, r: Record<string, unknown>) => {
      into.reach += num(r.reach);
      into.interactions += num(r.total_interactions);
      into.clicks += num(r.clicks);
      into.enquiries += num(r.enquiries);
      into.won += num(r.won);
      into.revenue += num(r.revenue);
    };

    for (const r of rows) {
      const postId = String(r.post_id);
      let post = posts.get(postId);
      if (!post) {
        post = {
          postId,
          caption: (r.caption as string | null) ?? '',
          format: (r.format as string | null) ?? null,
          source: (r.source as 'user' | 'ai') ?? 'user',
          publishedAt: r.published_at
            ? new Date(r.published_at as string).toISOString()
            : null,
          channels: [],
          totals: emptyTotals(),
        };
        post.totals.posts = 1;
        posts.set(postId, post);
        totals.posts += 1;
        const formatKey =
          post.format || (post.source === 'ai' ? 'ai_other' : 'own');
        const f = byFormat.get(formatKey) ?? {
          ...emptyTotals(),
          format: formatKey,
          label: FORMAT_LABELS.get(formatKey) ?? null,
        };
        f.posts += 1;
        byFormat.set(formatKey, f);
      }
      post.channels.push({
        channel: String(r.channel),
        permalink: (r.permalink as string | null) ?? null,
        reach: numOrNull(r.reach),
        likes: numOrNull(r.likes),
        comments: numOrNull(r.comments),
        saves: numOrNull(r.saves),
        shares: numOrNull(r.shares),
        views: numOrNull(r.views),
        clicks: num(r.clicks),
        linkCode: (r.link_code as string | null) ?? null,
      });
      add(post.totals, r);
      add(totals, r);

      const channel = String(r.channel);
      const c = byChannel.get(channel) ?? { ...emptyTotals(), channel };
      c.posts += 1;
      add(c, r);
      byChannel.set(channel, c);
      add(
        byFormat.get(
          post.format || (post.source === 'ai' ? 'ai_other' : 'own'),
        )!,
        r,
      );
    }

    // Website: chats from the site's WhatsApp buttons (site ref) plus contact-form leads.
    const [site] = (await this.db.execute(sql`
      WITH site_leads AS (
        SELECT ma.lead_id FROM marketing_attributions ma
        WHERE ma.organization_id = ${organizationId} AND ma.channel = 'website'
          AND ma.created_at >= ${since}::timestamptz
          AND ma.created_at < ${until}::timestamptz
        UNION
        SELECT ld.id FROM leads ld
        WHERE ld.organization_id = ${organizationId} AND ld.source = 'website'
          AND ld.created_at >= ${since}::timestamptz
          AND ld.created_at < ${until}::timestamptz AND ld.deleted_at IS NULL
      )
      SELECT count(*) AS enquiries,
             count(*) FILTER (WHERE s.kind = 'won' OR cp.id IS NOT NULL) AS won,
             coalesce(sum(CASE WHEN s.kind = 'won' OR cp.id IS NOT NULL
                               THEN coalesce(cp.value, ld.value) END), 0) AS revenue
      FROM site_leads sl
      JOIN leads ld ON ld.id = sl.lead_id
      LEFT JOIN lead_stages s ON s.id = ld.stage_id
      LEFT JOIN customer_purchases cp ON cp.lead_id = ld.id
    `)) as unknown as Record<string, unknown>[];

    const [own] = (await this.db.execute(sql`
      SELECT count(*) AS enquiries,
             count(*) FILTER (WHERE s.kind = 'won' OR cp.id IS NOT NULL) AS won,
             coalesce(sum(CASE WHEN s.kind = 'won' OR cp.id IS NOT NULL
                               THEN coalesce(cp.value, ld.value) END), 0) AS revenue
      FROM (
        SELECT ma.lead_id FROM marketing_attributions ma
        WHERE ma.organization_id = ${organizationId} AND ma.channel = 'own_website'
          AND ma.created_at >= ${since}::timestamptz
          AND ma.created_at < ${until}::timestamptz
        UNION
        -- Enquiry forms the Leadhood script adds to the business's site (G7.5).
        SELECT ld.id FROM leads ld
        WHERE ld.organization_id = ${organizationId} AND ld.source = 'own_website'
          AND ld.created_at >= ${since}::timestamptz
          AND ld.created_at < ${until}::timestamptz AND ld.deleted_at IS NULL
      ) ol
      JOIN leads ld ON ld.id = ol.lead_id
      LEFT JOIN lead_stages s ON s.id = ld.stage_id
      LEFT JOIN customer_purchases cp ON cp.lead_id = ld.id
    `)) as unknown as Record<string, unknown>[];

    const [ig] = (await this.db.execute(sql`
      SELECT EXISTS (SELECT 1 FROM instagram_media WHERE organization_id = ${organizationId}) AS has
    `)) as unknown as { has: boolean }[];

    const byRevenue = <T extends PerformanceTotals>(list: T[]) =>
      list.sort(
        (a, b) =>
          b.revenue - a.revenue ||
          b.enquiries - a.enquiries ||
          b.clicks - a.clicks,
      );

    return {
      days: Math.max(
        1,
        Math.round((end.getTime() - fromDate.getTime()) / 86_400_000),
      ),
      totals,
      byChannel: byRevenue([...byChannel.values()]),
      byFormat: byRevenue([...byFormat.values()]),
      website: {
        enquiries: num(site?.enquiries),
        won: num(site?.won),
        revenue: num(site?.revenue),
      },
      ownWebsite: {
        enquiries: num(own?.enquiries),
        won: num(own?.won),
        revenue: num(own?.revenue),
      },
      posts: [...posts.values()],
      hasInstagramInsights: Boolean(ig?.has),
    };
  }

  /**
   * What the planner learns from this business's own results (G1.4): format multipliers,
   * its best-performing posts (as examples for the writer) and its best posting hours.
   */
  async learning(organizationId: string): Promise<GrowthLearning> {
    const posts = (await this.db.execute(sql`
      SELECT p.id, p.caption, p.format,
        coalesce(sum(a.enquiries), 0) AS enquiries, coalesce(sum(a.won), 0) AS won,
        coalesce(sum(m.saves), 0) AS saves, coalesce(sum(m.shares), 0) AS shares,
        coalesce(sum(m.reach), 0) AS reach
      FROM social_posts p
      JOIN social_post_targets t ON t.post_id = p.id AND t.status = 'published'
      LEFT JOIN marketing_links l ON l.social_post_target_id = t.id
      LEFT JOIN instagram_media m
        ON t.channel = 'instagram' AND m.instance_id = t.instance_id AND m.media_id = t.external_id
      LEFT JOIN LATERAL (
        SELECT count(*) AS enquiries,
               count(*) FILTER (WHERE s.kind = 'won' OR cp.id IS NOT NULL) AS won
        FROM marketing_attributions ma
        JOIN leads ld ON ld.id = ma.lead_id AND ld.deleted_at IS NULL
        LEFT JOIN lead_stages s ON s.id = ld.stage_id
        LEFT JOIN customer_purchases cp ON cp.lead_id = ld.id
        WHERE ma.link_id = l.id
      ) a ON true
      WHERE p.organization_id = ${organizationId}
        AND p.published_at >= now() - interval '120 days'
      GROUP BY p.id
    `)) as unknown as Record<string, unknown>[];

    const outcomes = posts.map((r) => ({
      caption: (r.caption as string | null) ?? '',
      outcome: {
        format: (r.format as string | null) ?? null,
        enquiries: num(r.enquiries),
        won: num(r.won),
        saves: num(r.saves),
        shares: num(r.shares),
        reach: num(r.reach),
      } satisfies PostOutcome,
    }));

    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const tzRaw = timezoneFromSettings(org?.settings);
    const tz = isValidTimeZone(tzRaw) ? tzRaw : 'Asia/Kolkata';
    // Every Instagram post the account made (also outside Leadhood) says when people are around.
    const igPosts = (await this.db.execute(sql`
      SELECT extract(hour FROM posted_at AT TIME ZONE ${tz})::int AS hour, reach
      FROM instagram_media
      WHERE organization_id = ${organizationId} AND reach IS NOT NULL
        AND posted_at >= now() - interval '180 days'
    `)) as unknown as { hour: number; reach: number }[];

    const top = outcomes
      .map((o) => ({ ...o, score: outcomeScore(o.outcome) }))
      .filter((o) => o.score > 0 && o.caption.trim())
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    return {
      measuredPosts: outcomes.length,
      formatFactors: formatFactors(outcomes.map((o) => o.outcome)),
      topPosts: top.map((o) => ({
        caption: o.caption,
        format: o.outcome.format,
        enquiries: o.outcome.enquiries,
        won: o.outcome.won,
        saves: o.outcome.saves,
        reach: o.outcome.reach,
      })),
      bestHours: bestHours(
        igPosts.map((p) => ({ hour: num(p.hour), reach: num(p.reach) })),
      ),
      timeZone: tz,
    };
  }
}

export interface GrowthLearning {
  measuredPosts: number;
  /** Multiplier per format id (only formats with enough posts). Empty = not enough data. */
  formatFactors: Record<string, number>;
  topPosts: {
    caption: string;
    format: string | null;
    enquiries: number;
    won: number;
    saves: number;
    reach: number;
  }[];
  bestHours: { hour: number; avgReach: number; posts: number }[];
  timeZone: string;
}
