import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { organizationMemberships, organizations, users, whatsappInstances } from '../../../core/database/schema/index.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { resolveOrgTimezone, zonedDateKey, zonedParts } from '../../../shared/utils/org-timezone.util.js';
import { statusReplyIntent } from '../../evolution/utils/status-reply.util.js';
import { SocialPerformanceService } from './social-performance.service.js';
import { SocialCompetitorsService } from './social-competitors.service.js';

const TICK_MS = 15 * 60 * 1000;
const LOCK_KEY = 'social:weekly-report:tick';
/** Monday, 9 AM in the org's own timezone. */
const REPORT_WEEKDAY = 1;
const REPORT_HOUR = 9;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const PATH = '/dashboard/social?tab=performance';

export interface WeeklySocialReport {
  from: Date;
  to: Date;
  posts: { published: number; byChannel: Record<string, number>; enquiries: number };
  bestPost: { caption: string; enquiries: number; reach: number | null } | null;
  status: { posted: number; replies: number; asks: number; leads: number };
  comments: { total: number; leads: number };
  /** Competitors' best post this week, when competitors are set up. */
  competitorTop?: string | null;
}

/** The report as one short WhatsApp / bell text (English app text; numbers only). */
export function weeklyReportText(r: WeeklySocialReport, businessName: string, timeZone: string, link: string): string {
  const day = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone });
  const channels = Object.entries(r.posts.byChannel)
    .map(([c, n]) => `${c[0].toUpperCase()}${c.slice(1)} ${n}`)
    .join(', ');
  const lines = [
    `*${businessName}: social media this week* (${day(r.from)} – ${day(new Date(r.to.getTime() - 1))})`,
    `• Posts: ${r.posts.published} published${channels ? ` (${channels})` : ''} · ${r.posts.enquiries} enquiries`,
  ];
  if (r.bestPost && r.bestPost.enquiries > 0) {
    lines.push(`• Best post: "${r.bestPost.caption.replace(/\s+/g, ' ').slice(0, 70)}" · ${r.bestPost.enquiries} enquiries`);
  }
  lines.push(
    `• WhatsApp Status: ${r.status.posted} posted · ${r.status.replies} replies · ${r.status.asks} asked rate/details`,
    `• Comments: ${r.comments.total} new · ${r.comments.leads} became leads`,
    `• Enquiries from social in all: ${r.posts.enquiries + r.status.leads + r.comments.leads}`,
  );
  if (r.competitorTop) lines.push(`• Competitors' top post: ${r.competitorTop.slice(0, 160)}`);
  if (link) lines.push(`Open: ${link}`);
  return lines.join('\n');
}

/**
 * Monday-morning social report (posts, WhatsApp Status, comments and the enquiries they brought)
 * to owners and admins: a bell notification, and a WhatsApp from the team notifier number.
 * Social settings → "Monday report on WhatsApp" turns it off. Orgs with no social activity in the
 * week get nothing.
 */
