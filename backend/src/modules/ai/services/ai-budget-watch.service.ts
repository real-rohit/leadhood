import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { users } from '../../../core/database/schema/users.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { resolveOrgTimezone, zonedParts } from '../../../shared/utils/org-timezone.util.js';
import {
  budgetAlertedRedisKey,
  budgetAlertTtlSeconds,
  budgetEventText,
  evaluateBudget,
  type BudgetEvent,
  type BudgetSnapshot,
} from '../utils/ai-spend-cap.util.js';
import { AiCoreService } from './ai-core.service.js';

const TICK_MS = 10 * 60_000;
/** Events about the org-wide cap itself; not sent while the org is already paused by that cap. */
const CAP_PROGRESS_KINDS = new Set<BudgetEvent['kind']>([
  'soft_budget_crossed',
  'threshold_crossed',
  'budget_crossed',
  'projected_limit_exceeded',
]);
const LOCK_KEY = 'ai:budget:watch:lock';
/** A prompt this large, or an answer this long, in one call is a runaway turn (roadmap R4). */
const RUNAWAY_PROMPT_TOKENS = 80_000;
const RUNAWAY_COMPLETION_TOKENS = 8_000;

/**
 * Budget watch (roadmap R4): every 10 minutes, per org with AI usage, compare today's and this
 * month's spend with the caps (85% / 95% steps, pace projection), each service with its own cap,
 * this hour with the same hour of the last 7 days (spend anomaly) and the last 10 minutes for
 * runaway calls. Each event is sent once a day per org: in-app notification to owners / admins and,
 * when the org chose it, one WhatsApp text through the default agent notifier number. Rules only,
 * no LLM; one aggregate query per org per tick. Off with DISABLE_BACKGROUND_WORKERS=true.
 */
