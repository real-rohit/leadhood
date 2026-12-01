import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployees } from '../../../core/database/schema/ai_employees.js';
import { aiEmployeeSubscriptions } from '../../../core/database/schema/ai_employees_v2.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import {
  DISPATCH_LIMITS,
  isDomainEventType,
  type DomainEventType,
} from '../contracts.js';
import { toDispatchEvent, toDispatchSub } from './event-dispatcher.service.js';
import {
  REPLAY_DAYS,
  REPLAY_MAX_EVENTS,
  eventTypeInfo,
  isEmittedType,
  normalizeFilter,
  simulateReplay,
  type ReplayReport,
} from './event-rules.util.js';

/** Who is asking (an app member or an MCP actor: same permissions). */
export interface SubscriptionViewer {
  organizationId: string;
  userId: string;
  role: string;
}

type SubRow = typeof aiEmployeeSubscriptions.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANAGERS = ['owner', 'admin'];
const MAX_SUBS_PER_EMPLOYEE = 20;
const MAX_INSTRUCTION = 2000;

/** Debounce 10 s–1 h, max wait ≥ debounce and ≤ 6 h, daily cap 1–100 (default 90 s / 300 s / 30). */
export const SUBSCRIPTION_BOUNDS = {
  debounceSec: [10, 3600],
  maxWaitSec: [10, 6 * 3600],
  dailyCap: [1, 100],
} as const;

const int = (
  v: unknown,
  [lo, hi]: readonly [number, number],
  name: string,
): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || Math.floor(n) !== n || n < lo || n > hi)
    throw new BadRequestException(
      `${name} must be a whole number from ${lo} to ${hi}`,
    );
  return n;
};

