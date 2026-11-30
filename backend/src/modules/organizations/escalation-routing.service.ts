import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { users } from '../../core/database/schema/users.js';
import {
  autoPoolDayStart,
  resolveEscalationAutoPool,
  type EscalationAutoPoolSettings,
} from './escalation-auto-pool.util.js';

type DbExecutor = DatabaseService['db'] | Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

export interface TodayEscalationPool {
  /** Members flagged `is_default_escalation_agent`. */
  manual: string[];
  /** Eligible members who logged a call since `dayStart` (auto pool on only). */
  auto: string[];
  /** manual ∪ auto, sorted — the pool new work is spread across. */
  all: string[];
  dayStart: Date | null;
  autoPool: EscalationAutoPoolSettings;
}

export type EscalationDistributionMethod =
  | 'round_robin'
  | 'least_loaded'
  | 'random';

export interface EscalationRoutingSettings {
  method: EscalationDistributionMethod;
  /** Tracks the last agent picked (round robin). */
  lastAssignedUserId?: string | null;
}

const DEFAULT_ROUTING: EscalationRoutingSettings = {
  method: 'round_robin',
  lastAssignedUserId: null,
};

const PAUSED_AI_STATUSES = ['paused_by_system', 'paused_by_human'] as const;

@Injectable()
export class EscalationRoutingService {
  constructor(private readonly dbService: DatabaseService) {}

  resolveRoutingSettings(
    orgSettings: Record<string, unknown> | null | undefined,
  ): EscalationRoutingSettings {
    const raw = orgSettings?.escalationRouting as
      | Partial<EscalationRoutingSettings>
      | undefined;
    const method = raw?.method ?? DEFAULT_ROUTING.method;
    const validMethods: EscalationDistributionMethod[] = [
      'round_robin',
      'least_loaded',
      'random',
    ];
    return {
      method: validMethods.includes(method) ? method : DEFAULT_ROUTING.method,
      lastAssignedUserId: raw?.lastAssignedUserId ?? null,
    };
  }

