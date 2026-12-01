import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  agentWorkTargets,
  organizationMemberships,
  users,
} from '../../core/database/schema/index.js';
import { AgentReportsService } from '../agent-reports/agent-reports.service.js';
import {
  addIstCalendarDays,
  aggregateWorkTargetsByMetric,
  istDate,
  istWeekMonday,
} from '../agent-reports/agent-reports-advanced.metrics.js';
import { addDaysToKey, zonedKeyStart } from '../../shared/utils/org-timezone.util.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';
import type {
  UpsertWorkTargetsDto,
  WorkTargetMetric,
  WorkTargetPeriodType,
} from './dto/work-targets.dto.js';
import { WORK_TARGET_COMPARISON_METRICS } from './dto/work-targets.dto.js';

export function resolveWorkTargetPeriod(
  periodType: WorkTargetPeriodType,
  from?: string,
): { periodStart: string; fromDate: Date; toDate: Date } {
  const anchor = from ? new Date(from) : new Date();
  if (Number.isNaN(anchor.getTime())) {
    throw new BadRequestException('Invalid "from" date');
  }
  // Calendar day / ISO week in the org's timezone (request context).
  const tz = currentOrgTimezone();
  const day = istDate(anchor);
  const periodStart = periodType === 'week' ? istWeekMonday(day) : day;
  const fromDate = zonedKeyStart(periodStart, tz);
  const toDate = zonedKeyStart(addDaysToKey(periodStart, periodType === 'week' ? 7 : 1), tz);
  return { periodStart, fromDate, toDate };
}

@Injectable()
export class WorkTargetsService {
  private readonly progressCache = new Map<
    string,
    { at: number; value: unknown }
  >();
  private static readonly PROGRESS_TTL_MS = 8_000;

  constructor(
    private readonly db: DatabaseService,
    private readonly agentReports: AgentReportsService,
  ) {}

  async listTargets(
    organizationId: string,
    opts: {
      periodType: WorkTargetPeriodType;
      periodStart: string;
      userId?: string;
    },
  ) {
    const conditions = [
      eq(agentWorkTargets.organizationId, organizationId),
      eq(agentWorkTargets.periodType, opts.periodType),
      eq(agentWorkTargets.periodStart, opts.periodStart),
    ];
    if (opts.userId) {
      conditions.push(eq(agentWorkTargets.userId, opts.userId));
    }

    const rows = await this.db.db
      .select({
        id: agentWorkTargets.id,
        userId: agentWorkTargets.userId,
        userName: users.name,
        metric: agentWorkTargets.metric,
        periodType: agentWorkTargets.periodType,
        periodStart: agentWorkTargets.periodStart,
        targetValue: agentWorkTargets.targetValue,
        committedValue: agentWorkTargets.committedValue,
        assignedValue: agentWorkTargets.assignedValue,
        setByUserId: agentWorkTargets.setByUserId,
        updatedAt: agentWorkTargets.updatedAt,
      })
      .from(agentWorkTargets)
      .leftJoin(users, eq(agentWorkTargets.userId, users.id))
      .where(and(...conditions));

    return rows;
  }

