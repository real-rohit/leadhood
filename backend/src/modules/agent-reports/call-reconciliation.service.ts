import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  leadActivities,
  notifications,
  organizationMemberships,
  users,
} from '../../core/database/schema/index.js';
import { agentPhoneCallEvents } from '../../core/database/schema/agent_phone_call_events.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { callOccurredAtSql } from './agent-reports-advanced.metrics.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedDateKey,
  zonedKeyStart,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';

/** Agent-day drift between what the phone dialled and what CRM recorded. */
export interface CallDriftRow {
  userId: string;
  agentName: string;
  dialed: number;
  crmCalls: number;
  recordings: number;
  gap: number;
  gapRatio: number;
  reported: number;
}

/** Below this a single missed call would look like a catastrophic ratio. */
const MIN_DIALS_TO_ALERT = 5;
const DEFAULT_GAP_RATIO = 0.4;
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
/** Alert once the day is effectively over in the org's timezone. */
const ALERT_AFTER_LOCAL_HOUR = 21;

/**
 * Nothing in the product notices when an agent's calls stop reaching CRM — the
 * gap is only visible if a human opens the dashboard. This closes that by
 * reconciling the phone log against CRM calls every night and telling the
 * owner when an agent's day drifted.
 */
@Injectable()
export class CallReconciliationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CallReconciliationService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly notificationsService: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.CALL_RECONCILIATION_ENABLED === 'false') {
      this.logger.log('Call reconciliation disabled by env');
      return;
    }
    // Interval rather than cron: no scheduler dependency, and the per-day
    // notification marker makes a duplicate tick harmless.
    this.timer = setInterval(() => {
      void this.tick();
    }, CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      // Each org's own day: only orgs where it is already past 21:00 local time.
      await this.runForDay(null, { now: new Date() });
    } catch (err) {
      this.logger.warn(`Call reconciliation tick failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * Reconcile every org and alert owners once per day. `dayKey` null → each org's current local
   * day, only once it is past ALERT_AFTER_LOCAL_HOUR there.
   */
  async runForDay(dayKey: string | null, opts?: { force?: boolean; now?: Date }) {
    const orgs = await this.db.db
      .selectDistinct({ organizationId: agentPhoneCallEvents.organizationId })
      .from(agentPhoneCallEvents)
      .where(eq(agentPhoneCallEvents.source, 'call_log'));

    let alerted = 0;
    for (const org of orgs) {
      try {
        let orgDayKey = dayKey;
        if (!orgDayKey) {
          const tz = await loadOrgTimezone(this.db.db, org.organizationId);
          const now = opts?.now ?? new Date();
          if (zonedParts(now, tz).hour < ALERT_AFTER_LOCAL_HOUR) continue;
          orgDayKey = zonedDateKey(now, tz);
        }
        const sent = await this.reconcileOrg(
          org.organizationId,
          orgDayKey,
          opts?.force === true,
        );
        if (sent) alerted += 1;
      } catch (err) {
        this.logger.warn(
          `Reconcile failed for org ${org.organizationId}: ${String(err)}`,
        );
      }
    }
    return { dayKey, organizations: orgs.length, alerted };
  }

  private async reconcileOrg(
    organizationId: string,
    dayKey: string,
    force: boolean,
  ): Promise<boolean> {
    if (!force && (await this.alreadyAlerted(organizationId, dayKey))) {
      return false;
    }

    const drift = await this.computeDrift(organizationId, dayKey);
    const threshold = this.gapRatioThreshold();
    const offenders = drift.filter(
      (d) => d.dialed >= MIN_DIALS_TO_ALERT && d.gapRatio >= threshold,
    );
    if (offenders.length === 0) return false;

    const recipients = await this.owners(organizationId);
    if (recipients.length === 0) return false;

    const worst = offenders
      .slice()
      .sort((a, b) => b.gap - a.gap)
      .slice(0, 4);
    const summary = worst
      .map((d) => `${d.agentName}: ${d.crmCalls}/${d.dialed} in Leadhood`)
      .join(', ');
    const more =
      offenders.length > worst.length
        ? ` +${offenders.length - worst.length} more`
        : '';

    await Promise.all(
      recipients.map((userId) =>
        this.notificationsService.createNotification(
          organizationId,
          userId,
          'Calls missing from Leadhood',
          `${summary}${more}`,
          'workflow_alert',
          {
            event: 'call_gap_drift',
            dateKey: dayKey,
            agents: offenders.map((d) => ({
              userId: d.userId,
              dialed: d.dialed,
              crmCalls: d.crmCalls,
              gap: d.gap,
            })),
          },
        ),
      ),
    );
    return true;
  }

  /** Dialed (phone log) vs CRM calls vs uploaded recordings, per agent. */
  async computeDrift(
    organizationId: string,
    dayKey: string,
  ): Promise<CallDriftRow[]> {
    const tz = await loadOrgTimezone(this.db.db, organizationId);
    const from = zonedKeyStart(dayKey, tz);
    const to = zonedKeyStart(addDaysToKey(dayKey, 1), tz);
    const fromIso = from.toISOString();
    const toIso = to.toISOString();

    const ledger = await this.db.db
      .select({
        userId: agentPhoneCallEvents.userId,
        dialed: sql<number>`count(*) filter (where ${agentPhoneCallEvents.source} = 'call_log')::int`,
        recordings: sql<number>`count(*) filter (where coalesce(${agentPhoneCallEvents.source}, 'recording') <> 'call_log')::int`,
        reported: sql<number>`count(*) filter (where ${agentPhoneCallEvents.agentReason} is not null)::int`,
      })
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, organizationId),
          sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt}) >= ${fromIso}::timestamptz`,
          sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt}) < ${toIso}::timestamptz`,
        ),
      )
      .groupBy(agentPhoneCallEvents.userId);

    const occurredAt = callOccurredAtSql();
    const crm = await this.db.db
      .select({
        userId: leadActivities.performedById,
        crmCalls: sql<number>`count(*)::int`,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          eq(leadActivities.type, 'call'),
          sql`${occurredAt} >= ${fromIso}::timestamptz`,
          sql`${occurredAt} < ${toIso}::timestamptz`,
        ),
      )
      .groupBy(leadActivities.performedById);

    const crmByUser = new Map(
      crm
        // System imports with no performer cannot be pinned to an agent.
        .filter((r) => r.userId)
        .map((r) => [String(r.userId), Number(r.crmCalls) || 0]),
    );
    const userIds = new Set<string>([
      ...ledger.map((r) => String(r.userId)),
      ...crmByUser.keys(),
    ]);
    const names = await this.names([...userIds]);

    const rows: CallDriftRow[] = [];
    for (const userId of userIds) {
      const l = ledger.find((r) => String(r.userId) === userId);
      const dialed = Number(l?.dialed) || 0;
      const crmCalls = crmByUser.get(userId) || 0;
      const gap = Math.max(0, dialed - crmCalls);
      rows.push({
        userId,
        agentName: names.get(userId) || 'Agent',
        dialed,
        crmCalls,
        recordings: Number(l?.recordings) || 0,
        gap,
        gapRatio: dialed > 0 ? gap / dialed : 0,
        reported: Number(l?.reported) || 0,
      });
    }
    return rows.sort((a, b) => b.gap - a.gap);
  }

  private gapRatioThreshold(): number {
    const raw = Number(process.env.CALL_GAP_ALERT_RATIO);
    if (Number.isFinite(raw) && raw > 0 && raw <= 1) return raw;
    return DEFAULT_GAP_RATIO;
  }

  /** One alert per org per day, using the notification row as the marker. */
  private async alreadyAlerted(
    organizationId: string,
    dayKey: string,
  ): Promise<boolean> {
    const [row] = await this.db.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.organizationId, organizationId),
          sql`${notifications.metadata}->>'event' = 'call_gap_drift'`,
          sql`${notifications.metadata}->>'dateKey' = ${dayKey}`,
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  private async owners(organizationId: string): Promise<string[]> {
    const rows = await this.db.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          isNull(users.deletedAt),
        ),
      );
    return rows
      .filter((r) => r.role === 'owner' || r.role === 'admin')
      .map((r) => r.userId);
  }

  private async names(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.db.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, userIds));
    return new Map(rows.map((r) => [r.id, r.name?.trim() || 'Agent']));
  }
}