/**
 * "Wakes up when…" (API doc P2): an employee's event subscriptions. A subscription starts as a
 * draft, is tested by a 7-day replay, and only then can go live. Reads: owner, admin and the people
 * the employee reports to. Writes, tests and go-live: owner and admin.
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly flag: AiEmployeesV2FlagService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async assertOn(viewer: SubscriptionViewer) {
    if (!(await this.flag.isOn(viewer.organizationId)))
      throw new ForbiddenException(
        'AI Employees v2 is not switched on for this organization',
      );
  }
  private assertManager(viewer: SubscriptionViewer) {
    if (!MANAGERS.includes(viewer.role))
      throw new ForbiddenException(
        'Only the owner or an admin can change what wakes an AI employee',
      );
  }

  private async employee(
    viewer: SubscriptionViewer,
    employeeId: string,
    write: boolean,
  ) {
    if (!UUID.test(employeeId || ''))
      throw new BadRequestException('employeeId must be an AI employee id');
    const [e] = await this.db
      .select({
        id: aiEmployees.id,
        name: aiEmployees.name,
        reportsTo: aiEmployees.reportsTo,
      })
      .from(aiEmployees)
      .where(
        and(
          eq(aiEmployees.id, employeeId),
          eq(aiEmployees.organizationId, viewer.organizationId),
          isNull(aiEmployees.archivedAt),
        ),
      )
      .limit(1);
    if (!e) throw new NotFoundException('AI employee not found');
    if (write) this.assertManager(viewer);
    else if (
      !MANAGERS.includes(viewer.role) &&
      !(e.reportsTo ?? []).includes(viewer.userId)
    )
      throw new ForbiddenException(
        'Only the owner, an admin or the people this employee reports to can see this',
      );
    return e;
  }

  private async mustGet(
    viewer: SubscriptionViewer,
    subId: string,
    write: boolean,
  ): Promise<SubRow> {
    if (!UUID.test(subId || ''))
      throw new BadRequestException('subscriptionId must be a subscription id');
    const [s] = await this.db
      .select()
      .from(aiEmployeeSubscriptions)
      .where(
        and(
          eq(aiEmployeeSubscriptions.id, subId),
          eq(aiEmployeeSubscriptions.organizationId, viewer.organizationId),
        ),
      )
      .limit(1);
    if (!s) throw new NotFoundException('Subscription not found');
    await this.employee(viewer, s.employeeId, write);
    return s;
  }

  eventTypes() {
    return {
      eventTypes: eventTypeInfo(),
      limits: { ...DISPATCH_LIMITS, bounds: SUBSCRIPTION_BOUNDS },
    };
  }

  async list(viewer: SubscriptionViewer, employeeId: string) {
    await this.assertOn(viewer);
    await this.employee(viewer, employeeId, false);
    const rows = await this.db
      .select()
      .from(aiEmployeeSubscriptions)
      .where(
        and(
          eq(aiEmployeeSubscriptions.organizationId, viewer.organizationId),
          eq(aiEmployeeSubscriptions.employeeId, employeeId),
        ),
      )
      .orderBy(desc(aiEmployeeSubscriptions.createdAt));
    const counts = rows.length
      ? ((await this.db.execute(sql`
          SELECT subscription_id,
                 count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS last24h,
                 count(*) FILTER (WHERE status = 'fired' AND created_at >= now() - interval '7 days')::int AS fired7d
          FROM ai_employee_triggers WHERE employee_id = ${employeeId} AND created_at >= now() - interval '7 days'
          GROUP BY subscription_id
        `)) as unknown as Array<{
          subscription_id: string;
          last24h: number;
          fired7d: number;
        }>)
      : [];
    const by = new Map(counts.map((c) => [c.subscription_id, c]));
    return {
      subscriptions: rows.map((r) => ({
        ...this.view(r),
        triggersLast24h: Number(by.get(r.id)?.last24h ?? 0),
        runsLast7d: Number(by.get(r.id)?.fired7d ?? 0),
      })),
    };
  }

  private view(r: SubRow) {
    const report = r.replayReport as unknown as ReplayReport | null;
    return {
      id: r.id,
      employeeId: r.employeeId,
      eventType: r.eventType,
      filter: r.filter,
      instruction: r.instruction,
      debounceSec: r.debounceSec,
      maxWaitSec: r.maxWaitSec,
      dailyCap: r.dailyCap,
      status: r.status,
      pausedReason: r.pausedReason,
      pausedAt: r.pausedAt,
      replayedAt: r.replayedAt,
      replaySummary: report
        ? {
            wouldRun: report.wouldRun,
            matched: report.matched,
            eventsSeen: report.eventsSeen,
            notes: report.notes,
          }
        : null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  /**
   * Create (no subscriptionId) or change one. Changing the type, the filter or the timing puts a
   * live subscription back to draft: it needs a new replay before it goes live again.
   */
  async save(
    viewer: SubscriptionViewer,
    input: { employeeId?: string; subscriptionId?: string } & Record<
      string,
      unknown
    >,
  ) {
    await this.assertOn(viewer);
    const current = input.subscriptionId
      ? await this.mustGet(viewer, String(input.subscriptionId), true)
      : null;
    const employeeId = current?.employeeId ?? String(input.employeeId ?? '');
    await this.employee(viewer, employeeId, true);

    const typeRaw = input.eventType ?? current?.eventType;
    if (typeof typeRaw !== 'string' || !isDomainEventType(typeRaw))
      throw new BadRequestException(
        'eventType must be one of the event types (list_ai_employee_event_types)',
      );
    const eventType: DomainEventType = typeRaw;
    if (!isEmittedType(eventType))
      throw new BadRequestException(
        `${eventType} is not emitted yet (phase P4); pick a P2 event type`,
      );
    let filter: Record<string, unknown>;
    try {
      filter =
        input.filter !== undefined
          ? normalizeFilter(eventType, input.filter)
          : current && eventType === current.eventType
            ? current.filter
            : {};
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const instruction =
      input.instruction !== undefined
        ? (typeof input.instruction === 'string'
            ? input.instruction
            : ''
          ).trim()
        : (current?.instruction ?? '');
    if (instruction.length > MAX_INSTRUCTION)
      throw new BadRequestException(
        `instruction is at most ${MAX_INSTRUCTION} characters`,
      );
    const debounceSec =
      input.debounceSec !== undefined
        ? int(input.debounceSec, SUBSCRIPTION_BOUNDS.debounceSec, 'debounceSec')
        : (current?.debounceSec ?? DISPATCH_LIMITS.defaultDebounceSec);
    const maxWaitSec =
      input.maxWaitSec !== undefined
        ? int(input.maxWaitSec, SUBSCRIPTION_BOUNDS.maxWaitSec, 'maxWaitSec')
        : (current?.maxWaitSec ??
          Math.max(DISPATCH_LIMITS.defaultMaxWaitSec, debounceSec));
    if (maxWaitSec < debounceSec)
      throw new BadRequestException('maxWaitSec must be at least debounceSec');
    const dailyCap =
      input.dailyCap !== undefined
        ? int(input.dailyCap, SUBSCRIPTION_BOUNDS.dailyCap, 'dailyCap')
        : (current?.dailyCap ?? DISPATCH_LIMITS.subscriptionDailyCap);

    if (!current) {
      const [{ n }] = (await this.db.execute(
        sql`SELECT count(*)::int AS n FROM ai_employee_subscriptions WHERE employee_id = ${employeeId}`,
      )) as unknown as Array<{ n: number }>;
      if (Number(n) >= MAX_SUBS_PER_EMPLOYEE)
        throw new BadRequestException(
          `At most ${MAX_SUBS_PER_EMPLOYEE} subscriptions per AI employee`,
        );
      const [row] = await this.db
        .insert(aiEmployeeSubscriptions)
        .values({
          organizationId: viewer.organizationId,
          employeeId,
          eventType,
          filter,
          instruction,
          debounceSec,
          maxWaitSec,
          dailyCap,
          status: 'draft',
          createdBy: viewer.userId,
        })
        .returning();
      return {
        subscription: this.view(row),
        next: 'Run test_ai_employee_subscription (7-day replay) before it can go live.',
      };
    }
    const retest =
      eventType !== current.eventType ||
      JSON.stringify(filter) !== JSON.stringify(current.filter) ||
      debounceSec !== current.debounceSec ||
      maxWaitSec !== current.maxWaitSec ||
      dailyCap !== current.dailyCap;
    const [row] = await this.db
      .update(aiEmployeeSubscriptions)
      .set({
        eventType,
        filter,
        instruction,
        debounceSec,
        maxWaitSec,
        dailyCap,
        ...(retest
          ? {
              replayReport: null,
              replayedAt: null,
              ...(current.status === 'live' ? { status: 'draft' } : {}),
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(aiEmployeeSubscriptions.id, current.id))
      .returning();
    return {
      subscription: this.view(row),
      ...(retest
        ? {
            next: 'Changed what it matches: run the 7-day test again before it goes live.',
          }
        : {}),
    };
  }

  async remove(viewer: SubscriptionViewer, subId: string) {
    await this.assertOn(viewer);
    const s = await this.mustGet(viewer, subId, true);
    await this.db.execute(
      sql`UPDATE ai_employee_triggers SET status = 'cancelled', drop_reason = 'subscription_deleted' WHERE subscription_id = ${s.id} AND status = 'pending'`,
    );
    await this.db
      .delete(aiEmployeeSubscriptions)
      .where(eq(aiEmployeeSubscriptions.id, s.id));
    return { deleted: true, id: s.id };
  }

  /** live (needs a replay report) or paused. */
  async setStatus(viewer: SubscriptionViewer, subId: string, status: unknown) {
    await this.assertOn(viewer);
    const s = await this.mustGet(viewer, subId, true);
    if (status !== 'live' && status !== 'paused')
      throw new BadRequestException('status must be live or paused');
    if (status === 'live' && (!s.replayReport || !s.replayedAt))
      throw new BadRequestException(
        'Run the 7-day test (test_ai_employee_subscription) before this subscription goes live',
      );
    const [row] = await this.db
      .update(aiEmployeeSubscriptions)
      .set(
        status === 'live'
          ? {
              status,
              pausedReason: null,
              pausedAt: null,
              updatedAt: new Date(),
            }
          : {
              status,
              pausedReason: 'owner',
              pausedAt: new Date(),
              updatedAt: new Date(),
            },
      )
      .where(eq(aiEmployeeSubscriptions.id, s.id))
      .returning();
    if (status === 'paused')
      await this.db.execute(
        sql`UPDATE ai_employee_triggers SET status = 'cancelled', drop_reason = 'subscription_paused' WHERE subscription_id = ${s.id} AND status = 'pending'`,
      );
    return { subscription: this.view(row) };
  }

  /**
   * The 7-day test: replays this org's events of the subscription's type from the last 7 days
   * through the dispatcher's rules (filter, loop guard, debounce, caps). A dry run: no run, no
   * model call, nothing sent. Saves the report on the subscription.
   */
  async test(viewer: SubscriptionViewer, subId: string) {
    await this.assertOn(viewer);
    const s = await this.mustGet(viewer, subId, true);
    const to = new Date();
    const from = new Date(to.getTime() - REPLAY_DAYS * 86400_000);
    const rows = (await this.db.execute(sql`
      SELECT id, organization_id, type, entity, entity_id, lead_id, payload, caused_by_employee_id, depth, created_at
      FROM domain_events
      WHERE organization_id = ${viewer.organizationId} AND type = ${s.eventType}
        AND created_at >= ${from.toISOString()}::timestamptz AND created_at <= ${to.toISOString()}::timestamptz
      ORDER BY created_at DESC
      LIMIT ${REPLAY_MAX_EVENTS + 1}
    `)) as unknown as Parameters<typeof toDispatchEvent>[0][];
    const truncated = rows.length > REPLAY_MAX_EVENTS;
    const report = simulateReplay(
      toDispatchSub({
        id: s.id,
        organization_id: s.organizationId,
        employee_id: s.employeeId,
        event_type: s.eventType,
        filter: s.filter,
        instruction: s.instruction,
        debounce_sec: s.debounceSec,
        max_wait_sec: s.maxWaitSec,
        daily_cap: s.dailyCap,
        created_at: s.createdAt,
      }),
      rows.slice(0, REPLAY_MAX_EVENTS).map(toDispatchEvent),
      { from, to, truncated },
    );
    await this.db
      .update(aiEmployeeSubscriptions)
      .set({
        replayReport: report as unknown as Record<string, unknown>,
        replayedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(aiEmployeeSubscriptions.id, s.id));
    return { report, canGoLive: true };
  }

  async replay(viewer: SubscriptionViewer, subId: string) {
    await this.assertOn(viewer);
    const s = await this.mustGet(viewer, subId, false);
    return {
      subscriptionId: s.id,
      status: s.status,
      replayedAt: s.replayedAt,
      report: s.replayReport ?? null,
    };
  }
}
