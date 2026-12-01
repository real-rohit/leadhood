import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { domainEvents } from '../../../core/database/schema/ai_employees_v2.js';
import { leadStages } from '../../../core/database/schema/leads.js';
import { currentActorChannel } from '../../../shared/utils/actor-context.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import {
  AI_EMPLOYEE_DISPATCH_QUEUE,
  type DomainEvent,
  type DomainEventCause,
  type DomainEventEmitter,
} from '../contracts.js';
import { buildEventRow, emitSkipReason } from './event-rules.util.js';
import { META_CAPI_SIGNAL_EVENT, type MetaCapiSignalEvent } from '../../../shared/events/meta-capi.event.js';
import { LEDGER_DOMAIN_EVENT } from '../../ledger/contracts.js';

/** Job name / id of the "new events" nudge on the dispatch queue (one waiting nudge at a time). */
export const DISPATCH_NUDGE_JOB = 'nudge';

/** Who moved a stage: kept on the event so a subscription can filter on it. */
export type StageMoveSource =
  | 'person'
  | 'agent_feedback'
  | 'progression_rule'
  | 'ai_agent'
  | 'followup_park'
  | 'auto_lost'
  | 'proforma'
  | 'form'
  | 'undo'
  | 'other';

/**
 * Outbox of business moments (`domain_events`) that wake AI employees (plan §4 "Events").
 *
 * - Writes a row only for a whitelisted type in an org with `aiEmployeesV2` on; never the
 *   "never" types. Rows are kept 14 days, so a new subscription can be replayed over 7 days.
 * - Never throws into the caller (one-line `void this.domainEvents?.…` at each emit site).
 * - The cause (employee, run, depth) comes from the event or from the actor channel of the
 *   employee step that is running; the dispatcher's loop guard reads it.
 */
@Injectable()
export class DomainEventsService implements DomainEventEmitter {
  private readonly logger = new Logger(DomainEventsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly flag: AiEmployeesV2FlagService,
    @Optional()
    @InjectQueue(AI_EMPLOYEE_DISPATCH_QUEUE)
    private readonly queue?: Queue,
    @Optional() private readonly inProcess?: EventEmitter2,
  ) {}

