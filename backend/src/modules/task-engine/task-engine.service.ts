import { findSplitStep } from './utils/split-request.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { textOf } from '../../shared/utils/text-of.util.js';
import { isUuid } from '../tasks/work-view.util.js';
import { onBehalfFor } from './utils/on-behalf.util.js';

/** Tasks one bulk reassign may move. */
const BULK_REASSIGN_MAX = 200;
import { RedisService } from '../../core/redis/redis.service.js';
import { taskSummaryVersionKey } from '../tasks/escalation-task.service.js';
import { OnEvent } from '@nestjs/event-emitter';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  opsFormEvents,
  opsForms,
  opsFormSubmissions,
  opsStockReservations,
  type OpsFieldDefinition,
} from '../../core/database/schema/operations.js';
import { describeCondition, readGate, readVerify, unmetGate } from './utils/gate.util.js';
import { canPickUp, readPickUp } from './utils/pick-up.util.js';
import { OPS_RECORD_TOTALS_CHANGED_EVENT } from '../operations/forms/record-rollup.service.js';
import {
  PROCESS_END,
  PROCESS_STOP,
  processInstances,
  processSteps,
  processTemplates,
  taskEvents,
  type ProcessRetiredForm,
  type TaskEngineLanguage,
  type TaskEngineSettings,
  type TaskEventType,
} from '../../core/database/schema/task_engine.js';
import {
  OPS_SUBMISSION_CREATED_EVENT,
  OPS_SUBMISSION_DELETED_EVENT,
  OPS_SUBMISSION_UPDATED_EVENT,
  type OpsSubmissionEvent,
} from '../operations/forms/forms.service.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedDateKey,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  TaskEngineNotifierService,
  type EngineMessage,
} from './task-engine-notifier.service.js';
import { TeError, lateLabelIn, tr } from './i18n/translate.js';
import {
  canActOnTask,
  isOwnerRole,
  isTaskManager,
} from './utils/access.util.js';
import { loadTeamPowers, taskInPeople } from './utils/team-powers.util.js';
import { evaluateNextRules, stepPathAhead } from './utils/rules.util.js';
import {
  matchDoers,
  unmatchedPeople,
  type DoerMatch,
} from './utils/doer-rules.util.js';
import {
  decisionOptions,
  readDecision,
  readDecisionMeta,
  type DecisionTaskMeta,
} from './utils/decision.util.js';
import { computeDueAt, type SlaCalendar } from './utils/sla.util.js';
import {
  activeClaim,
  planDate,
  plannersOf,
  planningOptions,
  readClaim,
  readPlanned,
  readPlanning,
  readPlanWait,
  countPerDay,
  spreadDates,
  SPREAD_MAX_DAYS,
  type PlannedMeta,
  type PlanWaitMeta,
} from './utils/planning.util.js';
import {
  holdAllowed,
  holdClock,
  holdNeedsReminder,
  releaseDue,
} from './utils/hold.util.js';
import {
  extractSubjectRefs,
  payloadForSubject,
  normalizeSubjectKey,
  nthInfoAnswer,
} from './utils/subjects.util.js';
import {
  isNotRequiredOpen,
  notRequiredAction,
  notRequiredDeciders,
  readNotRequired,
  type NotRequiredRecord,
} from './utils/not-required.util.js';
import {
  planGoLive,
  type PlanBlock,
  type PlanRow,
  type PlanSlip,
} from './utils/golive.util.js';

export const FMS_TASK_TYPE = 'fms';
export const FMS_TASK_SOURCE = 'operations';
export const HELP_SLIP_TASK_TYPE = 'help_slip';
const OPEN = ['todo', 'in_progress', 'blocked'] as const;
/** Open work plus a held step: a form submit for the block still closes it. */
const OPEN_OR_HELD = [...OPEN, 'on_hold'] as const;

/** What a held task keeps in `metadata.hold` (Hold & Release). */
interface HoldRecord {
  reasonId: string;
  label: string;
  group: string;
  pausesClock: boolean;
  by: string;
  at: string;
  note: string | null;
  until: string | null;
  remindAfterDays: number;
  prevStatus: string;
  dueAt: string | null;
  remainingMs: number | null;
  remindedAt?: string | null;
}
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * A step reopened after the PC rejected its "Not required" while the chain had
 * already moved on. It runs beside the chain: never the item's "open step", and
 * its slip closes it without moving anything.
 */
export function isSideTask(task: { metadata: unknown }): boolean {
  return (task.metadata as Record<string, unknown> | null)?.sideTask === true;
}
const NOT_SIDE_TASK = sql`COALESCE(${tasks.metadata}->>'sideTask', '') <> 'true'`;

type Db = DatabaseService['db'];
/** db or an open transaction — both expose the query builders we use. */
type Exec = Pick<Db, 'select' | 'insert' | 'update' | 'execute'>;
type Template = typeof processTemplates.$inferSelect & { steps: Step[] };
/** Task title word when an item has no number and its chain names no item type. */
const FALLBACK_SUBJECT_LABEL = 'Item';
type Step = typeof processSteps.$inferSelect;
type Instance = typeof processInstances.$inferSelect;
type Task = typeof tasks.$inferSelect;
type Submission = typeof opsFormSubmissions.$inferSelect;

/** What a task card shows about the doer rule that routed it. */
function doerRuleMeta(m: DoerMatch) {
  return { matched: m.matched, facts: m.facts };
}

interface RunCtx {
  orgId: string;
  settings: TaskEngineSettings;
  calendar: SlaCalendar;
  /** The slip that triggered this run (idempotency + undo key). */
  submissionId: string | null;
  actorId: string | null;
  touchedOrg: boolean;
  /** Last event time written, so events in one run never share a millisecond. */
  lastEventAt: number;
  /**
   * Alerts to send once the transaction has committed; each keeps the settings
   * of the chain it came from (its WhatsApp number).
   */
  outbox: {
    userIds: string[];
    msg: EngineMessage;
    settings?: TaskEngineSettings;
  }[];
  /** Replaying an old slip: never move a block back to a step it already passed. */
  replay?: boolean;
  /** The org's settings ladder (G4), loaded on first use in this run. */
  ladder?: Awaited<ReturnType<TaskEngineSettingsService['ladder']>>;
}

/**
 * Task Engine core (docs/task-engine-plan.md §4): listens to Ops Form slips and
 * moves each block through its chain — closes the step's task, routes by the
 * step's rules, and opens the next task with people and a deadline from settings.
 * It never blocks or fails a form submit; errors are logged and the slip stands.
 */
/** An item the planner marked urgent keeps that on every step's task. */
function itemPriority(instance: { metadata: unknown }): 'urgent' | 'medium' {
  return (instance.metadata as Record<string, unknown> | null)?.urgent === true
    ? 'urgent'
    : 'medium';
}

