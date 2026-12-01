import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import {
  AI_EMPLOYEE_DISPATCH_QUEUE,
  DISPATCH_LIMITS,
  textRef,
  triggerJobId,
  type JournalEntry,
} from '../contracts.js';
import { RunEngineService } from '../engine/run-engine.service.js';
import { JournalService } from '../journal/journal.service.js';
import { DomainEventsService } from './domain-events.service.js';
import {
  deliveryOutcome,
  entityKeyOf,
  isCustomerWritten,
  isStorm,
  istDayStart,
  runInstruction,
  type DispatchEvent,
  type DispatchSubscription,
} from './event-rules.util.js';

/** Job name of a debounced trigger's timer (`trig-<id>`); the 5 s poll fires it too. */
export const DISPATCH_TRIGGER_JOB = 'trigger';
const BATCH = 200;
const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'];

type Db = DatabaseService['db'];
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

interface EventRow {
  id: string;
  organization_id: string;
  type: string;
  entity: string;
  entity_id: string | null;
  lead_id: string | null;
  payload: Record<string, unknown> | null;
  caused_by_employee_id: string | null;
  depth: number;
  created_at: Date | string;
}
interface SubRow {
  id: string;
  organization_id: string;
  employee_id: string;
  event_type: string;
  filter: Record<string, unknown> | null;
  instruction: string;
  debounce_sec: number;
  max_wait_sec: number;
  daily_cap: number;
  created_at: Date | string;
}

export const toDispatchEvent = (r: EventRow): DispatchEvent => ({
  id: r.id,
  type: r.type,
  entity: r.entity,
  entityId: r.entity_id,
  leadId: r.lead_id,
  payload: r.payload ?? {},
  causedByEmployeeId: r.caused_by_employee_id,
  depth: Number(r.depth) || 0,
  createdAt: new Date(r.created_at),
});
export const toDispatchSub = (s: SubRow): DispatchSubscription => ({
  id: s.id,
  employeeId: s.employee_id,
  eventType: s.event_type,
  filter: s.filter ?? {},
  debounceSec: Number(s.debounce_sec) || DISPATCH_LIMITS.defaultDebounceSec,
  maxWaitSec: Number(s.max_wait_sec) || DISPATCH_LIMITS.defaultMaxWaitSec,
  dailyCap: Number(s.daily_cap) || DISPATCH_LIMITS.subscriptionDailyCap,
});

export interface DispatchResult {
  events: number;
  deliveries: Record<string, number>;
  /** Triggers created or pushed back: their timers are (re)set after the commit. */
  timers: Array<{ id: string; fireAt: Date }>;
}

/**
 * The outbox dispatcher (plan §4 "Dispatcher"). One transaction per batch of undispatched events
 * (`FOR UPDATE SKIP LOCKED`, so replicas never take the same event):
 * - cheap match: live subscriptions of that org and type, then the JSON filter in memory;
 * - loop guard: an employee never wakes on its own events; depth ≥ 2 is dropped and journaled;
 * - idempotency: one `ai_employee_event_deliveries` row per (event, employee);
 * - trailing debounce per (subscription, lead or entity): one pending trigger, fire_at pushed back
 *   to min(now + debounce, first_at + max_wait);
 * - caps: 30 new triggers a day per subscription; a storm (3× the 7-day hourly average) pauses it.
 * A due trigger becomes one run through WS4's RunEngine (`trigger_id` unique: one run per trigger),
 * after the 20-runs-an-hour employee cap.
 */
@Injectable()
export class EventDispatcherService {
  private readonly logger = new Logger(EventDispatcherService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly flag: AiEmployeesV2FlagService,
    private readonly engine: RunEngineService,
    private readonly journal: JournalService,
    private readonly events: DomainEventsService,
    @Optional()
    @InjectQueue(AI_EMPLOYEE_DISPATCH_QUEUE)
    private readonly queue?: Queue,
  ) {}

  private get db(): Db {
    return this.database.db;
  }

