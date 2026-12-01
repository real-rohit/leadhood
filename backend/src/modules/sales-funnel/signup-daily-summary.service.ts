import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { leads, organizationMemberships, users, whatsappInstances } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { zonedParts } from '../../shared/utils/org-timezone.util.js';
import { SalesFunnelService } from './sales-funnel.service.js';
import { SignupWatchService } from './signup-watch.service.js';
import type { OnboardingSnapshot } from './signup-onboarding.util.js';
import { dailySummaryCounts, dailySummaryText, istYesterday, type DailySummary } from './signup-stuck.util.js';

const TICK_MS = 10 * 60_000;
const LOOKBACK_DAYS = 31;

/**
 * Every morning (System Console → Sales funnel, default 9 am India time): one WhatsApp to the
 * Leadhood workspace owner(s) with yesterday's sign-ups — how many, how many finished the pop-up,
 * connected WhatsApp, added products — and how many sign-ups are stuck on each step now. Sent from
 * the Leadhood workspace's operations (default notifier) number, like the other owner alerts.
 * Off under DISABLE_BACKGROUND_WORKERS / NODE_ENV=test; once per day across replicas (Redis key).
 */
@Injectable()
export class SignupDailySummaryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SignupDailySummaryService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly funnel: SalesFunnelService,
    private readonly watch: SignupWatchService,
    @Optional() @InjectQueue('outbound-messages') private readonly outboundQueue?: Queue,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.logger.warn(`Daily summary failed: ${e?.message ?? e}`)), TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sends at most once per India-time day, in the configured hour. Returns how many were queued. */
  async tick(now = new Date()): Promise<number> {
    const { organizationId: salesOrg, signupWatch } = await this.funnel.getSettings();
    if (!salesOrg || !signupWatch.dailySummaryEnabled) return 0;
    if (zonedParts(now, 'Asia/Kolkata').hour !== signupWatch.dailySummaryHour) return 0;
    const { key } = istYesterday(now);
    // One replica, one send per day; a Redis error means "don't send" (never twice).
    const claimed = await this.redis
      .setIfNotExists(`signup-watch:daily-summary:${key}`, String(process.pid), 36 * 3600)
      .catch(() => false);
    if (!claimed) return 0;
    const { text } = await this.build(salesOrg, now);
    return this.send(salesOrg, text);
  }

  /** The summary of yesterday (India time) for the Leadhood workspace. */
  async build(salesOrg: string, now = new Date()): Promise<{ counts: DailySummary; text: string; date: string }> {
    const { start, end, key } = istYesterday(now);
    const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString();
    const rows = (await this.db
      .select({
        signedUpAt: sql<string | null>`${leads.customerData}->>'signedUpAt'`,
        createdAt: leads.createdAt,
        onboarding: sql<Partial<OnboardingSnapshot> | null>`${leads.customerData}->'onboarding'`,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, salesOrg),
          isNull(leads.deletedAt),
          sql`${leads.createdAt} >= ${since}::timestamptz`,
          sql`${leads.customerData} ? 'signupOrgId'`,
        ),
      )) as Array<{ signedUpAt: string | null; createdAt: Date | string | null; onboarding: Partial<OnboardingSnapshot> | null }>;
    const counts = dailySummaryCounts(
      rows.map((r) => ({
        signedUpAt: r.signedUpAt,
        createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
        onboarding: r.onboarding,
      })),
      start,
      end,
    );
    const lang = await this.watch.taskLanguage(salesOrg);
    return { counts, text: dailySummaryText(counts, key, lang), date: key };
  }

  /** One WhatsApp per Leadhood workspace owner with a WhatsApp number, from its notifier number. */
  private async send(salesOrg: string, text: string): Promise<number> {
    if (!this.outboundQueue) return 0;
    const [notifier] = await this.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.organizationId, salesOrg), eq(whatsappInstances.isDefaultAgentNotifier, true)))
      .limit(1);
    if (!notifier) {
      this.logger.warn('Sign-up daily summary skipped: the Leadhood workspace has no operations (notifier) number');
      return 0;
    }
    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, salesOrg),
          eq(organizationMemberships.role, 'owner'),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    if (!owners.length) return 0;
    const people = await this.db
      .select({ id: users.id, profile: users.profile })
      .from(users)
      .where(inArray(users.id, owners.map((o) => o.userId)));
    let sent = 0;
    for (const p of people) {
      const raw = (p.profile as Record<string, unknown> | null)?.whatsappNumber;
      const phone = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
      if (!phone) continue;
      try {
        await this.outboundQueue.add('send-message', {
          isAgentNotification: true,
          providerInstanceId: notifier.providerInstanceId,
          provider: notifier.provider,
          apiKey: notifier.metadata,
          to: phone,
          type: 'text',
          text,
          organizationId: salesOrg,
        });
        sent++;
      } catch (err: any) {
        this.logger.warn(`Sign-up daily summary to ${p.id} not queued: ${err?.message ?? err}`);
      }
    }
    return sent;
  }
}
