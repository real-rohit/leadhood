import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { leadActivities } from '../../core/database/schema/leads.js';
import { users } from '../../core/database/schema/users.js';
import {
  resolveOrgTimezone,
  zonedDateKey,
  zonedDayStart,
} from '../../shared/utils/org-timezone.util.js';
import {
  ACTIVE_WINDOW_MS,
  anyCapOn,
  buildTaskLoadPatch,
  capFor,
  capFull,
  fallbackAssignee,
  leavesFrom,
  onLeave,
  orderOverflowCandidates,
  resolveTaskLoadSettings,
  skipReason,
  taskLoadWindowStart,
  withinWorkingHours,
  type OverflowCandidate,
  type TaskLoadSettings,
} from './task-load.util.js';

/** Automatic sales tasks: the ones the cap counts and overflow may move (task-load.util.ts). */
export const CAPPED_TASK_TYPES = [
  'escalation_follow_up',
  'human_owned_follow_up',
] as const;
/** Sources a person chose the assignee for: never counted, never moved. */
const MANUAL_SOURCES = ['owner_created', 'lead_reassign', 'manual'] as const;

export interface TaskAssigneeDecision {
  userId: string | null;
  /** The agent whose cap was full, when the task overflowed to `userId`. */
  overflowFrom?: string | null;
  /** How an unassigned task got its person. */
  fallbackVia?:
    'routing_rule' | 'overflow' | 'default_notifier' | 'owner' | null;
}

export interface TaskLoadMemberRow {
  userId: string;
  name: string;
  role: string;
  cap: number | null;
  assignedToday: number;
  openToday: number;
  /** Of today's tasks, marked done. */
  doneToday: number;
  overflowIn: number;
  overflowOut: number;
  capFull: boolean;
  activeRecently: boolean;
  skip: string | null;
  inOverflowPool: boolean;
}

/**
 * Audit R8 — daily task cap, overflow and the fallback assignee (task-load.util.ts holds the rules).
 * Used by EscalationTaskService.resolveFollowupTaskAssignee for every automatic sales task.
 */
@Injectable()
export class TaskLoadService {
  private readonly logger = new Logger(TaskLoadService.name);

  constructor(
    private readonly dbService: DatabaseService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private async orgSettings(
    organizationId: string,
  ): Promise<Record<string, unknown>> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return (org?.settings as Record<string, unknown>) || {};
  }

  async getSettings(organizationId: string): Promise<TaskLoadSettings> {
    return resolveTaskLoadSettings(await this.orgSettings(organizationId));
  }