  async upsertTargets(
    organizationId: string,
    userId: string,
    setByUserId: string,
    dto: UpsertWorkTargetsDto,
  ) {
    const { periodStart } = resolveWorkTargetPeriod(
      dto.periodType,
      dto.from,
    );

    // Ensure target user is in the org
    const [member] = await this.db.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (!member) {
      throw new NotFoundException('User is not a member of this organization');
    }

    const seen = new Set<string>();
    for (const item of dto.targets) {
      if (seen.has(item.metric)) {
        throw new BadRequestException(`Duplicate metric: ${item.metric}`);
      }
      seen.add(item.metric);

      const existing = await this.db.db
        .select({
          id: agentWorkTargets.id,
          committedValue: agentWorkTargets.committedValue,
          assignedValue: agentWorkTargets.assignedValue,
        })
        .from(agentWorkTargets)
        .where(
          and(
            eq(agentWorkTargets.organizationId, organizationId),
            eq(agentWorkTargets.userId, userId),
            eq(agentWorkTargets.metric, item.metric),
            eq(agentWorkTargets.periodType, dto.periodType),
            eq(agentWorkTargets.periodStart, periodStart),
          ),
        )
        .limit(1);

      const isSelf = setByUserId === userId;
      const existingAssigned = existing[0]?.assignedValue ?? 0;
      if (isSelf) {
        // Agents must commit a non-zero goal at or above manager-assigned floor.
        const floor = existingAssigned > 0 ? existingAssigned : 1;
        if (!Number.isInteger(item.targetValue) || item.targetValue < floor) {
          throw new BadRequestException(
            `Committed ${item.metric} must be at least ${floor} (account setting)`,
          );
        }
      }
      const committedValue = isSelf
        ? item.targetValue
        : (existing[0]?.committedValue ?? 0);
      const assignedValue = isSelf ? existingAssigned : item.targetValue;
      const goal = assignedValue > 0 ? assignedValue : committedValue;

      if (existing[0]) {
        await this.db.db
          .update(agentWorkTargets)
          .set({
            targetValue: goal,
            committedValue,
            assignedValue,
            setByUserId,
            updatedAt: new Date(),
          })
          .where(eq(agentWorkTargets.id, existing[0].id));
      } else {
        await this.db.db.insert(agentWorkTargets).values({
          organizationId,
          userId,
          metric: item.metric,
          periodType: dto.periodType,
          periodStart,
          targetValue: goal,
          committedValue,
          assignedValue,
          setByUserId,
        });
      }
    }

    return this.listTargets(organizationId, {
      periodType: dto.periodType,
      periodStart,
      userId,
    });
  }

  private actualForAgent(
    metric: WorkTargetMetric,
    agent: {
      tasksHumanCompletedCount: number;
      messagesSentCount: number;
      callsCount: number;
      leadsContactedCount: number;
    } | undefined,
  ): number {
    switch (metric) {
      case 'calls':
        return agent?.callsCount ?? 0;
      case 'leads_contacted':
        return agent?.leadsContactedCount ?? 0;
      case 'tasks_completed':
        return agent?.tasksHumanCompletedCount ?? 0;
      case 'messages_sent':
        return agent?.messagesSentCount ?? 0;
      default:
        return 0;
    }
  }

