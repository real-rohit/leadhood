import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizationMemberships, organizations, users, whatsappInstances } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { resolveOrgTimezone, zonedDateKey, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { AiTuneupHealthService } from './ai-tuneup-health.service.js';
import { AiTuneupService } from './ai-tuneup.service.js';
import { notifyInstantFor, weekLabelFor } from './ai-tuneup.rotation.util.js';
import { resolveTuneupSettings } from './ai-tuneup.settings.util.js';
import type { AiTuneupSettings } from './ai-tuneup.types.js';
import { detectDrops } from '../products/discovery/discovery-label.util.js';
import { productSearchWeeklyTrend } from '../products/discovery/discovery-monitor.js';
import { resolveProductDiscoverySettings } from '../products/discovery/product-discovery-settings.util.js';

const TICK_MS = 10 * 60_000;
const LOCK_KEY = 'ai:tuneup:lock';
const NIGHTLY_HOUR = 3;
const REMINDER_AFTER_MS = 3 * 86_400_000;
const PATH = '/dashboard/ai-tuneup';
const DISCOVERY_PATH = '/dashboard/ai-orchestration?tab=product-discovery';

export interface TuneupOrg {
  id: string;
  name: string;
  settings: Record<string, any> | null;
}

/**
 * Every 10 minutes, per org with the Tune-up enabled: (a) the nightly usage aggregation at 03:00
 * org time, once per night; (b) the "week is ready" notification at the configured weekday/hour;
 * (c) one reminder 3 days later when less than half the cards are closed. Off under
 * DISABLE_BACKGROUND_WORKERS / NODE_ENV=test; one replica at a time through a Redis lock.
 */
@Injectable()
export class AiTuneupSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiTuneupSchedulerService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly tuneup: AiTuneupService,
    private readonly health: AiTuneupHealthService,
    private readonly notifications: NotificationsService,
    @Optional() @InjectQueue('outbound-messages') private readonly outboundQueue?: Queue,
  ) {}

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
      const orgs = await this.enabledOrgs();
      for (const org of orgs) {
        try {
          await this.processOrg(org, now);
        } catch (error) {
          this.logger.warn(`Tune-up tick failed for org ${org.id}: ${error instanceof Error ? error.message : error}`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  async enabledOrgs(): Promise<TuneupOrg[]> {
    const rows = await this.database.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations)
      .where(sql`coalesce(${organizations.settings}->'aiTuneup'->>'enabled', 'true') <> 'false'`);
    return rows as TuneupOrg[];
  }

  /** One org, one tick. Exposed for tests. */
  async processOrg(org: TuneupOrg, now = new Date()): Promise<{ nightly: boolean; notified: boolean; reminded: boolean }> {
    const settings = resolveTuneupSettings(org.settings?.aiTuneup);
    const tz = resolveOrgTimezone(org.settings);
    const out = { nightly: false, notified: false, reminded: false };
    if (!settings.enabled) return out;

    // (a) nightly usage aggregation, once per org per night (03:00-03:59 org time).
    const parts = zonedParts(now, tz);
    if (parts.hour === NIGHTLY_HOUR) {
      const key = `ai:tuneup:nightly:${org.id}:${zonedDateKey(now, tz)}`;
      const first = await this.redis.setIfNotExists(key, '1', 36 * 3600).catch(() => true);
      if (first) {
        const snapshot = await this.health.computeNightly(org.id, now);
        await this.tuneup.applyNightlySnapshot(org.id, snapshot, now);
        out.nightly = true;
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    // (b) "week is ready" at weekday/hour, once per run.
    const { run } = await this.tuneup.ensureCurrentRun(org.id, now);
    const due = notifyInstantFor(run.weekStart, settings.weekday, settings.hour, tz);
    // Product search drop alert, once per week at the same instant (also for runs stamped silently).
    if (now.getTime() >= due.getTime()) {
      await this.productSearchAlert(org, settings, run.weekStart, now).catch((error) =>
        this.logger.warn(`Product search alert failed for org ${org.id}: ${error instanceof Error ? error.message : error}`),
      );
    }
    if (!run.notifiedAt && now.getTime() >= due.getTime()) {
      // A run created after its due instant (first tick after a deploy, an org created mid-week,
      // the weekday moved earlier) is stamped silently: only runs that existed before the due time
      // announce the week, so a deploy never pings every tenant at once.
      const createdAt = run.createdAt ? new Date(run.createdAt).getTime() : null;
      if (createdAt != null && createdAt > due.getTime()) {
        await this.tuneup.markNotified(run.id, 'notifiedAt', now);
        return out;
      }
      const progress = await this.tuneup.progress(run.id);
      await this.notify(org, settings, run.weekNo, progress, 'ready');
      await this.tuneup.markNotified(run.id, 'notifiedAt', now);
      out.notified = true;
      return out;
    }

    // (c) reminder 3 days after the notification when < 50% of the cards are closed.
    if (settings.reminder && run.notifiedAt && !run.remindedAt && now.getTime() - run.notifiedAt.getTime() >= REMINDER_AFTER_MS) {
      const progress = await this.tuneup.progress(run.id);
      if (progress.share < 0.5) {
        await this.notify(org, settings, run.weekNo, progress, 'reminder');
        out.reminded = true;
      }
      await this.tuneup.markNotified(run.id, 'remindedAt', now);
    }
    return out;
  }

  /**
   * Weekly product-search check (AI Orchestration → Product Discovery): when this week's checked
   * accuracy or found-something rate fell by alertDropPoints against the weeks before, the
   * Tune-up recipients get one notification. Once per org per week.
   */
  async productSearchAlert(org: TuneupOrg, settings: AiTuneupSettings, weekStart: Date | string, now = new Date()): Promise<boolean> {
    const discovery = resolveProductDiscoverySettings(org.settings?.productDiscovery);
    if (!discovery.alertOnDrop) return false;
    const key = `ai:tuneup:search-alert:${org.id}:${new Date(weekStart).toISOString().slice(0, 10)}`;
    const first = await this.redis.setIfNotExists(key, '1', 8 * 86_400).catch(() => false);
    if (!first) return false;
    const trend = await productSearchWeeklyTrend(this.database.db as any, org.id, 6, now);
    const drops = detectDrops(trend, discovery.alertDropPoints);
    if (!drops.length) return false;
    const title = 'Product search got worse this week';
    const content = drops
      .map((d) =>
        d.metric === 'accuracy'
          ? `checked searches right: ${d.now}% (was ${d.before}%)`
          : `searches that found something: ${d.now}% (was ${d.before}%)`,
      )
      .join('; ');
    const userIds = await this.recipients(org.id, settings);
    for (const userId of userIds) {
      await this.notifications
        .createNotification(org.id, userId, title, content, 'ai_tuneup_due', { href: DISCOVERY_PATH, kind: 'product_search_drop', drops })
        .catch((error) => this.logger.warn(`Search alert to ${userId} failed: ${error instanceof Error ? error.message : error}`));
    }
    return true;
  }

  /**
   * Owners + admins (not blocked), or the explicit recipient list re-filtered through this org's
   * current non-blocked memberships (a removed member or a foreign id is dropped, never texted).
   */
  async recipients(orgId: string, settings: AiTuneupSettings): Promise<string[]> {
    if (Array.isArray(settings.recipients)) {
      if (!settings.recipients.length) return [];
      const members = await this.tuneup.memberUserIds(orgId, settings.recipients);
      return settings.recipients.filter((id) => members.has(id));
    }
    const rows = await this.database.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    return rows.map((r) => r.userId);
  }

  async notify(
    org: TuneupOrg,
    settings: AiTuneupSettings,
    weekNo: number,
    progress: { total: number; closed: number; passed: number; needDecision: number },
    kind: 'ready' | 'reminder',
  ): Promise<void> {
    const label = weekLabelFor(weekNo);
    const title = kind === 'ready' ? `AI Tune-up week ${weekNo} is ready` : `AI Tune-up week ${weekNo}: ${progress.total - progress.closed} cards still open`;
    const content =
      kind === 'ready'
        ? `${progress.passed} checks passed, ${progress.needDecision} need your decision`
        : `${progress.closed} of ${progress.total} cards closed so far; the week ends on Sunday`;
    const userIds = await this.recipients(org.id, settings);
    for (const userId of userIds) {
      await this.notifications
        .createNotification(org.id, userId, title, content, 'ai_tuneup_due', { href: PATH, weekNo, weekLabel: label, kind })
        .catch((error) => this.logger.warn(`Tune-up notification to ${userId} failed: ${error instanceof Error ? error.message : error}`));
    }
    if (settings.whatsapp && userIds.length) {
      await this.sendWhatsApp(org, settings, userIds, `${title} (${label}): ${content}. Open: ${(process.env.FRONTEND_URL || process.env.APP_URL || '').replace(/\/$/, '')}${PATH}`);
    }
  }

  /** Optional WhatsApp text through the chosen instance, else the org's default agent notifier. */
  private async sendWhatsApp(org: TuneupOrg, settings: AiTuneupSettings, userIds: string[], text: string) {
    if (!this.outboundQueue) return;
    const pick = {
      providerInstanceId: whatsappInstances.providerInstanceId,
      provider: whatsappInstances.provider,
      metadata: whatsappInstances.metadata,
    };
    let notifier: { providerInstanceId: string | null; provider: string | null; metadata: Record<string, any> | null } | undefined;
    if (settings.notifierInstanceId) {
      [notifier] = await this.database.db
        .select(pick)
        .from(whatsappInstances)
        .where(and(eq(whatsappInstances.id, settings.notifierInstanceId), eq(whatsappInstances.organizationId, org.id)))
        .limit(1);
    }
    if (!notifier) {
      [notifier] = await this.database.db
        .select(pick)
        .from(whatsappInstances)
        .where(and(eq(whatsappInstances.organizationId, org.id), eq(whatsappInstances.isDefaultAgentNotifier, true)))
        .limit(1);
    }
    if (!notifier) return;
    const people = await this.database.db.select({ id: users.id, profile: users.profile }).from(users).where(inArray(users.id, userIds));
    for (const person of people) {
      const raw = (person.profile as Record<string, unknown> | null)?.whatsappNumber;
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
          organizationId: org.id,
        });
      } catch (error) {
        this.logger.warn(`Tune-up WhatsApp to ${person.id} not queued: ${error instanceof Error ? error.message : error}`);
      }
    }
  }
}