@Injectable()
export class TaskEngineService {
  private readonly logger = new Logger(TaskEngineService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly realtime: RealtimeGateway,
    private readonly notifier: TaskEngineNotifierService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private get db(): Db {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Event entry points
  // -------------------------------------------------------------------------

  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onSubmissionCreated(evt: OpsSubmissionEvent): Promise<void> {
    try {
      await this.handleSubmission(evt);
    } catch (err: any) {
      this.logger.error(
        `Submission ${evt.submissionId} not processed: ${err?.message || err}`,
        err?.stack,
      );
    }
  }

  /**
   * A record's totals changed through entries that are not its own step form
   * (e.g. goods finished in a child production chain): a waiting "done when"
   * step on that record closes now if its rule holds.
   */
  @OnEvent(OPS_RECORD_TOTALS_CHANGED_EVENT, { async: true })
  async onRecordTotalsChanged(evt: { organizationId: string; submissionId: string }): Promise<void> {
    try {
      await this.recheckGates(evt.organizationId, evt.submissionId);
    } catch (err: any) {
      this.logger.warn(`Gate re-check failed for ${evt.submissionId}: ${err?.message || err}`);
    }
  }

  async recheckGates(orgId: string, recordSubmissionId: string): Promise<number> {
    const templates = await this.activeTemplates(orgId);
    if (!templates.length) return 0;
    const ctx = await this.runContext(orgId, null, null);
    let closed = 0;
    await this.db.transaction(async (tx) => {
      const instances = await tx
        .select()
        .from(processInstances)
        .where(
          and(
            eq(processInstances.organizationId, orgId),
            eq(processInstances.subjectSubmissionId, recordSubmissionId),
            eq(processInstances.status, 'running'),
          ),
        );
      for (const instance of instances) {
        const template = templates.find((t) => t.id === instance.templateId);
        if (!template) continue;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + instance.id}))`);
        const open = await this.openTask(tx, instance.id);
        const step = open ? template.steps.find((s) => s.id === open.processStepId) : undefined;
        const gate = step ? readGate(step) : null;
        if (!open || !step || !gate) continue;
        const record = await this.recordPayload(tx, instance);
        if (unmetGate(gate, record).length) continue;
        await this.useChain(ctx, template.id);
        const at = new Date();
        await this.closeTask(tx, ctx, open, {
          status: 'done',
          at,
          reason: 'gate_met',
          doer: null,
          event: 'done',
          data: { wasOpen: true, stepKey: step.key, gateMet: true },
        });
        const go = evaluateNextRules(step.nextRules, { formId: null, payload: record });
        await this.goTo(tx, ctx, template, instance, step, go, at);
        closed++;
      }
    });
    await this.afterCommit(ctx);
    return closed;
  }

  @OnEvent(OPS_SUBMISSION_DELETED_EVENT, { async: true })
  async onSubmissionDeleted(evt: OpsSubmissionEvent): Promise<void> {
    try {
      await this.undoSubmission(evt);
    } catch (err: any) {
      this.logger.error(
        `Undo of ${evt.submissionId} failed: ${err?.message || err}`,
        err?.stack,
      );
    }
  }

  @OnEvent(OPS_SUBMISSION_UPDATED_EVENT, { async: true })
  async onSubmissionUpdated(evt: OpsSubmissionEvent): Promise<void> {
    try {
      const outcome = await this.rerouteEditedSubmission(evt);
      // A slip that never reached the chain (e.g. its block number was filled in
      // later, or the block was added after it) runs now as if just submitted.
      if (outcome === 'unchanged') {
        await this.replaySubmissions(evt.organizationId, [evt.submissionId], evt.actorId ?? null);
      }
    } catch (err: any) {
      this.logger.error(
        `Re-route of edited ${evt.submissionId} failed: ${err?.message || err}`,
        err?.stack,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Submission → tasks
  // -------------------------------------------------------------------------

  /**
   * Run slips that never reached the chain (form added to a step later, a block added
   * with "+ new" before that worked, a fixed block number) as if just submitted, oldest
   * first. Deadlines count from each slip's own time. Slips the engine already handled
   * are left alone; a slip for a step the block has passed is only logged.
   */
  async replaySubmissions(
    orgId: string,
    submissionIds: string[],
    actorId: string | null,
    opts: { dryRun?: boolean } = {},
  ) {
    const ids = [
      ...new Set(submissionIds.map((x) => String(x).trim()).filter(Boolean)),
    ];
    if (!ids.length) throw new BadRequestException('submissionIds required');
    if (ids.length > 200)
      throw new BadRequestException('At most 200 slips at a time');
    const subs = await this.db
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          inArray(opsFormSubmissions.id, ids),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .orderBy(asc(opsFormSubmissions.createdAt));
    // Blocks a slip created with "+ new" start their chain with it (logged by forms.service).
    const quickAdds = await this.db
      .select({ changes: opsFormEvents.changes })
      .from(opsFormEvents)
      .where(
        and(
          eq(opsFormEvents.organizationId, orgId),
          eq(opsFormEvents.event, 'submission_created'),
          inArray(sql`${opsFormEvents.changes}->>'fromSubmissionId'`, ids),
        ),
      );
    const nestedOf = new Map<string, string[]>();
    for (const q of quickAdds) {
      const c = (q.changes ?? {});
      const from = textOf(c.fromSubmissionId);
      const child = textOf(c.submissionId);
      if (!from || !child) continue;
      nestedOf.set(from, [...(nestedOf.get(from) ?? []), child]);
    }

    const results: {
      submissionId: string;
      at: Date;
      status: 'replayed' | 'already_done' | 'would_replay';
      blockNumbers: string[];
      events: string[];
    }[] = [];
    const templates = opts.dryRun ? await this.activeTemplates(orgId) : [];
    for (const sub of subs) {
      const done = await this.alreadyProcessed(this.db, sub.id);
      if (done) {
        // Items added to the slip after it ran (a second block on the trolley) run now.
        if (!opts.dryRun) {
          const ctx = await this.runContext(orgId, sub.id, actorId);
          await this.db.transaction(async (tx) => {
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtext(${'te-sub:' + sub.id}))`,
            );
            await this.runAddedItems(
              tx,
              ctx,
              await this.activeTemplates(orgId),
              sub,
            );
          });
          await this.afterCommit(ctx);
        }
        results.push({
          submissionId: sub.id,
          at: sub.createdAt,
          status: 'already_done',
          blockNumbers: await this.slipBlocksRun(orgId, sub.id),
          events: [],
        });
        continue;
      }
      if (opts.dryRun) {
        results.push({
          submissionId: sub.id,
          at: sub.createdAt,
          status: 'would_replay',
          blockNumbers: await this.slipBlocksPlanned(
            orgId,
            templates,
            sub,
            nestedOf.get(sub.id) ?? [],
          ),
          events: [],
        });
        continue;
      }
      await this.handleSubmission(
        {
          organizationId: orgId,
          formId: sub.formId,
          submissionId: sub.id,
          actorId: sub.submittedBy ?? actorId,
          at: sub.createdAt,
          nestedSubmissionIds: nestedOf.get(sub.id) ?? [],
        },
        { replay: true },
      );
      const evs = await this.db
        .select({ event: taskEvents.event, data: taskEvents.data })
        .from(taskEvents)
        .where(eq(taskEvents.submissionId, sub.id))
        .orderBy(asc(taskEvents.createdAt), asc(taskEvents.id));
      results.push({
        submissionId: sub.id,
        at: sub.createdAt,
        status: 'replayed',
        blockNumbers: await this.slipBlocksRun(orgId, sub.id),
        events: evs.map((e) => {
          const key = (e.data as { stepKey?: string } | null)?.stepKey;
          return key ? `${e.event}:${key}` : e.event;
        }),
      });
    }
    const missing = ids.filter((id) => !subs.some((s) => s.id === id));
    return { results, missing };
  }

  /** Blocks a processed slip touched, from its engine events. */
  private async slipBlocksRun(
    orgId: string,
    submissionId: string,
  ): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ instance: processInstances })
      .from(taskEvents)
      .innerJoin(
        processInstances,
        eq(processInstances.id, taskEvents.instanceId),
      )
      .where(
        and(
          eq(taskEvents.organizationId, orgId),
          eq(taskEvents.submissionId, submissionId),
        ),
      );
    return [...new Set(rows.map((r) => this.blockLabel(r.instance)))];
  }

  /**
   * Blocks a slip not yet run would touch: blocks it starts (itself or "+ new" entries)
   * and running blocks its step form points to, found the way applyStepForm finds them.
   */
  private async slipBlocksPlanned(
    orgId: string,
    templates: Template[],
    sub: Submission,
    nestedIds: string[],
  ): Promise<string[]> {
    const out = new Set<string>();
    const nested = (
      await Promise.all(
        nestedIds.map((id) => this.loadSubmission(this.db, orgId, id)),
      )
    ).filter((n): n is Submission => Boolean(n && !n.deletedAt));
    for (const template of templates) {
      for (const s of [sub, ...nested]) {
        if (!template.startFormId || s.formId !== template.startFormId)
          continue;
        if (
          !(await this.mayStartFrom(
            this.db,
            orgId,
            template,
            s,
            s === sub ? null : sub.formId,
          ))
        )
          continue;
        const raw = template.subjectKeyField
          ? (s.payload ?? {})[template.subjectKeyField]
          : undefined;
        if (raw != null && textOf(raw).trim()) out.add(textOf(raw).trim());
      }
      const onStep = template.steps.some(
        (st) =>
          st.formIds.includes(sub.formId) ||
          (st.retiredForms ?? []).some((r) => r.formId === sub.formId),
      );
      if (!onStep) continue;
      const fields =
        (sub.formSnapshot?.length
          ? sub.formSnapshot
          : await this.formFields(this.db, sub.formId)) ?? [];
      const refs = extractSubjectRefs(
        fields,
        sub.payload ?? {},
        template.startFormId,
        template.subjectKeyField,
      );
      if (!refs.submissionIds.length && !refs.keys.length) continue;
      const conds = [];
      if (refs.submissionIds.length)
        conds.push(
          inArray(processInstances.subjectSubmissionId, refs.submissionIds),
        );
      if (refs.keys.length)
        conds.push(inArray(processInstances.subjectKey, refs.keys));
      const instances = await this.db
        .select()
        .from(processInstances)
        .where(
          and(
            eq(processInstances.organizationId, orgId),
            eq(processInstances.templateId, template.id),
            eq(processInstances.status, 'running'),
            or(...conds),
          ),
        );
      for (const i of instances) out.add(this.blockLabel(i, template));
    }
    return [...out];
  }

  /**
   * Chain start rule (startFromFormIds): when the chain names forms, a start-form
   * entry starts an item only if it was filled inside an entry of one of them —
   * its parent here (parentFormId), or any saved entry whose answers hold this
   * row (a subform row edited later). Empty list = every entry starts an item.
   */
  private async mayStartFrom(
    exec: Exec,
    orgId: string,
    template: Template,
    entry: Submission,
    parentFormId: string | null,
  ): Promise<boolean> {
    const allowed = template.startFromFormIds ?? [];
    if (!allowed.length) return true;
    if (parentFormId && allowed.includes(parentFormId)) return true;
    const rows = await exec
      .select({ id: opsFormSubmissions.id })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          inArray(opsFormSubmissions.formId, allowed),
          isNull(opsFormSubmissions.deletedAt),
          sql`(coalesce(${opsFormSubmissions.linkedSubmissionIds}, '[]'::jsonb) @> jsonb_build_array(${entry.id}::text) or jsonb_path_exists(${opsFormSubmissions.payload}, '$.**.submissionId ? (@ == $id)', jsonb_build_object('id', ${entry.id}::text)))`,
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async handleSubmission(
    evt: OpsSubmissionEvent,
    opts: { replay?: boolean } = {},
  ): Promise<void> {
    const orgId = evt.organizationId;
    const templates = await this.activeTemplates(orgId);
    if (!templates.length) return;

    const ctx = await this.runContext(orgId, evt.submissionId, evt.actorId);
    if (opts.replay) ctx.replay = true;
    await this.db.transaction(async (tx) => {
      // One slip at a time: a retried or duplicated event waits, then sees it was done.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-sub:' + evt.submissionId}))`,
      );
      if (await this.alreadyProcessed(tx, evt.submissionId)) return;

      const sub = await this.loadSubmission(tx, orgId, evt.submissionId);
      if (!sub || sub.deletedAt) return;
      await this.processSubmission(
        tx,
        ctx,
        templates,
        sub,
        evt.nestedSubmissionIds ?? [],
      );
    });
    await this.afterCommit(ctx);
  }

  private async processSubmission(
    tx: Exec,
    ctx: RunCtx,
    templates: Template[],
    sub: Submission,
    nestedSubmissionIds: string[],
  ) {
    for (const template of templates) {
      await this.useChain(ctx, template.id);
      if (
        template.startFormId &&
        sub.formId === template.startFormId &&
        (await this.mayStartFrom(tx, ctx.orgId, template, sub, null))
      ) {
        await this.startInstance(tx, ctx, template, sub, {});
      }
      for (const nestedId of nestedSubmissionIds) {
        const nested = await this.loadSubmission(tx, ctx.orgId, nestedId);
        if (
          nested &&
          !nested.deletedAt &&
          nested.formId === template.startFormId &&
          (await this.mayStartFrom(tx, ctx.orgId, template, nested, sub.formId))
        ) {
          await this.startInstance(tx, ctx, template, nested, {});
        }
      }
      const step = template.steps.find((s) => s.formIds.includes(sub.formId));
      if (step) {
        await this.applyStepForm(tx, ctx, template, step, sub, false);
        continue;
      }
      // A form taken off its step still closes tasks opened before it left.
      const retired = template.steps.find((s) =>
        (s.retiredForms ?? []).some((r) => r.formId === sub.formId),
      );
      if (retired)
        await this.applyStepForm(tx, ctx, template, retired, sub, true);
    }
    await this.startChildChains(tx, ctx, templates, sub);
  }

  /**
   * Child chain per linked entry: an entry of form X that links to an item of a
   * chain whose settings say "X → chain Y" starts (or joins) chain Y as that
   * item's child, e.g. one sample-approval flow per sourced lot of an order.
   */
  private async startChildChains(
    tx: Exec,
    ctx: RunCtx,
    templates: Template[],
    sub: Submission,
  ) {
    for (const parentTemplate of templates) {
      const links = (parentTemplate.childChains ?? []).filter(
        (c) => c.formId === sub.formId && c.templateId !== parentTemplate.id,
      );
      if (!links.length || !parentTemplate.startFormId) continue;
      const fields =
        (sub.formSnapshot?.length
          ? sub.formSnapshot
          : await this.formFields(tx, sub.formId)) ?? [];
      const refs = extractSubjectRefs(
        fields,
        sub.payload ?? {},
        parentTemplate.startFormId,
        parentTemplate.subjectKeyField,
      );
      if (!refs.submissionIds.length) continue;
      const [parent] = await tx
        .select()
        .from(processInstances)
        .where(
          and(
            eq(processInstances.organizationId, ctx.orgId),
            eq(processInstances.templateId, parentTemplate.id),
            inArray(processInstances.subjectSubmissionId, refs.submissionIds),
          ),
        )
        .limit(1);
      if (!parent) continue;
      for (const link of links) {
        const child = templates.find((t) => t.id === link.templateId);
        if (!child) continue;
        await this.useChain(ctx, child.id);
        await this.startInstance(tx, ctx, child, sub, {});
        await tx
          .update(processInstances)
          .set({ parentInstanceId: parent.id, updatedAt: new Date() })
          .where(
            and(
              eq(processInstances.templateId, child.id),
              eq(processInstances.subjectSubmissionId, sub.id),
              isNull(processInstances.parentInstanceId),
            ),
          );
      }
    }
  }

  /** The item's own entry (start-form answers, rollups kept current). */
  private async recordPayload(
    tx: Exec,
    instance: Instance,
  ): Promise<Record<string, unknown>> {
    if (!instance.subjectSubmissionId) return {};
    const [row] = await tx
      .select({ payload: opsFormSubmissions.payload })
      .from(opsFormSubmissions)
      .where(eq(opsFormSubmissions.id, instance.subjectSubmissionId))
      .limit(1);
    return (row?.payload ?? {});
  }

  /**
   * A step slip was edited (e.g. Challan destination changed). If the edit changes
   * where the block goes and nobody has started the next task yet, undo what the
   * slip did and route it again with the new answers. Deadlines still count from
   * the original submit. Once the next task is under way the route stays and the
   * edit is only logged.
   */
  async rerouteEditedSubmission(
    evt: OpsSubmissionEvent,
  ): Promise<'unchanged' | 'rerouted' | 'kept'> {
    const orgId = evt.organizationId;
    const templates = await this.activeTemplates(orgId);
    if (!templates.length) return 'unchanged';

    const ctx = await this.runContext(orgId, evt.submissionId, evt.actorId);
    let outcome: 'unchanged' | 'rerouted' | 'kept' = 'unchanged';
    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-sub:' + evt.submissionId}))`,
      );
      await this.refreshSubjectKey(tx, ctx, templates, evt.submissionId);
      // Before the "already processed" gate: a Dressing slip a go-live planner (not a
      // submit) brought into the chain has no events yet but still gets its late pieces.
      const edited = await this.loadSubmission(tx, orgId, evt.submissionId);
      if (edited && !edited.deletedAt) {
        await this.startLatePieces(tx, ctx, templates, edited);
      }
      if (!(await this.alreadyProcessed(tx, evt.submissionId))) return;
      const sub = await this.loadSubmission(tx, orgId, evt.submissionId);
      if (!sub || sub.deletedAt) return;
      // Items added to the slip by this edit (a second block on the trolley) do the step now.
      await this.runAddedItems(tx, ctx, templates, sub);

      const before = evt.previousPayload ?? {};
      const after = sub.payload ?? {};
      const moved = templates.flatMap((t) =>
        t.steps
          // A decision step's route is the decider's, not the answers'.
          .filter((s) => s.formIds.includes(sub.formId) && !readDecision(s))
          .map((s) => ({
            stepKey: s.key,
            from: evaluateNextRules(s.nextRules, {
              formId: sub.formId,
              payload: before,
            }),
            to: evaluateNextRules(s.nextRules, {
              formId: sub.formId,
              payload: after,
            }),
          }))
          .filter((m) => m.from !== m.to),
      );
      if (!moved.length) return;

      if (!(await this.latestRunUntouched(tx, sub.id))) {
        await this.logEvent(tx, ctx, {
          event: 'form_logged',
          note: tr(ctx.settings.language, 'engine.entryChangedKept'),
          data: { reroute: 'kept', moved },
        });
        outcome = 'kept';
        return;
      }
      await this.undoLatestRun(
        tx,
        ctx,
        sub.id,
        tr(ctx.settings.language, 'engine.entryChangedRerouted'),
      );
      await this.processSubmission(tx, ctx, templates, sub, []);
      outcome = 'rerouted';
    });
    await this.afterCommit(ctx);
    return outcome;
  }

  /**
   * A processed slip that was edited to name more items: each running item it
   * names that this slip never ran for does the step now, as if it had been on
   * the slip from the start. Items it already ran for are left alone.
   */
  private async runAddedItems(
    tx: Exec,
    ctx: RunCtx,
    templates: Template[],
    sub: Submission,
  ) {
    const fields =
      (sub.formSnapshot?.length
        ? sub.formSnapshot
        : await this.formFields(tx, sub.formId)) ?? [];
    for (const template of templates) {
      const step = template.steps.find((s) => s.formIds.includes(sub.formId));
      if (!step) continue;
      const refs = extractSubjectRefs(
        fields,
        sub.payload ?? {},
        template.startFormId,
        template.subjectKeyField,
      );
      if (!refs.submissionIds.length && !refs.keys.length) continue;
      const conds = [];
      if (refs.submissionIds.length)
        conds.push(
          inArray(processInstances.subjectSubmissionId, refs.submissionIds),
        );
      if (refs.keys.length)
        conds.push(inArray(processInstances.subjectKey, refs.keys));
      const instances = await tx
        .select()
        .from(processInstances)
        .where(
          and(
            eq(processInstances.organizationId, ctx.orgId),
            eq(processInstances.templateId, template.id),
            eq(processInstances.status, 'running'),
            or(...conds),
          ),
        );
      if (!instances.length) continue;
      const ran: { instanceId: string | null }[] = await tx
        .select({ instanceId: taskEvents.instanceId })
        .from(taskEvents)
        .where(
          and(
            eq(taskEvents.organizationId, ctx.orgId),
            eq(taskEvents.submissionId, sub.id),
          ),
        );
      const done = new Set(ran.map((r) => r.instanceId));
      await this.useChain(ctx, template.id);
      for (const instance of instances) {
        if (done.has(instance.id)) continue;
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + instance.id}))`,
        );
        await this.advanceInstance(tx, ctx, template, instance, step, sub);
      }
    }
  }

  /**
   * A Dressing slip was edited and got another hissa: the new piece starts its own
   * chain at the step after Dressing, just like the pieces made when it was first saved.
   */
  private async startLatePieces(
    tx: Exec,
    ctx: RunCtx,
    templates: Template[],
    sub: Submission,
  ) {
    for (const template of templates) {
      const step = template.steps.find((s) => s.formIds.includes(sub.formId));
      if (!step) continue;
      const go = evaluateNextRules(step.nextRules, {
        formId: sub.formId,
        payload: sub.payload ?? {},
      });
      if (!go || go === PROCESS_END || go === PROCESS_STOP) continue;
      const pieces = await this.spawnedPieces(tx, template, sub);
      if (!pieces.length) continue;
      const started = await tx
        .select({
          subjectSubmissionId: processInstances.subjectSubmissionId,
          parentInstanceId: processInstances.parentInstanceId,
        })
        .from(processInstances)
        .where(
          and(
            eq(processInstances.organizationId, ctx.orgId),
            eq(processInstances.templateId, template.id),
            inArray(
              processInstances.subjectSubmissionId,
              pieces.map((p) => p.id),
            ),
          ),
        );
      // Pieces already running tell us which block they came from; else the block
      // the first split linked to this slip.
      const parentId = started.find(
        (r) => r.parentInstanceId,
      )?.parentInstanceId;
      let parent = parentId
        ? (
            await tx
              .select()
              .from(processInstances)
              .where(eq(processInstances.id, parentId))
              .limit(1)
          )[0]
        : undefined;
      if (!parent && sub.linkedSubmissionIds?.length) {
        const pieceIds = new Set(pieces.map((p) => p.id));
        [parent] = await tx
          .select()
          .from(processInstances)
          .where(
            and(
              eq(processInstances.organizationId, ctx.orgId),
              eq(processInstances.templateId, template.id),
              inArray(
                processInstances.subjectSubmissionId,
                sub.linkedSubmissionIds.filter((id) => !pieceIds.has(id)),
              ),
            ),
          )
          .limit(1);
      }
      const done = new Set(started.map((r) => r.subjectSubmissionId));
      for (const piece of pieces) {
        if (done.has(piece.id)) continue;
        await this.startInstance(tx, ctx, template, piece, {
          parent,
          startStepKey: go,
          at: new Date(),
        });
      }
    }
  }

  /**
   * The entry a chain follows was edited: keep the chain's item key (e.g. a corrected
   * number) in step with it. Nothing else about the chain changes.
   */
  private async refreshSubjectKey(
    tx: Exec,
    ctx: RunCtx,
    templates: Template[],
    submissionId: string,
  ) {
    const instances = await tx
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, ctx.orgId),
          eq(processInstances.subjectSubmissionId, submissionId),
        ),
      );
    if (!instances.length) return;
    const sub = await this.loadSubmission(tx, ctx.orgId, submissionId);
    if (!sub) return;
    for (const instance of instances) {
      const template = templates.find((t) => t.id === instance.templateId);
      if (!template?.subjectKeyField) continue;
      const rawKey = (sub.payload ?? {})[template.subjectKeyField];
      const key = normalizeSubjectKey(rawKey);
      if (!key || key === instance.subjectKey) continue;
      await tx
        .update(processInstances)
        .set({
          subjectKey: key,
          metadata: {
            ...(instance.metadata ?? {}),
            blockNumber: String(rawKey).trim(),
          },
          updatedAt: new Date(),
        })
        .where(eq(processInstances.id, instance.id));
      ctx.touchedOrg = true;
    }
  }

  /** Nothing the slip's latest run opened has been touched (safe to redo). */
  private async latestRunUntouched(
    tx: Exec,
    submissionId: string,
  ): Promise<boolean> {
    const events = await tx
      .select()
      .from(taskEvents)
      .where(eq(taskEvents.submissionId, submissionId))
      .orderBy(desc(taskEvents.createdAt), desc(taskEvents.id));
    for (const e of events) {
      if (e.event === 'reopened') break;
      // A new block or Dressing pieces: their chains may already have moved on.
      if (e.event === 'instance_started') return false;
      if (e.event === 'created' && e.taskId) {
        const [t] = await tx
          .select()
          .from(tasks)
          .where(eq(tasks.id, e.taskId))
          .limit(1);
        if (!t || t.deletedAt || t.status !== 'todo' || t.escalationLevel !== 0)
          return false;
      }
    }
    return true;
  }

  private async applyStepForm(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    step: Step,
    sub: Submission,
    viaRetiredForm: boolean,
  ) {
    const fields =
      (sub.formSnapshot?.length
        ? sub.formSnapshot
        : await this.formFields(tx, sub.formId)) ?? [];
    const refs = extractSubjectRefs(
      fields,
      sub.payload ?? {},
      template.startFormId,
      template.subjectKeyField,
    );
    if (!refs.submissionIds.length && !refs.keys.length) return;

    const conds = [];
    if (refs.submissionIds.length)
      conds.push(
        inArray(processInstances.subjectSubmissionId, refs.submissionIds),
      );
    if (refs.keys.length)
      conds.push(inArray(processInstances.subjectKey, refs.keys));
    const instances = await tx
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, ctx.orgId),
          eq(processInstances.templateId, template.id),
          eq(processInstances.status, 'running'),
          or(...conds),
        ),
      );
    const sideClosed = await this.closeSideTasks(
      tx,
      ctx,
      template,
      step,
      sub,
      refs,
    );
    // Blocks from before go-live have no instance yet — their slips are ignored.
    for (const instance of instances) {
      // The slip was for the reopened side task; the chain has already moved on.
      if (sideClosed.has(instance.id)) continue;
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + instance.id}))`,
      );
      await this.advanceInstance(
        tx,
        ctx,
        template,
        instance,
        step,
        sub,
        viaRetiredForm,
      );
    }
  }

  private async advanceInstance(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    step: Step,
    sub: Submission,
    viaRetiredForm = false,
  ) {
    const at = sub.createdAt;
    const doer = sub.submittedBy ?? ctx.actorId;
    const open = await this.openTask(tx, instance.id);

    if (viaRetiredForm) {
      const retired = (step.retiredForms ?? []).find(
        (r) => r.formId === sub.formId,
      );
      const valid =
        retired &&
        open &&
        open.processStepId === step.id &&
        open.createdAt < new Date(retired.at);
      if (!valid) {
        await this.logEvent(tx, ctx, {
          event: 'form_logged',
          taskId: open?.id ?? null,
          instanceId: instance.id,
          note: tr(ctx.settings.language, 'engine.retiredFormIgnored'),
          data: { stepKey: step.key, formId: sub.formId, retired: true },
        });
        return;
      }
    }

    // "Done when": partial work (one of several dispatches) keeps the step open.
    const gate = viaRetiredForm ? null : readGate(step);
    if (gate) {
      const record = await this.recordPayload(tx, instance);
      const unmet = unmetGate(gate, record);
      if (unmet.length) {
        await this.logEvent(tx, ctx, {
          event: 'form_logged',
          taskId: open?.id ?? null,
          instanceId: instance.id,
          note: tr(ctx.settings.language, 'engine.gateWaiting', {
            what: unmet.map((c) => describeCondition(c, record)).join('; '),
          }),
          data: {
            stepKey: step.key,
            formId: sub.formId,
            formSubmissionId: sub.id,
            gateWaiting: true,
          },
        });
        return;
      }
    }

    if (open && open.processStepId === step.id) {
      // Done from a member's Tasks view by the owner / a team role: the step stays that
      // member's (their task, their score); the record says who did it.
      const behalf = onBehalfFor(open.metadata, sub.submittedBy, at);
      await this.closeTask(tx, ctx, open, {
        status: 'done',
        at,
        reason: 'form_submitted',
        doer: behalf?.forUserId ?? doer,
        formSubmissionId: sub.id,
        event: 'done',
        data: {
          wasOpen: true,
          stepKey: step.key,
          ...(behalf ? { onBehalfOf: behalf.forUserId, doneBy: behalf.byUserId } : {}),
        },
      });
    } else {
      const currentKey =
        template.steps.find(
          (s) => s.id === (open?.processStepId ?? instance.currentStepId),
        )?.key ?? null;
      const currentSeq = template.steps.find((s) => s.key === currentKey)?.seq;
      const behind = ctx.replay && currentSeq != null && currentSeq > step.seq;
      const path =
        currentKey && !behind
          ? stepPathAhead(template.steps, currentKey, step.key)
          : null;
      if (!path) {
        // An earlier step re-filled, or another branch: keep it on record, move nothing.
        await this.logEvent(tx, ctx, {
          event: 'form_logged',
          taskId: open?.id ?? null,
          instanceId: instance.id,
          data: {
            stepKey: step.key,
            formId: sub.formId,
            formSubmissionId: sub.id,
            currentStepKey: currentKey,
          },
        });
        return;
      }
      // A step that is not done yet ("done when" unmet) or must be checked by a
      // chosen person (verify) is never skipped by filling a later form.
      const skipped = path
        .slice(0, -1)
        .map((k) => template.steps.find((s) => s.key === k))
        .filter((s): s is (typeof template.steps)[number] => !!s);
      let held: { key: string; why: string } | null = null;
      // A verify step checks a step that was really done: never verify over a skipped one.
      const ver = readVerify(step);
      if (ver) {
        const idx = template.steps.findIndex((s) => s.key === step.key);
        const checked = ver.notSameAsStepKey ?? template.steps[idx - 1]?.key ?? null;
        const c = checked ? skipped.find((s) => s.key === checked) : undefined;
        if (c)
          held = {
            key: c.key,
            why: tr(ctx.settings.language, 'engine.verifyNeedsStep', { step: c.name }),
          };
      }
      for (const s of held ? [] : skipped) {
        if (readVerify(s)) {
          held = { key: s.key, why: tr(ctx.settings.language, 'engine.verifyNotSkipped', { step: s.name }) };
          break;
        }
        const g = readGate(s);
        if (g) {
          const record = await this.recordPayload(tx, instance);
          const unmet = unmetGate(g, record);
          if (unmet.length) {
            held = {
              key: s.key,
              why: tr(ctx.settings.language, 'engine.gateWaiting', {
                what: unmet.map((c) => describeCondition(c, record)).join('; '),
              }),
            };
            break;
          }
        }
      }
      if (held) {
        await this.logEvent(tx, ctx, {
          event: 'form_logged',
          taskId: open?.id ?? null,
          instanceId: instance.id,
          note: held.why,
          data: {
            stepKey: step.key,
            formId: sub.formId,
            formSubmissionId: sub.id,
            heldAtStepKey: held.key,
            currentStepKey: currentKey,
          },
        });
        return;
      }
      // Worker filled a later form directly: the open step and any between are skipped.
      if (open) {
        await this.closeTask(tx, ctx, open, {
          status: 'skipped',
          at,
          reason: 'auto_skipped',
          doer: null,
          event: 'auto_skipped',
          note: tr(ctx.settings.language, 'engine.laterFormFilled'),
          data: { wasOpen: true, stepKey: currentKey },
        });
      }
      for (const midKey of path.slice(1, -1)) {
        const mid = template.steps.find((s) => s.key === midKey);
        if (mid)
          await this.insertClosedTask(tx, ctx, template, instance, mid, {
            status: 'skipped',
            at,
            doer: null,
          });
      }
      await this.insertClosedTask(tx, ctx, template, instance, step, {
        status: 'done',
        at,
        doer,
        formSubmissionId: sub.id,
      });
    }

    // One slip for several items (a trolley of blocks): each item follows its own row.
    const slipFields =
      (sub.formSnapshot?.length
        ? sub.formSnapshot
        : await this.formFields(tx, sub.formId)) ?? [];
    const go = evaluateNextRules(step.nextRules, {
      formId: sub.formId,
      payload: payloadForSubject(
        slipFields,
        sub.payload ?? {},
        template.startFormId,
        template.subjectKeyField,
        {
          submissionId: instance.subjectSubmissionId,
          key: instance.subjectKey,
        },
      ),
    });

    // Dressing: each spawned piece becomes its own chain from the next step.
    const pieces = await this.spawnedPieces(tx, template, sub);
    if (pieces.length && go && go !== PROCESS_END && go !== PROCESS_STOP) {
      for (const piece of pieces) {
        await this.startInstance(tx, ctx, template, piece, {
          parent: instance,
          startStepKey: go,
          at,
        });
      }
      await this.finishInstance(tx, ctx, instance, 'split', at, {
        pieces: pieces.length,
      });
      return;
    }

    // A planning step: the block waits until a planner puts its next step on a day.
    if (readPlanning(step)?.mode === 'after_form') {
      await this.createPlanWait(tx, ctx, template, instance, step, at, {
        suggested: go,
        formSubmissionId: sub.id,
      });
      return;
    }

    // A decision step: the decider picks where the block goes; the rules only suggest.
    if (readDecision(step)?.mode === 'after_form') {
      await this.createDecisionTask(tx, ctx, template, instance, step, at, {
        suggested: go,
        formSubmissionId: sub.id,
      });
      return;
    }

    await this.goTo(tx, ctx, template, instance, step, go, at);
  }

  /** Route to `go` from `fromStep` (null go = no rule matched). */
  private async goTo(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    fromStep: Step,
    go: string | null,
    at: Date,
    plan?: PlanApply,
  ) {
    // A route the owner planned (custom path): its next stage wins over the rules.
    const route = readRoute(instance.metadata);
    if (route && go !== PROCESS_STOP) {
      const i = route.order.indexOf(fromStep.key);
      if (i >= 0 && i + 1 < route.order.length) go = route.order[i + 1];
    }
    if (go === PROCESS_END) {
      await this.finishInstance(tx, ctx, instance, 'done', at, {});
      return;
    }
    if (go === PROCESS_STOP) {
      await this.finishInstance(tx, ctx, instance, 'stopped', at, {
        stoppedAt: fromStep.key,
      });
      return;
    }
    if (!go) {
      await tx
        .update(processInstances)
        .set({ currentStepId: fromStep.id, updatedAt: new Date() })
        .where(eq(processInstances.id, instance.id));
      await this.logEvent(tx, ctx, {
        event: 'form_logged',
        instanceId: instance.id,
        note: tr(ctx.settings.language, 'engine.noNextStep'),
        data: { stepKey: fromStep.key },
      });
      return;
    }
    await this.enterStep(tx, ctx, template, instance, go, at, new Set(), plan);
  }

  /** Open the task for `stepKey`; an inactive step is passed through by its default rule. */
  private async enterStep(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    stepKey: string,
    at: Date,
    visited: Set<string>,
    plan?: PlanApply,
  ) {
    const step = template.steps.find((s) => s.key === stepKey);
    if (!step || visited.has(stepKey)) {
      await this.logEvent(tx, ctx, {
        event: 'form_logged',
        instanceId: instance.id,
        note: step
          ? tr(ctx.settings.language, 'engine.rulesLoop')
          : tr(ctx.settings.language, 'engine.stepMissing', { step: stepKey }),
        data: { stepKey },
      });
      return;
    }
    visited.add(stepKey);
    if (!step.active) {
      await this.logEvent(tx, ctx, {
        event: 'auto_skipped',
        instanceId: instance.id,
        note: tr(ctx.settings.language, 'engine.stepOff'),
        data: { stepKey },
      });
      const next = evaluateNextRules(step.nextRules, {
        formId: null,
        payload: null,
      });
      if (next === PROCESS_END || next === PROCESS_STOP || !next) {
        await this.goTo(tx, ctx, template, instance, step, next, at);
        return;
      }
      await this.enterStep(
        tx,
        ctx,
        template,
        instance,
        next,
        at,
        visited,
        plan,
      );
      return;
    }
    if (readDecision(step)?.mode === 'instead_of_form') {
      await this.createDecisionTask(tx, ctx, template, instance, step, at, {
        suggested: evaluateNextRules(step.nextRules, {
          formId: null,
          payload: null,
        }),
        formSubmissionId: null,
      });
      return;
    }
    // Planned instead of its form: the block waits here as soon as it arrives.
    if (readPlanning(step)?.mode === 'instead_of_form' && !plan) {
      await this.createPlanWait(tx, ctx, template, instance, step, at, {
        suggested: evaluateNextRules(step.nextRules, {
          formId: null,
          payload: null,
        }),
        formSubmissionId: null,
      });
      return;
    }
    // The route gives this stage its day and people when no planner did.
    const stage = !plan ? readRoute(instance.metadata)?.stages[step.key] : null;
    const routed: PlanApply | undefined = stage
      ? {
          date:
            stage.date < zonedDateKey(at, ctx.calendar.timeZone)
              ? zonedDateKey(at, ctx.calendar.timeZone)
              : stage.date,
          people: stage.userIds,
          order: 0,
          batch: null,
          shift: null,
          note: null,
          by: stage.by,
          fromStepKey: step.key,
        }
      : plan;
    await this.createOpenTask(tx, ctx, template, instance, step, at, routed);
  }

  /**
   * Route chain items through the owner's own path: stages in order, each with a
   * day and people. Kept on each item; the item's current open task (when it is
   * at the first stage and not started) is planned onto that stage's day now.
   */
  async setRoute(
    orgId: string,
    userId: string,
    role: string,
    body: {
      taskIds?: string[];
      stages?: { stepKey: string; date: string; userIds?: string[] }[];
    },
  ) {
    if (!isTaskManager(role))
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    const taskIds = cleanIdList(body?.taskIds, 500);
    if (!taskIds.length) throw new TeError('planning.pickItems');
    const stages = (Array.isArray(body?.stages) ? body.stages : [])
      .map((x) => ({
        stepKey: String(x?.stepKey ?? '').trim(),
        date: planDate(x?.date),
        userIds: cleanIdList(x?.userIds, 20),
      }))
      .filter((x) => x.stepKey && x.date) as {
      stepKey: string;
      date: string;
      userIds: string[];
    }[];
    if (!stages.length) throw new TeError('decision.pickStep');
    for (const st of stages) await this.memberIds(orgId, st.userIds);
    const rows = await this.db
      .select({
        id: tasks.id,
        instanceId: tasks.processInstanceId,
        stepId: tasks.processStepId,
        status: tasks.status,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.id, taskIds),
          eq(tasks.taskType, FMS_TASK_TYPE),
          isNull(tasks.deletedAt),
        ),
      );
    const route: RouteMeta = {
      order: stages.map((x) => x.stepKey),
      stages: Object.fromEntries(
        stages.map((x) => [
          x.stepKey,
          { date: x.date, userIds: x.userIds, by: userId },
        ]),
      ),
      by: userId,
      at: new Date().toISOString(),
    };
    let routed = 0;
    const planNow: string[] = [];
    for (const r of rows) {
      if (!r.instanceId) continue;
      const [inst] = await this.db
        .select({
          id: processInstances.id,
          templateId: processInstances.templateId,
          metadata: processInstances.metadata,
        })
        .from(processInstances)
        .where(eq(processInstances.id, r.instanceId))
        .limit(1);
      if (!inst) continue;
      const template = await this.templateWithSteps(this.db, inst.templateId);
      if (!template) continue;
      const known = new Set(template.steps.map((x) => x.key));
      if (route.order.some((k) => !known.has(k)))
        throw new TeError('decision.notAllowed');
      await this.db
        .update(processInstances)
        .set({
          metadata: {
            ...(inst.metadata),
            planRoute: route,
          },
          updatedAt: new Date(),
        })
        .where(eq(processInstances.id, inst.id));
      routed++;
      const here = template.steps.find((x) => x.id === r.stepId)?.key;
      if (here === route.order[0] && r.status === 'todo') planNow.push(r.id);
    }
    let planned = 0;
    if (planNow.length) {
      const res = await this.planOpenTasks(orgId, userId, role, {
        taskIds: planNow,
        date: stages[0].date,
        assigneeUserIds: stages[0].userIds,
      });
      planned = res.planned;
    }
    return { routed, planned };
  }

  // -------------------------------------------------------------------------
  // Instances
  // -------------------------------------------------------------------------

  private async startInstance(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    sub: Submission,
    opts: { parent?: Instance; startStepKey?: string; at?: Date },
  ) {
    const payload = sub.payload ?? {};
    const rawKey = template.subjectKeyField
      ? payload[template.subjectKeyField]
      : null;
    const blockNumber =
      typeof rawKey === 'string' || typeof rawKey === 'number'
        ? String(rawKey).trim()
        : null;
    const [instance] = await tx
      .insert(processInstances)
      .values({
        organizationId: ctx.orgId,
        templateId: template.id,
        subjectKey: normalizeSubjectKey(rawKey),
        subjectSubmissionId: sub.id,
        parentInstanceId: opts.parent?.id ?? null,
        status: 'running',
        // A piece keeps its block's arrival time, so buy-to-sale counts from arrival.
        startedAt: opts.parent?.startedAt ?? sub.createdAt,
        metadata: {
          blockNumber: blockNumber ?? '',
          ...(typeof opts.parent?.metadata?.goLiveAt === 'string'
            ? { goLiveAt: opts.parent.metadata.goLiveAt }
            : {}),
        },
      })
      .onConflictDoNothing()
      .returning();
    if (!instance) return; // this slip already has a chain
    await this.logEvent(tx, ctx, {
      event: 'instance_started',
      instanceId: instance.id,
      data: { blockNumber, parentInstanceId: opts.parent?.id ?? null },
    });
    const first =
      opts.startStepKey ??
      [...template.steps].sort((a, b) => a.seq - b.seq).find((s) => s.active)
        ?.key ??
      null;
    if (!first) return;
    await this.enterStep(
      tx,
      ctx,
      template,
      instance,
      first,
      opts.at ?? sub.createdAt,
      new Set(),
    );
  }

  private async finishInstance(
    tx: Exec,
    ctx: RunCtx,
    instance: Instance,
    status: 'done' | 'split' | 'stopped',
    at: Date,
    extra: Record<string, unknown>,
  ) {
    const buyToSaleDays =
      status === 'done'
        ? Math.max(
            0,
            Math.round((at.getTime() - instance.startedAt.getTime()) / DAY_MS),
          )
        : null;
    await tx
      .update(processInstances)
      .set({
        status,
        endedAt: at,
        currentStepId: null,
        metadata: {
          ...(instance.metadata ?? {}),
          ...extra,
          ...(buyToSaleDays != null ? { buyToSaleDays } : {}),
        },
        updatedAt: new Date(),
      })
      .where(eq(processInstances.id, instance.id));
    // Steps left open or on hold (e.g. reopened by deleted slips) end with the item,
    // so a cut, finished or stopped block shows no work on anyone's list.
    await tx
      .update(tasks)
      .set({
        status: 'skipped',
        completedAt: at,
        metadata: sql`coalesce(${tasks.metadata}, '{}'::jsonb) || ${JSON.stringify({ closedByChainEnd: status })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tasks.processInstanceId, instance.id),
          inArray(tasks.status, [...OPEN_OR_HELD]),
          isNull(tasks.deletedAt),
        ),
      );
    // Stock held for this item is let go: used once it is done, freed if stopped.
    if (instance.subjectSubmissionId && status !== 'split') {
      await tx
        .update(opsStockReservations)
        .set({
          status: status === 'done' ? 'used' : 'released',
          releasedAt: at,
          releaseReason: status === 'done' ? 'chain_done' : 'chain_stopped',
        })
        .where(
          and(
            eq(opsStockReservations.recordSubmissionId, instance.subjectSubmissionId),
            eq(opsStockReservations.status, 'reserved'),
          ),
        );
    }
    await this.logEvent(tx, ctx, {
      event: 'instance_ended',
      instanceId: instance.id,
      data: {
        status,
        buyToSaleDays,
        previousStatus: instance.status,
        previousStepId: instance.currentStepId,
        ...extra,
      },
    });
  }

  /** Start-form slips the Dressing split wrote for this submission. */
  private async spawnedPieces(
    tx: Exec,
    template: Template,
    sub: Submission,
  ): Promise<Submission[]> {
    if (!template.startFormId || sub.formId === template.startFormId) return [];
    return tx
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, sub.organizationId),
          eq(opsFormSubmissions.formId, template.startFormId),
          isNull(opsFormSubmissions.deletedAt),
          sql`${opsFormSubmissions.linkedSubmissionIds} @> ${JSON.stringify([sub.id])}::jsonb`,
        ),
      )
      .orderBy(asc(opsFormSubmissions.createdAt));
  }

  // -------------------------------------------------------------------------
  // Tasks
  // -------------------------------------------------------------------------

  /**
   * One block, one live step: before the block gets a new step task (open,
   * planning wait or decision), every other live step task it still has is
   * closed, so the same block never shows in two lists. Side tasks and help
   * slips are left alone.
   */
  private async closeEarlierStepTasks(
    tx: Exec,
    ctx: RunCtx,
    instanceId: string,
    at: Date,
  ): Promise<void> {
    const left = await tx
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.processInstanceId, instanceId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN_OR_HELD]),
          isNull(tasks.deletedAt),
          sql`${tasks.processStepId} IS NOT NULL`,
          NOT_SIDE_TASK,
        ),
      );
    for (const task of left)
      await this.closeTask(tx, ctx, task, {
        status: 'skipped',
        at,
        reason: 'moved_on',
        doer: null,
        event: 'skipped',
        note: tr(ctx.settings.language, 'engine.taskMovedOn'),
        data: { reason: 'moved_on' },
      });
  }

  private async createOpenTask(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    step: Step,
    at: Date,
    plan?: PlanApply,
  ) {
    await this.closeEarlierStepTasks(tx, ctx, instance.id, at);
    // Planned for a later day: kept back (no deadline, nobody told) until that morning.
    const waiting =
      !!plan && plan.date > zonedDateKey(at, ctx.calendar.timeZone);
    // Planned work counts from when it starts, not from the block's arrival.
    const base = plan
      ? at
      : await this.slaBase(tx, template, instance, step, at);
    const dueAt = waiting
      ? null
      : computeDueAt(base, step.slaHours, ctx.calendar);
    const why = plan?.people.length
      ? null
      : await this.resolveAssigneesWhy(tx, ctx, step, instance);
    const { assignedToId, candidateUserIds } = why
      ? why.people
      : plannedPeople(plan!.people);
    const blockNumber = this.blockLabel(instance, template);
    const planned: PlannedMeta | null = plan
      ? {
          date: plan.date,
          by: plan.by,
          at: at.toISOString(),
          order: plan.order,
          batch: plan.batch,
          shift: plan.shift,
          note: plan.note,
          fromStepKey: plan.fromStepKey,
          waiting,
        }
      : null;
    const [task] = await tx
      .insert(tasks)
      .values({
        organizationId: ctx.orgId,
        title: `${step.name} · ${blockNumber}`.slice(0, 255),
        status: waiting ? 'on_hold' : 'todo',
        priority: itemPriority(instance),
        assignedToId,
        candidateUserIds,
        taskType: FMS_TASK_TYPE,
        source: FMS_TASK_SOURCE,
        dueAt,
        plannedFor: plan?.date ?? null,
        processInstanceId: instance.id,
        processStepId: step.id,
        metadata: {
          category: 'operations',
          blockNumber,
          stepKey: step.key,
          templateId: template.id,
          proof: step.proof,
          ...(planned ? { planned } : {}),
          ...(why?.doerRule ? { doerRule: doerRuleMeta(why.doerRule) } : {}),
        },
      })
      .returning();
    await tx
      .update(processInstances)
      .set({ currentStepId: step.id, updatedAt: new Date() })
      .where(eq(processInstances.id, instance.id));
    await this.logEvent(tx, ctx, {
      event: 'created',
      taskId: task.id,
      instanceId: instance.id,
      data: {
        stepKey: step.key,
        dueAt: dueAt?.toISOString() ?? null,
        assignedToId,
        candidateUserIds,
        ...(plan ? { plannedFor: plan.date } : {}),
      },
    });
    ctx.touchedOrg = true;
    if (ctx.settings.alerts.newTask && !waiting) {
      const people = candidateUserIds?.length
        ? candidateUserIds
        : assignedToId
          ? [assignedToId]
          : [];
      const slaHours = step.slaHours;
      const when = (lang: TaskEngineLanguage) =>
        slaHours == null
          ? tr(lang, 'board.noDeadline')
          : tr(lang, 'engine.within', { span: lateLabelIn(lang, slaHours) });
      ctx.outbox.push({
        userIds: people,
        msg: {
          title: (lang) => tr(lang, 'notify.newTask'),
          text: (lang) => `${task.title} · ${when(lang)}`,
          channels: ['inapp'],
          kind: 'new_task',
          taskId: task.id,
          instanceId: instance.id,
        },
      });
    }
  }

  /** A step that was done or skipped without ever having an open task (kept for the block's history). */
  private async insertClosedTask(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    step: Step,
    opts: {
      status: 'done' | 'skipped';
      at: Date;
      doer: string | null;
      formSubmissionId?: string;
    },
  ) {
    const blockNumber = this.blockLabel(instance, template);
    const [task] = await tx
      .insert(tasks)
      .values({
        organizationId: ctx.orgId,
        title: `${step.name} · ${blockNumber}`.slice(0, 255),
        status: opts.status,
        priority: itemPriority(instance),
        assignedToId: opts.doer,
        taskType: FMS_TASK_TYPE,
        source: FMS_TASK_SOURCE,
        completedAt: opts.at,
        completedReason:
          opts.status === 'done' ? 'form_submitted' : 'auto_skipped',
        formSubmissionId: opts.formSubmissionId ?? null,
        processInstanceId: instance.id,
        processStepId: step.id,
        metadata: {
          category: 'operations',
          blockNumber,
          stepKey: step.key,
          templateId: template.id,
          proof: step.proof,
          ...(opts.status === 'skipped'
            ? {
                skipReason: tr(ctx.settings.language, 'engine.laterFormFilled'),
              }
            : {}),
        },
      })
      .returning({ id: tasks.id });
    await this.logEvent(tx, ctx, {
      event: opts.status === 'done' ? 'done' : 'auto_skipped',
      taskId: task.id,
      instanceId: instance.id,
      data: { stepKey: step.key, synthetic: true },
    });
    ctx.touchedOrg = true;
  }

  private async closeTask(
    tx: Exec,
    ctx: RunCtx,
    task: Task,
    opts: {
      status: 'done' | 'skipped';
      at: Date;
      reason: string;
      doer: string | null;
      formSubmissionId?: string;
      event: TaskEventType;
      note?: string;
      data: Record<string, unknown>;
      metadata?: Record<string, unknown>;
    },
  ) {
    // Done while a "Not required" still waited for the PC: nothing left to decide.
    const pendingNr = readNotRequired(task.metadata);
    const withdrawn =
      opts.status === 'done' && isNotRequiredOpen(pendingNr)
        ? { notRequired: { ...pendingNr!, status: 'withdrawn' } }
        : null;
    const metadata =
      opts.note || opts.metadata || withdrawn
        ? {
            ...(task.metadata ?? {}),
            ...(opts.note ? { skipReason: opts.note } : {}),
            ...(withdrawn ?? {}),
            ...(opts.metadata ?? {}),
          }
        : null;
    await tx
      .update(tasks)
      .set({
        status: opts.status,
        completedAt: opts.at,
        completedReason: opts.reason,
        // "Sabko dikhe": whoever filled the form owns the done task.
        ...(opts.status === 'done' && opts.doer
          ? { assignedToId: opts.doer }
          : {}),
        ...(opts.formSubmissionId
          ? { formSubmissionId: opts.formSubmissionId }
          : {}),
        ...(metadata ? { metadata } : {}),
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, task.id));
    await this.logEvent(tx, ctx, {
      event: opts.event,
      taskId: task.id,
      instanceId: task.processInstanceId,
      note: opts.note,
      data: {
        ...opts.data,
        previousStatus: task.status,
        previousAssignedToId: task.assignedToId,
      },
    });
    ctx.touchedOrg = true;
    if (task.status === 'blocked') {
      await this.closeHelpSlips(
        tx,
        ctx,
        task.id,
        tr(ctx.settings.language, 'engine.taskMovedOn'),
      );
    }
  }

  /** Open help slips raised on `parentTaskId` are closed with it. */
  private async closeHelpSlips(
    tx: Exec,
    ctx: RunCtx,
    parentTaskId: string,
    note: string,
  ) {
    const slips = await tx
      .update(tasks)
      .set({
        status: 'done',
        completedAt: new Date(),
        completedReason: 'parent_closed',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.taskType, HELP_SLIP_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata}->>'parentTaskId' = ${parentTaskId}`,
        ),
      )
      .returning({ id: tasks.id });
    for (const slip of slips) {
      await this.logEvent(tx, ctx, {
        event: 'done',
        taskId: slip.id,
        note,
        data: { parentTaskId },
      });
    }
  }

  private async openTask(tx: Exec, instanceId: string): Promise<Task | null> {
    const [row] = await tx
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.processInstanceId, instanceId),
          inArray(tasks.status, [...OPEN_OR_HELD]),
          isNull(tasks.deletedAt),
          NOT_SIDE_TASK,
        ),
      )
      .orderBy(desc(tasks.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** Where this step's deadline counts from (plan §4.4). */
  private async slaBase(
    tx: Exec,
    template: Template,
    instance: Instance,
    step: Step,
    at: Date,
  ): Promise<Date> {
    const base = await this.rawSlaBase(tx, template, instance, step, at);
    // Blocks taken over at go-live never count from before that day (no old red).
    const goLive = instance.metadata?.goLiveAt;
    const goLiveAt = typeof goLive === 'string' ? new Date(goLive) : null;
    return goLiveAt && goLiveAt > base ? goLiveAt : base;
  }

  private async rawSlaBase(
    tx: Exec,
    template: Template,
    instance: Instance,
    step: Step,
    at: Date,
  ): Promise<Date> {
    if (step.slaFrom === 'chain_start') return instance.startedAt;
    if (step.slaFrom === 'step_done' && step.slaAnchorStepKeys?.length) {
      const anchorIds = template.steps
        .filter((s) => step.slaAnchorStepKeys.includes(s.key))
        .map((s) => s.id);
      if (anchorIds.length) {
        // A piece's Tenex/Vacuum happened on the parent block.
        const chain = await this.instanceLineage(tx, instance);
        const [row] = await tx
          .select({ at: sql<Date | null>`max(${tasks.completedAt})` })
          .from(tasks)
          .where(
            and(
              inArray(tasks.processInstanceId, chain),
              inArray(tasks.processStepId, anchorIds),
              inArray(tasks.status, ['done', 'skipped']),
              isNull(tasks.deletedAt),
            ),
          );
        if (row?.at) return new Date(row.at);
      }
    }
    return at;
  }

  private async instanceLineage(
    tx: Exec,
    instance: Instance,
  ): Promise<string[]> {
    const ids = [instance.id];
    let parentId = instance.parentInstanceId;
    for (let i = 0; parentId && i < 6; i += 1) {
      ids.push(parentId);
      const [parent] = await tx
        .select({ parentInstanceId: processInstances.parentInstanceId })
        .from(processInstances)
        .where(eq(processInstances.id, parentId))
        .limit(1);
      parentId = parent?.parentInstanceId ?? null;
    }
    return ids;
  }

  /** People for a new task: step's list, leave swapped for backup, then the step's mode. */
  private async resolveAssignees(
    tx: Exec,
    ctx: RunCtx,
    step: Step,
    instance?: Instance | null,
  ): Promise<{
    assignedToId: string | null;
    candidateUserIds: string[] | null;
  }> {
    return (await this.resolveAssigneesWhy(tx, ctx, step, instance)).people;
  }

  /** resolveAssignees plus which doer rule (if any) chose the people. */
  private async resolveAssigneesWhy(
    tx: Exec,
    ctx: RunCtx,
    step: Step,
    instance?: Instance | null,
  ): Promise<{
    people: { assignedToId: string | null; candidateUserIds: string[] | null };
    doerRule: DoerMatch | null;
  }> {
    let doerRule: DoerMatch | null = null;
    const people = await this.pickAssignees(tx, ctx, step, async (list) => {
      if (!instance || !step.doerRules?.length) return list;
      const answers = await this.blockAnswers(tx, instance);
      doerRule = matchDoers(step.doerRules, answers, list);
      if (!doerRule) return list;
      if (doerRule.matched) return doerRule.userIds;
      const managers = ctx.settings.roles.pcUserIds?.length
        ? ctx.settings.roles.pcUserIds
        : await this.ownerIds(tx, ctx.orgId);
      return unmatchedPeople(step.unmatchedTo, list, managers);
    });
    return { people, doerRule };
  }

  /** Start-form answers of a block; a piece's own answers win over its parent's. */
  private async blockAnswers(
    tx: Exec,
    instance: Instance,
  ): Promise<Record<string, unknown>> {
    const lineage = await this.instanceLineage(tx, instance);
    const rows = await tx
      .select({
        id: processInstances.id,
        payload: opsFormSubmissions.payload,
      })
      .from(processInstances)
      .innerJoin(
        opsFormSubmissions,
        eq(opsFormSubmissions.id, processInstances.subjectSubmissionId),
      )
      .where(inArray(processInstances.id, lineage));
    const byId = new Map(rows.map((r) => [r.id, r.payload ?? {}]));
    const merged: Record<string, unknown> = {};
    for (const id of [...lineage].reverse())
      Object.assign(merged, byId.get(id) ?? {});
    return merged;
  }

  private async pickAssignees(
    tx: Exec,
    ctx: RunCtx,
    step: Step,
    narrow: (people: string[]) => Promise<string[]>,
  ): Promise<{
    assignedToId: string | null;
    candidateUserIds: string[] | null;
  }> {
    const today = zonedDateKey(new Date(), ctx.calendar.timeZone);
    const onLeave = (userId: string) =>
      ctx.settings.leaves.find(
        (l) => l.userId === userId && l.from <= today && today <= l.to,
      );
    const swapped = step.assigneeUserIds.map(
      (id) => onLeave(id)?.backupUserId || (onLeave(id) ? null : id),
    );
    let people = [
      ...new Set(swapped.filter((id): id is string => Boolean(id))),
    ];
    if (!people.length) people = [...step.assigneeUserIds]; // everyone away: keep the list visible
    if (!people.length) return { assignedToId: null, candidateUserIds: null };
    const ruled = await this.narrowOrKeep(narrow, people);
    if (ruled !== people) {
      people = ruled;
      // assign mode: the matched person gets it (least work among several).
      if (step.doerRulesMode !== 'assign' && people.length > 1)
        return { assignedToId: null, candidateUserIds: people };
      if (people.length === 1)
        return { assignedToId: people[0], candidateUserIds: people };
      return this.leastLoaded(tx, ctx, people);
    }

    if (step.assigneeMode === 'fixed')
      return { assignedToId: people[0], candidateUserIds: null };
    if (step.assigneeMode === 'load') return this.leastLoaded(tx, ctx, people);
    // anyone: all see it; a single person is simply the assignee.
    return people.length === 1
      ? { assignedToId: people[0], candidateUserIds: people }
      : { assignedToId: null, candidateUserIds: people };
  }

  private async narrowOrKeep(
    narrow: (people: string[]) => Promise<string[]>,
    people: string[],
  ): Promise<string[]> {
    const next = await narrow(people);
    return next === people || !next.length ? people : next;
  }

  private async leastLoaded(
    tx: Exec,
    ctx: RunCtx,
    people: string[],
  ): Promise<{ assignedToId: string | null; candidateUserIds: string[] | null }> {
    const counts = await tx
        .select({ userId: tasks.assignedToId, n: sql<number>`count(*)::int` })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, ctx.orgId),
            eq(tasks.taskType, FMS_TASK_TYPE),
            inArray(tasks.status, [...OPEN]),
            isNull(tasks.deletedAt),
            inArray(tasks.assignedToId, people),
          ),
        )
        .groupBy(tasks.assignedToId);
      const load = new Map(counts.map((c) => [c.userId, c.n]));
      const pick = [...people].sort(
        (a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0),
      )[0];
      return { assignedToId: pick, candidateUserIds: null };
  }

  private async instanceById(
    tx: Exec,
    id: string | null,
  ): Promise<Instance | null> {
    if (!id) return null;
    const [row] = await tx
      .select()
      .from(processInstances)
      .where(eq(processInstances.id, id))
      .limit(1);
    return row ?? null;
  }

  private isClaimed(task: typeof tasks.$inferSelect): boolean {
    const claim = (task.metadata as Record<string, any> | null)?.claim;
    return !!claim?.until && new Date(claim.until).getTime() > Date.now();
  }

  /** Keep the task's "why you see this" note in step with the rules. */
  private async setDoerRuleMeta(
    tx: Exec,
    task: typeof tasks.$inferSelect,
    match: DoerMatch | null,
  ) {
    const meta = { ...((task.metadata as Record<string, unknown>) ?? {}) };
    const had = 'doerRule' in meta;
    if (!match && !had) return;
    if (match) meta.doerRule = doerRuleMeta(match);
    else delete meta.doerRule;
    await tx.update(tasks).set({ metadata: meta }).where(eq(tasks.id, task.id));
  }

  /**
   * The owner changed a step's people or mode: tasks of that step still waiting
   * ('todo') take the new people too. A task the PC reassigned by hand keeps its
   * person; in fixed/least-work mode a holder who is still on the list keeps it.
   */
  async resyncStepPeople(
    orgId: string,
    stepId: string,
    actorId: string | null,
    opts: { includeHandSet?: boolean } = {},
  ) {
    const ctx = await this.runContext(orgId, null, actorId);
    await this.db.transaction(async (tx) => {
      const [step] = await tx
        .select()
        .from(processSteps)
        .where(eq(processSteps.id, stepId))
        .limit(1);
      if (!step) return;
      const waiting = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, orgId),
            eq(tasks.processStepId, stepId),
            eq(tasks.taskType, FMS_TASK_TYPE),
            eq(tasks.status, 'todo'),
            isNull(tasks.deletedAt),
            // A decision task belongs to the deciders, not the step's people.
            sql`${tasks.metadata}->'decision' IS NULL`,
            opts.includeHandSet
              ? undefined
              : sql`NOT EXISTS (SELECT 1 FROM ${taskEvents} e
              WHERE e.task_id = ${tasks.id} AND e.event = 'reassigned'
                AND COALESCE(e.data->>'byStepEdit', '') <> 'true')`,
          ),
        );
      for (const task of waiting) {
        if (
          !step.doerRules?.length &&
          step.assigneeMode !== 'anyone' &&
          task.assignedToId &&
          step.assigneeUserIds.includes(task.assignedToId)
        )
          continue;
        // Someone already said "I'm doing it": rule changes don't take it away.
        if (step.doerRules?.length && this.isClaimed(task)) continue;
        const instance = await this.instanceById(tx, task.processInstanceId);
        const why = await this.resolveAssigneesWhy(tx, ctx, step, instance);
        const next = why.people;
        await this.setDoerRuleMeta(tx, task, why.doerRule);
        const before = new Set([
          ...(task.candidateUserIds ?? []),
          ...(task.assignedToId ? [task.assignedToId] : []),
        ]);
        const after = [
          ...new Set([
            ...(next.candidateUserIds ?? []),
            ...(next.assignedToId ? [next.assignedToId] : []),
          ]),
        ];
        if (
          next.assignedToId === task.assignedToId &&
          after.length === before.size &&
          after.every((id) => before.has(id))
        )
          continue;
        await tx
          .update(tasks)
          .set({ ...next, updatedAt: new Date() })
          .where(eq(tasks.id, task.id));
        await this.logEvent(tx, ctx, {
          event: 'reassigned',
          taskId: task.id,
          instanceId: task.processInstanceId,
          data: {
            byStepEdit: true,
            fromAssignedToId: task.assignedToId,
            fromCandidateUserIds: task.candidateUserIds,
            ...next,
          },
        });
        ctx.touchedOrg = true;
        const added = after.filter((id) => !before.has(id));
        if (added.length)
          ctx.outbox.push({
            userIds: added,
            msg: {
              title: (lang) => tr(lang, 'engine.assignedToYou'),
              text: task.title,
              channels: ['inapp'],
              kind: 'reassigned',
              taskId: task.id,
            },
          });
      }
    });
    await this.afterCommit(ctx);
  }

  /**
   * Open tasks of a chain sitting on `from` — a live step (by id) or a step
   * already deleted (by key; its id no longer matches any step). Counted
   * before a step is deleted and listed as a setup warning.
   */
  async openTasksOnStep(
    exec: Exec,
    orgId: string,
    templateId: string,
    from: { stepId: string } | { deletedKey: string },
  ) {
    const liveIds = (
      await exec
        .select({ id: processSteps.id })
        .from(processSteps)
        .where(eq(processSteps.templateId, templateId))
    ).map((s) => s.id);
    return exec
      .select({ task: tasks })
      .from(tasks)
      .innerJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(processInstances.templateId, templateId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN_OR_HELD]),
          isNull(tasks.deletedAt),
          'stepId' in from
            ? eq(tasks.processStepId, from.stepId)
            : and(
                sql`${tasks.metadata}->>'stepKey' = ${from.deletedKey}`,
                liveIds.length
                  ? sql`(${tasks.processStepId} IS NULL OR ${tasks.processStepId} NOT IN (${sql.join(
                      liveIds.map((id) => sql`${id}::uuid`),
                      sql`, `,
                    )}))`
                  : undefined,
              ),
        ),
      )
      .then((rows) => rows.map((r) => r.task));
  }

  /** Open tasks whose step was deleted, per chain and old step key. */
  async orphanTaskCounts(orgId: string) {
    const rows = await this.db.execute<{
      template_id: string;
      step_key: string;
      n: number;
    }>(sql`
      SELECT i.template_id, t.metadata->>'stepKey' AS step_key, count(*)::int AS n
      FROM ${tasks} t
      JOIN ${processInstances} i ON i.id = t.process_instance_id
      WHERE t.organization_id = ${orgId}
        AND t.task_type = ${FMS_TASK_TYPE}
        AND t.deleted_at IS NULL
        AND t.status IN ('todo', 'in_progress', 'blocked', 'on_hold')
        AND NOT EXISTS (SELECT 1 FROM ${processSteps} s WHERE s.id = t.process_step_id)
      GROUP BY 1, 2`);
    return rows as unknown as {
      template_id: string;
      step_key: string;
      n: number;
    }[];
  }

  /**
   * Move open tasks to another step of the same chain (a step being deleted,
   * or one already deleted). Each task keeps its deadline; title, step and
   * people follow the new step. Returns how many moved.
   */
  async moveStepTasks(
    orgId: string,
    templateId: string,
    from: { stepId: string } | { deletedKey: string },
    toStepId: string,
    actorId: string | null,
    onlyTaskIds?: string[],
  ): Promise<string[]> {
    const ctx = await this.runContext(orgId, null, actorId);
    const moved = await this.db.transaction(async (tx) => {
      const [to] = await tx
        .select()
        .from(processSteps)
        .where(
          and(
            eq(processSteps.id, toStepId),
            eq(processSteps.templateId, templateId),
          ),
        )
        .limit(1);
      if (!to) throw new TeError('template.moveTargetMissing');
      if ('stepId' in from && from.stepId === to.id)
        throw new TeError('template.moveTargetMissing');
      await this.useChain(ctx, templateId);
      const open = (
        await this.openTasksOnStep(tx, orgId, templateId, from)
      ).filter((t) => !onlyTaskIds || onlyTaskIds.includes(t.id));
      for (const task of open) {
        const meta = (task.metadata as Record<string, unknown>) ?? {};
        const blockNumber =
          typeof meta.blockNumber === 'string' ? meta.blockNumber : '';
        const keepHolder =
          task.assignedToId != null &&
          to.assigneeMode !== 'anyone' &&
          to.assigneeUserIds.includes(task.assignedToId);
        const people = keepHolder
          ? {
              assignedToId: task.assignedToId,
              candidateUserIds: task.candidateUserIds,
            }
          : await this.resolveAssignees(
              tx,
              ctx,
              to,
              await this.instanceById(tx, task.processInstanceId),
            );
        await tx
          .update(tasks)
          .set({
            ...people,
            processStepId: to.id,
            title: `${to.name} · ${blockNumber}`.slice(0, 255),
            // A decision waiting on the old step does not travel: the block starts the new step.
            metadata: {
              ...meta,
              stepKey: to.key,
              proof: to.proof,
              decision: undefined,
            },
            updatedAt: new Date(),
          })
          .where(eq(tasks.id, task.id));
        if (task.processInstanceId)
          await tx
            .update(processInstances)
            .set({ currentStepId: to.id, updatedAt: new Date() })
            .where(
              and(
                eq(processInstances.id, task.processInstanceId),
                task.processStepId
                  ? eq(processInstances.currentStepId, task.processStepId)
                  : undefined,
              ),
            );
        await this.logEvent(tx, ctx, {
          event: 'step_moved',
          taskId: task.id,
          instanceId: task.processInstanceId,
          data: {
            fromStepKey: meta.stepKey ?? null,
            toStepKey: to.key,
            fromAssignedToId: task.assignedToId,
            fromCandidateUserIds: task.candidateUserIds,
            ...people,
          },
        });
        ctx.touchedOrg = true;
      }
      return open.map((t) => t.id);
    });
    await this.afterCommit(ctx);
    return moved;
  }

  /** A renamed step renames its open tasks ("Cutting · 7/2270" → "Cutting Stage · 7/2270"). */
  async retitleStepTasks(orgId: string, stepId: string, name: string) {
    await this.db.execute(sql`
      UPDATE ${tasks}
      SET title = left(${name} || ' · ' || coalesce(metadata->>'blockNumber', ''), 255),
          updated_at = now()
      WHERE organization_id = ${orgId}
        AND process_step_id = ${stepId}
        AND task_type = ${FMS_TASK_TYPE}
        AND deleted_at IS NULL
        AND status IN ('todo', 'in_progress', 'blocked', 'on_hold')`);
  }

  /**
   * The owner chose "apply the new deadline to open tasks too": each waiting
   * task of the step gets its deadline again from its own start. Held tasks
   * keep theirs (their clock is the hold's). Returns the changed task ids.
   */
  async recomputeStepDeadlines(
    orgId: string,
    stepId: string,
    actorId: string | null,
  ): Promise<string[]> {
    const ctx = await this.runContext(orgId, null, actorId);
    const changed = await this.db.transaction(async (tx) => {
      const [step] = await tx
        .select()
        .from(processSteps)
        .where(
          and(
            eq(processSteps.id, stepId),
            eq(processSteps.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!step) return [];
      const template = await this.templateWithSteps(tx, step.templateId);
      if (!template) return [];
      await this.useChain(ctx, template.id);
      const open = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, orgId),
            eq(tasks.processStepId, stepId),
            eq(tasks.taskType, FMS_TASK_TYPE),
            inArray(tasks.status, [...OPEN]),
            isNull(tasks.deletedAt),
            NOT_SIDE_TASK,
            sql`${tasks.metadata}->'decision' IS NULL`,
          ),
        );
      const now = new Date();
      const ids: string[] = [];
      for (const task of open) {
        if (!task.processInstanceId) continue;
        const [instance] = await tx
          .select()
          .from(processInstances)
          .where(eq(processInstances.id, task.processInstanceId))
          .limit(1);
        if (!instance) continue;
        const base = await this.slaBase(
          tx,
          template,
          instance,
          step,
          task.createdAt,
        );
        const dueAt = computeDueAt(base, step.slaHours, ctx.calendar);
        if ((dueAt?.getTime() ?? null) === (task.dueAt?.getTime() ?? null))
          continue;
        await tx
          .update(tasks)
          .set({
            dueAt,
            // No longer late: the ladder starts again from the new deadline.
            ...(!dueAt || dueAt > now ? { escalationLevel: 0 } : {}),
            updatedAt: now,
          })
          .where(eq(tasks.id, task.id));
        await this.logEvent(tx, ctx, {
          event: 'due_changed',
          taskId: task.id,
          instanceId: task.processInstanceId,
          data: {
            byStepEdit: true,
            from: task.dueAt?.toISOString() ?? null,
            to: dueAt?.toISOString() ?? null,
          },
        });
        ids.push(task.id);
      }
      if (ids.length) ctx.touchedOrg = true;
      return ids;
    });
    await this.afterCommit(ctx);
    return changed;
  }

  /** Forms kept for old tasks drop off once no task opened before their removal is left. */
  async cleanupRetiredForms(orgId: string) {
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(
        and(
          eq(processSteps.organizationId, orgId),
          sql`jsonb_array_length(${processSteps.retiredForms}) > 0`,
        ),
      );
    for (const step of steps) {
      const keep: ProcessRetiredForm[] = [];
      for (const r of step.retiredForms) {
        const [row] = await this.db
          .select({ n: sql<number>`count(*)::int` })
          .from(tasks)
          .where(
            and(
              eq(tasks.processStepId, step.id),
              inArray(tasks.status, [...OPEN_OR_HELD]),
              isNull(tasks.deletedAt),
              lt(tasks.createdAt, new Date(r.at)),
            ),
          );
        if ((row?.n ?? 0) > 0) keep.push(r);
      }
      if (keep.length !== step.retiredForms.length)
        await this.db
          .update(processSteps)
          .set({ retiredForms: keep })
          .where(eq(processSteps.id, step.id));
    }
  }

  // -------------------------------------------------------------------------
  // Decision at a step (chain-safety plan §3.5 S5)
  // -------------------------------------------------------------------------

  /** Open the "choose the next step" task for the step's deciders. */
  private async createDecisionTask(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    step: Step,
    at: Date,
    opts: { suggested: string | null; formSubmissionId: string | null },
  ) {
    await this.closeEarlierStepTasks(tx, ctx, instance.id, at);
    const decision = readDecision(step)!;
    const deciders = decision.deciderUserIds.length
      ? decision.deciderUserIds
      : step.assigneeUserIds;
    const { assignedToId, candidateUserIds } = await this.resolveAssignees(
      tx,
      ctx,
      { ...step, assigneeUserIds: deciders, assigneeMode: 'anyone' },
    );
    const options = decisionOptions(template.steps, step);
    const suggested =
      opts.suggested && options.includes(opts.suggested)
        ? opts.suggested
        : null;
    const dueAt = computeDueAt(at, decision.slaHours, ctx.calendar);
    const autoAt =
      decision.autoAfterHours != null && suggested
        ? new Date(at.getTime() + decision.autoAfterHours * HOUR_MS)
        : null;
    const blockNumber = this.blockLabel(instance, template);
    const meta: DecisionTaskMeta = {
      suggested,
      formSubmissionId: opts.formSubmissionId,
      autoAt: autoAt?.toISOString() ?? null,
    };
    const [task] = await tx
      .insert(tasks)
      .values({
        organizationId: ctx.orgId,
        title: `${step.name} · ${blockNumber}`.slice(0, 255),
        status: 'todo',
        priority: itemPriority(instance),
        assignedToId,
        candidateUserIds,
        taskType: FMS_TASK_TYPE,
        source: FMS_TASK_SOURCE,
        dueAt,
        processInstanceId: instance.id,
        processStepId: step.id,
        metadata: {
          category: 'operations',
          blockNumber,
          stepKey: step.key,
          templateId: template.id,
          proof: 'none',
          decision: meta,
        },
      })
      .returning();
    await tx
      .update(processInstances)
      .set({ currentStepId: step.id, updatedAt: new Date() })
      .where(eq(processInstances.id, instance.id));
    await this.logEvent(tx, ctx, {
      event: 'created',
      taskId: task.id,
      instanceId: instance.id,
      data: {
        stepKey: step.key,
        decision: true,
        suggested,
        dueAt: dueAt?.toISOString() ?? null,
        assignedToId,
        candidateUserIds,
      },
    });
    ctx.touchedOrg = true;
    const people = candidateUserIds?.length
      ? candidateUserIds
      : assignedToId
        ? [assignedToId]
        : [];
    ctx.outbox.push({
      userIds: people,
      msg: {
        title: (lang) => tr(lang, 'decision.newTitle'),
        text: (lang) => tr(lang, 'decision.newText', { task: task.title }),
        channels: ['inapp'],
        kind: 'new_task',
        taskId: task.id,
        instanceId: instance.id,
      },
    });
  }

  /** The decider picks where the block goes next. */
  async decideNextStep(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { toStepKey?: string; note?: string },
  ) {
    const to = String(body?.toStepKey ?? '').trim();
    if (!to) throw new TeError('decision.pickStep');
    const note =
      String(body?.note ?? '')
        .trim()
        .slice(0, 500) || undefined;
    const ctx = await this.runContext(orgId, null, userId);
    await this.db.transaction(async (tx) => {
      const { task, instance, template, step } = await this.lockActionTask(
        tx,
        ctx,
        taskId,
        userId,
        role,
      );
      const meta = readDecisionMeta(task.metadata);
      if (!meta) throw new TeError('decision.notDecision');
      if (!decisionOptions(template.steps, step).includes(to))
        throw new TeError('decision.notAllowed');
      await this.applyDecision(tx, ctx, template, instance, step, task, {
        to,
        by: userId,
        note,
        auto: false,
        suggested: meta.suggested,
      });
    });
    await this.afterCommit(ctx);
    return { ok: true, toStepKey: to };
  }

  private async applyDecision(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    step: Step,
    task: Task,
    d: {
      to: string;
      by: string | null;
      note?: string;
      auto: boolean;
      suggested: string | null;
    },
  ) {
    const at = new Date();
    await this.closeTask(tx, ctx, task, {
      status: 'done',
      at,
      reason: d.auto ? 'auto_decided' : 'decided',
      doer: d.by,
      event: d.auto ? 'auto_decided' : 'decided',
      note: d.note,
      data: {
        wasOpen: true,
        stepKey: step.key,
        toStepKey: d.to,
        suggested: d.suggested,
      },
      metadata: { decided: { to: d.to, by: d.by, at: at.toISOString() } },
    });
    await this.goTo(tx, ctx, template, instance, step, d.to, at);
  }

  /**
   * Decisions whose "auto after" time has passed take the suggested step.
   * Off unless the owner set hours on the step; without it the late ladder escalates.
   */
  async autoDecide(orgId: string, now: Date) {
    const due = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          sql`(${tasks.metadata}->'decision'->>'autoAt') IS NOT NULL`,
          sql`(${tasks.metadata}->'decision'->>'autoAt')::timestamptz <= ${now.toISOString()}::timestamptz`,
        ),
      );
    for (const { id } of due) {
      const ctx = await this.runContext(orgId, null, null);
      try {
        await this.db.transaction(async (tx) => {
          const task = await this.lockFmsTask(tx, ctx, id);
          const meta = readDecisionMeta(task.metadata);
          if (
            !meta?.autoAt ||
            !(OPEN as readonly string[]).includes(task.status)
          )
            return;
          const [instance] = await tx
            .select()
            .from(processInstances)
            .where(eq(processInstances.id, task.processInstanceId!))
            .limit(1);
          const template = instance
            ? await this.templateWithSteps(tx, instance.templateId)
            : null;
          const step = template?.steps.find((s) => s.id === task.processStepId);
          const suggested = meta.suggested;
          if (
            !instance ||
            instance.status !== 'running' ||
            !template ||
            !step ||
            !suggested ||
            !decisionOptions(template.steps, step).includes(suggested)
          ) {
            // Nothing safe to pick any more: stop trying; the late ladder handles it.
            await tx
              .update(tasks)
              .set({
                metadata: {
                  ...(task.metadata as Record<string, unknown>),
                  decision: { ...meta, autoAt: null },
                },
              })
              .where(eq(tasks.id, task.id));
            return;
          }
          await this.useChain(ctx, template.id);
          await this.applyDecision(tx, ctx, template, instance, step, task, {
            to: suggested,
            by: null,
            auto: true,
            suggested,
            note: tr(ctx.settings.language, 'decision.autoNote'),
          });
          const owners = await this.ownerIds(tx, orgId);
          ctx.outbox.push({
            userIds: [
              ...new Set([
                ...owners,
                ...(task.candidateUserIds ?? []),
                ...(task.assignedToId ? [task.assignedToId] : []),
              ]),
            ],
            msg: {
              title: (lang) => tr(lang, 'decision.autoTitle'),
              text: (lang) =>
                tr(lang, 'decision.autoText', {
                  task: task.title,
                  step:
                    template.steps.find((s) => s.key === suggested)?.name ??
                    suggested,
                }),
              channels: ['inapp'],
              kind: 'new_task',
              taskId: task.id,
            },
          });
        });
        await this.afterCommit(ctx);
      } catch (err: any) {
        this.logger.warn(`Auto decision ${id} failed: ${err?.message || err}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Planning: the next step starts only when a planner puts it on a day
  // -------------------------------------------------------------------------

  /** After a planning step's form the block waits: held, no deadline, nobody told. */
  private async createPlanWait(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    instance: Instance,
    step: Step,
    at: Date,
    opts: { suggested: string | null; formSubmissionId: string | null },
  ) {
    await this.closeEarlierStepTasks(tx, ctx, instance.id, at);
    const options = planningOptions(template.steps, step);
    const suggested =
      opts.suggested && options.includes(opts.suggested)
        ? opts.suggested
        : null;
    const plan: PlanWaitMeta = {
      suggested,
      formSubmissionId: opts.formSubmissionId,
      since: at.toISOString(),
      remindedOn: null,
      beforeForm: readPlanning(step)?.mode === 'instead_of_form',
    };
    const planners = plannersOf(step);
    const blockNumber = this.blockLabel(instance, template);
    const [task] = await tx
      .insert(tasks)
      .values({
        organizationId: ctx.orgId,
        title: `${step.name} · ${blockNumber}`.slice(0, 255),
        status: 'on_hold',
        priority: itemPriority(instance),
        assignedToId: null,
        candidateUserIds: planners.length ? planners : null,
        taskType: FMS_TASK_TYPE,
        source: FMS_TASK_SOURCE,
        dueAt: null,
        processInstanceId: instance.id,
        processStepId: step.id,
        metadata: {
          category: 'operations',
          blockNumber,
          stepKey: step.key,
          templateId: template.id,
          proof: 'none',
          plan,
        },
      })
      .returning({ id: tasks.id });
    await tx
      .update(processInstances)
      .set({ currentStepId: step.id, updatedAt: new Date() })
      .where(eq(processInstances.id, instance.id));
    await this.logEvent(tx, ctx, {
      event: 'plan_waiting',
      taskId: task.id,
      instanceId: instance.id,
      data: { stepKey: step.key, suggested },
    });
    ctx.touchedOrg = true;
  }

  /** The step's planners, and owner / admin / manager, may plan what waits after it. */
  canPlan(
    step: { planning?: unknown; assigneeUserIds: string[] },
    userId: string,
    role: string,
  ): boolean {
    return isTaskManager(role) || plannersOf(step).includes(userId);
  }

  /** Items already planned onto `stepId` for `date` (open, waiting or done). */
  private async plannedCount(
    exec: Exec,
    stepId: string,
    date: string,
    exceptTaskId?: string,
  ): Promise<number> {
    const [row] = await exec
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.processStepId, stepId),
          eq(tasks.plannedFor, date),
          eq(tasks.taskType, FMS_TASK_TYPE),
          isNull(tasks.deletedAt),
          ne(tasks.status, 'skipped'),
          exceptTaskId ? ne(tasks.id, exceptTaskId) : undefined,
        ),
      );
    return row?.n ?? 0;
  }

  /** Planned counts per day on `stepId` from `from` for the auto-plan window. */
  private async plannedCounts(
    stepId: string,
    from: string,
    to: string,
  ): Promise<Record<string, number>> {
    const rows = await this.db
      .select({ date: tasks.plannedFor, n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.processStepId, stepId),
          gte(tasks.plannedFor, from),
          lte(tasks.plannedFor, to),
          eq(tasks.taskType, FMS_TASK_TYPE),
          isNull(tasks.deletedAt),
          ne(tasks.status, 'skipped'),
        ),
      )
      .groupBy(tasks.plannedFor);
    return Object.fromEntries(rows.map((r) => [String(r.date), r.n]));
  }

  /** Auto-plan days for `n` items on `step` from `start` (working days, daily limit). */
  private async spreadFor(
    ctx: RunCtx,
    step: { id: string; dailyLimit: number | null },
    start: string,
    n: number,
  ): Promise<string[] | null> {
    const used =
      step.dailyLimit != null
        ? await this.plannedCounts(
            step.id,
            start,
            addDaysToKey(start, SPREAD_MAX_DAYS),
          )
        : {};
    const cal = ctx.calendar;
    const holidays = new Set(cal.holidays.map((h) => h.date));
    const open = (d: string) =>
      !holidays.has(d) &&
      (!cal.workingDays.length ||
        cal.workingDays.includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
    return spreadDates(start, n, step.dailyLimit, used, open, addDaysToKey);
  }

  /** Only members of this org can be given planned work. */
  private async memberIds(orgId: string, ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const rows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          inArray(organizationMemberships.userId, ids),
        ),
      );
    const found = new Set(rows.map((r) => r.userId));
    if (ids.some((id) => !found.has(id)))
      throw new TeError('template.peopleMissing', {
        list: ids.filter((id) => !found.has(id)).join(', '),
      });
    return ids;
  }

  /**
   * Plan waiting items: their next step, the day, and optionally who. Over the
   * step's daily limit it asks first (needsConfirm) unless `force` is sent.
   */
  async planItems(
    orgId: string,
    userId: string,
    role: string,
    body: PlanItemsBody,
  ): Promise<PlanItemsResult> {
    const taskIds = cleanIdList(body?.taskIds, 500);
    if (!taskIds.length) throw new TeError('planning.pickItems');
    const to = String(body?.toStepKey ?? '').trim();
    if (!to) throw new TeError('decision.pickStep');
    const date = planDate(body?.date);
    if (!date) throw new TeError('planning.pickDate');
    const ctx = await this.runContext(orgId, null, userId);
    if (date < zonedDateKey(new Date(), ctx.calendar.timeZone))
      throw new TeError('planning.pastDate');

    const rows = await this.db
      .select({
        id: tasks.id,
        status: tasks.status,
        metadata: tasks.metadata,
        processStepId: tasks.processStepId,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.id, taskIds),
          isNull(tasks.deletedAt),
        ),
      );
    const first = rows[0];
    if (!first?.processStepId)
      throw new TeError('task.notFound', {}, 'notFound');
    // One waiting list at a time: same chain, same step.
    if (rows.some((r) => r.processStepId !== first.processStepId))
      throw new TeError('planning.oneList');
    const templateId = textOf(first.metadata?.templateId);
    const template = templateId
      ? await this.templateWithSteps(this.db, templateId)
      : null;
    const step = template?.steps.find((s) => s.id === first.processStepId);
    if (!template || !step) throw new TeError('task.stepGone');
    const planning = readPlanning(step);
    if (!planning) throw new TeError('planning.off');
    if (!this.canPlan(step, userId, role))
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    if (!planningOptions(template.steps, step).includes(to))
      throw new TeError('decision.notAllowed');
    const people = planning.pickPerson
      ? await this.memberIds(orgId, cleanIdList(body?.assigneeUserIds, 20))
      : [];
    const text = (v: unknown, n: number) =>
      textOf(v)
        .trim()
        .slice(0, n) || null;
    const dest = template.steps.find((s) => s.key === to) ?? null;
    let order = 0;
    // Auto-plan: each item gets the first day from `date` with room under the limit.
    let dates: string[] = taskIds.map(() => date);
    if (dest && body?.spread) {
      const spread = await this.spreadFor(ctx, dest, date, taskIds.length);
      if (!spread) throw new TeError('planning.noRoom');
      dates = spread;
    }
    if (body?.dryRun)
      return {
        ok: true,
        planned: 0,
        skipped: [],
        preview: countPerDay(dates),
      };
    if (dest && !body?.spread) {
      const already = await this.plannedCount(this.db, dest.id, date);
      if (
        dest.dailyLimit != null &&
        already + taskIds.length > dest.dailyLimit &&
        !body?.force
      ) {
        return {
          ok: false,
          needsConfirm: true,
          limit: dest.dailyLimit,
          already,
          adding: taskIds.length,
          stepName: dest.name,
          date,
        };
      }
      order = already;
    }
    const shift = text(body?.shift, 40);
    const base = {
      date,
      people,
      batch: text(body?.batch, 80),
      shift: shift && planning.shifts.includes(shift) ? shift : null,
      note: text(body?.note, 300),
      by: userId,
      fromStepKey: step.key,
    };
    await this.useChain(ctx, template.id);
    let planned = 0;
    const skipped: string[] = [];
    // Place in each day's list: after what is already planned that day.
    const orderOn = new Map<string, number>();
    if (dest && body?.spread)
      for (const d of new Set(dates))
        orderOn.set(d, await this.plannedCount(this.db, dest.id, d));
    else orderOn.set(date, order);
    // In the planner's order: first picked = first in the day's list.
    for (const [i, id] of taskIds.entries()) {
      const day = dates[i];
      const done = await this.db.transaction(async (tx) => {
        const task = await this.lockFmsTask(tx, ctx, id);
        if (task.status !== 'on_hold' || !readPlanWait(task.metadata))
          return false;
        const [instance] = await tx
          .select()
          .from(processInstances)
          .where(eq(processInstances.id, task.processInstanceId!))
          .limit(1);
        if (!instance || instance.status !== 'running') return false;
        const at = new Date();
        await this.closeTask(tx, ctx, task, {
          status: 'done',
          at,
          reason: 'planned',
          doer: userId,
          event: 'planned',
          note: base.note ?? undefined,
          data: {
            wasOpen: true,
            stepKey: step.key,
            toStepKey: to,
            date: day,
          },
          metadata: {
            planDone: { to, date: day, by: userId, at: at.toISOString() },
          },
        });
        const order = (orderOn.get(day) ?? 0) + 1;
        orderOn.set(day, order);
        await this.goTo(tx, ctx, template, instance, step, to, at, {
          ...base,
          date: day,
          order,
        });
        return true;
      });
      if (done) planned += 1;
      else skipped.push(id);
    }
    await this.afterCommit(ctx);
    return { ok: true, planned, skipped };
  }

  /**
   * Mark items urgent (or not): kept on the item, so every later step's task is
   * urgent too; its open tasks change now. Planners of the task's step or a manager.
   */
  async setUrgent(
    orgId: string,
    userId: string,
    role: string,
    body: { taskIds?: unknown; urgent?: unknown },
  ): Promise<{ count: number }> {
    const taskIds = cleanIdList(body?.taskIds, 200);
    if (!taskIds.length) throw new TeError('planning.pickItems');
    const urgent = body?.urgent === true;
    const rows = await this.db
      .select({ instanceId: tasks.processInstanceId, step: processSteps })
      .from(tasks)
      .innerJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.id, taskIds),
          isNull(tasks.deletedAt),
        ),
      );
    if (
      !isTaskManager(role) &&
      rows.some(
        (r) => !readPlanning(r.step) || !this.canPlan(r.step, userId, role),
      )
    )
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    const instanceIds = [
      ...new Set(rows.map((r) => r.instanceId).filter((x): x is string => !!x)),
    ];
    if (!instanceIds.length) return { count: 0 };
    await this.db.transaction(async (tx) => {
      await tx
        .update(processInstances)
        .set({
          metadata: sql`coalesce(${processInstances.metadata}, '{}'::jsonb) || ${JSON.stringify({ urgent })}::jsonb`,
        })
        .where(
          and(
            eq(processInstances.organizationId, orgId),
            inArray(processInstances.id, instanceIds),
          ),
        );
      await tx
        .update(tasks)
        .set({ priority: urgent ? 'urgent' : 'medium', updatedAt: new Date() })
        .where(
          and(
            eq(tasks.organizationId, orgId),
            inArray(tasks.processInstanceId, instanceIds),
            inArray(tasks.status, [
              'todo',
              'in_progress',
              'blocked',
              'on_hold',
            ]),
            isNull(tasks.deletedAt),
          ),
        );
    });
    return { count: instanceIds.length };
  }

  /** A planned task that has not started: its planning step and chain. */
  private async lockPlannedTask(
    tx: Exec,
    ctx: RunCtx,
    taskId: string,
    userId: string,
    role: string,
  ) {
    const task = await this.lockFmsTask(tx, ctx, taskId);
    const planned = readPlanned(task.metadata);
    const notStarted =
      (task.status === 'on_hold' && planned?.waiting && !task.metadata?.hold) ||
      task.status === 'todo';
    if (!planned || !notStarted) throw new TeError('planning.notPlanned');
    const [instance] = await tx
      .select()
      .from(processInstances)
      .where(eq(processInstances.id, task.processInstanceId!))
      .limit(1);
    if (!instance || instance.status !== 'running')
      throw new TeError('task.chainNotRunning');
    const template = await this.templateWithSteps(tx, instance.templateId);
    const step = template?.steps.find((s) => s.id === task.processStepId);
    const fromStep = template?.steps.find((s) => s.key === planned.fromStepKey);
    if (!template || !step) throw new TeError('task.stepGone');
    const allowed = fromStep
      ? this.canPlan(fromStep, userId, role)
      : isTaskManager(role);
    if (!allowed) throw new TeError('planning.notPlanner', {}, 'forbidden');
    return { task, planned, instance, template, step, fromStep };
  }

  /** Change a planned task's day, people or place in the day's list. */
  async replanTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: ReplanBody,
  ): Promise<{ ok: true } | Extract<PlanItemsResult, { ok: false }>> {
    const ctx = await this.runContext(orgId, null, userId);
    const people =
      body?.assigneeUserIds !== undefined
        ? await this.memberIds(orgId, cleanIdList(body.assigneeUserIds, 20))
        : null;
    const newDate = body?.date !== undefined ? planDate(body.date) : null;
    if (body?.date !== undefined && !newDate)
      throw new TeError('planning.pickDate');
    const now = new Date();
    const today = zonedDateKey(now, ctx.calendar.timeZone);
    if (newDate && newDate < today) throw new TeError('planning.pastDate');
    let confirm: Extract<PlanItemsResult, { ok: false }> | null = null;
    await this.db.transaction(async (tx) => {
      const { task, planned, step } = await this.lockPlannedTask(
        tx,
        ctx,
        taskId,
        userId,
        role,
      );
      const date = newDate ?? planned.date;
      const moving = !!newDate && newDate !== planned.date;
      const already = moving
        ? await this.plannedCount(tx, step.id, newDate, task.id)
        : 0;
      if (moving && step.dailyLimit != null) {
        if (already + 1 > step.dailyLimit && !body?.force) {
          confirm = {
            ok: false,
            needsConfirm: true,
            limit: step.dailyLimit,
            already,
            adding: 1,
            stepName: step.name,
            date: newDate,
          };
          return;
        }
      }
      const waiting = date > today;
      const opening = !waiting && task.status === 'on_hold';
      // A new day puts it last in that day's list unless an order is sent.
      const order =
        body?.order != null && Number.isFinite(Number(body.order))
          ? Math.max(1, Math.round(Number(body.order)))
          : moving
            ? already + 1
            : planned.order;
      const who = people?.length ? plannedPeople(people) : null;
      const nextPlanned: PlannedMeta = { ...planned, date, order, waiting };
      await tx
        .update(tasks)
        .set({
          status: waiting ? 'on_hold' : opening ? 'todo' : task.status,
          dueAt: waiting
            ? null
            : opening
              ? computeDueAt(now, step.slaHours, ctx.calendar)
              : task.dueAt,
          plannedFor: date,
          ...(who ?? {}),
          metadata: {
            ...(task.metadata as Record<string, unknown>),
            planned: nextPlanned,
          },
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id));
      await this.logEvent(tx, ctx, {
        event: 'replanned',
        taskId: task.id,
        instanceId: task.processInstanceId,
        data: {
          from: { date: planned.date, order: planned.order },
          to: { date, order },
          ...(who ? { people } : {}),
        },
      });
      ctx.touchedOrg = true;
      if (opening && ctx.settings.alerts.newTask) {
        this.queueNewTaskAlert(ctx, task, who ?? task);
      }
    });
    if (confirm) return confirm;
    await this.afterCommit(ctx);
    return { ok: true };
  }

  /**
   * Plan work that is already open, at any step of any chain: not-started tasks
   * get a day (or auto-plan fills days by each step's daily limit) and optionally
   * people. Waiting days stay off everyone's list until they come. Planners of
   * the step, or owner / admin / manager.
   */
  async planOpenTasks(
    orgId: string,
    userId: string,
    role: string,
    body: PlanOpenBody,
  ): Promise<{
    ok: true;
    planned: number;
    skipped: string[];
    preview?: { stepName: string; date: string; count: number }[];
  }> {
    const taskIds = cleanIdList(body?.taskIds, 500);
    if (!taskIds.length) throw new TeError('planning.pickItems');
    const date = planDate(body?.date);
    if (!date) throw new TeError('planning.pickDate');
    const ctx = await this.runContext(orgId, null, userId);
    const now = new Date();
    const today = zonedDateKey(now, ctx.calendar.timeZone);
    if (date < today) throw new TeError('planning.pastDate');
    const people = await this.memberIds(
      orgId,
      cleanIdList(body?.assigneeUserIds, 20),
    );
    const note =
      String(body?.note ?? '')
        .trim()
        .slice(0, 300) || null;
    const rows = await this.db
      .select({ id: tasks.id, step: processSteps })
      .from(tasks)
      .innerJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.id, taskIds),
          eq(tasks.taskType, FMS_TASK_TYPE),
          isNull(tasks.deletedAt),
        ),
      );
    const stepOf = new Map(rows.map((r) => [r.id, r.step]));
    if (rows.some((r) => !this.canPlan(r.step, userId, role)))
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    // Per step, in the order picked: each step's own daily limit.
    const dayOf = new Map<string, string>();
    const preview: { stepName: string; date: string; count: number }[] = [];
    const steps = [...new Map(rows.map((r) => [r.step.id, r.step])).values()];
    for (const step of steps) {
      const ids = taskIds.filter((id) => stepOf.get(id)?.id === step.id);
      const dates = body?.spread
        ? await this.spreadFor(ctx, step, date, ids.length)
        : ids.map(() => date);
      if (!dates) throw new TeError('planning.noRoom');
      ids.forEach((id, i) => dayOf.set(id, dates[i]));
      for (const p of countPerDay(dates))
        preview.push({ stepName: step.name, ...p });
    }
    if (body?.dryRun) return { ok: true, planned: 0, skipped: [], preview };
    const orderOn = new Map<string, number>();
    let planned = 0;
    const skipped: string[] = [];
    for (const id of taskIds) {
      const step = stepOf.get(id);
      const day = dayOf.get(id);
      if (!step || !day) {
        skipped.push(id);
        continue;
      }
      const slot = `${step.id}|${day}`;
      if (!orderOn.has(slot))
        orderOn.set(slot, await this.plannedCount(this.db, step.id, day));
      const done = await this.db.transaction(async (tx) => {
        const task = await this.lockFmsTask(tx, ctx, id);
        const m = task.metadata ?? {};
        if (
          task.status !== 'todo' ||
          m.planned ||
          m.plan ||
          m.claim ||
          m.decision ||
          m.hold
        )
          return false;
        const order = orderOn.get(slot)! + 1;
        orderOn.set(slot, order);
        const waiting = day > today;
        const plannedMeta: PlannedMeta = {
          date: day,
          by: userId,
          at: now.toISOString(),
          order,
          batch: null,
          shift: null,
          note,
          // Planned where it stands: unplan puts it back on the open list.
          fromStepKey: step.key,
          waiting,
        };
        await tx
          .update(tasks)
          .set({
            status: waiting ? 'on_hold' : 'todo',
            dueAt: waiting ? null : task.dueAt,
            plannedFor: day,
            ...(people.length ? plannedPeople(people) : {}),
            metadata: {
              ...(task.metadata as Record<string, unknown>),
              planned: plannedMeta,
            },
            updatedAt: now,
          })
          .where(eq(tasks.id, task.id));
        await this.logEvent(tx, ctx, {
          event: 'planned',
          taskId: task.id,
          instanceId: task.processInstanceId,
          data: {
            stepKey: step.key,
            date: day,
            ...(people.length ? { people } : {}),
          },
        });
        ctx.touchedOrg = true;
        return true;
      });
      if (done) planned += 1;
      else skipped.push(id);
    }
    await this.afterCommit(ctx);
    return { ok: true, planned, skipped };
  }

  /** Take a planned (not started) task off its day: back to the waiting list. */
  async unplanTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { note?: string } = {},
  ) {
    const ctx = await this.runContext(orgId, null, userId);
    await this.db.transaction(async (tx) => {
      const { task, planned, instance, template, step, fromStep } =
        await this.lockPlannedTask(tx, ctx, taskId, userId, role);
      // Planned where it stood (open work): back to open, today's list.
      if (planned.fromStepKey === step.key) {
        const now = new Date();
        const { planned: _drop, ...rest } = (task.metadata ?? {});
        await tx
          .update(tasks)
          .set({
            status: 'todo',
            plannedFor: null,
            dueAt: task.dueAt ?? computeDueAt(now, step.slaHours, ctx.calendar),
            metadata: rest,
            updatedAt: now,
          })
          .where(eq(tasks.id, task.id));
        await this.logEvent(tx, ctx, {
          event: 'unplanned',
          taskId: task.id,
          instanceId: instance.id,
          data: { stepKey: step.key, date: planned.date, inPlace: true },
        });
        ctx.touchedOrg = true;
        return;
      }
      if (!fromStep || !readPlanning(fromStep))
        throw new TeError('planning.off');
      const now = new Date();
      await tx
        .update(tasks)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(tasks.id, task.id));
      await this.logEvent(tx, ctx, {
        event: 'unplanned',
        taskId: task.id,
        instanceId: instance.id,
        note:
          String(body?.note ?? '')
            .trim()
            .slice(0, 500) || undefined,
        data: { stepKey: step.key, date: planned.date },
      });
      await this.createPlanWait(tx, ctx, template, instance, fromStep, now, {
        suggested: step.key,
        formSubmissionId: null,
      });
    });
    await this.afterCommit(ctx);
    return { ok: true };
  }

  /**
   * Switching planning on for a step that already sent work on: the next-step
   * tasks it opened that nobody started (todo, not taken, not planned) go back
   * to its waiting list, keeping when they were opened as the wait start.
   * Only tasks whose last closed step is this one move (Cutting work that came
   * from Dressing stays). dryRun counts them. Owner / admin only.
   */
  async takeOpenIntoPlanning(
    orgId: string,
    userId: string,
    role: string,
    stepId: string,
    opts: { dryRun?: boolean } = {},
  ) {
    if (!isOwnerRole(role) && role !== 'admin')
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    const [stepRow] = await this.db
      .select()
      .from(processSteps)
      .where(
        and(
          eq(processSteps.id, stepId),
          eq(processSteps.organizationId, orgId),
        ),
      )
      .limit(1);
    const template = stepRow
      ? await this.templateWithSteps(this.db, stepRow.templateId)
      : null;
    const step = template?.steps.find((s) => s.id === stepId);
    if (!template || !step) throw new TeError('task.stepGone');
    if (!readPlanning(step)) throw new TeError('planning.off');
    const optionIds = planningOptions(template.steps, step)
      .map((k) => template.steps.find((s) => s.key === k)?.id)
      .filter((x): x is string => !!x);
    // Planned instead of its form: its own not-started tasks wait here too.
    const own =
      readPlanning(step)!.mode === 'instead_of_form'
        ? ((await this.db.execute(sql`
      SELECT t.id, t.process_step_id AS step_id
      FROM ${tasks} t
      JOIN ${processInstances} i ON i.id = t.process_instance_id
      WHERE t.organization_id = ${orgId}
        AND t.task_type = ${FMS_TASK_TYPE}
        AND t.status = 'todo'
        AND t.deleted_at IS NULL
        AND i.status = 'running'
        AND t.process_step_id = ${stepId}::uuid
        AND t.metadata->'plan' IS NULL
        AND t.metadata->'planned' IS NULL
        AND t.metadata->'claim' IS NULL
        AND t.metadata->'decision' IS NULL
        AND coalesce(t.metadata->>'sideTask', '') <> 'true'
      LIMIT 5000`)) as unknown as { id: string; step_id: string }[])
        : [];
    if (!optionIds.length && !own.length)
      return { count: 0, byStep: {}, moved: 0 };
    const after = !optionIds.length
      ? []
      : ((await this.db.execute(sql`
      SELECT t.id, t.process_step_id AS step_id
      FROM ${tasks} t
      JOIN ${processInstances} i ON i.id = t.process_instance_id
      WHERE t.organization_id = ${orgId}
        AND t.task_type = ${FMS_TASK_TYPE}
        AND t.status = 'todo'
        AND t.deleted_at IS NULL
        AND i.status = 'running'
        AND i.template_id = ${template.id}
        AND t.process_step_id IN (${sql.join(
          optionIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})
        AND t.metadata->'planned' IS NULL
        AND t.metadata->'claim' IS NULL
        AND t.metadata->'decision' IS NULL
        AND coalesce(t.metadata->>'sideTask', '') <> 'true'
        AND (
          SELECT c.process_step_id FROM ${tasks} c
          WHERE c.process_instance_id = t.process_instance_id
            AND c.deleted_at IS NULL
            AND c.status IN ('done', 'skipped')
          ORDER BY c.completed_at DESC NULLS LAST
          LIMIT 1
        ) = ${stepId}::uuid
      LIMIT 5000`)) as unknown as { id: string; step_id: string }[]);
    const rows = [...own, ...after];
    const byStep: Record<string, number> = {};
    for (const r of rows) {
      const name =
        template.steps.find((s) => s.id === r.step_id)?.name ?? r.step_id;
      byStep[name] = (byStep[name] ?? 0) + 1;
    }
    if (opts.dryRun) return { count: rows.length, byStep, moved: 0 };
    const ctx = await this.runContext(orgId, null, userId);
    await this.useChain(ctx, template.id);
    let moved = 0;
    for (const { id } of rows) {
      await this.db.transaction(async (tx) => {
        const task = await this.lockFmsTask(tx, ctx, id);
        if (
          task.status !== 'todo' ||
          task.metadata?.planned ||
          task.metadata?.claim
        )
          return;
        const [instance] = await tx
          .select()
          .from(processInstances)
          .where(eq(processInstances.id, task.processInstanceId!))
          .limit(1);
        if (!instance || instance.status !== 'running') return;
        const now = new Date();
        await tx
          .update(tasks)
          .set({ deletedAt: now, updatedAt: now })
          .where(eq(tasks.id, task.id));
        await this.logEvent(tx, ctx, {
          event: 'unplanned',
          taskId: task.id,
          instanceId: instance.id,
          data: {
            stepKey: task.metadata?.stepKey ?? null,
            bulk: 'take_open_into_planning',
          },
        });
        // Its own task: the rules' default; a next-step task: that step.
        const fromStepKey =
          task.processStepId === step.id
            ? evaluateNextRules(step.nextRules, { formId: null, payload: null })
            : template.steps.find((s) => s.id === task.processStepId)?.key;
        await this.createPlanWait(
          tx,
          ctx,
          template,
          instance,
          step,
          task.createdAt,
          {
            suggested: fromStepKey ?? null,
            formSubmissionId: null,
          },
        );
        moved += 1;
      });
    }
    await this.afterCommit(ctx);
    return { count: rows.length, byStep, moved };
  }

  /** Scheduler: planned work whose day has come opens, gets its deadline and tells its people. */
  async openPlannedTasks(orgId: string, now: Date) {
    const first = await this.runContext(orgId, null, null);
    const today = zonedDateKey(now, first.calendar.timeZone);
    const due = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.status, 'on_hold'),
          isNull(tasks.deletedAt),
          lte(tasks.plannedFor, today),
          sql`(${tasks.metadata}->'planned'->>'waiting') = 'true'`,
          sql`${tasks.metadata}->'hold' IS NULL`,
        ),
      )
      .orderBy(asc(tasks.plannedFor))
      .limit(500);
    for (const { id } of due) {
      const ctx = await this.runContext(orgId, null, null);
      try {
        await this.db.transaction(async (tx) => {
          const task = await this.lockFmsTask(tx, ctx, id);
          const planned = readPlanned(task.metadata);
          if (task.status !== 'on_hold' || !planned?.waiting) return;
          const [step] = task.processStepId
            ? await tx
                .select()
                .from(processSteps)
                .where(eq(processSteps.id, task.processStepId))
                .limit(1)
            : [];
          await tx
            .update(tasks)
            .set({
              status: 'todo',
              dueAt: computeDueAt(now, step?.slaHours ?? null, ctx.calendar),
              metadata: {
                ...(task.metadata as Record<string, unknown>),
                planned: { ...planned, waiting: false },
              },
              updatedAt: now,
            })
            .where(eq(tasks.id, task.id));
          await this.logEvent(tx, ctx, {
            event: 'plan_opened',
            taskId: task.id,
            instanceId: task.processInstanceId,
            data: { date: planned.date },
          });
          ctx.touchedOrg = true;
          if (ctx.settings.alerts.newTask)
            this.queueNewTaskAlert(ctx, task, task);
        });
        await this.afterCommit(ctx);
      } catch (err: any) {
        this.logger.warn(
          `Planned task ${id} not opened: ${err?.message || err}`,
        );
      }
    }
  }

  private queueNewTaskAlert(
    ctx: RunCtx,
    task: Task,
    who: { assignedToId: string | null; candidateUserIds: string[] | null },
  ) {
    const people = who.candidateUserIds?.length
      ? who.candidateUserIds
      : who.assignedToId
        ? [who.assignedToId]
        : [];
    if (!people.length) return;
    ctx.outbox.push({
      userIds: people,
      msg: {
        title: (lang) => tr(lang, 'notify.newTask'),
        text: (lang) => tr(lang, 'planning.todayText', { task: task.title }),
        channels: ['inapp'],
        kind: 'new_task',
        taskId: task.id,
        instanceId: task.processInstanceId ?? undefined,
      },
    });
  }

  // -------------------------------------------------------------------------
  // "I'm doing it": one worker takes a shared task for a while
  // -------------------------------------------------------------------------

  async claimTask(orgId: string, userId: string, role: string, taskId: string) {
    const ctx = await this.runContext(orgId, null, userId);
    const now = new Date();
    let until = '';
    await this.db.transaction(async (tx) => {
      const { task, step } = await this.lockActionTask(
        tx,
        ctx,
        taskId,
        userId,
        role,
      );
      if (step.claimHours == null) throw new TeError('claim.off');
      const current = activeClaim(task.metadata, now);
      if (current && current.by !== userId) {
        const [u] = await tx
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, current.by))
          .limit(1);
        throw new TeError('claim.taken', { name: u?.name ?? '' });
      }
      until = new Date(now.getTime() + step.claimHours * HOUR_MS).toISOString();
      await tx
        .update(tasks)
        .set({
          assignedToId: userId,
          metadata: {
            ...(task.metadata as Record<string, unknown>),
            claim: { by: userId, at: now.toISOString(), until },
          },
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id));
      await this.logEvent(tx, ctx, {
        event: 'claimed',
        taskId: task.id,
        instanceId: task.processInstanceId,
        data: { until },
      });
      ctx.touchedOrg = true;
    });
    await this.afterCommit(ctx);
    return { ok: true, until };
  }

  /** Give a taken task back to everyone (the taker, or owner / admin / manager). */
  async unclaimTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
  ) {
    const ctx = await this.runContext(orgId, null, userId);
    await this.db.transaction(async (tx) => {
      const { task } = await this.lockActionTask(tx, ctx, taskId, userId, role);
      const claim = readClaim(task.metadata);
      if (!claim) return;
      if (claim.by !== userId && !isTaskManager(role))
        throw new TeError('task.notYours', {}, 'forbidden');
      await this.dropClaim(tx, ctx, task, 'given_back');
    });
    await this.afterCommit(ctx);
    return { ok: true };
  }

  private async dropClaim(tx: Exec, ctx: RunCtx, task: Task, why: string) {
    const { claim: _drop, ...rest } = task.metadata ?? {};
    const shared = (task.candidateUserIds?.length ?? 0) > 1;
    await tx
      .update(tasks)
      .set({
        // Shared again: nobody holds it until someone takes it or fills it.
        ...(shared ? { assignedToId: null } : {}),
        metadata: rest,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, task.id));
    await this.logEvent(tx, ctx, {
      event: 'unclaimed',
      taskId: task.id,
      instanceId: task.processInstanceId,
      data: { why },
    });
    ctx.touchedOrg = true;
  }

  /** Scheduler: a taken task whose time ran out is open to everyone again. */
  async releaseExpiredClaims(orgId: string, now: Date) {
    const rows = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          sql`(${tasks.metadata}->'claim'->>'until')::timestamptz <= ${now.toISOString()}::timestamptz`,
        ),
      )
      .limit(500);
    for (const { id } of rows) {
      const ctx = await this.runContext(orgId, null, null);
      try {
        await this.db.transaction(async (tx) => {
          const task = await this.lockFmsTask(tx, ctx, id);
          const claim = readClaim(task.metadata);
          if (!claim || new Date(claim.until) > now) return;
          await this.dropClaim(tx, ctx, task, 'expired');
        });
        await this.afterCommit(ctx);
      } catch (err: any) {
        this.logger.warn(`Claim on ${id} not released: ${err?.message || err}`);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Send a block to any step by hand (chain-safety plan §3.5 S6)
  // -------------------------------------------------------------------------

  async moveBlock(
    orgId: string,
    userId: string,
    role: string,
    body: {
      taskId?: string;
      instanceId?: string;
      toStepKey?: string;
      reason?: string;
      note?: string;
    },
    /** A split request: anyone who works the chain may send the block to its split step. */
    opts?: { anyone?: boolean },
  ) {
    const ctx = await this.runContext(orgId, null, userId);
    const reason = String(body?.reason ?? '')
      .trim()
      .slice(0, 120);
    if (!reason) throw new TeError('move.pickReason');
    const to = String(body?.toStepKey ?? '').trim();
    if (!to) throw new TeError('decision.pickStep');
    const note =
      String(body?.note ?? '')
        .trim()
        .slice(0, 500) || null;

    let instanceId = String(body?.instanceId ?? '').trim();
    if (!instanceId && body?.taskId) {
      const [t] = await this.db
        .select({ id: tasks.processInstanceId })
        .from(tasks)
        .where(and(eq(tasks.id, body.taskId), eq(tasks.organizationId, orgId)))
        .limit(1);
      instanceId = t?.id ?? '';
    }
    if (!instanceId) throw new TeError('task.chainNotFound', {}, 'notFound');

    let fromKey: string | null = null;
    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + instanceId}))`,
      );
      const [instance] = await tx
        .select()
        .from(processInstances)
        .where(
          and(
            eq(processInstances.id, instanceId),
            eq(processInstances.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!instance) throw new TeError('task.chainNotFound', {}, 'notFound');
      // A stopped block (e.g. old stock added with its chain stopped) can be sent
      // to a step again: the chain reopens there.
      const reopen = instance.status === 'stopped' && to !== PROCESS_STOP && to !== PROCESS_END;
      if (instance.status !== 'running' && !reopen)
        throw new TeError('task.chainNotRunning');
      const template = await this.templateWithSteps(tx, instance.templateId);
      if (!template) throw new TeError('task.chainNotFound', {}, 'notFound');
      await this.useChain(ctx, template.id);
      if (reopen) {
        await tx
          .update(processInstances)
          .set({ status: 'running', endedAt: null })
          .where(eq(processInstances.id, instance.id));
        instance.status = 'running';
        instance.endedAt = null;
      }
      // Who may send a block is the chain's setting (G4 ladder; default org).
      const person = { userId, role, pcUserIds: ctx.settings.roles.pcUserIds };
      if (!opts?.anyone && !holdAllowed(ctx.settings.moveBlock.by, person))
        throw new TeError('move.notAllowed', {}, 'forbidden');
      const target = template.steps.find((s) => s.key === to);
      if (
        to !== PROCESS_END &&
        to !== PROCESS_STOP &&
        (!target || !target.active)
      )
        throw new TeError('move.badStep');

      const open = await this.openTask(tx, instance.id);
      const fromStep =
        template.steps.find(
          (s) => s.id === (open?.processStepId ?? instance.currentStepId),
        ) ?? null;
      fromKey = fromStep?.key ?? null;
      const at = new Date();
      if (open)
        await this.closeTask(tx, ctx, open, {
          status: 'skipped',
          at,
          reason: 'moved_by',
          doer: null,
          event: 'block_moved',
          note: note ? `${reason} — ${note}` : reason,
          data: {
            wasOpen: true,
            stepKey: fromKey,
            toStepKey: to,
            reason,
            note,
            by: userId,
          },
        });
      else
        await this.logEvent(tx, ctx, {
          event: 'block_moved',
          instanceId: instance.id,
          note: note ? `${reason} — ${note}` : reason,
          data: { stepKey: fromKey, toStepKey: to, reason, note, by: userId },
        });
      await this.goTo(
        tx,
        ctx,
        template,
        instance,
        fromStep ?? target ?? template.steps[0],
        to,
        at,
      );
      // An ended block keeps no work: side tasks (e.g. a parallel step) close too.
      if (to === PROCESS_END || to === PROCESS_STOP)
        await this.closeLeftoverTasks(tx, ctx, instance.id, at, reason);
      ctx.touchedOrg = true;
    });
    await this.afterCommit(ctx);
    return { ok: true, fromStepKey: fromKey, toStepKey: to };
  }

  /**
   * Someone needs a piece ("11/2020-B") of a block not cut yet: send the block to
   * the chain's split step (the step whose form makes pieces), with the piece
   * asked for in the note so the splitter sees it.
   */
  async requestSplit(
    orgId: string,
    userId: string,
    role: string,
    body: { instanceId?: string; piece?: string; note?: string },
  ) {
    const instanceId = String(body?.instanceId ?? '').trim();
    if (!instanceId) throw new TeError('task.chainNotFound', {}, 'notFound');
    const [instance] = await this.db
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.id, instanceId),
          eq(processInstances.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!instance) throw new TeError('task.chainNotFound', {}, 'notFound');
    const template = await this.templateWithSteps(this.db, instance.templateId);
    if (!template) throw new TeError('task.chainNotFound', {}, 'notFound');
    const formIds = [...new Set(template.steps.flatMap((s) => s.formIds ?? []))];
    const forms = formIds.length
      ? await this.db
          .select({ id: opsForms.id, fields: opsForms.fields })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      : [];
    const step = findSplitStep(template.steps, forms, template.startFormId);
    if (!step) throw new TeError('move.badStep');
    const open = await this.openTask(this.db, instance.id);
    if (open?.processStepId === step.id)
      return { ok: true, already: true, toStepKey: step.key, stepName: step.name };
    const piece = String(body?.piece ?? '').trim().slice(0, 60);
    const extra = String(body?.note ?? '').trim().slice(0, 400);
    const note = [piece ? `Piece needed: ${piece}` : '', extra]
      .filter(Boolean)
      .join(' — ');
    const res = await this.moveBlock(
      orgId,
      userId,
      role,
      { instanceId, toStepKey: step.key, reason: 'Split requested', note },
      { anyone: true },
    );
    return { ...res, already: false, stepName: step.name };
  }

  /**
   * Pick-up steps this person may use, each with the items waiting on the steps it
   * picks from (Dressing → blocks lying at Gantry). Owner-set per step; no names in code.
   */
  async pickUpBoard(
    orgId: string,
    userId: string,
    role: string,
    opts: { q?: string; limit?: number } = {},
  ) {
    const templates = await this.activeTemplates(orgId);
    const q = String(opts.q ?? '').trim().toLowerCase();
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const out: {
      templateId: string;
      templateName: string;
      stepKey: string;
      stepName: string;
      fromSteps: { key: string; name: string }[];
      items: {
        instanceId: string;
        number: string;
        atStepKey: string;
        atStepName: string;
        waitingSince: Date | null;
      }[];
      total: number;
    }[] = [];
    for (const template of templates) {
      for (const step of template.steps) {
        if (!step.active) continue;
        const pickUp = readPickUp(step);
        if (!pickUp || !canPickUp(pickUp, step, { userId, role })) continue;
        const from = template.steps.filter(
          (s) => s.active && pickUp.fromStepKeys.includes(s.key),
        );
        if (!from.length) continue;
        const rows = await this.db
          .select({
            instanceId: processInstances.id,
            subjectKey: processInstances.subjectKey,
            metadata: processInstances.metadata,
            stepId: tasks.processStepId,
            since: tasks.createdAt,
            status: tasks.status,
            taskMeta: tasks.metadata,
          })
          .from(tasks)
          .innerJoin(processInstances, eq(processInstances.id, tasks.processInstanceId))
          .where(
            and(
              eq(tasks.organizationId, orgId),
              // Open work, and items waiting in a planning step's list (Gantry stock
              // waits "to be planned" with no task of its own: on_hold + plan).
              inArray(tasks.status, [...OPEN_OR_HELD]),
              NOT_SIDE_TASK,
              isNull(tasks.deletedAt),
              inArray(
                tasks.processStepId,
                from.map((s) => s.id),
              ),
              eq(processInstances.status, 'running'),
              eq(processInstances.templateId, template.id),
            ),
          )
          .orderBy(asc(tasks.createdAt));
        const seen = new Set<string>();
        const items = rows
          .filter(
            (r) =>
              r.status !== 'on_hold' ||
              Boolean(((r.taskMeta ?? {}) as Record<string, unknown>).plan),
          )
          .filter((r) => (seen.has(r.instanceId) ? false : (seen.add(r.instanceId), true)))
          .map((r) => {
            const at = from.find((s) => s.id === r.stepId);
            const meta = (r.metadata ?? {}) as Record<string, unknown>;
            const number =
              (typeof meta.blockNumber === 'string' && meta.blockNumber) ||
              r.subjectKey ||
              '';
            return {
              instanceId: r.instanceId,
              number,
              atStepKey: at?.key ?? '',
              atStepName: at?.name ?? '',
              waitingSince: r.since ?? null,
            };
          })
          .filter((i) => !q || i.number.toLowerCase().includes(q));
        out.push({
          templateId: template.id,
          templateName: template.name,
          stepKey: step.key,
          stepName: step.name,
          fromSteps: from.map((s) => ({ key: s.key, name: s.name })),
          items: items.slice(0, limit),
          total: items.length,
        });
      }
    }
    return { steps: out };
  }

  /**
   * Pick an item for a pick-up step: it leaves the step it was waiting on, comes to
   * this step and the task is the picker's. Returns the new task so its form opens.
   */
  async pickUpItem(
    orgId: string,
    userId: string,
    role: string,
    body: { instanceId?: string; stepKey?: string },
  ) {
    const instanceId = String(body?.instanceId ?? '').trim();
    const stepKey = String(body?.stepKey ?? '').trim();
    if (!instanceId) throw new TeError('task.chainNotFound', {}, 'notFound');
    if (!stepKey) throw new TeError('decision.pickStep');
    const [instance] = await this.db
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.id, instanceId),
          eq(processInstances.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!instance) throw new TeError('task.chainNotFound', {}, 'notFound');
    const template = await this.templateWithSteps(this.db, instance.templateId);
    if (!template) throw new TeError('task.chainNotFound', {}, 'notFound');
    const step = template.steps.find((s) => s.key === stepKey && s.active);
    const pickUp = step ? readPickUp(step) : null;
    if (!step || !pickUp) throw new TeError('pickUp.notPickUpStep');
    if (!canPickUp(pickUp, step, { userId, role }))
      throw new TeError('pickUp.notAllowed', {}, 'forbidden');
    const open = await this.openTask(this.db, instance.id);
    const at = open
      ? template.steps.find((s) => s.id === open.processStepId)
      : null;
    if (open && at?.key === step.key) {
      return { ok: true, already: true, taskId: open.id, stepName: step.name };
    }
    if (!at || !pickUp.fromStepKeys.includes(at.key))
      throw new TeError('pickUp.notWaiting', { step: at?.name ?? '—' });
    await this.moveBlock(
      orgId,
      userId,
      role,
      { instanceId, toStepKey: step.key, reason: 'Picked up' },
      { anyone: true },
    );
    const task = await this.openTask(this.db, instance.id);
    if (!task || task.processStepId !== step.id)
      return { ok: true, already: false, taskId: task?.id ?? null, stepName: step.name };
    const ctx = await this.runContext(orgId, null, userId);
    await this.db.transaction(async (tx) => {
      await tx
        .update(tasks)
        .set({ assignedToId: userId, candidateUserIds: [userId], updatedAt: new Date() })
        .where(eq(tasks.id, task.id));
      await this.logEvent(tx, ctx, {
        event: 'block_picked',
        taskId: task.id,
        instanceId: instance.id,
        data: { fromStepKey: at.key, toStepKey: step.key, by: userId },
      });
      ctx.touchedOrg = true;
    });
    await this.afterCommit(ctx);
    return { ok: true, already: false, taskId: task.id, stepName: step.name };
  }

  /** Open tasks (side tasks included) of a block that has ended, closed as skipped. */
  private async closeLeftoverTasks(
    tx: Exec,
    ctx: RunCtx,
    instanceId: string,
    at: Date,
    note: string,
  ): Promise<number> {
    const left = await tx
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.processInstanceId, instanceId),
          inArray(tasks.status, [...OPEN_OR_HELD]),
          isNull(tasks.deletedAt),
        ),
      );
    for (const task of left)
      await this.closeTask(tx, ctx, task, {
        status: 'skipped',
        at,
        reason: 'block_ended',
        doer: null,
        event: 'skipped',
        note,
        data: { reason: 'block_ended' },
      });
    return left.length;
  }

  /** Chain Health fix: close open tasks still sitting on blocks that ended. */
  async closeEndedBlockTasks(
    orgId: string,
    templateId: string,
    actorId: string | null,
  ): Promise<{ closed: number }> {
    const ctx = await this.runContext(orgId, null, actorId);
    await this.useChain(ctx, templateId);
    let closed = 0;
    await this.db.transaction(async (tx) => {
      const ended = await tx
        .selectDistinct({ id: processInstances.id })
        .from(tasks)
        .innerJoin(
          processInstances,
          eq(processInstances.id, tasks.processInstanceId),
        )
        .where(
          and(
            eq(tasks.organizationId, orgId),
            eq(processInstances.templateId, templateId),
            ne(processInstances.status, 'running'),
            inArray(tasks.status, [...OPEN_OR_HELD]),
            isNull(tasks.deletedAt),
          ),
        );
      const note = tr(ctx.settings.language, 'health.blockEnded');
      for (const i of ended)
        closed += await this.closeLeftoverTasks(
          tx,
          ctx,
          i.id,
          new Date(),
          note,
        );
      if (closed) ctx.touchedOrg = true;
    });
    await this.afterCommit(ctx);
    return { closed };
  }

  // -------------------------------------------------------------------------
  // Go-live (plan §6 slice 4): take over the blocks already in the factory
  // -------------------------------------------------------------------------

  /**
   * Dry-run (default) reports where every block stands and what would open next;
   * apply starts a chain per block with its next task due from today. Blocks the
   * engine already follows are left alone, so apply can be re-run safely.
   */
  async goLive(
    orgId: string,
    templateId: string,
    opts: {
      apply: boolean;
      staleDays: number | null;
      excludeBlockIds: string[];
      actorId: string | null;
    },
  ) {
    const template = await this.templateWithSteps(this.db, templateId);
    if (!template || template.organizationId !== orgId || template.deletedAt) {
      throw new NotFoundException('Process not found');
    }
    if (!template.startFormId) {
      throw new TeError('engine.noStartForm');
    }
    const now = new Date();
    const plan = await this.buildGoLivePlan(
      orgId,
      template,
      opts.staleDays,
      now,
    );
    const exclude = new Set(opts.excludeBlockIds);

    const ctx = await this.runContext(orgId, null, opts.actorId);
    await this.useChain(ctx, template.id);
    const stepByKey = new Map(template.steps.map((s) => [s.key, s]));
    const names = await this.userNames(
      template.steps.flatMap((s) => s.assigneeUserIds),
    );
    const opens = (r: PlanRow) =>
      (r.status === 'start' || r.status === 'continue') &&
      !exclude.has(r.blockSubmissionId);
    const rows = plan.rows.map((r) => {
      const next = r.nextStepKey ? stepByKey.get(r.nextStepKey) : undefined;
      return {
        ...r,
        quality: plan.quality.get(r.blockSubmissionId) ?? null,
        lastStepName: r.lastStepKey
          ? (stepByKey.get(r.lastStepKey)?.name ?? r.lastStepKey)
          : null,
        nextStepName: next?.name ?? r.nextStepKey,
        nextPeople: next
          ? next.assigneeUserIds.map((id) => names.get(id) ?? id)
          : [],
        nextDueAt:
          opens(r) && next
            ? computeDueAt(now, next.slaHours, ctx.calendar)
            : null,
        excluded: exclude.has(r.blockSubmissionId),
      };
    });
    const summary = {
      blocks: rows.length,
      byStatus: countBy(rows, (r) => r.status),
      opensByStep: countBy(rows.filter(opens), (r) => r.nextStepName ?? '?'),
      stepsWithoutPeople: template.steps
        .filter((s) => s.active && !s.assigneeUserIds.length)
        .map((s) => s.name),
      stepsWithoutForm: template.steps
        .filter((s) => s.active && !s.formIds.length)
        .map((s) => s.name),
    };
    if (!opts.apply) return { applied: false, created: 0, summary, rows };

    let created = 0;
    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-golive:' + templateId}))`,
      );
      const instanceByBlock = new Map<string, Instance>();
      // Parents (split blocks) first, so pieces can point at them.
      const ordered = [...plan.rows].sort(
        (a, b) =>
          Number(Boolean(a.parentBlockId)) - Number(Boolean(b.parentBlockId)),
      );
      for (const r of ordered) {
        if (exclude.has(r.blockSubmissionId)) continue;
        if (
          !['start', 'continue', 'done', 'stopped', 'split'].includes(r.status)
        )
          continue;
        const block = plan.blocks.get(r.blockSubmissionId)!;
        const parent = r.parentBlockId
          ? instanceByBlock.get(r.parentBlockId)
          : undefined;
        const ended =
          r.status === 'done' || r.status === 'stopped' || r.status === 'split';
        const startedAt = parent?.startedAt ?? block.createdAt;
        const [instance] = await tx
          .insert(processInstances)
          .values({
            organizationId: orgId,
            templateId,
            subjectKey: block.key,
            subjectSubmissionId: block.id,
            parentInstanceId: parent?.id ?? null,
            status: ended
              ? (r.status as 'done' | 'stopped' | 'split')
              : 'running',
            startedAt,
            endedAt: ended ? r.lastActivityAt : null,
            metadata: {
              blockNumber: block.blockNumber,
              goLiveAt: now.toISOString(),
              goLive: { lastStepKey: r.lastStepKey, lastSlipId: r.lastSlipId },
              ...(r.status === 'done'
                ? {
                    buyToSaleDays: Math.max(
                      0,
                      Math.round(
                        (r.lastActivityAt.getTime() - startedAt.getTime()) /
                          DAY_MS,
                      ),
                    ),
                  }
                : {}),
            },
          })
          .onConflictDoNothing()
          .returning();
        if (!instance) continue;
        instanceByBlock.set(block.id, instance);
        await this.logEvent(tx, ctx, {
          event: 'instance_started',
          instanceId: instance.id,
          data: {
            goLive: true,
            status: r.status,
            lastStepKey: r.lastStepKey,
            lastSlipId: r.lastSlipId,
          },
        });
        if (!ended && r.nextStepKey) {
          await this.enterStep(
            tx,
            ctx,
            template,
            instance,
            r.nextStepKey,
            now,
            new Set(),
          );
          created += 1;
        }
      }
    });
    // Hundreds of "Naya kaam" bells at once help nobody — tomorrow's morning list covers it.
    ctx.outbox = [];
    await this.afterCommit(ctx);
    return { applied: true, created, summary, rows };
  }

  private async buildGoLivePlan(
    orgId: string,
    template: Template,
    staleDays: number | null,
    now: Date,
  ) {
    const blockRows = await this.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        createdAt: opsFormSubmissions.createdAt,
        linkedSubmissionIds: opsFormSubmissions.linkedSubmissionIds,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, template.startFormId!),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    const formIds = [...new Set(template.steps.flatMap((s) => s.formIds))];
    const slipRows = formIds.length
      ? await this.db
          .select({
            id: opsFormSubmissions.id,
            formId: opsFormSubmissions.formId,
            payload: opsFormSubmissions.payload,
            formSnapshot: opsFormSubmissions.formSnapshot,
            createdAt: opsFormSubmissions.createdAt,
          })
          .from(opsFormSubmissions)
          .where(
            and(
              eq(opsFormSubmissions.organizationId, orgId),
              inArray(opsFormSubmissions.formId, formIds),
              isNull(opsFormSubmissions.deletedAt),
            ),
          )
      : [];
    const formFields = new Map<string, OpsFieldDefinition[]>();
    for (const id of formIds)
      formFields.set(id, await this.formFields(this.db, id));
    const existingRows = await this.db
      .select({ id: processInstances.subjectSubmissionId })
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.templateId, template.id),
        ),
      );

    const keyField = template.subjectKeyField;
    const blocks: PlanBlock[] = blockRows.map((b) => {
      const raw = keyField ? b.payload?.[keyField] : null;
      return {
        id: b.id,
        key: normalizeSubjectKey(raw),
        blockNumber:
          typeof raw === 'string' || typeof raw === 'number'
            ? String(raw).trim()
            : '',
        createdAt: b.createdAt,
        linkedSubmissionIds: b.linkedSubmissionIds ?? null,
      };
    });
    const slips: PlanSlip[] = slipRows.map((s) => ({
      id: s.id,
      formId: s.formId,
      createdAt: s.createdAt,
      payload: s.payload ?? {},
      refs: extractSubjectRefs(
        (s.formSnapshot?.length ? s.formSnapshot : formFields.get(s.formId)) ??
          [],
        s.payload ?? {},
        template.startFormId,
        keyField,
      ),
    }));
    const rows = planGoLive({
      steps: template.steps,
      blocks,
      slips,
      existing: new Set(
        existingRows.map((r) => r.id).filter((id): id is string => Boolean(id)),
      ),
      now,
      staleDays,
    });
    const quality = new Map<string, string>();
    for (const b of blockRows) {
      const p = b.payload ?? {};
      // The chain's first info question; chains without any keep the old field names.
      const q = template.infoFields?.length
        ? nthInfoAnswer(p, template.infoFields, template.subjectKeyField, 0)
        : (p.block_quality ?? p.quality);
      if (typeof q === 'string' && q.trim()) quality.set(b.id, q.trim());
    }
    return { rows, blocks: new Map(blocks.map((b) => [b.id, b])), quality };
  }

  private async userNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  // -------------------------------------------------------------------------
  // Worker actions — Zarurat nahi / Atka hai / help slip (plan §4.2)
  // -------------------------------------------------------------------------

  /**
   * "Not required": the doer skips a step with a reason. What happens next is the
   * org's rule (Rules setup) and the step's skip mode — skip at once, skip now and
   * let the PC confirm, or hold the chain until the PC approves. Phase 2 §3.3.
   */
  async skipTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { reason?: string; note?: string },
  ) {
    const reason = String(body?.reason ?? '')
      .trim()
      .slice(0, 120);
    const note = String(body?.note ?? '')
      .trim()
      .slice(0, 500);
    if (!reason) throw new TeError('nr.pickReason');
    const ctx = await this.runContext(orgId, null, userId);
    let status: NotRequiredRecord['status'] = 'approved';
    let waiting = false;
    await this.db.transaction(async (tx) => {
      const { task, instance, template, step } = await this.lockActionTask(
        tx,
        ctx,
        taskId,
        userId,
        role,
      );
      if (isSideTask(task)) throw new TeError('nr.pcSaidRequired');
      if (readDecisionMeta(task.metadata))
        throw new TeError('decision.useDecide');
      if (isNotRequiredOpen(readNotRequired(task.metadata)))
        throw new TeError('nr.alreadyPending');
      const action = notRequiredAction(step.skipMode, ctx.settings.notRequired);
      if (action === 'refuse') throw new TeError('nr.off');

      const at = new Date();
      const record: NotRequiredRecord = {
        status: action === 'skip_now' ? 'approved' : 'pending',
        reason,
        note: note || null,
        by: userId,
        at: at.toISOString(),
        movedOn: action !== 'pending_wait',
      };
      status = record.status;
      waiting = action === 'pending_wait';

      if (waiting) {
        // The step stays open and the chain waits for the PC.
        await tx
          .update(tasks)
          .set({
            metadata: { ...(task.metadata ?? {}), notRequired: record },
            updatedAt: at,
          })
          .where(eq(tasks.id, task.id));
      } else {
        await this.closeTask(tx, ctx, task, {
          status: 'skipped',
          at,
          reason: 'skipped',
          doer: null,
          event: 'skipped',
          note: note ? `${reason} — ${note}` : reason,
          data: {
            wasOpen: true,
            stepKey: step.key,
            reason,
            note: note || null,
            by: userId,
          },
          metadata: { notRequired: record },
        });
        const go = evaluateNextRules(step.nextRules, {
          formId: null,
          payload: null,
        });
        await this.goTo(tx, ctx, template, instance, step, go, at);
      }
      if (record.status === 'pending') {
        await this.logEvent(tx, ctx, {
          event: 'not_required',
          taskId: task.id,
          instanceId: task.processInstanceId,
          note: reason,
          data: { movedOn: record.movedOn, by: userId },
        });
        const deciders = await this.notRequiredPeople(tx, ctx);
        ctx.outbox.push({
          userIds: deciders,
          msg: {
            title: (lang) => tr(lang, 'nr.needsOkTitle'),
            text: (lang) =>
              `${task.title}: ${reason}${note ? ` — ${note}` : ''}${
                waiting ? ` (${tr(lang, 'nr.chainWaiting')})` : ''
              }`,
            channels: ['inapp'],
            kind: 'not_required',
            taskId: task.id,
          },
        });
      }
    });
    await this.afterCommit(ctx);
    // Set inside the transaction callback, which TypeScript's narrowing can't see.
    return {
      ok: true,
      status: status as NotRequiredRecord['status'],
      waiting: waiting as boolean,
    };
  }

  /**
   * PC answers a "Not required". Approve: a waiting chain moves on now. Reject:
   * a waiting step simply stays with the doer; a step the chain already passed
   * comes back as a side task for the same doer, and the running step goes on.
   */
  async decideNotRequired(
    orgId: string,
    userId: string | null,
    role: string,
    taskId: string,
    body: { approve?: boolean; note?: string },
    auto = false,
  ) {
    const approve = body?.approve === true;
    const note = String(body?.note ?? '')
      .trim()
      .slice(0, 500);
    const ctx = await this.runContext(orgId, null, userId);
    await this.db.transaction(async (tx) => {
      const [task] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.organizationId, orgId),
            eq(tasks.taskType, FMS_TASK_TYPE),
            isNull(tasks.deletedAt),
          ),
        )
        .limit(1);
      if (!task?.processInstanceId)
        throw new TeError('task.notFound', {}, 'notFound');
      if (!auto) {
        const deciders = notRequiredDeciders(ctx.settings);
        if (
          !isTaskManager(role) &&
          !(userId && deciders.includes(userId)) &&
          !(userId && taskInPeople(task, (await loadTeamPowers(tx, orgId, userId)).decideIds))
        )
          throw new TeError('nr.onlyPc', {}, 'forbidden');
      }
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + task.processInstanceId}))`,
      );
      const [fresh] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, taskId))
        .limit(1);
      const record = readNotRequired(fresh?.metadata);
      if (!fresh || !record || !isNotRequiredOpen(record))
        throw new TeError('nr.nonePending');

      const at = new Date();
      const decided: NotRequiredRecord = {
        ...record,
        status: approve ? 'approved' : 'rejected',
        decidedBy: userId,
        decidedAt: at.toISOString(),
        decisionNote:
          note || (auto ? tr(ctx.settings.language, 'nr.autoApproved') : null),
      };
      const isOpen = (OPEN as readonly string[]).includes(fresh.status);

      if (approve && !record.movedOn && isOpen) {
        // The chain was waiting: skip the step and move on now.
        const { instance, template, step } = await this.lockActionTask(
          tx,
          ctx,
          taskId,
          userId ?? fresh.assignedToId ?? '',
          'owner',
        );
        await this.closeTask(tx, ctx, fresh, {
          status: 'skipped',
          at,
          reason: 'skipped',
          doer: null,
          event: 'skipped',
          note: record.note
            ? `${record.reason} — ${record.note}`
            : record.reason,
          data: {
            wasOpen: true,
            stepKey: step.key,
            reason: record.reason,
            by: record.by,
          },
          metadata: { notRequired: decided },
        });
        const go = evaluateNextRules(step.nextRules, {
          formId: null,
          payload: null,
        });
        await this.goTo(tx, ctx, template, instance, step, go, at);
      } else if (!approve && record.movedOn && fresh.status === 'skipped') {
        // Back to the doer beside the chain; the step already running is not touched.
        await tx
          .update(tasks)
          .set({
            status: 'todo',
            completedAt: null,
            completedReason: null,
            assignedToId: record.by,
            candidateUserIds: null,
            metadata: {
              ...(fresh.metadata ?? {}),
              notRequired: decided,
              sideTask: true,
            },
            updatedAt: at,
          })
          .where(eq(tasks.id, fresh.id));
      } else {
        await tx
          .update(tasks)
          .set({
            metadata: { ...(fresh.metadata ?? {}), notRequired: decided },
            updatedAt: at,
          })
          .where(eq(tasks.id, fresh.id));
      }
      await this.logEvent(tx, ctx, {
        event: approve ? 'not_required_approved' : 'not_required_rejected',
        taskId: fresh.id,
        instanceId: fresh.processInstanceId,
        note: decided.decisionNote ?? undefined,
        data: { by: userId, auto, movedOn: record.movedOn },
      });
      ctx.touchedOrg = true;
      ctx.outbox.push({
        userIds: [record.by],
        msg: {
          title: (lang) =>
            tr(lang, approve ? 'nr.approvedTitle' : 'nr.rejectedTitle'),
          text: (lang) =>
            approve
              ? `${fresh.title}${note ? `: ${note}` : ''}`
              : `${tr(lang, 'nr.mustDo', { task: fresh.title })}${note ? `: ${note}` : ''}`,
          channels: approve ? ['inapp'] : ['inapp', 'whatsapp'],
          kind: approve ? 'not_required_approved' : 'not_required_rejected',
          taskId: fresh.id,
        },
      });
    });
    await this.afterCommit(ctx);
    return { ok: true, status: approve ? 'approved' : 'rejected' };
  }

  /**
   * Scheduler: a "Not required" with no PC answer in time is approved or sent up,
   * per Rules setup — once (an escalated one waits for a person).
   */
  async chaseNotRequired(
    orgId: string,
    settings: TaskEngineSettings,
    now: Date,
  ) {
    const cutoff = new Date(
      now.getTime() - settings.notRequired.noReplyAfterHours * HOUR_MS,
    );
    const due = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata}->'notRequired'->>'status' = 'pending'`,
          sql`(${tasks.metadata}->'notRequired'->>'at')::timestamptz < ${cutoff.toISOString()}::timestamptz`,
        ),
      );
    for (const task of due) {
      try {
        if (settings.notRequired.noReplyAction === 'auto_approve') {
          await this.decideNotRequired(
            orgId,
            null,
            'owner',
            task.id,
            { approve: true },
            true,
          );
          continue;
        }
        const ctx = await this.runContext(orgId, null, null);
        await this.db.transaction(async (tx) => {
          const [fresh] = await tx
            .select()
            .from(tasks)
            .where(eq(tasks.id, task.id))
            .for('update')
            .limit(1);
          const record = readNotRequired(fresh?.metadata);
          if (!fresh || record?.status !== 'pending') return;
          await tx
            .update(tasks)
            .set({
              metadata: {
                ...(fresh.metadata ?? {}),
                notRequired: {
                  ...record,
                  status: 'escalated',
                  escalatedAt: now.toISOString(),
                },
              },
              updatedAt: now,
            })
            .where(eq(tasks.id, fresh.id));
          await this.logEvent(tx, ctx, {
            event: 'not_required_escalated',
            taskId: fresh.id,
            instanceId: fresh.processInstanceId,
            data: { afterHours: settings.notRequired.noReplyAfterHours },
          });
          const to = settings.notRequired.escalateToUserIds.length
            ? settings.notRequired.escalateToUserIds
            : await this.ownerIds(tx, orgId);
          ctx.outbox.push({
            userIds: to,
            msg: {
              title: (lang) =>
                tr(lang, 'nr.unanswered', {
                  time: lateLabelIn(
                    lang,
                    settings.notRequired.noReplyAfterHours,
                  ),
                }),
              text: `${fresh.title}: ${record.reason}`,
              channels: ['inapp', 'whatsapp'],
              kind: 'not_required_escalated',
              taskId: fresh.id,
            },
          });
        });
        await this.afterCommit(ctx);
      } catch (err: any) {
        this.logger.warn(
          `Not required chase failed for ${task.id}: ${err?.message || err}`,
        );
      }
    }
  }

  /** Who hears about a new "Not required": the rule list, the PC, else the owners. */
  private async notRequiredPeople(tx: Exec, ctx: RunCtx): Promise<string[]> {
    const people = notRequiredDeciders(ctx.settings);
    return people.length ? people : this.ownerIds(tx, ctx.orgId);
  }

  /** A slip for a reopened side task closes it; returns the items it touched. */
  private async closeSideTasks(
    tx: Exec,
    ctx: RunCtx,
    template: Template,
    step: Step,
    sub: Submission,
    refs: { submissionIds: string[]; keys: string[] },
  ): Promise<Set<string>> {
    const touched = new Set<string>();
    const conds = [];
    if (refs.submissionIds.length)
      conds.push(
        inArray(processInstances.subjectSubmissionId, refs.submissionIds),
      );
    if (refs.keys.length)
      conds.push(inArray(processInstances.subjectKey, refs.keys));
    if (!conds.length) return touched;
    const rows = await tx
      .select({ task: tasks })
      .from(tasks)
      .innerJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.processStepId, step.id),
          eq(processInstances.templateId, template.id),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata}->>'sideTask' = 'true'`,
          or(...conds),
        ),
      );
    for (const { task } of rows) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + task.processInstanceId}))`,
      );
      await this.closeTask(tx, ctx, task, {
        status: 'done',
        at: sub.createdAt,
        reason: 'form_submitted',
        doer: sub.submittedBy ?? ctx.actorId,
        formSubmissionId: sub.id,
        event: 'done',
        data: { wasOpen: true, stepKey: step.key, sideTask: true },
      });
      touched.add(task.processInstanceId!);
    }
    return touched;
  }

  // -------------------------------------------------------------------------
  // Hold & Release (docs/task-engine-capacity-queue-plan.md Q7)
  // -------------------------------------------------------------------------

  /**
   * Park a chain step with one of the owner's reasons. It leaves every worker
   * list and open count; the clock stops only for a pausing reason on work not
   * yet late. A form submit for the block still closes it.
   */
  async holdTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { reasonId?: string; note?: string; until?: string | null },
  ) {
    const ctx = await this.runContext(orgId, null, userId);
    const note =
      String(body?.note ?? '')
        .trim()
        .slice(0, 500) || null;
    let until: string | null = null;
    if (body?.until) {
      const d = new Date(String(body.until));
      if (
        Number.isNaN(d.getTime()) ||
        d.getTime() < Date.now() - 24 * 60 * 60 * 1000
      )
        throw new TeError('hold.badUntil');
      until = d.toISOString();
    }

    await this.db.transaction(async (tx) => {
      const task = await this.lockFmsTask(tx, ctx, taskId);
      // The task's chain decides the reasons and who may use them (G4 ladder).
      const reason = ctx.settings.hold.reasons.find(
        (r) => r.active && r.id === String(body?.reasonId ?? ''),
      );
      if (!reason) throw new TeError('hold.pickReason');
      const person = { userId, role, pcUserIds: ctx.settings.roles.pcUserIds };
      if (!holdAllowed(reason.holdBy, person))
        throw new TeError('hold.notAllowed', {}, 'forbidden');
      if (reason.noteRequired && !note) throw new TeError('hold.noteRequired');
      if (!(OPEN as readonly string[]).includes(task.status))
        throw new TeError('task.notOpen');
      const now = new Date();
      const clock = holdClock(task.dueAt, reason.pausesClock, now);
      const hold: HoldRecord = {
        reasonId: reason.id,
        label: reason.label,
        group: reason.group,
        pausesClock: reason.pausesClock,
        by: userId,
        at: now.toISOString(),
        note,
        until,
        remindAfterDays: reason.remindAfterDays,
        prevStatus: task.status,
        dueAt: task.dueAt?.toISOString() ?? null,
        remainingMs: clock.remainingMs,
        remindedAt: null,
      };
      const meta = (task.metadata as Record<string, unknown>) ?? {};
      await tx
        .update(tasks)
        .set({
          status: 'on_hold',
          dueAt: clock.dueWhileHeld,
          metadata: { ...meta, hold },
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id));
      await this.logEvent(tx, ctx, {
        event: 'held',
        taskId: task.id,
        instanceId: task.processInstanceId,
        note: note ? `${reason.label} — ${note}` : reason.label,
        data: {
          reasonId: reason.id,
          pausesClock: reason.pausesClock,
          until,
          dueAt: hold.dueAt,
          previousStatus: task.status,
        },
      });
      ctx.touchedOrg = true;
      const doers = [
        ...new Set(
          [task.assignedToId, ...(task.candidateUserIds ?? [])].filter(
            (id): id is string => !!id && id !== userId,
          ),
        ),
      ];
      ctx.outbox.push({
        userIds: doers,
        msg: {
          title: (lang) => tr(lang, 'hold.heldTitle'),
          text: `${task.title}: ${reason.label}`,
          channels: ['inapp'],
          kind: 'hold',
          taskId: task.id,
        },
      });
    });
    await this.afterCommit(ctx);
    return { ok: true };
  }

  /** Back to work: the clock carries on with the time that was left (late stays late). */
  async releaseHeldTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { note?: string } = {},
  ) {
    const ctx = await this.runContext(orgId, null, userId);
    const note =
      String(body?.note ?? '')
        .trim()
        .slice(0, 500) || null;
    await this.db.transaction(async (tx) => {
      const task = await this.lockFmsTask(tx, ctx, taskId);
      if (task.status !== 'on_hold' || !task.metadata?.hold)
        throw new TeError('hold.notHeld');
      const meta = { ...(task.metadata ?? {}) };
      const hold = (meta.hold ?? {}) as Partial<HoldRecord>;
      const reason = ctx.settings.hold.reasons.find(
        (r) => r.id === hold.reasonId,
      );
      const person = { userId, role, pcUserIds: ctx.settings.roles.pcUserIds };
      if (!holdAllowed(reason?.releaseBy, person))
        throw new TeError('hold.notAllowed', {}, 'forbidden');
      const now = new Date();
      const dueAt = releaseDue(hold, now);
      const status = (OPEN as readonly string[]).includes(
        String(hold.prevStatus),
      )
        ? (hold.prevStatus as (typeof OPEN)[number])
        : 'todo';
      const history = Array.isArray(meta.holdHistory) ? meta.holdHistory : [];
      delete meta.hold;
      await tx
        .update(tasks)
        .set({
          status,
          dueAt,
          metadata: {
            ...meta,
            holdHistory: [
              ...history,
              {
                ...hold,
                releasedBy: userId,
                releasedAt: now.toISOString(),
                releaseNote: note,
              },
            ].slice(-20),
          },
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id));
      const heldDays = hold.at
        ? Math.round((now.getTime() - new Date(hold.at).getTime()) / 86_400_000)
        : null;
      await this.logEvent(tx, ctx, {
        event: 'released',
        taskId: task.id,
        instanceId: task.processInstanceId,
        note: note ?? hold.label ?? undefined,
        data: {
          reasonId: hold.reasonId ?? null,
          heldDays,
          dueAt: dueAt?.toISOString() ?? null,
        },
      });
      ctx.touchedOrg = true;
      const doers = [
        ...new Set(
          [task.assignedToId, ...(task.candidateUserIds ?? [])].filter(
            (id): id is string => !!id && id !== userId,
          ),
        ),
      ];
      ctx.outbox.push({
        userIds: doers,
        msg: {
          title: (lang) => tr(lang, 'hold.releasedTitle'),
          text: task.title,
          channels: ctx.settings.alerts.newTask
            ? ['inapp', 'whatsapp']
            : ['inapp'],
          kind: 'hold',
          taskId: task.id,
        },
      });
    });
    await this.afterCommit(ctx);
    return { ok: true };
  }

  /** Every held step, oldest hold first, with what the caller may release. */
  async listHolds(orgId: string, userId: string, role: string) {
    const settings = await this.settingsService.get(orgId);
    const rows = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        metadata: tasks.metadata,
        assignedToId: tasks.assignedToId,
        candidateUserIds: tasks.candidateUserIds,
        stepName: processSteps.name,
        chainName: processTemplates.name,
      })
      .from(tasks)
      .leftJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .leftJoin(
        processTemplates,
        eq(processTemplates.id, processSteps.templateId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.status, 'on_hold'),
          isNull(tasks.deletedAt),
          // Waiting to be planned / planned for a later day are not holds.
          sql`${tasks.metadata}->'hold' IS NOT NULL`,
        ),
      )
      .limit(500);
    const ids = [
      ...new Set(
        rows.flatMap((r) => {
          const h = (r.metadata as any)?.hold as
            Partial<HoldRecord> | undefined;
          return [h?.by, r.assignedToId].filter((x): x is string => !!x);
        }),
      ),
    ];
    const names = ids.length
      ? new Map(
          (
            await this.db
              .select({ id: users.id, name: users.name })
              .from(users)
              .where(inArray(users.id, ids))
          ).map((u) => [u.id, u.name]),
        )
      : new Map<string, string | null>();
    const now = Date.now();
    const person = { userId, role, pcUserIds: settings.roles.pcUserIds };
    return rows
      .map((r) => {
        const meta = (r.metadata as Record<string, any>) ?? {};
        const h = (meta.hold ?? {}) as Partial<HoldRecord>;
        const reason = settings.hold.reasons.find((x) => x.id === h.reasonId);
        return {
          taskId: r.id,
          title: r.title,
          blockNumber: (meta.blockNumber as string | undefined) ?? null,
          stepName: r.stepName,
          chainName: r.chainName,
          reasonId: h.reasonId ?? null,
          reason: reason?.label ?? h.label ?? null,
          group: h.group ?? null,
          pausesClock: h.pausesClock ?? true,
          note: h.note ?? null,
          heldBy: h.by ? (names.get(h.by) ?? null) : null,
          heldAt: h.at ?? null,
          heldDays: h.at
            ? Math.floor((now - new Date(h.at).getTime()) / 86_400_000)
            : null,
          until: h.until ?? null,
          overdueRelease: h.until ? new Date(h.until).getTime() < now : false,
          doer: r.assignedToId ? (names.get(r.assignedToId) ?? null) : null,
          canRelease: holdAllowed(reason?.releaseBy, person),
        };
      })
      .sort((a, b) => String(a.heldAt).localeCompare(String(b.heldAt)));
  }

  /** Scheduler: a daily nudge to whoever held a step once its date / days have passed. */
  async remindHolds(orgId: string, settings: TaskEngineSettings, now: Date) {
    const held = await this.db
      .select({ id: tasks.id, title: tasks.title, metadata: tasks.metadata })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.status, 'on_hold'),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(500);
    const ctx = await this.runContext(orgId, null, null);
    for (const t of held) {
      const meta = (t.metadata as Record<string, any>) ?? {};
      const hold = meta.hold as HoldRecord | undefined;
      if (!hold?.at || !holdNeedsReminder(hold, now)) continue;
      await this.db
        .update(tasks)
        .set({
          metadata: {
            ...meta,
            hold: { ...hold, remindedAt: now.toISOString() },
          },
        })
        .where(eq(tasks.id, t.id));
      const days = Math.floor(
        (now.getTime() - new Date(hold.at).getTime()) / 86_400_000,
      );
      await this.db.insert(taskEvents).values({
        organizationId: orgId,
        taskId: t.id,
        event: 'hold_reminded',
        note: hold.label,
        data: { days },
      });
      const to = hold.by ? [hold.by] : await this.ownerIds(this.db, orgId);
      ctx.outbox.push({
        userIds: to,
        msg: {
          title: (lang) => tr(lang, 'hold.reminderTitle'),
          text: `${t.title}: ${hold.label} · ${days}d`,
          channels: settings.alerts.late ? ['inapp', 'whatsapp'] : ['inapp'],
          kind: 'hold',
          taskId: t.id,
        },
      });
    }
    await this.afterCommit(ctx);
  }

  /** A chain step under its block's lock (same lock as a form submit), any status. */
  private async lockFmsTask(
    tx: Exec,
    ctx: RunCtx,
    taskId: string,
  ): Promise<Task> {
    const [task] = await tx
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, ctx.orgId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!task) throw new TeError('task.notFound', {}, 'notFound');
    if (task.taskType !== FMS_TASK_TYPE || !task.processInstanceId)
      throw new TeError('hold.onlyFms');
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + task.processInstanceId}))`,
    );
    const [fresh] = await tx
      .select()
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (!fresh || fresh.deletedAt)
      throw new TeError('task.notFound', {}, 'notFound');
    // Its chain's hold reasons, PC and rules (G4 ladder).
    const templateId = fresh.metadata?.templateId;
    if (typeof templateId === 'string') await this.useChain(ctx, templateId);
    return fresh;
  }

  /**
   * Atka hai: the task is marked blocked (still counted late — owner's rule) and a
   * help slip goes to the people set in Settings (PC), with the worker's own fix.
   */
  async blockTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { reason?: string; need?: string; etaDays?: number | null },
  ) {
    const reason = String(body?.reason ?? '')
      .trim()
      .slice(0, 120);
    const need = String(body?.need ?? '')
      .trim()
      .slice(0, 500);
    const eta = body?.etaDays == null ? null : Math.round(Number(body.etaDays));
    if (!reason) throw new TeError('engine.pickBlockReason');
    if (eta != null && (!Number.isFinite(eta) || eta < 0 || eta > 60)) {
      throw new TeError('engine.badEta');
    }
    const ctx = await this.runContext(orgId, null, userId);
    let slipId = '';
    await this.db.transaction(async (tx) => {
      const { task } = await this.lockActionTask(tx, ctx, taskId, userId, role);
      if (task.status === 'blocked') throw new TeError('engine.alreadyBlocked');
      const now = new Date();
      const meta = (task.metadata as Record<string, unknown>) ?? {};
      await tx
        .update(tasks)
        .set({
          status: 'blocked',
          metadata: {
            ...meta,
            block: {
              reason,
              need,
              etaDays: eta,
              by: userId,
              at: now.toISOString(),
            },
          },
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id));
      await this.logEvent(tx, ctx, {
        event: 'blocked',
        taskId: task.id,
        instanceId: task.processInstanceId,
        note: need ? `${reason} — ${need}` : reason,
        data: {
          reason,
          need: need || null,
          etaDays: eta,
          previousStatus: task.status,
        },
      });

      let route = ctx.settings.helpSlip.routeToUserIds;
      if (!route.length) route = await this.ownerIds(tx, orgId); // nobody set yet: owner sees it
      const [raiser] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      const dueAt = new Date(
        now.getTime() +
          ctx.settings.helpSlip.escalateAfterHours * 60 * 60 * 1000,
      );
      const [slip] = await tx
        .insert(tasks)
        .values({
          organizationId: orgId,
          title: `Help: ${task.title}`.slice(0, 255),
          description: (need ? `${reason} — ${need}` : reason).slice(0, 2000),
          status: 'todo',
          priority: 'high',
          assignedToId: route.length === 1 ? route[0] : null,
          candidateUserIds: route.length ? route : null,
          taskType: HELP_SLIP_TASK_TYPE,
          source: FMS_TASK_SOURCE,
          dueAt,
          // No processInstanceId: a slip must never be taken for the block's open step.
          metadata: {
            category: 'operations',
            parentTaskId: task.id,
            instanceId: task.processInstanceId,
            blockNumber: meta.blockNumber ?? null,
            reason,
            need: need || null,
            etaDays: eta,
            raisedBy: userId,
            raisedByName: raiser?.name ?? null,
            proof: 'none',
          },
        })
        .returning({ id: tasks.id });
      slipId = slip.id;
      await this.logEvent(tx, ctx, {
        event: 'created',
        taskId: slip.id,
        data: { kind: 'help_slip', parentTaskId: task.id },
      });
      ctx.touchedOrg = true;
      if (ctx.settings.alerts.helpSlip) {
        ctx.outbox.push({
          userIds: route,
          msg: {
            title: (lang) => tr(lang, 'engine.helpNeeded'),
            text: (lang) =>
              `${raiser?.name ?? 'Team'} · ${task.title}: ${reason}${need ? ` — ${need}` : ''}${
                eta != null
                  ? ` (${tr(lang, 'engine.etaDays', { n: eta })})`
                  : ''
              }`,
            channels: ['inapp', 'whatsapp'],
            kind: 'help_slip',
            taskId: slip.id,
          },
        });
      }
    });
    await this.afterCommit(ctx);
    return { ok: true, helpSlipId: slipId };
  }

  /**
   * Many tasks to one person. Every task runs the single reassign (its checks, its history line,
   * its bell), one after another; one that fails does not stop the rest.
   */
  async bulkReassignTasks(
    orgId: string,
    userId: string,
    role: string,
    body: { taskIds?: unknown; toUserId?: string; note?: string },
  ) {
    const ids = [
      ...new Set(
        (Array.isArray(body?.taskIds) ? body.taskIds : [])
          .map((id) => String(id ?? '').trim())
          .filter((id) => isUuid(id)),
      ),
    ];
    if (!ids.length) throw new TeError('task.notFound', {}, 'notFound');
    if (ids.length > BULK_REASSIGN_MAX) throw new TeError('engine.bulkTooMany', { n: BULK_REASSIGN_MAX });
    let moved = 0;
    const failed: { taskId: string; reason: string }[] = [];
    for (const taskId of ids) {
      try {
        await this.reassignTask(orgId, userId, role, taskId, {
          toUserId: body?.toUserId,
          note: body?.note,
        });
        moved += 1;
      } catch (err) {
        // The person or the permission is wrong for every task alike: stop at the first one.
        if (!moved && !failed.length && err instanceof TeError && ids.length > 1) {
          const key = (err as { key?: string }).key;
          if (key === 'engine.reassignNotAllowed' || key === 'engine.pickPerson' || key === 'team.notMember') throw err;
        }
        failed.push({ taskId, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    return { moved, failed };
  }

  /**
   * Owner / PC hands an open factory task (or help slip) to one person — the
   * "Reassign karein?" the 72-hour alert asks about. Deadline stays as it was.
   */
  async reassignTask(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { toUserId?: string; note?: string },
  ) {
    // Owner's setting (Settings → Permissions → reassign); default owner / admin / manager.
    // Otherwise a team role with "can reassign", within that team only (checked below).
    const bySetting = await this.settingsService.can(orgId, userId, role, 'reassign');
    const teamIds = bySetting
      ? []
      : (await loadTeamPowers(this.db, orgId, userId)).reassignIds;
    if (!bySetting && !teamIds.length)
      throw new TeError('engine.reassignNotAllowed', {}, 'forbidden');
    const toUserId = String(body?.toUserId ?? '').trim();
    if (!toUserId) throw new TeError('engine.pickPerson');
    const note = String(body?.note ?? '')
      .trim()
      .slice(0, 500);
    const ctx = await this.runContext(orgId, null, userId);
    await this.db.transaction(async (tx) => {
      const [task] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, taskId),
            eq(tasks.organizationId, orgId),
            isNull(tasks.deletedAt),
          ),
        )
        .limit(1);
      if (
        !task ||
        (task.taskType !== FMS_TASK_TYPE &&
          task.taskType !== HELP_SLIP_TASK_TYPE)
      ) {
        throw new TeError('task.notFound', {}, 'notFound');
      }
      if (task.processInstanceId) {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + task.processInstanceId}))`,
        );
      }
      const [fresh] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, taskId))
        .limit(1);
      if (!fresh || !(OPEN as readonly string[]).includes(fresh.status)) {
        throw new TeError('task.notOpen');
      }
      if (!bySetting && (!taskInPeople(fresh, teamIds) || !teamIds.includes(toUserId)))
        throw new TeError('engine.reassignNotAllowed', {}, 'forbidden');
      const [member] = await tx
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.userId, toUserId),
          ),
        )
        .limit(1);
      if (!member) throw new TeError('team.notMember');
      await tx
        .update(tasks)
        .set({
          assignedToId: toUserId,
          candidateUserIds: [toUserId],
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, fresh.id));
      await this.logEvent(tx, ctx, {
        event: 'reassigned',
        taskId: fresh.id,
        instanceId: fresh.processInstanceId,
        note: note || undefined,
        data: {
          fromAssignedToId: fresh.assignedToId,
          fromCandidateUserIds: fresh.candidateUserIds,
          toUserId,
        },
      });
      ctx.touchedOrg = true;
      ctx.outbox.push({
        userIds: [toUserId],
        msg: {
          title: (lang) => tr(lang, 'engine.assignedToYou'),
          text: `${fresh.title}${note ? ` — ${note}` : ''}`,
          channels: ['inapp'],
          kind: 'reassigned',
          taskId: fresh.id,
        },
      });
    });
    await this.afterCommit(ctx);
    return { ok: true };
  }

  /** PC marks a help slip sorted; the blocked task is open again for its people. */
  async resolveHelpSlip(
    orgId: string,
    userId: string,
    role: string,
    slipId: string,
    body: { note?: string },
  ) {
    const note = String(body?.note ?? '')
      .trim()
      .slice(0, 500);
    const ctx = await this.runContext(orgId, null, userId);
    await this.db.transaction(async (tx) => {
      const [slip] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, slipId),
            eq(tasks.organizationId, orgId),
            eq(tasks.taskType, HELP_SLIP_TASK_TYPE),
            isNull(tasks.deletedAt),
          ),
        )
        .limit(1);
      if (!slip) throw new TeError('helpSlip.notFound', {}, 'notFound');
      if (!this.canAct(slip, userId, role))
        throw new TeError('helpSlip.notYours', {}, 'forbidden');
      if (!(OPEN as readonly string[]).includes(slip.status)) return;
      const meta = (slip.metadata as Record<string, unknown>) ?? {};
      await tx
        .update(tasks)
        .set({
          status: 'done',
          completedAt: new Date(),
          completedReason: 'resolved',
          assignedToId: userId,
          metadata: { ...meta, resolution: note || null, resolvedBy: userId },
          updatedAt: new Date(),
        })
        .where(eq(tasks.id, slip.id));
      await this.logEvent(tx, ctx, {
        event: 'done',
        taskId: slip.id,
        note: note || undefined,
        data: { kind: 'help_slip' },
      });

      const parentId =
        typeof meta.parentTaskId === 'string' ? meta.parentTaskId : null;
      if (!parentId) return;
      const [parent] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, parentId))
        .limit(1);
      if (!parent || parent.status !== 'blocked' || parent.deletedAt) return;
      await tx
        .update(tasks)
        .set({ status: 'todo', updatedAt: new Date() })
        .where(eq(tasks.id, parent.id));
      await this.logEvent(tx, ctx, {
        event: 'unblocked',
        taskId: parent.id,
        instanceId: parent.processInstanceId,
        note: note || undefined,
        data: { helpSlipId: slip.id },
      });
      ctx.touchedOrg = true;
      const people = parent.candidateUserIds?.length
        ? parent.candidateUserIds
        : parent.assignedToId
          ? [parent.assignedToId]
          : [];
      ctx.outbox.push({
        userIds: people,
        msg: {
          title: (lang) => tr(lang, 'engine.helpArrived'),
          text: (lang) =>
            `${parent.title}${note ? `: ${note}` : ''} — ${tr(lang, 'engine.startNow')}`,
          channels: ['inapp'],
          kind: 'help_resolved',
          taskId: parent.id,
        },
      });
    });
    await this.afterCommit(ctx);
    return { ok: true };
  }

  private canAct(task: Task, userId: string, role: string): boolean {
    return canActOnTask(task, userId, role);
  }

  /** Load an open FMS task with its block and chain, locking the block for the change. */
  private async lockActionTask(
    tx: Exec,
    ctx: RunCtx,
    taskId: string,
    userId: string,
    role: string,
  ) {
    const [task] = await tx
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, ctx.orgId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (
      !task ||
      task.taskType !== FMS_TASK_TYPE ||
      !task.processInstanceId ||
      !task.processStepId
    ) {
      throw new TeError('task.notFound', {}, 'notFound');
    }
    // Own work, a manager, or a team role that may decide on this member's work.
    if (
      !this.canAct(task, userId, role) &&
      !taskInPeople(task, (await loadTeamPowers(tx, ctx.orgId, userId)).decideIds)
    )
      throw new TeError('task.notYours', {}, 'forbidden');
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + task.processInstanceId}))`,
    );
    // Re-read under the lock: a form submit may have just closed it.
    const [fresh] = await tx
      .select()
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (
      !fresh ||
      !(OPEN as readonly string[]).includes(fresh.status) ||
      fresh.deletedAt
    ) {
      throw new TeError('task.notOpen');
    }
    const [instance] = await tx
      .select()
      .from(processInstances)
      .where(eq(processInstances.id, fresh.processInstanceId!))
      .limit(1);
    if (!instance || (instance.status !== 'running' && !isSideTask(fresh)))
      throw new TeError('task.chainNotRunning');
    const template = await this.templateWithSteps(tx, instance.templateId);
    const step = template?.steps.find((s) => s.id === fresh.processStepId);
    if (!template || !step) throw new TeError('task.stepGone');
    await this.useChain(ctx, template.id);
    return { task: fresh, instance, template, step };
  }

  private async templateWithSteps(
    tx: Exec,
    templateId: string,
  ): Promise<Template | null> {
    const [template] = await tx
      .select()
      .from(processTemplates)
      .where(eq(processTemplates.id, templateId))
      .limit(1);
    if (!template) return null;
    const steps = await tx
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, templateId))
      .orderBy(asc(processSteps.seq));
    return { ...template, steps };
  }

  private async ownerIds(tx: Exec, orgId: string): Promise<string[]> {
    const rows = await tx
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.role, 'owner'),
        ),
      );
    return rows.map((r) => r.userId);
  }

  // -------------------------------------------------------------------------
  // Undo (slip deleted)
  // -------------------------------------------------------------------------

  async undoSubmission(evt: OpsSubmissionEvent): Promise<void> {
    const orgId = evt.organizationId;
    const ctx = await this.runContext(orgId, evt.submissionId, evt.actorId);
    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${'te-sub:' + evt.submissionId}))`,
      );
      if (!(await this.alreadyProcessed(tx, evt.submissionId))) {
        // A row taken out of its parent (e.g. a register row): its chain was
        // started by the parent, so stop it here if nobody has worked on it yet.
        await this.stopUntouchedSubjectChains(tx, ctx, evt.submissionId);
        return;
      }
      await this.undoLatestRun(
        tx,
        ctx,
        evt.submissionId,
        tr(ctx.settings.language, 'engine.entryDeleted'),
      );
    });
    await this.afterCommit(ctx);
  }

  private async stopUntouchedSubjectChains(
    tx: Exec,
    ctx: RunCtx,
    submissionId: string,
  ) {
    const running = await tx
      .select()
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, ctx.orgId),
          eq(processInstances.subjectSubmissionId, submissionId),
          eq(processInstances.status, 'running'),
        ),
      );
    for (const instance of running) {
      const [worked] = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(
          and(
            eq(tasks.processInstanceId, instance.id),
            isNull(tasks.deletedAt),
            sql`(${tasks.status} <> 'todo' or ${tasks.completedAt} is not null)`,
          ),
        )
        .limit(1);
      if (worked) continue;
      await tx
        .update(processInstances)
        .set({
          status: 'stopped',
          endedAt: new Date(),
          currentStepId: null,
          updatedAt: new Date(),
        })
        .where(eq(processInstances.id, instance.id));
      await tx
        .update(tasks)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(tasks.processInstanceId, instance.id),
            inArray(tasks.status, [...OPEN_OR_HELD]),
            isNull(tasks.deletedAt),
          ),
        );
      // "reopened" keeps the entry unprocessed, so a restore can be handled afresh.
      await this.logEvent(tx, ctx, {
        event: 'reopened',
        instanceId: instance.id,
        note: tr(ctx.settings.language, 'engine.entryDeleted'),
        data: { stoppedInstanceId: instance.id },
      });
      ctx.touchedOrg = true;
    }
  }

  /** Reverse what the latest processing of this slip did, then log `reopened`. */
  private async undoLatestRun(
    tx: Exec,
    ctx: RunCtx,
    submissionId: string,
    note: string,
  ) {
    const events = await tx
      .select()
      .from(taskEvents)
      .where(
        and(
          eq(taskEvents.organizationId, ctx.orgId),
          eq(taskEvents.submissionId, submissionId),
        ),
      )
      .orderBy(desc(taskEvents.createdAt), desc(taskEvents.id));

    for (const e of events) {
      // Only what the latest processing of this slip did (restore → delete cycles).
      if (e.event === 'reopened') break;
      const data = (e.data ?? {}) as Record<string, any>;
      if (e.event === 'created' && e.taskId) {
        // Remove the next task only if nobody has acted on it yet.
        const [t] = await tx
          .select()
          .from(tasks)
          .where(eq(tasks.id, e.taskId))
          .limit(1);
        if (
          t &&
          t.status === 'todo' &&
          t.escalationLevel === 0 &&
          !t.deletedAt
        ) {
          await tx
            .update(tasks)
            .set({ deletedAt: new Date(), updatedAt: new Date() })
            .where(eq(tasks.id, t.id));
        }
      } else if (
        (e.event === 'done' || e.event === 'auto_skipped') &&
        e.taskId
      ) {
        if (data.synthetic) {
          await tx
            .update(tasks)
            .set({ deletedAt: new Date(), updatedAt: new Date() })
            .where(eq(tasks.id, e.taskId));
        } else if (data.wasOpen) {
          await tx
            .update(tasks)
            .set({
              // Its help slip closed with it, so a once-blocked task reopens as plain open.
              status:
                data.previousStatus && data.previousStatus !== 'blocked'
                  ? (data.previousStatus as Task['status'])
                  : 'todo',
              assignedToId:
                (data.previousAssignedToId as string | null) ?? null,
              completedAt: null,
              completedReason: null,
              formSubmissionId: null,
              updatedAt: new Date(),
            })
            .where(eq(tasks.id, e.taskId));
          const [t] = await tx
            .select()
            .from(tasks)
            .where(eq(tasks.id, e.taskId))
            .limit(1);
          if (t?.processInstanceId && !isSideTask(t)) {
            await tx
              .update(processInstances)
              .set({ currentStepId: t.processStepId, updatedAt: new Date() })
              .where(eq(processInstances.id, t.processInstanceId));
          }
        }
      } else if (e.event === 'instance_ended' && e.instanceId) {
        await tx
          .update(processInstances)
          .set({
            status: (data.previousStatus as Instance['status']) ?? 'running',
            endedAt: null,
            currentStepId: (data.previousStepId as string | null) ?? null,
            updatedAt: new Date(),
          })
          .where(eq(processInstances.id, e.instanceId));
      } else if (e.event === 'instance_started' && e.instanceId) {
        // A chain this slip started (new block, or a Dressing piece) stops with it.
        await tx
          .update(processInstances)
          .set({
            status: 'stopped',
            endedAt: new Date(),
            currentStepId: null,
            updatedAt: new Date(),
          })
          .where(eq(processInstances.id, e.instanceId));
        await tx
          .update(tasks)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(tasks.processInstanceId, e.instanceId),
              inArray(tasks.status, [...OPEN_OR_HELD]),
              isNull(tasks.deletedAt),
            ),
          );
      }
    }
    await this.logEvent(tx, ctx, {
      event: 'reopened',
      note,
      data: {},
    });
    ctx.touchedOrg = true;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async activeTemplates(orgId: string): Promise<Template[]> {
    const templates = await this.db
      .select()
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          eq(processTemplates.active, true),
          eq(processTemplates.kind, 'fms'),
          isNull(processTemplates.deletedAt),
        ),
      );
    if (!templates.length) return [];
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(
        inArray(
          processSteps.templateId,
          templates.map((t) => t.id),
        ),
      )
      .orderBy(asc(processSteps.seq));
    return templates.map((t) => ({
      ...t,
      steps: steps.filter((s) => s.templateId === t.id),
    }));
  }

  private async runContext(
    orgId: string,
    submissionId: string | null,
    actorId: string | null,
  ): Promise<RunCtx> {
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const ctx: RunCtx = {
      orgId,
      settings,
      calendar: {
        timeZone,
        workingDays: settings.workingDays,
        holidays: settings.holidays,
      },
      submissionId,
      actorId,
      touchedOrg: false,
      lastEventAt: 0,
      outbox: [],
    };
    ctx.outbox = this.chainOutbox(ctx);
    return ctx;
  }

  /** An outbox that stamps each alert with the chain settings in force when it was queued. */
  private chainOutbox(ctx: RunCtx): RunCtx['outbox'] {
    const box: RunCtx['outbox'] = [];
    box.push = (...items) =>
      Array.prototype.push.apply(
        box,
        items.map((i) => ({ ...i, settings: i.settings ?? ctx.settings })),
      );
    return box;
  }

  /** Realtime refresh + queued alerts, only after the work is safely committed. */
  /**
   * Run the rest of this work on the settings of `templateId` (G4 ladder:
   * org → group → chain). With no override anywhere these are the org settings,
   * unchanged — the same object `runContext` loaded.
   */
  private async useChain(ctx: RunCtx, templateId: string) {
    ctx.ladder ??= await this.settingsService.ladder(ctx.orgId);
    const s = ctx.ladder.resolve({ templateId }).settings;
    if (s === ctx.settings) return;
    ctx.settings = s;
    ctx.calendar = {
      ...ctx.calendar,
      workingDays: s.workingDays,
      holidays: s.holidays,
    };
  }

  private async afterCommit(ctx: RunCtx) {
    if (ctx.touchedOrg) this.emitTasksUpdated(ctx.orgId);
    const outbox = ctx.outbox;
    ctx.outbox = this.chainOutbox(ctx);
    for (const item of outbox) {
      try {
        await this.notifier.notify(
          {
            orgId: ctx.orgId,
            settings: item.settings ?? ctx.settings,
            timeZone: ctx.calendar.timeZone,
          },
          item.userIds,
          item.msg,
        );
      } catch (err: any) {
        this.logger.warn(
          `Alert "${item.msg.kind}" not sent: ${err?.message || err}`,
        );
      }
    }
  }

  /** Processed = has engine events and was not undone since (restore re-processes). */
  private async alreadyProcessed(
    tx: Exec,
    submissionId: string,
  ): Promise<boolean> {
    const [last] = await tx
      .select({ event: taskEvents.event })
      .from(taskEvents)
      .where(eq(taskEvents.submissionId, submissionId))
      .orderBy(desc(taskEvents.createdAt), desc(taskEvents.id))
      .limit(1);
    return Boolean(last) && last.event !== 'reopened';
  }

  private async loadSubmission(
    tx: Exec,
    orgId: string,
    id: string,
  ): Promise<Submission | null> {
    const [row] = await tx
      .select()
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.id, id),
          eq(opsFormSubmissions.organizationId, orgId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  private async formFields(
    tx: Exec,
    formId: string,
  ): Promise<OpsFieldDefinition[]> {
    const [form] = await tx
      .select({ fields: opsForms.fields })
      .from(opsForms)
      .where(eq(opsForms.id, formId))
      .limit(1);
    return form?.fields ?? [];
  }

  /**
   * The item's name on a task title: its number, else what the chain calls one
   * item (template.subjectLabel), else a neutral word. metadata.blockNumber is the
   * stored data contract for the item number (kept as is).
   */
  private blockLabel(
    instance: Instance,
    template?: Pick<Template, 'subjectLabel'> | null,
  ): string {
    const fromMeta = instance.metadata?.blockNumber;
    return (
      (typeof fromMeta === 'string' && fromMeta) ||
      instance.subjectKey ||
      template?.subjectLabel?.trim() ||
      FALLBACK_SUBJECT_LABEL
    );
  }

  private async logEvent(
    tx: Exec,
    ctx: RunCtx,
    e: {
      event: TaskEventType;
      taskId?: string | null;
      instanceId?: string | null;
      note?: string;
      data: Record<string, unknown>;
    },
  ) {
    await tx.insert(taskEvents).values({
      organizationId: ctx.orgId,
      taskId: e.taskId ?? null,
      instanceId: e.instanceId ?? null,
      submissionId: ctx.submissionId,
      actorId: ctx.actorId,
      event: e.event,
      note: e.note?.slice(0, 1000) ?? null,
      data: e.data,
      // now() is fixed per transaction; wall time keeps the log in order.
      createdAt: this.nextEventAt(ctx),
    });
  }

  /** Strictly increasing per run, so undo → redo in one transaction stays ordered. */
  private nextEventAt(ctx: RunCtx): Date {
    ctx.lastEventAt = Math.max(Date.now(), ctx.lastEventAt + 1);
    return new Date(ctx.lastEventAt);
  }

  private emitTasksUpdated(orgId: string) {
    // Tasks page counts are cached per version; bump it so they refresh at once.
    this.redis
      ?.set(taskSummaryVersionKey(orgId), `${Date.now()}`, 24 * 60 * 60)
      .catch((err) =>
        this.logger.warn(
          `Task summary cache bump failed: ${err?.message || err}`,
        ),
      );
    this.realtime.emitToOrganization(orgId, 'task:updated', {
      timestamp: new Date().toISOString(),
    });
  }
}