  /** One poll: dispatch new events (a few batches), then fire due triggers. */
  async tick(): Promise<{ events: number; fired: number }> {
    let events = 0;
    for (let i = 0; i < 5; i++) {
      const r = await this.dispatchBatch();
      events += r.events;
      if (r.events < BATCH) break;
    }
    return { events, fired: await this.fireDue() };
  }

  /** `onlyOrg` is for specs on a shared local database. */
  async dispatchBatch(
    limit = BATCH,
    onlyOrg?: string,
  ): Promise<DispatchResult> {
    const journalRows: JournalEntry[] = [];
    const result = await this.db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        SELECT id, organization_id, type, entity, entity_id, lead_id, payload, caused_by_employee_id, depth, created_at
        FROM domain_events
        WHERE dispatched_at IS NULL ${onlyOrg ? sql`AND organization_id = ${onlyOrg}` : sql``}
        ORDER BY created_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      `)) as unknown as EventRow[];
      const out: DispatchResult = {
        events: rows.length,
        deliveries: {},
        timers: [],
      };
      if (!rows.length) return out;
      const count = (k: string) =>
        (out.deliveries[k] = (out.deliveries[k] ?? 0) + 1);

      const orgs = [...new Set(rows.map((r) => r.organization_id))];
      const types = [...new Set(rows.map((r) => r.type))];
      const subs = (await tx.execute(sql`
        SELECT s.id, s.organization_id, s.employee_id, s.event_type, s.filter, s.instruction, s.debounce_sec,
               s.max_wait_sec, s.daily_cap, s.created_at
        FROM ai_employee_subscriptions s
        WHERE s.status = 'live'
          AND s.organization_id IN ${sql.raw(`(${orgs.map((o) => `'${uuidOrThrow(o)}'`).join(',')})`)}
          AND s.event_type IN ${sql.raw(`(${types.map((t) => `'${t.replace(/[^a-z0-9._]/g, '')}'`).join(',')})`)}
        ORDER BY s.created_at
      `)) as unknown as SubRow[];

      for (const row of rows) {
        const event = toDispatchEvent(row);
        const mine = subs.filter(
          (s) =>
            s.organization_id === row.organization_id &&
            s.event_type === row.type,
        );
        let dropReason: string | null = mine.length ? null : 'no_subscription';
        const seenEmployees = new Set<string>();
        for (const s of mine) {
          const sub = toDispatchSub(s);
          const outcome = deliveryOutcome(event, sub);
          if (outcome === 'no_match' || seenEmployees.has(sub.employeeId))
            continue;
          seenEmployees.add(sub.employeeId);
          const claimed = await this.claimDelivery(
            tx,
            row,
            sub,
            outcome === 'deliver' ? 'claimed' : outcome,
          );
          if (!claimed) {
            count('duplicate');
            continue;
          }
          if (outcome === 'self') {
            count('self');
            continue;
          }
          if (outcome === 'depth') {
            count('depth');
            dropReason = 'depth';
            journalRows.push(
              droppedRow(
                row.organization_id,
                sub.employeeId,
                row.type,
                'depth',
                row.lead_id,
              ),
            );
            continue;
          }
          const r = await this.upsertTrigger(tx, event, sub);
          await tx.execute(sql`
            UPDATE ai_employee_event_deliveries SET outcome = ${r.outcome}, trigger_id = ${r.triggerId}
            WHERE event_id = ${row.id} AND employee_id = ${sub.employeeId}
          `);
          count(r.outcome);
          if (r.timer) out.timers.push(r.timer);
          if (r.outcome === 'storm')
            journalRows.push({
              organizationId: row.organization_id,
              employeeId: sub.employeeId,
              kind: 'dropped_event',
              actorKind: 'system',
              leadId: row.lead_id,
              result: textRef('diary.auto_paused', {
                cause: 'storm',
                eventType: row.type,
              }),
            });
        }
        await tx.execute(
          sql`UPDATE domain_events SET dispatched_at = now(), drop_reason = ${dropReason} WHERE id = ${row.id}`,
        );
      }
      return out;
    });
    for (const j of journalRows)
      await this.journal
        .write(j)
        .catch((err) => this.logger.warn(`journal: ${String(err)}`));
    for (const t of result.timers) await this.setTimer(t.id, t.fireAt);
    return result;
  }

  /** The idempotency key: false when this employee already had this event. */
  private async claimDelivery(
    tx: Tx,
    row: EventRow,
    sub: DispatchSubscription,
    outcome: string,
  ): Promise<boolean> {
    const r = (await tx.execute(sql`
      INSERT INTO ai_employee_event_deliveries (event_id, employee_id, organization_id, subscription_id, outcome)
      VALUES (${row.id}, ${sub.employeeId}, ${row.organization_id}, ${sub.id}, ${outcome})
      ON CONFLICT DO NOTHING
      RETURNING event_id
    `)) as unknown as unknown[];
    return r.length > 0;
  }

  private async upsertTrigger(
    tx: Tx,
    event: DispatchEvent,
    sub: DispatchSubscription,
  ): Promise<{
    outcome: 'merged' | 'queued' | 'daily_cap' | 'storm';
    triggerId: string | null;
    timer?: { id: string; fireAt: Date };
  }> {
    const key = entityKeyOf(event);
    const [open] = (await tx.execute(sql`
      UPDATE ai_employee_triggers
      SET event_ids = event_ids || ${JSON.stringify([event.id])}::jsonb,
          depth = greatest(depth, ${event.depth}),
          fire_at = least(now() + make_interval(secs => ${sub.debounceSec}), first_at + make_interval(secs => ${sub.maxWaitSec}))
      WHERE subscription_id = ${sub.id} AND entity_key = ${key} AND status = 'pending'
      RETURNING id, fire_at
    `)) as unknown as Array<{ id: string; fire_at: Date | string }>;
    if (open)
      return {
        outcome: 'merged',
        triggerId: open.id,
        timer: { id: open.id, fireAt: new Date(open.fire_at) },
      };

    const [stats] = (await tx.execute(sql`
      SELECT
        count(*) FILTER (WHERE created_at >= ${istDayStart(new Date()).toISOString()}::timestamptz)::int AS today,
        count(*) FILTER (WHERE created_at >= now() - interval '1 hour')::int AS last_hour,
        count(*) FILTER (WHERE created_at < now() - interval '1 hour')::int AS prior
      FROM ai_employee_triggers
      WHERE subscription_id = ${sub.id} AND created_at >= now() - interval '7 days'
    `)) as unknown as Array<{
      today: number;
      last_hour: number;
      prior: number;
    }>;
    if (Number(stats?.today) >= sub.dailyCap)
      return { outcome: 'daily_cap', triggerId: null };
    if (isStorm(Number(stats?.last_hour) + 1, Number(stats?.prior))) {
      await tx.execute(sql`
        UPDATE ai_employee_subscriptions SET status = 'paused', paused_reason = 'storm', paused_at = now(), updated_at = now()
        WHERE id = ${sub.id} AND status = 'live'
      `);
      return { outcome: 'storm', triggerId: null };
    }
    const [created] = (await tx.execute(sql`
      INSERT INTO ai_employee_triggers (organization_id, employee_id, subscription_id, entity_key, lead_id, event_ids, depth, fire_at)
      SELECT organization_id, employee_id, id, ${key}, ${event.leadId}, ${JSON.stringify([event.id])}::jsonb, ${event.depth},
             now() + make_interval(secs => ${Math.min(sub.debounceSec, sub.maxWaitSec)})
      FROM ai_employee_subscriptions WHERE id = ${sub.id}
      ON CONFLICT DO NOTHING
      RETURNING id, fire_at
    `)) as unknown as Array<{ id: string; fire_at: Date | string }>;
    if (!created) return { outcome: 'merged', triggerId: null };
    return {
      outcome: 'queued',
      triggerId: created.id,
      timer: { id: created.id, fireAt: new Date(created.fire_at) },
    };
  }

  /** (Re)sets the trigger's timer job; the poll fires it anyway if Redis loses it. */
  private async setTimer(triggerId: string, fireAt: Date): Promise<void> {
    if (!this.queue) return;
    const jobId = triggerJobId(triggerId);
    try {
      await this.queue.remove(jobId).catch(() => 0);
      await this.queue.add(
        DISPATCH_TRIGGER_JOB,
        { triggerId },
        {
          jobId,
          delay: Math.max(0, fireAt.getTime() - Date.now()) + 250,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.debug(`trigger timer ${triggerId}: ${String(err)}`);
    }
  }

  async fireDue(limit = 50): Promise<number> {
    const due = (await this.db.execute(sql`
      SELECT id FROM ai_employee_triggers WHERE status = 'pending' AND fire_at <= now() ORDER BY fire_at LIMIT ${limit}
    `)) as unknown as Array<{ id: string }>;
    let fired = 0;
    for (const t of due)
      if (
        (await this.fireTrigger(t.id).catch(
          (err) => (this.logger.warn(`fire ${t.id}: ${String(err)}`), 'error'),
        )) === 'fired'
      )
        fired++;
    return fired;
  }

  /**
   * A due trigger → one run. Enqueue first (idempotent by trigger_id), then mark it fired, so a
   * crash between the two only repeats a no-op enqueue.
   */
  async fireTrigger(
    triggerId: string,
  ): Promise<'fired' | 'not_due' | 'cancelled' | 'dropped'> {
    const [t] = (await this.db.execute(sql`
      SELECT t.id, t.organization_id, t.employee_id, t.subscription_id, t.lead_id, t.event_ids, t.depth, t.fire_at,
             s.status AS sub_status, s.event_type, s.instruction,
             e.status AS emp_status, e.stopped_at, e.archived_at
      FROM ai_employee_triggers t
      JOIN ai_employee_subscriptions s ON s.id = t.subscription_id
      JOIN ai_employees e ON e.id = t.employee_id
      WHERE t.id = ${triggerId} AND t.status = 'pending'
    `)) as unknown as Array<{
      id: string;
      organization_id: string;
      employee_id: string;
      subscription_id: string;
      lead_id: string | null;
      event_ids: string[];
      depth: number;
      fire_at: Date | string;
      sub_status: string;
      event_type: string;
      instruction: string;
      emp_status: string;
      stopped_at: Date | null;
      archived_at: Date | null;
    }>;
    if (!t) return 'not_due';
    if (new Date(t.fire_at).getTime() > Date.now()) {
      await this.setTimer(t.id, new Date(t.fire_at));
      return 'not_due';
    }
    const close = async (status: 'cancelled' | 'dropped', reason: string) => {
      await this.db.execute(
        sql`UPDATE ai_employee_triggers SET status = ${status}, drop_reason = ${reason}, fired_at = now() WHERE id = ${t.id} AND status = 'pending'`,
      );
      return status;
    };
    if (t.sub_status !== 'live')
      return close('cancelled', `subscription_${t.sub_status}`);
    if (t.archived_at || t.stopped_at || t.emp_status !== 'active')
      return close('cancelled', 'employee_stopped');
    if (!(await this.flag.isOn(t.organization_id)))
      return close('cancelled', 'flag_off');

    const [existing] = (await this.db.execute(
      sql`SELECT id FROM ai_employee_runs WHERE trigger_id = ${t.id} LIMIT 1`,
    )) as unknown as Array<{ id: string }>;
    if (!existing) {
      const [{ n }] = (await this.db.execute(sql`
        SELECT count(*)::int AS n FROM ai_employee_runs
        WHERE employee_id = ${t.employee_id} AND trigger = 'event' AND started_at >= now() - interval '1 hour'
      `)) as unknown as Array<{ n: number }>;
      if (Number(n) >= DISPATCH_LIMITS.runsPerHourPerEmployee) {
        await this.journal
          .write(
            droppedRow(
              t.organization_id,
              t.employee_id,
              t.event_type,
              'hourly_cap',
              t.lead_id,
            ),
          )
          .catch(() => null);
        return close('dropped', 'hourly_cap');
      }
      const ids = (Array.isArray(t.event_ids) ? t.event_ids : []).slice(0, 20);
      const evs = ids.length
        ? ((await this.db.execute(sql`
            SELECT type, lead_id, entity_id, payload FROM domain_events
            WHERE id IN ${sql.raw(`(${ids.map((i) => `'${uuidOrThrow(i)}'`).join(',')})`)} ORDER BY created_at
          `)) as unknown as Array<{
            type: string;
            lead_id: string | null;
            entity_id: string | null;
            payload: Record<string, unknown>;
          }>)
        : [];
      const tainted =
        evs.some((e) => isCustomerWritten(e.type)) ||
        isCustomerWritten(t.event_type);
      await this.engine.enqueue({
        organizationId: t.organization_id,
        employeeId: t.employee_id,
        trigger: 'event',
        dutyKind: `event:${t.event_type}`,
        instruction: runInstruction(
          { eventType: t.event_type, instruction: t.instruction },
          evs.map((e) => ({
            type: e.type,
            leadId: e.lead_id,
            entityId: e.entity_id,
            payload: e.payload ?? {},
          })),
        ),
        triggerId: t.id,
        depth: Number(t.depth) || 0,
        profile: tainted ? 'customer_woken' : 'trusted',
        leadId: t.lead_id,
      });
    }
    await this.db.execute(
      sql`UPDATE ai_employee_triggers SET status = 'fired', fired_at = now() WHERE id = ${t.id} AND status = 'pending'`,
    );
    return 'fired';
  }

  /**
   * task.overdue for every kind of task (the due-reminder push covers owner tasks only): open tasks
   * that fell due in the last 15 minutes, in orgs that have a task.overdue subscription. The dedupe
   * key (task + due time) keeps it one event per moment.
   */
  async sweepOverdueTasks(): Promise<number> {
    const orgs = (await this.db.execute(sql`
      SELECT DISTINCT organization_id FROM ai_employee_subscriptions WHERE event_type = 'task.overdue' AND status IN ('live', 'draft', 'paused')
    `)) as unknown as Array<{ organization_id: string }>;
    let n = 0;
    for (const { organization_id: org } of orgs) {
      if (!(await this.flag.isOn(org))) continue;
      const tasks = (await this.db.execute(sql`
        SELECT id, lead_id, due_at, task_type, priority, assigned_to_id FROM tasks
        WHERE organization_id = ${org} AND deleted_at IS NULL
          AND status IN ${sql.raw(`(${OPEN_TASK_STATUSES.map((s) => `'${s}'`).join(',')})`)}
          AND due_at <= now() AND due_at > now() - interval '15 minutes'
        LIMIT 500
      `)) as unknown as Array<{
        id: string;
        lead_id: string | null;
        due_at: Date | string;
        task_type: string | null;
        priority: string | null;
        assigned_to_id: string | null;
      }>;
      for (const t of tasks) {
        await this.events.taskOverdue({
          organizationId: org,
          taskId: t.id,
          dueAt: t.due_at,
          leadId: t.lead_id,
          taskType: t.task_type,
          priority: t.priority,
          assignedToId: t.assigned_to_id,
        });
        n++;
      }
    }
    return n;
  }

  /** 14-day retention of the outbox (deliveries go with their events); old closed triggers after 30 days. */
  async purge(): Promise<{ events: number; triggers: number }> {
    const ev = (await this.db.execute(sql`
      DELETE FROM domain_events WHERE id IN (
        SELECT id FROM domain_events WHERE created_at < now() - make_interval(days => ${DISPATCH_LIMITS.retentionDays}) LIMIT 5000
      ) RETURNING id
    `)) as unknown as unknown[];
    const tr = (await this.db.execute(sql`
      DELETE FROM ai_employee_triggers WHERE id IN (
        SELECT id FROM ai_employee_triggers WHERE status <> 'pending' AND created_at < now() - interval '30 days' LIMIT 5000
      ) RETURNING id
    `)) as unknown as unknown[];
    return { events: ev.length, triggers: tr.length };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOrThrow(v: string): string {
  if (!UUID.test(v)) throw new Error(`not a uuid: ${v}`);
  return v;
}

function droppedRow(
  organizationId: string,
  employeeId: string,
  eventType: string,
  cause: string,
  leadId: string | null,
): JournalEntry {
  return {
    organizationId,
    employeeId,
    kind: 'dropped_event',
    actorKind: 'system',
    leadId,
    result: textRef('diary.dropped_event', { eventType, cause }),
  };
}