  /** Saves a partial change (members merge by user id). */
  async updateSettings(
    organizationId: string,
    args: Record<string, unknown>,
  ): Promise<TaskLoadSettings> {
    const memberRows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, organizationId));
    const valid = new Set(memberRows.map((r) => r.userId));
    return this.db.transaction(async (tx) => {
      const [org] = await tx
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .for('update');
      const current = (org?.settings as Record<string, unknown>) || {};
      const next = buildTaskLoadPatch(
        args,
        resolveTaskLoadSettings(current),
        valid,
      );
      await tx
        .update(organizations)
        .set({
          settings: { ...current, taskLoad: next },
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, organizationId));
      return next;
    });
  }

  /**
   * `start` = local midnight in the org time zone; `windowStart` = where task-load counts begin
   * (midnight, or when the cap was switched on later today — taskLoadWindowStart).
   */
  private dayStart(orgSettings: Record<string, unknown>, now: Date) {
    const tz = resolveOrgTimezone(orgSettings as Record<string, any>);
    const start = zonedDayStart(now, tz);
    return {
      tz,
      start,
      windowStart: taskLoadWindowStart(
        start,
        resolveTaskLoadSettings(orgSettings).capSince,
      ),
      todayKey: zonedDateKey(now, tz),
    };
  }

  /**
   * Automatic sales tasks given to each user in the window [since, until), how many are still open
   * and how many are done. Only CAPPED_TASK_TYPES, never hand-assigned sources.
   */
  private async loadCounts(
    organizationId: string,
    since: Date,
    userIds?: string[],
    until?: Date,
  ) {
    const rows = (await this.db.execute(sql`
      SELECT assigned_to_id AS "userId",
             count(*)::int AS assigned,
             count(*) FILTER (WHERE status IN ('todo', 'in_progress'))::int AS open,
             count(*) FILTER (WHERE status = 'done')::int AS done
      FROM tasks
      WHERE organization_id = ${organizationId}::uuid
        AND deleted_at IS NULL
        AND assigned_to_id IS NOT NULL
        AND created_at >= ${since.toISOString()}::timestamptz
        ${until ? sql`AND created_at < ${until.toISOString()}::timestamptz` : sql``}
        AND task_type IN (${sql.join(
          CAPPED_TASK_TYPES.map((t) => sql`${t}`),
          sql`, `,
        )})
        AND coalesce(source, '') NOT IN (${sql.join(
          MANUAL_SOURCES.map((t) => sql`${t}`),
          sql`, `,
        )})
        ${
          userIds?.length
            ? sql`AND assigned_to_id IN (${sql.join(
                userIds.map((u) => sql`${u}::uuid`),
                sql`, `,
              )})`
            : sql``
        }
      GROUP BY 1
    `)) as unknown;
    const list = (
      Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] })?.rows ?? [])
    ) as Array<{
      userId: string;
      assigned: number;
      open: number;
      done: number;
    }>;
    return new Map(
      list.map((r) => [
        r.userId,
        {
          assigned: Number(r.assigned),
          open: Number(r.open),
          done: Number(r.done ?? 0),
        },
      ]),
    );
  }

  /**
   * Who may take overflow: escalation pool, anyone who made a call today, anyone named in a lead
   * routing rule. Never the org owner (owners are not on the calling floor) unless nobody else.
   */
  private async loadPoolMembers(
    organizationId: string,
    since: Date,
    now: Date,
  ) {
    const rows = (await this.db.execute(sql`
      SELECT om.user_id AS "userId", u.name, om.role::text AS role,
             (om.blocked_at IS NOT NULL OR u.deleted_at IS NOT NULL OR u.status <> 'active') AS blocked,
             om.is_default_escalation_agent AS "inPool",
             EXISTS (
               SELECT 1 FROM agent_phone_call_events e
               WHERE e.organization_id = om.organization_id AND e.user_id = om.user_id
                 AND e.called_at >= ${since.toISOString()}::timestamptz
                 AND (e.direction = 'outgoing' OR coalesce(e.duration_seconds, 0) > 0)
             ) AS "calledToday",
             EXISTS (
               SELECT 1 FROM lead_routing_rules r
               WHERE r.organization_id = om.organization_id AND r.enabled = true
                 AND (r.assign -> 'userIds') ? om.user_id::text
             ) AS "inRoutingRule",
             (
               om.last_active_at >= ${new Date(now.getTime() - ACTIVE_WINDOW_MS).toISOString()}::timestamptz
               OR EXISTS (
                 SELECT 1 FROM agent_phone_call_events e
                 WHERE e.organization_id = om.organization_id AND e.user_id = om.user_id
                   AND e.called_at >= ${new Date(now.getTime() - ACTIVE_WINDOW_MS).toISOString()}::timestamptz
               )
               OR EXISTS (
                 SELECT 1 FROM messages m
                 WHERE m.organization_id = om.organization_id AND m.deleted_at IS NULL
                   AND m.created_at >= ${new Date(now.getTime() - ACTIVE_WINDOW_MS).toISOString()}::timestamptz
                   AND m.sender_type = 'user' AND (m.metadata ->> 'sentBy') = om.user_id::text
               )
             ) AS "activeRecently"
      FROM organization_memberships om
      JOIN users u ON u.id = om.user_id
      WHERE om.organization_id = ${organizationId}::uuid
    `)) as unknown;
    return (
      Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] })?.rows ?? [])
    ) as Array<{
      userId: string;
      name: string;
      role: string;
      blocked: boolean;
      inPool: boolean;
      calledToday: boolean;
      inRoutingRule: boolean;
      activeRecently: boolean;
    }>;
  }

  /** The routing rule's agent for a lead with no owner (lead routing rules, first match). */
  private async routingRuleAgent(
    organizationId: string,
    leadId: string | null | undefined,
  ): Promise<string | null> {
    if (!leadId || !this.moduleRef) return null;
    try {
      const { LeadRoutingService } =
        await import('../leads/routing/lead-routing.service.js');
      const routing = this.moduleRef.get(LeadRoutingService, { strict: false });
      return (await routing?.ruleAgentFor?.(organizationId, leadId)) ?? null;
    } catch (err: any) {
      this.logger.warn(
        `routing rule agent for ${leadId} failed: ${err?.message || err}`,
      );
      return null;
    }
  }

  private async defaultNotifierOrOwner(organizationId: string) {
    const rows = (await this.db.execute(sql`
      SELECT
        (SELECT w.owned_by_user_id FROM whatsapp_instances w
          JOIN organization_memberships om ON om.user_id = w.owned_by_user_id AND om.organization_id = w.organization_id
          WHERE w.organization_id = ${organizationId}::uuid AND w.is_default_agent_notifier = true
            AND w.owned_by_user_id IS NOT NULL AND om.blocked_at IS NULL
          LIMIT 1) AS "notifier",
        (SELECT om.user_id FROM organization_memberships om
          WHERE om.organization_id = ${organizationId}::uuid AND om.role = 'owner' AND om.blocked_at IS NULL
          ORDER BY om.created_at LIMIT 1) AS "owner"
    `)) as unknown;
    const r = ((Array.isArray(rows)
      ? rows
      : ((rows as { rows?: unknown[] })?.rows ?? []))[0] ?? {}) as {
      notifier?: string | null;
      owner?: string | null;
    };
    return { notifier: r.notifier ?? null, owner: r.owner ?? null };
  }

  private async candidates(
    organizationId: string,
    orgSettings: Record<string, unknown>,
    now: Date,
  ) {
    const settings = resolveTaskLoadSettings(orgSettings);
    const { tz, start, windowStart, todayKey } = this.dayStart(
      orgSettings,
      now,
    );
    const leaves = leavesFrom(orgSettings);
    const [members, counts] = await Promise.all([
      this.loadPoolMembers(organizationId, start, now),
      this.loadCounts(organizationId, windowStart, undefined, now),
    ]);
    const list: Array<
      OverflowCandidate & {
        doneToday: number;
        inOverflowPool: boolean;
        name: string;
        role: string;
      }
    > = members.map((m) => ({
      userId: m.userId,
      name: m.name,
      role: m.role,
      assignedToday: counts.get(m.userId)?.assigned ?? 0,
      openToday: counts.get(m.userId)?.open ?? 0,
      doneToday: counts.get(m.userId)?.done ?? 0,
      cap: capFor(settings, m.userId),
      activeRecently: !!m.activeRecently,
      blocked: !!m.blocked,
      onLeave: onLeave(leaves, m.userId, todayKey),
      inHours: withinWorkingHours(settings, m.userId, now, tz),
      inOverflowPool:
        m.role !== 'owner' && (m.inPool || m.calledToday || m.inRoutingRule),
    }));
    return { settings, list, start, windowStart, tz };
  }

  private async saveCursor(organizationId: string, userId: string) {
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{taskLoad,lastOverflowUserId}', to_jsonb(${userId}::text), true)`,
      })
      .where(
        and(
          eq(organizations.id, organizationId),
          sql`${organizations.settings} ? 'taskLoad'`,
        ),
      );
  }

  /**
   * The person an automatic sales task goes to. `base` is who it would go to today (lead owner,
   * chat owner, pool …). Applies the daily cap (overflow) and fills an empty assignee.
   */
  async decide(
    organizationId: string,
    base: string | null,
    opts: { leadId?: string | null; now?: Date } = {},
  ): Promise<TaskAssigneeDecision> {
    const now = opts.now ?? new Date();
    try {
      const orgSettings = await this.orgSettings(organizationId);
      const settings = resolveTaskLoadSettings(orgSettings);
      if (base && !anyCapOn(settings)) return { userId: base };

      if (base) {
        const cap = capFor(settings, base);
        if (cap === null) return { userId: base };
        const { windowStart } = this.dayStart(orgSettings, now);
        const mine = (
          await this.loadCounts(organizationId, windowStart, [base], now)
        ).get(base);
        if (!capFull(mine?.assigned ?? 0, cap)) return { userId: base };
        const { list } = await this.candidates(
          organizationId,
          orgSettings,
          now,
        );
        const pick = orderOverflowCandidates(
          list.filter((c) => c.inOverflowPool),
          settings.lastOverflowUserId,
          [base],
        )[0];
        // Nobody can take it: the task stays with the full agent — a lead never waits.
        if (!pick) return { userId: base };
        await this.saveCursor(organizationId, pick);
        return { userId: pick, overflowFrom: base };
      }

      // No assignee: routing rule's agent → overflow agent → default notifier → owner.
      const ruleAgent = await this.routingRuleAgent(
        organizationId,
        opts.leadId,
      );
      let overflowAgent: string | null = null;
      if (!ruleAgent) {
        const { list } = await this.candidates(
          organizationId,
          orgSettings,
          now,
        );
        overflowAgent =
          orderOverflowCandidates(
            list.filter((c) => c.inOverflowPool),
            settings.lastOverflowUserId,
          )[0] ?? null;
        if (overflowAgent) await this.saveCursor(organizationId, overflowAgent);
      }
      const { notifier, owner } =
        ruleAgent || overflowAgent
          ? { notifier: null, owner: null }
          : await this.defaultNotifierOrOwner(organizationId);
      const fb = fallbackAssignee({
        routingRuleAgent: ruleAgent,
        overflowAgent,
        defaultNotifier: notifier,
        owner,
      });
      return { userId: fb.userId, fallbackVia: fb.via };
    } catch (err: any) {
      this.logger.warn(
        `task load decision failed for ${organizationId}: ${err?.message || err}`,
      );
      return { userId: base };
    }
  }

  /** Lead timeline note: "handled by X" (the lead keeps its owner). */
  async noteOverflow(p: {
    organizationId: string;
    leadId: string;
    fromUserId: string;
    toUserId: string;
  }): Promise<void> {
    try {
      const names = await this.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(
          sql`${users.id} IN (${p.fromUserId}::uuid, ${p.toUserId}::uuid)`,
        );
      const name = (id: string) =>
        names.find((n) => n.id === id)?.name || 'another agent';
      await this.db.insert(leadActivities).values({
        organizationId: p.organizationId,
        leadId: p.leadId,
        type: 'task_overflow',
        description: `Task handled by ${name(p.toUserId)} — ${name(p.fromUserId)}'s daily task limit was full. ${name(p.fromUserId)} stays the lead owner.`,
        metadata: {
          fromUserId: p.fromUserId,
          toUserId: p.toUserId,
          source: 'task_load',
        },
      });
    } catch (err: any) {
      this.logger.warn(
        `overflow note for ${p.leadId} failed: ${err?.message || err}`,
      );
    }
  }

  /** Lead timeline note for a task that had nobody and got a fallback person. */
  async noteFallback(p: {
    organizationId: string;
    leadId: string;
    toUserId: string;
    via: string;
  }): Promise<void> {
    try {
      await this.db.insert(leadActivities).values({
        organizationId: p.organizationId,
        leadId: p.leadId,
        type: 'task_fallback_assignee',
        description: `Task had no assignee — given to a fallback person (${p.via.replace('_', ' ')})`,
        metadata: { toUserId: p.toUserId, via: p.via, source: 'task_load' },
      });
    } catch {
      // best effort
    }
  }

  /**
   * Today on the Lead routing / Team page, MCP get_task_load and the Morning Brief: caps, counts,
   * overflow. Every number uses the same window — today in the org time zone (`windowStart` → `now`,
   * see taskLoadWindowStart) — and the same task set (automatic sales tasks, CAPPED_TASK_TYPES).
   * `now` must be the real current time: the window is the calendar day `now` falls on.
   */
  async getTodayLoad(organizationId: string, now: Date = new Date()) {
    const orgSettings = await this.orgSettings(organizationId);
    const {
      settings,
      list,
      start,
      windowStart: since,
      tz,
    } = await this.candidates(organizationId, orgSettings, now);
    const moves = (await this.db.execute(sql`
      SELECT type, metadata ->> 'fromUserId' AS "from", metadata ->> 'toUserId' AS "to", count(*)::int AS n
      FROM lead_activities
      WHERE organization_id = ${organizationId}::uuid
        AND created_at >= ${since.toISOString()}::timestamptz
        AND created_at < ${now.toISOString()}::timestamptz
        AND type IN ('task_overflow', 'task_fallback_assignee')
      GROUP BY 1, 2, 3
    `)) as unknown;
    const moveRows = (
      Array.isArray(moves)
        ? moves
        : ((moves as { rows?: unknown[] })?.rows ?? [])
    ) as Array<{
      type: string;
      from: string | null;
      to: string | null;
      n: number;
    }>;
    const overflowIn = new Map<string, number>();
    const overflowOut = new Map<string, number>();
    let overflowTotal = 0;
    let fallbackTotal = 0;
    for (const r of moveRows) {
      if (r.type === 'task_overflow') {
        overflowTotal += Number(r.n);
        if (r.to)
          overflowIn.set(r.to, (overflowIn.get(r.to) ?? 0) + Number(r.n));
        if (r.from)
          overflowOut.set(r.from, (overflowOut.get(r.from) ?? 0) + Number(r.n));
      } else fallbackTotal += Number(r.n);
    }
    const unassigned = (await this.db.execute(sql`
      SELECT count(*)::int AS n FROM tasks
      WHERE organization_id = ${organizationId}::uuid AND deleted_at IS NULL AND assigned_to_id IS NULL
        AND status IN ('todo', 'in_progress')
        AND created_at >= ${since.toISOString()}::timestamptz
        AND created_at < ${now.toISOString()}::timestamptz
        AND coalesce(source, '') NOT IN (${sql.join(
          MANUAL_SOURCES.map((t) => sql`${t}`),
          sql`, `,
        )})
        AND task_type IN (${sql.join(
          CAPPED_TASK_TYPES.map((t) => sql`${t}`),
          sql`, `,
        )})
    `)) as unknown;
    const unassignedOpen = Number(
      (Array.isArray(unassigned)
        ? unassigned
        : ((unassigned as { rows?: unknown[] })?.rows ?? []))[0]?.n ?? 0,
    );
    const members: TaskLoadMemberRow[] = list
      .filter((c) => !c.blocked && (c.role !== 'owner' || c.assignedToday > 0))
      .map((c) => ({
        userId: c.userId,
        name: c.name,
        role: c.role,
        cap: c.cap,
        assignedToday: c.assignedToday,
        openToday: c.openToday,
        doneToday: c.doneToday,
        overflowIn: overflowIn.get(c.userId) ?? 0,
        overflowOut: overflowOut.get(c.userId) ?? 0,
        capFull: capFull(c.assignedToday, c.cap),
        activeRecently: c.activeRecently,
        skip: skipReason(c),
        inOverflowPool: c.inOverflowPool,
      }))
      .sort(
        (a, b) =>
          b.assignedToday - a.assignedToday || a.name.localeCompare(b.name),
      );
    // Totals over everyone with tasks today (blocked members and the owner included), so the
    // header adds up to the same task set as the per-agent lines.
    const assignedTotal = list.reduce((n, c) => n + c.assignedToday, 0);
    const openAssigned = list.reduce((n, c) => n + c.openToday, 0);
    const doneTotal = list.reduce((n, c) => n + c.doneToday, 0);
    return {
      settings,
      dayStart: start,
      /** Where the counts start: local midnight, or when the cap was switched on later today. */
      windowStart: since,
      timeZone: tz,
      members,
      totals: {
        overflow: overflowTotal,
        fallback: fallbackTotal,
        atCap: members.filter((m) => m.capFull).length,
        unassignedOpen,
        /** Automatic sales tasks created today (assigned + still unassigned). */
        given: assignedTotal + unassignedOpen,
        done: doneTotal,
        /** Still open: assigned and open + unassigned. */
        open: openAssigned + unassignedOpen,
      },
    };
  }
}