function countBy<T>(
  list: T[],
  key: (item: T) => string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of list) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
}

/** What a planner chose, carried from the plan into the new step task. */
interface PlanApply {
  date: string;
  people: string[];
  order: number;
  batch: string | null;
  shift: string | null;
  note: string | null;
  by: string;
  fromStepKey: string;
}

export interface PlanItemsBody {
  taskIds?: string[];
  toStepKey?: string;
  /** YYYY-MM-DD, today or later (org time zone). */
  date?: string;
  assigneeUserIds?: string[];
  batch?: string;
  shift?: string;
  note?: string;
  /** Plan even over the step's daily limit. */
  force?: boolean;
  /** Auto-plan: fill days from `date` up to the step's daily limit (working days only). */
  spread?: boolean;
  /** Only show how many land on each day. */
  dryRun?: boolean;
}

export interface PlanOpenBody {
  taskIds?: string[];
  date?: string;
  spread?: boolean;
  assigneeUserIds?: string[];
  note?: string;
  dryRun?: boolean;
}

export interface ReplanBody {
  date?: string;
  assigneeUserIds?: string[];
  order?: number;
  force?: boolean;
}

export type PlanItemsResult =
  | {
      ok: true;
      planned: number;
      skipped: string[];
      /** dryRun: items per day. */
      preview?: { date: string; count: number }[];
    }
  | {
      ok: false;
      needsConfirm: true;
      limit: number;
      already: number;
      adding: number;
      stepName: string;
      date: string;
    };

/** One person owns it; several = shared, whoever fills first. */
function plannedPeople(people: string[]): {
  assignedToId: string | null;
  candidateUserIds: string[] | null;
} {
  return people.length === 1
    ? { assignedToId: people[0], candidateUserIds: people }
    : { assignedToId: null, candidateUserIds: people };
}

function cleanIdList(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return [
    ...new Set(
      v
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter((x) => /^[0-9a-f-]{36}$/i.test(x)),
    ),
  ].slice(0, max);
}

/** `metadata.planRoute` on an instance: the owner's own path with a day per stage. */
interface RouteMeta {
  order: string[];
  stages: Record<string, { date: string; userIds: string[]; by: string }>;
  by: string;
  at: string;
}

function readRoute(metadata: unknown): RouteMeta | null {
  const r = (metadata as Record<string, unknown> | null)?.planRoute as
    RouteMeta | undefined;
  return r && Array.isArray(r.order) && r.stages && typeof r.stages === 'object'
    ? r
    : null;
}