  /**
   * Returns true when the user is currently in the org escalation pool
   * (`is_default_escalation_agent = true`).
   */
  async isUserInEscalationPool(
    organizationId: string,
    userId: string,
  ): Promise<boolean> {
    const [row] = await this.dbService.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.isDefaultEscalationAgent, true),
          isNull(organizationMemberships.blockedAt),
        ),
      )
      .limit(1);

    return Boolean(row);
  }

  /**
   * Picks the next escalation agent from the org pool and atomically advances
   * the round-robin cursor when applicable. Returns null when no agents are
   * configured in the escalation pool.
   */
  async pickNextEscalationAgent(
    organizationId: string,
  ): Promise<string | null> {
    return this.dbService.db.transaction(async (tx) => {
      const [org] = await tx
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .for('update');

      if (!org) return null;

      const { all: agentIds } = await this.loadTodayPool(
        tx,
        organizationId,
        org.settings as Record<string, unknown>,
      );

      if (agentIds.length === 0) return null;
      if (agentIds.length === 1) return agentIds[0];

      const routing = this.resolveRoutingSettings(
        org.settings as Record<string, unknown>,
      );

      let pickedUserId: string;
      switch (routing.method) {
        case 'least_loaded':
          pickedUserId = await this.pickLeastLoaded(
            tx,
            organizationId,
            agentIds,
          );
          break;
        case 'random':
          pickedUserId = agentIds[Math.floor(Math.random() * agentIds.length)];
          break;
        case 'round_robin':
        default:
          pickedUserId = this.pickRoundRobin(
            agentIds,
            routing.lastAssignedUserId,
          );
          break;
      }

      if (routing.method === 'round_robin') {
        const currentSettings = (org.settings || {}) as Record<string, unknown>;
        await tx
          .update(organizations)
          .set({
            settings: {
              ...currentSettings,
              escalationRouting: {
                ...routing,
                lastAssignedUserId: pickedUserId,
              },
            },
            updatedAt: new Date(),
          })
          .where(eq(organizations.id, organizationId));
      }

      return pickedUserId;
    });
  }

  /** Today's pool for an org: manual pool plus, with the auto pool on, members who have called today. */
  async getTodayPool(organizationId: string, now: Date = new Date()): Promise<TodayEscalationPool> {
    const [org] = await this.dbService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return this.loadTodayPool(
      this.dbService.db,
      organizationId,
      (org?.settings as Record<string, unknown>) || {},
      now,
    );
  }

  private async loadTodayPool(
    db: DbExecutor,
    organizationId: string,
    orgSettings: Record<string, unknown>,
    now: Date = new Date(),
  ): Promise<TodayEscalationPool> {
    const autoPool = resolveEscalationAutoPool(orgSettings);
    const manualRows = await db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.isDefaultEscalationAgent, true),
          isNull(organizationMemberships.blockedAt),
        ),
      )
      .orderBy(asc(organizationMemberships.userId));
    const manual = manualRows.map((r) => r.userId);

    let auto: string[] = [];
    let dayStart: Date | null = null;
    if (autoPool.enabled && autoPool.eligibleRoles.length > 0) {
      dayStart = autoPoolDayStart(now, autoPool.dayStartTime, autoPool.timezone);
      // A call counts when it was dialled out or connected — a missed incoming call does not.
      const rows = await db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.isDefaultEscalationAgent, false),
            inArray(organizationMemberships.role, autoPool.eligibleRoles),
            autoPool.excludedUserIds.length
              ? notInArray(organizationMemberships.userId, autoPool.excludedUserIds)
              : undefined,
            isNull(users.deletedAt),
            eq(users.status, 'active'),
            isNull(organizationMemberships.blockedAt),
            sql`EXISTS (
              SELECT 1 FROM agent_phone_call_events e
              WHERE e.organization_id = ${organizationId}
                AND e.user_id = ${organizationMemberships.userId}
                AND COALESCE(e.called_at, e.started_at, e.created_at) >= ${dayStart.toISOString()}::timestamptz
                AND COALESCE(e.called_at, e.started_at, e.created_at) <= ${now.toISOString()}::timestamptz + interval '5 minutes'
                AND (e.direction = 'outgoing' OR COALESCE(e.duration_seconds, 0) > 0)
            )`,
          ),
        )
        .orderBy(asc(organizationMemberships.userId));
      auto = rows.map((r) => r.userId);
    }

    const all = [...new Set([...manual, ...auto])].sort();
    return { manual, auto, all, dayStart, autoPool };
  }

  /** Unworked silent leads (§10bn): waiting in the queue, and open per pool agent. */
  async getSilentQueueStats(
    organizationId: string,
  ): Promise<{ queued: number; openByAgent: Record<string, number> }> {
    const rows = (await this.dbService.db.execute(sql`
      SELECT assigned_to_id AS "userId", count(*)::int AS n
      FROM tasks
      WHERE organization_id = ${organizationId}
        AND deleted_at IS NULL
        AND status IN ('todo', 'in_progress')
        AND source IN ('silent_lead', 'silent_first_contact')
        AND (metadata->>'poolQueued' = 'true' OR metadata->>'assignedViaPool' = 'true')
      GROUP BY 1
    `)) as unknown as Array<{ userId: string | null; n: number }>;
    let queued = 0;
    const openByAgent: Record<string, number> = {};
    for (const r of rows) {
      if (r.userId) openByAgent[r.userId] = r.n;
      else queued += r.n;
    }
    return { queued, openByAgent };
  }

  private pickRoundRobin(
    agentIds: string[],
    lastAssignedUserId: string | null | undefined,
  ): string {
    if (!lastAssignedUserId) return agentIds[0];
    // agentIds is sorted; the pool can change during the day (auto pool), so take the next id after
    // the last pick even when that agent has left the pool.
    return agentIds.find((id) => id > lastAssignedUserId) ?? agentIds[0];
  }

  private async pickLeastLoaded(
    tx: Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0],
    organizationId: string,
    agentIds: string[],
  ): Promise<string> {
    const counts = await tx
      .select({
        assignedUserId: conversations.assignedUserId,
        count: sql<number>`count(*)::int`,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          inArray(conversations.assignedUserId, agentIds),
          inArray(conversations.aiStatus, [...PAUSED_AI_STATUSES]),
        ),
      )
      .groupBy(conversations.assignedUserId);

    const countByAgent = new Map<string, number>(
      counts.map((row) => [row.assignedUserId!, row.count]),
    );

    let minCount = Infinity;
    let picked = agentIds[0];
    for (const agentId of agentIds) {
      const count = countByAgent.get(agentId) ?? 0;
      if (count < minCount) {
        minCount = count;
        picked = agentId;
      }
    }
    return picked;
  }
}