  async emit(event: DomainEvent): Promise<void> {
    try {
      // Experience ledger (chat brain v3 P1) hears every moment, whatever the aiEmployeesV2 flag says.
      this.inProcess?.emit(LEDGER_DOMAIN_EVENT, event);
      if (emitSkipReason(event)) return;
      if (!(await this.flag.isOn(event.organizationId))) return;
      const row = buildEventRow(event, currentActorChannel());
      const inserted = await this.database.db
        .insert(domainEvents)
        .values(row)
        .onConflictDoNothing()
        .returning({ id: domainEvents.id });
      if (inserted.length) this.nudge();
    } catch (err) {
      this.logger.warn(
        `domain event ${event?.type} not written: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** Wakes the dispatcher soon; the 5 s poll is the fallback if Redis is away. */
  private nudge(): void {
    void this.queue
      ?.add(
        DISPATCH_NUDGE_JOB,
        {},
        {
          jobId: DISPATCH_NUDGE_JOB,
          delay: 500,
          removeOnComplete: true,
          removeOnFail: true,
        },
      )
      .catch(() => undefined);
  }

  // ───────────── P2 emit helpers (one line at each site) ─────────────

  /** lead.created: every create path already raises the in-process 'lead.created' event. */
  @OnEvent('lead.created', { async: true })
  async onLeadCreated(e: {
    organizationId?: string;
    leadId?: string;
    source?: string;
    channel?: string;
  }): Promise<void> {
    if (!e?.organizationId || !e.leadId) return;
    await this.emit({
      organizationId: e.organizationId,
      type: 'lead.created',
      entity: 'lead',
      entityId: e.leadId,
      leadId: e.leadId,
      payload: { source: e.source ?? null, channel: e.channel ?? null },
      dedupeKey: `lead.created:${e.leadId}`,
    });
  }

  /**
   * lead.stage_changed, the one helper over every stage-move site (leads.update, agent feedback,
   * follow-up auto-park, the auto-lost scanner, the AI agent's opt-out / cancel moves). An undo is
   * not a move; the same stage is not a move.
   */
  async leadStageChanged(input: {
    organizationId: string;
    leadId: string;
    fromStageId?: string | null;
    toStageId: string | null | undefined;
    toStageKind?: string | null;
    source: StageMoveSource;
    userId?: string | null;
  }): Promise<void> {
    try {
      if (
        !input?.toStageId ||
        input.toStageId === input.fromStageId ||
        input.source === 'undo'
      )
        return;
      // Meta Conversions API hears about the move within minutes; it does not depend on the
      // aiEmployeesV2 flag checked below.
      const capiSignal: MetaCapiSignalEvent = {
        organizationId: input.organizationId,
        leadId: input.leadId,
        reason: 'stage_changed',
      };
      this.inProcess?.emit(META_CAPI_SIGNAL_EVENT, capiSignal);
      // Experience ledger: the move is an outcome even while AI Employees are off (same dedupe key as
      // the emit() hook below, so one move is one ledger row).
      this.inProcess?.emit(LEDGER_DOMAIN_EVENT, {
        organizationId: input.organizationId,
        type: 'lead.stage_changed',
        entity: 'lead',
        entityId: input.leadId,
        leadId: input.leadId,
        payload: {
          fromStageId: input.fromStageId ?? null,
          toStageId: input.toStageId,
          toStageKind: input.toStageKind ?? null,
          source: input.source,
        },
        ...(input.userId && !currentActorChannel() ? { causedBy: humanCause(input.userId) } : {}),
      });
      if (!(await this.flag.isOn(input.organizationId))) return;
      let kind = input.toStageKind ?? null;
      if (!kind) {
        const [s] = await this.database.db
          .select({ kind: leadStages.kind })
          .from(leadStages)
          .where(
            and(
              eq(leadStages.id, input.toStageId),
              eq(leadStages.organizationId, input.organizationId),
            ),
          )
          .limit(1);
        kind = s?.kind ?? null;
      }
      await this.emit({
        organizationId: input.organizationId,
        type: 'lead.stage_changed',
        entity: 'lead',
        entityId: input.leadId,
        leadId: input.leadId,
        payload: {
          fromStageId: input.fromStageId ?? null,
          toStageId: input.toStageId,
          toStageKind: kind,
          source: input.source,
        },
        ...(input.userId && !currentActorChannel()
          ? { causedBy: humanCause(input.userId) }
          : {}),
      });
    } catch (err) {
      this.logger.warn(
        `lead.stage_changed not written: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** task.overdue: one per task and due time (the reminder sweep and the overdue sweep agree). */
  async taskOverdue(t: {
    organizationId: string;
    taskId: string;
    dueAt: Date | string;
    leadId?: string | null;
    taskType?: string | null;
    priority?: string | null;
    assignedToId?: string | null;
  }): Promise<void> {
    const due = new Date(t.dueAt);
    if (Number.isNaN(due.getTime())) return;
    await this.emit({
      organizationId: t.organizationId,
      type: 'task.overdue',
      entity: 'task',
      entityId: t.taskId,
      leadId: t.leadId ?? null,
      payload: {
        taskType: t.taskType ?? null,
        priority: t.priority ?? null,
        assignedToId: t.assignedToId ?? null,
        dueAt: due.toISOString(),
      },
      causedBy: { kind: 'system' },
      depth: 0,
      dedupeKey: `task.overdue:${t.taskId}:${due.toISOString()}`,
    });
  }

  async proformaAccepted(p: {
    organizationId: string;
    proformaId: string;
    leadId?: string | null;
    via: string;
    actorId?: string | null;
  }): Promise<void> {
    await this.emit({
      organizationId: p.organizationId,
      type: 'proforma.accepted',
      entity: 'proforma',
      entityId: p.proformaId,
      leadId: p.leadId ?? null,
      payload: { via: p.via },
      ...(p.actorId && !currentActorChannel()
        ? { causedBy: humanCause(p.actorId) }
        : {}),
      dedupeKey: `proforma.accepted:${p.proformaId}`,
    });
  }

  /** whatsapp.number_disconnected: on the change to DISCONNECTED (webhook or the status safety net). */
  async whatsappNumberDisconnected(n: {
    organizationId: string;
    instanceId: string;
    provider?: string | null;
    loggedOut?: boolean;
    at?: string | null;
  }): Promise<void> {
    await this.emit({
      organizationId: n.organizationId,
      type: 'whatsapp.number_disconnected',
      entity: 'whatsapp_instance',
      entityId: n.instanceId,
      payload: { provider: n.provider ?? null, loggedOut: !!n.loggedOut },
      causedBy: { kind: 'system' },
      depth: 0,
      // A disconnect reported by both the webhook and the safety net in the same minute is one moment.
      dedupeKey: `whatsapp.number_disconnected:${n.instanceId}:${(n.at ?? new Date().toISOString()).slice(0, 16)}`,
    });
  }

  /** capture.rows_saved: one batch event per capture save, detail merge or import (WS8). */
  async captureRowsSaved(c: {
    organizationId: string;
    datasetKey: string;
    kind: 'rows' | 'detail' | 'import' | 'lookup';
    count: number;
    site?: string | null;
    userId?: string | null;
  }): Promise<void> {
    if (!c.count) return;
    await this.emit({
      organizationId: c.organizationId,
      type: 'capture.rows_saved',
      entity: 'capture_dataset',
      entityId: c.datasetKey,
      payload: {
        datasetKey: c.datasetKey,
        kind: c.kind,
        count: c.count,
        site: c.site ?? null,
      },
      ...(c.userId && !currentActorChannel()
        ? { causedBy: humanCause(c.userId) }
        : {}),
    });
  }
}

const humanCause = (userId: string): DomainEventCause => ({
  kind: 'human',
  userId,
});