  async getProgress(
    organizationId: string,
    opts: {
      periodType: WorkTargetPeriodType;
      from?: string;
      userId?: string;
    },
  ) {
    const { periodStart, fromDate, toDate } = resolveWorkTargetPeriod(
      opts.periodType,
      opts.from,
    );
    const cacheKey = `${organizationId}:${opts.periodType}:${periodStart}:${opts.userId || 'all'}`;
    const cached = this.progressCache.get(cacheKey);
    if (
      cached &&
      Date.now() - cached.at < WorkTargetsService.PROGRESS_TTL_MS
    ) {
      return cached.value as typeof value;
    }

    const weekEnd =
      opts.periodType === 'week' ? addIstCalendarDays(periodStart, 6) : null;
    const dailyConditions = weekEnd
      ? [
          eq(agentWorkTargets.organizationId, organizationId),
          eq(agentWorkTargets.periodType, 'day' as const),
          gte(agentWorkTargets.periodStart, periodStart),
          lte(agentWorkTargets.periodStart, weekEnd),
          ...(opts.userId ? [eq(agentWorkTargets.userId, opts.userId)] : []),
        ]
      : null;

    const [targetRows, dailyRows, salesAgents, actuals] = await Promise.all([
      this.listTargets(organizationId, {
        periodType: opts.periodType,
        periodStart,
        userId: opts.userId,
      }),
      dailyConditions
        ? this.db.db
            .select({
              id: agentWorkTargets.id,
              userId: agentWorkTargets.userId,
              userName: users.name,
              metric: agentWorkTargets.metric,
              periodType: agentWorkTargets.periodType,
              periodStart: agentWorkTargets.periodStart,
              targetValue: agentWorkTargets.targetValue,
              committedValue: agentWorkTargets.committedValue,
              assignedValue: agentWorkTargets.assignedValue,
              setByUserId: agentWorkTargets.setByUserId,
              updatedAt: agentWorkTargets.updatedAt,
            })
            .from(agentWorkTargets)
            .leftJoin(users, eq(agentWorkTargets.userId, users.id))
            .where(and(...dailyConditions))
        : Promise.resolve([]),
      this.db.db
        .select({
          userId: organizationMemberships.userId,
          name: users.name,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            opts.userId
              ? eq(organizationMemberships.userId, opts.userId)
              : eq(organizationMemberships.role, 'agent'),
          ),
        ),
      this.agentReports.getWorkTargetActuals(
        organizationId,
        fromDate,
        toDate,
        opts.userId,
      ),
    ]);

    const rangeTargetRows = dailyRows.length
      ? [...targetRows, ...dailyRows]
      : targetRows;
    const salesAgentIds = new Set(salesAgents.map((m) => m.userId));

    const agentIds = new Set<string>();
    if (opts.userId) {
      agentIds.add(opts.userId);
    } else {
      for (const id of salesAgentIds) agentIds.add(id);
    }
    for (const t of rangeTargetRows) {
      if (!opts.userId || t.userId === opts.userId) agentIds.add(t.userId);
    }

    const actualsById = new Map(
      (actuals.agents || []).map((a) => [a.agentId, a]),
    );

    const nameById = new Map<string, string>();
    for (const m of salesAgents) {
      nameById.set(m.userId, m.name || 'Agent');
    }
    for (const t of rangeTargetRows) {
      if (t.userId) nameById.set(t.userId, t.userName || 'Agent');
    }
    {
      const missing = [...agentIds].filter((id) => !nameById.has(id));
      if (missing.length) {
        const rows = await this.db.db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, missing));
        for (const r of rows) nameById.set(r.id, r.name || 'Agent');
      }
    }

    const targetsByUser = new Map<
      string,
      Map<string, { target: number; committed: number; assigned: number }>
    >();
    const rowsByUser = new Map<string, typeof rangeTargetRows>();
    for (const t of rangeTargetRows) {
      if (!t.userId) continue;
      const list = rowsByUser.get(t.userId) || [];
      list.push(t);
      rowsByUser.set(t.userId, list);
    }
    for (const [userId, rows] of rowsByUser) {
      const summed = aggregateWorkTargetsByMetric(rows);
      const m = new Map<
        string,
        { target: number; committed: number; assigned: number }
      >();
      for (const [metric, slice] of Object.entries(summed)) {
        m.set(metric, {
          target: slice.target,
          committed: slice.committed,
          assigned: slice.assigned,
        });
      }
      targetsByUser.set(userId, m);
    }

    const emitIds = opts.userId ? [opts.userId] : [...salesAgentIds];
    const comparisonMetrics = [...WORK_TARGET_COMPARISON_METRICS];

    const agents = emitIds
      .filter((id) => id && id !== this.agentReports.SYSTEM_AGENT_ID)
      .map((userId) => {
        const tmap = targetsByUser.get(userId) || new Map();
        const actual = actualsById.get(userId);
        const metrics = comparisonMetrics.map((metric) => {
          const row = tmap.get(metric);
          const committed = row?.committed ?? 0;
          const assigned = row?.assigned ?? 0;
          const target =
            assigned > 0 ? assigned : committed > 0 ? committed : (row?.target ?? 0);
          const actualValue = this.actualForAgent(metric, actual);
          const pct =
            target > 0 ? Math.round((actualValue / target) * 1000) / 10 : null;
          return {
            metric,
            committed,
            assigned,
            target,
            actual: actualValue,
            percent: pct,
          };
        });
        const scored = metrics.filter((m) => m.target > 0);
        const score =
          scored.length > 0
            ? Math.round(
                (scored.reduce((s, m) => s + (m.percent ?? 0), 0) /
                  scored.length) *
                  10,
              ) / 10
            : 0;
        const workDone = metrics.reduce((s, m) => s + m.actual, 0);
        return {
          userId,
          userName: nameById.get(userId) || 'Agent',
          metrics,
          score,
          workDone,
        };
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.workDone - a.workDone ||
          a.userName.localeCompare(b.userName),
      );

    const value = {
      periodType: opts.periodType,
      periodStart,
      range: { from: fromDate.toISOString(), to: toDate.toISOString() },
      metrics: comparisonMetrics,
      agents,
    };
    this.progressCache.set(cacheKey, { at: Date.now(), value });
    if (this.progressCache.size > 200) {
      const now = Date.now();
      for (const [k, v] of this.progressCache) {
        if (now - v.at > WorkTargetsService.PROGRESS_TTL_MS) {
          this.progressCache.delete(k);
        }
      }
    }
    return value;
  }
}
