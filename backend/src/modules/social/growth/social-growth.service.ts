import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, gte, sql, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  searchConsoleStats,
  socialWeeklyBriefs,
  type WeeklyBriefSummary,
} from '../../../core/database/schema/marketing_growth.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { briefSearch } from '../../website-check/search-console.util.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { SocialPostsService } from '../social-posts.service.js';
import { SocialContentService } from '../content/social-content.service.js';
import { MARKETING_OPS } from '../content/social-spend.service.js';
import { isSocialApprover } from '../social.util.js';
import { MarketingLinksService } from './marketing-links.service.js';
import {
  SocialPerformanceService,
  type PerformanceOverview,
} from './social-performance.service.js';
import {
  auditFindings,
  auditScore,
  templateBrief,
  weekStartUtc,
  type AuditFinding,
  type BriefMetrics,
} from './growth-audit.util.js';

const DAY = 24 * 60 * 60 * 1000;
/** An owner can ask for a fresh brief at most this often (it spends their AI budget). */
const BRIEF_REFRESH_SECONDS = 10 * 60;

/** English sentences for audit findings, used only inside the worded weekly brief. */
const ACTION_EN: Record<
  string,
  (p: Record<string, string | number>) => string
> = {
  no_accounts: () =>
    'Connect your Facebook, Instagram, LinkedIn or YouTube account.',
  account_disconnected: (p) => `Reconnect ${p.name} — posts to it are failing.`,
  profile_missing: () =>
    'Fill in your business description so posts use real details.',
  no_link_number: () => 'Set the WhatsApp number for post links.',
  links_off: () =>
    'Turn on WhatsApp links so you can see which posts bring customers.',
  post_more: () => 'Post 2–3 times a week — let the AI planner draft them.',
  failed_posts: (p) => `${p.n} post(s) failed to publish — retry them.`,
  waiting_approval: (p) =>
    `${p.n} post(s) have waited over 2 days for approval.`,
  no_product_photos: () => 'Add photos to your products.',
  ai_not_set: () => 'Add your AI key so Leadhood can write posts for you.',
  no_video: () => 'Make a short video — Reels reach more people.',
  no_social_proof: () => 'Share a customer story or a finished project.',
  no_reviews: () => 'Add 2–3 customer reviews.',
  few_photos: () => 'Add a few showroom or work photos to Marketing Materials.',
  no_website: () => 'Create your free website.',
  website_unpublished: () => 'Publish your website.',
  try_ai_planner: () => 'Try the AI planner for next week’s posts.',
  followers_down: () => 'Instagram followers dropped — post more consistently.',
};

const BRIEF_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    worked: { type: 'array', items: { type: 'string' } },
    improve: { type: 'array', items: { type: 'string' } },
    actions: { type: 'array', items: { type: 'string' } },
  },
  required: ['headline', 'worked', 'improve', 'actions'],
};

export interface AccountAudit {
  score: number;
  findings: AuditFinding[];
  checkedAt: string;
}

export interface WeeklyBriefView {
  id: string;
  weekStart: string;
  periodFrom: string;
  periodTo: string;
  metrics: BriefMetrics;
  summary: WeeklyBriefSummary;
  source: 'ai' | 'template';
  createdAt: string;
}

/**
 * G1.3: the account check (what to fix) and the Monday brief (what worked, what didn't,
 * what to do). Numbers are computed here; only the wording comes from the org's AI.
 */