@Injectable()
export class SocialWeeklyReportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SocialWeeklyReportService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly performance: SocialPerformanceService,
    private readonly competitors: SocialCompetitorsService,
    @Optional() @InjectQueue('outbound-messages') private readonly outboundQueue?: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    const claimed = await this.redis.setIfNotExists(LOCK_KEY, String(process.pid), Math.floor(TICK_MS / 1000) - 30).catch(() => false);
    if (!claimed) return;
    this.running = true;
    try {
      const orgs = await this.db
        .select({ id: organizations.id, slug: organizations.slug, settings: organizations.settings })
        .from(organizations)
        .where(sql`coalesce(${organizations.settings}->'social'->>'weeklyReport', 'true') <> 'false'`);
      for (const org of orgs) {
        const tz = resolveOrgTimezone(org.settings);
        const parts = zonedParts(now, tz);
        if (parts.weekday !== REPORT_WEEKDAY || parts.hour !== REPORT_HOUR) continue;
        const key = `social:weekly-report:${org.id}:${zonedDateKey(now, tz)}`;
        if (!(await this.redis.setIfNotExists(key, '1', 3 * 24 * 3600).catch(() => false))) continue;
        try {
          await this.sendFor(org, tz, now);
        } catch (err) {
          this.logger.warn(`Weekly social report failed for ${org.id}: ${(err as Error).message}`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** The last 7 days' numbers. Exposed for tests and MCP. */
  async build(organizationId: string, to = new Date()): Promise<WeeklySocialReport> {
    const from = new Date(to.getTime() - WEEK_MS);
    const perf = await this.performance.between(organizationId, from, to);
    const byChannel: Record<string, number> = {};
    for (const c of perf.byChannel) if (c.posts) byChannel[c.channel] = c.posts;
    const best = [...perf.posts].sort((a, b) => b.totals.enquiries - a.totals.enquiries)[0];
    const since = from.toISOString();
    const until = to.toISOString();
    const [status] = (await this.db.execute(sql`
      select count(*) filter (where status = 'posted')::int as posted
      from whatsapp_status_posts
      where organization_id = ${organizationId}
        and coalesce(posted_at, scheduled_at) >= ${since}::timestamptz and coalesce(posted_at, scheduled_at) < ${until}::timestamptz
    `)) as unknown as { posted: number }[];
    const replies = (await this.db.execute(sql`
      select lead_id::text as lead_id, content from whatsapp_status_replies
      where organization_id = ${organizationId}
        and created_at >= ${since}::timestamptz and created_at < ${until}::timestamptz
    `)) as unknown as { lead_id: string | null; content: string | null }[];
    const asking = Array.from(replies).filter((r) => statusReplyIntent(r.content));
    const [comments] = (await this.db.execute(sql`
      select count(*)::int as total, count(lead_id)::int as leads from social_comments
      where organization_id = ${organizationId}
        and commented_at >= ${since}::timestamptz and commented_at < ${until}::timestamptz
    `)) as unknown as { total: number; leads: number }[];
    return {
      from,
      to,
      posts: { published: perf.totals.posts, byChannel, enquiries: perf.totals.enquiries },
      bestPost: best
        ? {
            caption: best.caption || '',
            enquiries: best.totals.enquiries,
            reach: best.channels.some((c) => c.reach != null) ? best.channels.reduce((n, c) => n + (c.reach ?? 0), 0) : null,
          }
        : null,
      status: {
        posted: status?.posted ?? 0,
        replies: replies.length,
        asks: asking.length,
        leads: new Set(asking.map((r) => r.lead_id).filter(Boolean)).size,
      },
      comments: { total: comments?.total ?? 0, leads: comments?.leads ?? 0 },
      competitorTop: (await this.competitors.topPosts(organizationId, 1).catch(() => []))[0] ?? null,
    };
  }

  private async sendFor(org: { id: string; slug: string; settings: any }, tz: string, now: Date) {
    const report = await this.build(org.id, now);
    const quiet =
      !report.posts.published && !report.status.posted && !report.status.replies && !report.comments.total;
    if (quiet) return;
    const base = (process.env.FRONTEND_URL || process.env.APP_URL || '').replace(/\/$/, '');
    const [profile] = (await this.db.execute(
      sql`select company_name from business_profiles where organization_id = ${org.id} limit 1`,
    )) as unknown as { company_name: string | null }[];
    const name = profile?.company_name?.trim() || org.slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    const text = weeklyReportText(report, name, tz, base ? `${base}${PATH}` : '');
    const people = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, org.id),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    const userIds = people.map((p) => p.userId);
    for (const userId of userIds) {
      await this.notifications
        .createNotification(org.id, userId, 'Social media this week', text.slice(0, 1000), 'workflow_alert', { href: PATH, event: 'social.weekly_report' })
        .catch((err) => this.logger.warn(`Weekly report bell to ${userId} failed: ${(err as Error).message}`));
    }
    await this.sendWhatsApp(org.id, userIds, text);
  }

  /** From the org's default agent notifier number; members without a WhatsApp number are skipped. */
  private async sendWhatsApp(organizationId: string, userIds: string[], text: string) {
    if (!this.outboundQueue || !userIds.length) return;
    const [notifier] = await this.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.organizationId, organizationId), eq(whatsappInstances.isDefaultAgentNotifier, true)))
      .limit(1);
    if (!notifier) return;
    const people = await this.db.select({ id: users.id, profile: users.profile }).from(users).where(inArray(users.id, userIds));
    for (const person of people) {
      const raw = (person.profile as Record<string, unknown> | null)?.whatsappNumber;
      const phone = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
      if (!phone) continue;
      await this.outboundQueue
        .add('send-message', {
          isAgentNotification: true,
          providerInstanceId: notifier.providerInstanceId,
          provider: notifier.provider,
          apiKey: notifier.metadata,
          to: phone,
          type: 'text',
          text,
          organizationId,
        })
        .catch((err) => this.logger.warn(`Weekly report WhatsApp to ${person.id} not queued: ${(err as Error).message}`));
    }
  }
}