@Injectable()
export class AiBudgetWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiBudgetWatchService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
    private readonly aiCore: AiCoreService,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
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
    const lock = await this.redis
      .getClient()
      .set(LOCK_KEY, '1', 'EX', Math.floor(TICK_MS / 1000) - 30, 'NX')
      .catch(() => null);
    if (lock !== 'OK') return;
    this.running = true;
    try {
      const orgs = await this.orgsWithRecentUsage(now);
      for (const org of orgs) {
        try {
          await this.checkOrg(org.id, (org.settings as Record<string, any>) || {}, now);
        } catch (err: any) {
          this.logger.warn(`[BudgetWatch] org ${org.id}: ${err?.message || err}`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Orgs that spent anything in the last 24h — the others have nothing to alert on. */
  private async orgsWithRecentUsage(now: Date) {
    const since = new Date(now.getTime() - 24 * 60 * 60_000);
    const active = await this.database.db
      .selectDistinct({ organizationId: aiUsageLogs.organizationId })
      .from(aiUsageLogs)
      .where(gte(aiUsageLogs.createdAt, since));
    const ids = active.map((r) => r.organizationId).filter(Boolean) as string[];
    if (!ids.length) return [];
    return this.database.db
      .select({ id: organizations.id, settings: organizations.settings })
      .from(organizations)
      .where(and(inArray(organizations.id, ids), isNotNull(organizations.settings)));
  }

  /** Public for tests and MCP: evaluate one org now and send what is new today. */
  async checkOrg(organizationId: string, orgSettings: Record<string, any>, now = new Date()): Promise<BudgetEvent[]> {
    const settings = await this.aiCore.budgetSettingsFor(orgSettings.aiSettings || {});
    const tz = resolveOrgTimezone(orgSettings);
    const parts = zonedParts(now, tz);
    const dayFraction = (parts.hour * 60 + parts.minute) / (24 * 60);
    const daysInMonth = new Date(Date.UTC(parts.year, parts.month, 0)).getUTCDate();
    const monthFraction = (parts.day - 1 + dayFraction) / daysInMonth;

    const counters = await this.aiCore.readSpendCounters(organizationId, now);
    const [hour, runawayTurns] = await Promise.all([
      settings.anomalyMultiplier > 0 ? this.hourStats(organizationId, tz, parts.hour, now) : Promise.resolve(undefined),
      this.runawayTurns(organizationId, now),
    ]);

    const snapshot: BudgetSnapshot = {
      settings,
      daySpendUsd: counters.day,
      monthSpendUsd: counters.month,
      serviceSpendUsd: counters.services,
      dayFraction,
      monthFraction,
      hour,
      runawayTurns,
    };
    // While the org is paused by a cap the owner already has the "AI paused" alert; repeating the
    // step / pace / crossed events every tick (or every day for the month) until they resume is noise.
    const pausedByCap = !!orgSettings.aiSettings?.spendCapPausedAt;
    const events = evaluateBudget(snapshot).filter((e) => !(pausedByCap && CAP_PROGRESS_KINDS.has(e.kind)));
    const sent: BudgetEvent[] = [];
    for (const e of events) {
      const key = budgetAlertedRedisKey(organizationId, e.key, now);
      const first = await this.redis
        .getClient()
        .set(key, '1', 'EX', budgetAlertTtlSeconds(e.key), 'NX')
        .catch(() => null);
      if (first !== 'OK') continue;
      await this.deliver(organizationId, settings.alertChannel, e);
      sent.push(e);
    }
    if (sent.length) {
      this.logger.warn(`[BudgetWatch] org ${organizationId}: ${sent.map((e) => e.key).join(', ')}`);
    }
    return sent;
  }

  /** This hour so far (org timezone) and the median of the same hour over the trailing 7 days. */
  private async hourStats(organizationId: string, tz: string, hour: number, now: Date) {
    const since = new Date(now.getTime() - 8 * 24 * 60 * 60_000);
    const rows = await this.database.db
      .select({
        day: sql<string>`to_char(${aiUsageLogs.createdAt} AT TIME ZONE ${tz}, 'YYYY-MM-DD')`,
        calls: sql<number>`COUNT(*)::int`,
        spend: sql<string>`COALESCE(SUM(${aiUsageLogs.costEstimate}::numeric), 0)::text`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, organizationId),
          gte(aiUsageLogs.createdAt, since),
          sql`EXTRACT(HOUR FROM ${aiUsageLogs.createdAt} AT TIME ZONE ${tz}) = ${hour}`,
        ),
      )
      .groupBy(sql`1`);
    const todayKey = zonedParts(now, tz);
    const today = `${todayKey.year}-${String(todayKey.month).padStart(2, '0')}-${String(todayKey.day).padStart(2, '0')}`;
    const cur = rows.find((r) => r.day === today);
    const past = rows.filter((r) => r.day !== today);
    const median = (xs: number[]) => {
      if (!xs.length) return 0;
      const s = [...xs].sort((a, b) => a - b);
      const m = Math.floor(s.length / 2);
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    };
    return {
      spendUsd: cur ? parseFloat(cur.spend) || 0 : 0,
      calls: cur ? Number(cur.calls) || 0 : 0,
      medianSpendUsd: median(past.map((r) => parseFloat(r.spend) || 0)),
      medianCalls: median(past.map((r) => Number(r.calls) || 0)),
    };
  }

  /** Calls in the last tick that hit the output limit or carried an oversized prompt. */
  private async runawayTurns(organizationId: string, now: Date) {
    const since = new Date(now.getTime() - TICK_MS);
    const rows = await this.database.db
      .select({
        operationType: aiUsageLogs.operationType,
        promptTokens: aiUsageLogs.promptTokens,
        completionTokens: aiUsageLogs.completionTokens,
        finish: sql<string | null>`${aiUsageLogs.metadata}->>'finishReason'`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, organizationId),
          gte(aiUsageLogs.createdAt, since),
          lt(aiUsageLogs.createdAt, now),
          sql`(${aiUsageLogs.promptTokens} > ${RUNAWAY_PROMPT_TOKENS} OR ${aiUsageLogs.completionTokens} >= ${RUNAWAY_COMPLETION_TOKENS} OR lower(COALESCE(${aiUsageLogs.metadata}->>'finishReason', '')) IN ('max_tokens', 'length'))`,
        ),
      )
      .limit(20);
    return rows.map((r) => ({
      operationType: r.operationType,
      reason:
        r.finish && ['max_tokens', 'length'].includes(String(r.finish).toLowerCase())
          ? 'hit the output limit'
          : (r.promptTokens || 0) > RUNAWAY_PROMPT_TOKENS
            ? `prompt ${r.promptTokens} tokens`
            : `answer ${r.completionTokens} tokens`,
    }));
  }

  private async deliver(organizationId: string, channel: 'app' | 'whatsapp' | 'both', e: BudgetEvent) {
    const rate = await Promise.resolve()
      .then(() => this.aiCore.estimateCredits(1))
      .catch(() => 0);
    const text = budgetEventText(e, rate);
    const admins = await this.database.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      );
    const userIds = admins.map((a) => a.userId);
    if (channel === 'app' || channel === 'both') {
      await Promise.all(
        userIds.map((userId) =>
          this.notifications
            .createNotification(organizationId, userId, text.title, text.body, 'ai_budget_alert', {
              kind: e.kind,
              scope: e.scope,
              spentUsd: e.spentUsd,
              capUsd: e.capUsd,
              ratio: e.ratio,
            })
            .catch((err) => this.logger.warn(`[BudgetWatch] notification failed: ${err?.message || err}`)),
        ),
      );
    }
    if (channel === 'whatsapp' || channel === 'both') {
      await this.sendWhatsApp(organizationId, userIds, `*${text.title}*\n${text.body}`);
    }
  }

  /** One WhatsApp text per owner / admin with a WhatsApp number, from the default agent notifier. */
  private async sendWhatsApp(organizationId: string, userIds: string[], text: string) {
    if (!userIds.length) return;
    const [notifier] = await this.database.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.organizationId, organizationId), eq(whatsappInstances.isDefaultAgentNotifier, true)))
      .limit(1);
    if (!notifier) {
      this.logger.warn(`[BudgetWatch] org ${organizationId}: no default agent notifier number — WhatsApp alert skipped`);
      return;
    }
    const people = await this.database.db
      .select({ id: users.id, profile: users.profile })
      .from(users)
      .where(inArray(users.id, userIds));
    for (const person of people) {
      const raw = (person.profile as Record<string, unknown>)?.whatsappNumber;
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
          organizationId,
        });
      } catch (err: any) {
        this.logger.warn(`[BudgetWatch] WhatsApp alert to ${person.id} not queued: ${err?.message || err}`);
      }
    }
  }
}