@Injectable()
export class SocialGrowthService {
  private readonly logger = new Logger(SocialGrowthService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly notifications: NotificationsService,
    private readonly posts: SocialPostsService,
    private readonly content: SocialContentService,
    private readonly links: MarketingLinksService,
    private readonly performance: SocialPerformanceService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- account check

  async audit(organizationId: string): Promise<AccountAudit> {
    const [channels, settings, linkNumber, [counts], [org]] = await Promise.all(
      [
        this.posts.listChannels(organizationId),
        this.posts.getSettings(organizationId),
        this.links.businessWhatsapp(organizationId),
        this.db.execute(sql`
        SELECT
          (SELECT count(*) FROM social_posts WHERE organization_id = ${organizationId}
             AND published_at >= now() - interval '30 days') AS published30,
          (SELECT count(*) FROM social_posts WHERE organization_id = ${organizationId}
             AND published_at >= now() - interval '30 days'
             AND media @> '[{"mediaType":"video"}]'::jsonb) AS video30,
          (SELECT count(*) FROM social_posts WHERE organization_id = ${organizationId}
             AND published_at >= now() - interval '30 days'
             AND format IN ('customer_story','project_showcase','before_after')) AS proof30,
          (SELECT count(*) FROM social_post_targets WHERE organization_id = ${organizationId}
             AND status = 'failed' AND updated_at >= now() - interval '7 days') AS failed7,
          (SELECT count(*) FROM social_posts WHERE organization_id = ${organizationId}
             AND status = 'pending_approval' AND updated_at < now() - interval '48 hours') AS waiting,
          (SELECT count(*) FROM products WHERE organization_id = ${organizationId}
             AND is_active AND jsonb_array_length(images) > 0) AS product_photos,
          (SELECT count(*) FROM testimonials WHERE organization_id = ${organizationId} AND approved) AS reviews,
          (SELECT count(*) FROM marketing_materials WHERE organization_id = ${organizationId}
             AND media_type = 'image') AS photos,
          (SELECT count(*) FROM business_profiles WHERE organization_id = ${organizationId}
             AND coalesce(description, '') <> '') AS profile,
          (SELECT status FROM sites WHERE organization_id = ${organizationId} LIMIT 1) AS site_status,
          (SELECT count(*) FROM social_posts WHERE organization_id = ${organizationId} AND source = 'ai') AS ai_posts,
          (SELECT sum(follower_gain) FROM instagram_account_daily WHERE organization_id = ${organizationId}
             AND day >= (now() - interval '30 days')::date) AS ig_gain
      `) as unknown as Promise<Record<string, unknown>[]>,
        this.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, organizationId)),
      ],
    );

    const n = (v: unknown) => Number(v ?? 0) || 0;
    const ai = ((org?.settings as Record<string, any> | null)?.aiSettings ??
      {}) as Record<string, string | undefined>;
    const aiConfigured = Boolean(
      ai.apiKey?.trim() ||
      ai.provider === 'self_hosted' ||
      process.env.AI_API_KEY,
    );

    const findings = auditFindings({
      channels: channels.map((c) => ({
        channel: c.channel,
        name: c.name,
        connected: c.connected,
      })),
      trackedLinks: settings.trackedLinks,
      linkNumber,
      publishedLast30: n(counts?.published30),
      videoPostsLast30: n(counts?.video30),
      socialProofPostsLast30: n(counts?.proof30),
      failedLast7: n(counts?.failed7),
      waitingApprovalOver48h: n(counts?.waiting),
      productsWithPhoto: n(counts?.product_photos),
      approvedReviews: n(counts?.reviews),
      marketingPhotos: n(counts?.photos),
      profileFilled: n(counts?.profile) > 0,
      websitePublished: counts?.site_status
        ? counts.site_status === 'published'
        : null,
      aiConfigured,
      aiPostsEver: n(counts?.ai_posts),
      igFollowerGain30:
        counts?.ig_gain === null || counts?.ig_gain === undefined
          ? null
          : n(counts.ig_gain),
    });
    return {
      score: auditScore(findings),
      findings,
      checkedAt: new Date().toISOString(),
    };
  }

  // ---------------------------------------------------------------- weekly brief

  private metricsFrom(
    current: PerformanceOverview,
    previous: PerformanceOverview,
    bestHours: number[],
  ): BriefMetrics {
    const top = [...current.posts].sort(
      (a, b) =>
        b.totals.won - a.totals.won ||
        b.totals.enquiries - a.totals.enquiries ||
        b.totals.reach - a.totals.reach,
    )[0];
    const bestChannel = current.byChannel[0];
    // Only real post types make an actionable "do more of this" (not "written by you").
    const bestFormat = current.byFormat.find((f) => f.enquiries > 0 && f.label);
    return {
      current: current.totals,
      previous: previous.totals,
      topPost: top
        ? {
            caption: top.caption,
            enquiries: top.totals.enquiries,
            won: top.totals.won,
            reach: top.totals.reach,
          }
        : null,
      bestChannel: bestChannel
        ? {
            channel: bestChannel.channel,
            enquiries: bestChannel.enquiries,
            reach: bestChannel.reach,
          }
        : null,
      bestFormat: bestFormat
        ? {
            label: bestFormat.label ?? bestFormat.format,
            enquiries: bestFormat.enquiries,
          }
        : null,
      bestHours,
      website: current.website,
    };
  }

  /** Google search numbers for the brief, when Search Console is connected (G7.4). */
  private async searchNumbers(organizationId: string, now: Date) {
    const since = new Date(now.getTime() - 21 * DAY).toISOString().slice(0, 10);
    const rows = await this.db
      .select({
        date: searchConsoleStats.date,
        kind: searchConsoleStats.kind,
        key: searchConsoleStats.key,
        clicks: searchConsoleStats.clicks,
        impressions: searchConsoleStats.impressions,
        position: searchConsoleStats.position,
      })
      .from(searchConsoleStats)
      .where(
        and(
          eq(searchConsoleStats.organizationId, organizationId),
          gte(searchConsoleStats.date, since),
          inArray(searchConsoleStats.kind, ['page', 'query']),
        ),
      );
    return briefSearch(rows);
  }

  /** The AI's wording of the numbers, or null (no key, over budget, provider down). */
  private async wordWithAi(
    organizationId: string,
    metrics: BriefMetrics,
    actions: string[],
  ): Promise<WeeklyBriefSummary | null> {
    try {
      await this.content.assertBudget(organizationId);
      const profile = await this.content.getProfile(organizationId);
      const language = profile.strategy.language || 'English';
      const out = await this.ai.generateStructured<WeeklyBriefSummary>(
        organizationId,
        MARKETING_OPS.brief,
        [
          "Write this business owner's weekly marketing brief from the numbers below.",
          `Language: ${language}. Plain words a shop owner uses; no marketing jargon, no hype.`,
          'Use ONLY these numbers; never invent results. Money is in Indian rupees.',
          'headline: one sentence with the most important result. worked / improve / actions: at most 3 short items each (under 20 words).',
          'actions must be concrete things to do this week; prefer the suggested actions given.',
          '',
          `NUMBERS (this week vs last week): ${JSON.stringify(metrics)}`,
          `SUGGESTED ACTIONS: ${JSON.stringify(actions)}`,
        ].join('\n'),
        BRIEF_SCHEMA,
        'You are a practical marketing adviser for small Indian businesses that sell on WhatsApp.',
        'low',
      );
      if (!out?.headline) return null;
      return {
        headline: String(out.headline).slice(0, 300),
        worked: (out.worked || []).slice(0, 3).map(String),
        improve: (out.improve || []).slice(0, 3).map(String),
        actions: (out.actions || []).slice(0, 3).map(String),
      };
    } catch (err) {
      if (!(err instanceof HttpException)) {
        this.logger.warn(
          `Weekly brief AI wording skipped for ${organizationId}: ${(err as Error).message}`,
        );
      }
      return null;
    }
  }

  /** Build (or rebuild) this week's brief for an org. Null when there's nothing to report. */
  async generateBrief(
    organizationId: string,
    now = new Date(),
  ): Promise<WeeklyBriefView | null> {
    const to = now;
    const from = new Date(to.getTime() - 7 * DAY);
    const [current, previous, learning, audit] = await Promise.all([
      this.performance.between(organizationId, from, to),
      this.performance.between(
        organizationId,
        new Date(from.getTime() - 7 * DAY),
        from,
      ),
      this.performance.learning(organizationId),
      this.audit(organizationId),
    ]);
    const search = await this.searchNumbers(organizationId, now);
    const hasActivity =
      current.totals.posts +
        previous.totals.posts +
        current.website.enquiries +
        (search?.clicks ?? 0) >
      0;
    if (!hasActivity) return null;

    const metrics = {
      ...this.metricsFrom(
        current,
        previous,
        learning.bestHours.map((h) => h.hour),
      ),
      search,
    };
    const actions = audit.findings
      .filter((f) => f.level !== 'tip')
      .concat(audit.findings.filter((f) => f.level === 'tip'))
      .slice(0, 3)
      .map((f) => ACTION_EN[f.id]?.(f.params ?? {}) ?? f.id);
    const worded = await this.wordWithAi(organizationId, metrics, actions);
    const summary = worded ?? templateBrief(metrics, actions);

    const source: 'ai' | 'template' = worded ? 'ai' : 'template';
    const values = {
      organizationId,
      weekStart: weekStartUtc(now),
      periodFrom: from,
      periodTo: to,
      metrics: metrics as unknown as Record<string, unknown>,
      summary,
      source,
      createdAt: new Date(),
    };
    const [row] = await this.db
      .insert(socialWeeklyBriefs)
      .values(values)
      .onConflictDoUpdate({
        target: [
          socialWeeklyBriefs.organizationId,
          socialWeeklyBriefs.weekStart,
        ],
        set: values,
      })
      .returning();
    return this.toView(row);
  }

  private toView(row: typeof socialWeeklyBriefs.$inferSelect): WeeklyBriefView {
    return {
      id: row.id,
      weekStart: String(row.weekStart),
      periodFrom: row.periodFrom.toISOString(),
      periodTo: row.periodTo.toISOString(),
      metrics: row.metrics as unknown as BriefMetrics,
      summary: row.summary,
      source: row.source,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async latestBrief(organizationId: string): Promise<WeeklyBriefView | null> {
    const [row] = await this.db
      .select()
      .from(socialWeeklyBriefs)
      .where(eq(socialWeeklyBriefs.organizationId, organizationId))
      .orderBy(desc(socialWeeklyBriefs.weekStart))
      .limit(1);
    return row ? this.toView(row) : null;
  }

  /** "Refresh brief" button: owner/admin only, at most every 10 minutes per org. */
  async refreshBrief(organizationId: string, actor: { role: string }) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can refresh the brief',
      );
    }
    const fresh = await this.redis.setIfNotExists(
      `social:brief:refresh:${organizationId}`,
      '1',
      BRIEF_REFRESH_SECONDS,
    );
    if (!fresh) return this.latestBrief(organizationId);
    return this.generateBrief(organizationId);
  }

  /**
   * Monday job: a brief for every org that published or got website enquiries in the last
   * four weeks; owners and admins get a notification. Orgs without activity are skipped.
   */
  async weeklyBriefsDue(now = new Date()): Promise<number> {
    const orgs = (await this.db.execute(sql`
      SELECT DISTINCT organization_id FROM social_posts
      WHERE published_at >= now() - interval '28 days'
    `)) as unknown as { organization_id: string }[];
    let made = 0;
    for (const { organization_id: organizationId } of orgs) {
      try {
        const brief = await this.generateBrief(organizationId, now);
        if (!brief) continue;
        made += 1;
        await this.notifyOwners(organizationId, brief.summary.headline);
      } catch (err) {
        this.logger.warn(
          `Weekly brief failed for ${organizationId}: ${(err as Error).message}`,
        );
      }
    }
    return made;
  }

  private async notifyOwners(organizationId: string, headline: string) {
    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          sql`${organizationMemberships.role} IN ('owner', 'admin')`,
        ),
      );
    for (const { userId } of owners) {
      try {
        await this.notifications.createNotification(
          organizationId,
          userId,
          'Your weekly marketing brief',
          headline.slice(0, 300),
          'workflow_alert',
          {
            event: 'social_weekly_brief',
            link: '/dashboard/social?tab=performance',
          },
        );
      } catch (err) {
        this.logger.warn(
          `Brief notification failed: ${(err as Error).message}`,
        );
      }
    }
  }
}
