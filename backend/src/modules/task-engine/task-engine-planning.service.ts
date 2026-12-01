import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  opsForms,
  opsFormSubmissions,
} from '../../core/database/schema/operations.js';
import {
  PROCESS_END,
  PROCESS_STOP,
  processInstances,
  processSteps,
  processTemplates,
  taskEvents,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import { FMS_TASK_TYPE, TaskEngineService } from './task-engine.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { isTaskManager } from './utils/access.util.js';
import {
  plannersOf,
  planningOptions,
  readPlanned,
  readPlanning,
  readPlanWait,
} from './utils/planning.util.js';
import { tr } from './i18n/translate.js';

type Step = typeof processSteps.$inferSelect;
const DAY_MS = 86_400_000;
/** Days of planned counts shown next to each option (load at a glance). */
const LOAD_DAYS = 14;
/** How far back the "missed, plan again" list looks. */
const MISSED_DAYS = 30;

function scalar(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object' && 'value' in (v as Record<string, unknown>))
    return scalar((v as Record<string, unknown>).value);
  return null;
}

/**
 * Planning, read side: the waiting lists a person may plan (across every chain),
 * the items in one list, the planned days, and the scheduler's planner reminders
 * and "your work tomorrow" message. Changes go through TaskEngineService.
 */
@Injectable()
export class TaskEnginePlanningService {
  private readonly logger = new Logger(TaskEnginePlanningService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly engine: TaskEngineService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly settingsService: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** Steps with planning on, in active chains, with their template. */
  private async planningSteps(orgId: string) {
    const rows = await this.db
      .select({ step: processSteps, template: processTemplates })
      .from(processSteps)
      .innerJoin(
        processTemplates,
        eq(processTemplates.id, processSteps.templateId),
      )
      .where(
        and(
          eq(processSteps.organizationId, orgId),
          eq(processTemplates.active, true),
          isNull(processTemplates.deletedAt),
          sql`${processSteps.planning} IS NOT NULL`,
        ),
      )
      .orderBy(asc(processTemplates.name), asc(processSteps.seq));
    return rows.filter((r) => readPlanning(r.step));
  }

  private async names(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((r) => [r.id, r.name ?? '']));
  }

  /**
   * Every waiting list this person may plan, grouped by chain then step, with
   * the count and the oldest wait. Owner / admin / manager see every list.
   */
  async lists(orgId: string, userId: string, role: string) {
    const all = await this.planningSteps(orgId);
    const mine = all.filter((r) => this.engine.canPlan(r.step, userId, role));
    if (!mine.length) return { lists: [] };
    const counts = await this.db
      .select({
        stepId: tasks.processStepId,
        n: sql<number>`count(*)::int`,
        oldest: sql<string | null>`min(${tasks.metadata}->'plan'->>'since')`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.status, 'on_hold'),
          isNull(tasks.deletedAt),
          inArray(
            tasks.processStepId,
            mine.map((r) => r.step.id),
          ),
          sql`${tasks.metadata}->'plan' IS NOT NULL`,
        ),
      )
      .groupBy(tasks.processStepId);
    const byStep = new Map(counts.map((c) => [c.stepId, c]));
    const now = Date.now();
    return {
      lists: mine.map(({ step, template }) => {
        const c = byStep.get(step.id);
        return {
          templateId: template.id,
          chainName: template.name,
          subjectLabel: template.subjectLabel,
          stepId: step.id,
          stepKey: step.key,
          stepName: step.name,
          count: c?.n ?? 0,
          oldestDays: c?.oldest
            ? Math.floor((now - new Date(c.oldest).getTime()) / DAY_MS)
            : null,
        };
      }),
    };
  }

  /**
   * One waiting list: its items (number, the chain's info answers, days waiting,
   * suggested next step), what the planner may choose, the people to pick from,
   * and how many are already planned on each option for the next two weeks.
   */
  async items(orgId: string, userId: string, role: string, stepId: string) {
    const [row] = await this.db
      .select({ step: processSteps, template: processTemplates })
      .from(processSteps)
      .innerJoin(
        processTemplates,
        eq(processTemplates.id, processSteps.templateId),
      )
      .where(
        and(
          eq(processSteps.id, stepId),
          eq(processSteps.organizationId, orgId),
        ),
      )
      .limit(1);
    const planning = row ? readPlanning(row.step) : null;
    if (!row || !planning)
      throw new NotFoundException('Planning list not found');
    if (!this.engine.canPlan(row.step, userId, role))
      return { allowed: false as const };
    const { step, template } = row;
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, template.id))
      .orderBy(asc(processSteps.seq));
    const optionKeys = planningOptions(steps, step);
    const optionSteps = optionKeys
      .map((k) => steps.find((s) => s.key === k))
      .filter((s): s is Step => !!s);

    const waiting = await this.db
      .select({
        id: tasks.id,
        metadata: tasks.metadata,
        priority: tasks.priority,
        instanceId: tasks.processInstanceId,
        subjectSubmissionId: processInstances.subjectSubmissionId,
        startedAt: processInstances.startedAt,
      })
      .from(tasks)
      .innerJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.processStepId, step.id),
          eq(tasks.status, 'on_hold'),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata}->'plan' IS NOT NULL`,
        ),
      )
      .limit(2000);

    // The chain's info questions, labelled as on the start form.
    const infoKeys = (template.infoFields ?? []).filter(
      (k) => k !== template.subjectKeyField,
    );
    const [startForm] = template.startFormId
      ? await this.db
          .select({ fields: opsForms.fields })
          .from(opsForms)
          .where(eq(opsForms.id, template.startFormId))
          .limit(1)
      : [];
    const labels = new Map(
      (startForm?.fields ?? []).map((f) => [f.key, f.label ?? f.key]),
    );
    // The start form's own date (e.g. arrival): how long the item has really been here.
    // An info question first, else any date question on the start form.
    const dateFields = (startForm?.fields ?? []).filter(
      (f) => f.type === 'date',
    );
    const ageField =
      dateFields.find((f) => infoKeys.includes(f.key)) ?? dateFields[0] ?? null;
    const subIds = waiting
      .map((w) => w.subjectSubmissionId)
      .filter((x): x is string => !!x);
    const subs = subIds.length
      ? await this.db
          .select({
            id: opsFormSubmissions.id,
            payload: opsFormSubmissions.payload,
          })
          .from(opsFormSubmissions)
          .where(inArray(opsFormSubmissions.id, subIds))
      : [];
    const payloadOf = new Map(subs.map((s) => [s.id, s.payload ?? {}]));

    const now = Date.now();
    const items = waiting
      .map((w) => {
        const plan = readPlanWait(w.metadata)!;
        const payload =
          (w.subjectSubmissionId && payloadOf.get(w.subjectSubmissionId)) || {};
        return {
          taskId: w.id,
          instanceId: w.instanceId,
          number:
            typeof w.metadata?.blockNumber === 'string'
              ? w.metadata.blockNumber
              : null,
          info: infoKeys
            .map((key) => ({
              key,
              label: labels.get(key) ?? key,
              value: scalar(payload[key]),
            }))
            .filter((i) => i.value),
          since: plan.since,
          waitingDays: Math.floor(
            (now - new Date(plan.since).getTime()) / DAY_MS,
          ),
          arrivedAt: w.startedAt,
          // YYYY-MM-DD from the start form's date question, when filled.
          ageDate: ageField
            ? (scalar(payload[ageField.key])?.match(
                /^\d{4}-\d{2}-\d{2}/,
              )?.[0] ?? null)
            : null,
          suggested: plan.suggested,
          urgent: w.priority === 'urgent',
        };
      })
      // Urgent first, then oldest: what waited longest is planned first.
      .sort(
        (a, b) =>
          Number(b.urgent) - Number(a.urgent) || a.since.localeCompare(b.since),
      );

    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(new Date(), timeZone);
    const last = addDaysToKey(today, LOAD_DAYS - 1);
    const load = optionSteps.length
      ? await this.db
          .select({
            stepId: tasks.processStepId,
            date: tasks.plannedFor,
            n: sql<number>`count(*)::int`,
          })
          .from(tasks)
          .where(
            and(
              eq(tasks.organizationId, orgId),
              inArray(
                tasks.processStepId,
                optionSteps.map((s) => s.id),
              ),
              gte(tasks.plannedFor, today),
              lte(tasks.plannedFor, last),
              isNull(tasks.deletedAt),
              sql`${tasks.status} <> 'skipped'`,
            ),
          )
          .groupBy(tasks.processStepId, tasks.plannedFor)
      : [];
    const people = await this.names(
      optionSteps.flatMap((s) => s.assigneeUserIds),
    );
    return {
      allowed: true as const,
      chainName: template.name,
      subjectLabel: template.subjectLabel,
      stepId: step.id,
      stepKey: step.key,
      stepName: step.name,
      today,
      ageField: ageField
        ? { key: ageField.key, label: ageField.label ?? ageField.key }
        : null,
      pickPerson: planning.pickPerson,
      shifts: planning.shifts,
      options: optionKeys.map((key) => {
        const s = steps.find((x) => x.key === key);
        return {
          key,
          name: s?.name ?? null,
          end: key === PROCESS_END || key === PROCESS_STOP,
          dailyLimit: s?.dailyLimit ?? null,
          people: (s?.assigneeUserIds ?? []).map((id) => ({
            id,
            name: people.get(id) ?? '',
          })),
          planned: s
            ? Object.fromEntries(
                load
                  .filter((l) => l.stepId === s.id && l.date)
                  .map((l) => [l.date as string, l.n]),
              )
            : {},
        };
      }),
      items,
    };
  }

  /**
   * Planned work from `from` to `to` (YYYY-MM-DD): the calendar. Planners see
   * what they planned (or may plan); owner / admin / manager see everything.
   */
  async calendar(
    orgId: string,
    userId: string,
    role: string,
    q: { from?: string; to?: string; templateId?: string },
  ) {
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(new Date(), timeZone);
    const from = /^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '') ? q.from! : today;
    let to = /^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '')
      ? q.to!
      : addDaysToKey(from, 6);
    if (to < from) to = from;
    if (to > addDaysToKey(from, 41)) to = addDaysToKey(from, 41);
    const plannedRows = (where: SQL | undefined) =>
      this.db
        .select({
          id: tasks.id,
          title: tasks.title,
          status: tasks.status,
          metadata: tasks.metadata,
          plannedFor: tasks.plannedFor,
          assignedToId: tasks.assignedToId,
          candidateUserIds: tasks.candidateUserIds,
          completedAt: tasks.completedAt,
          priority: tasks.priority,
          stepId: tasks.processStepId,
          stepName: processSteps.name,
          templateId: processSteps.templateId,
          chainName: processTemplates.name,
        })
        .from(tasks)
        .innerJoin(processSteps, eq(processSteps.id, tasks.processStepId))
        .innerJoin(
          processTemplates,
          eq(processTemplates.id, processSteps.templateId),
        )
        .where(
          and(
            eq(tasks.organizationId, orgId),
            eq(tasks.taskType, FMS_TASK_TYPE),
            isNull(tasks.deletedAt),
            sql`${tasks.metadata}->'planned' IS NOT NULL`,
            q.templateId
              ? eq(processSteps.templateId, q.templateId)
              : undefined,
            where,
          ),
        )
        .orderBy(asc(tasks.plannedFor))
        .limit(3000);
    const rows = await plannedRows(
      and(gte(tasks.plannedFor, from), lte(tasks.plannedFor, to)),
    );
    // Missed: planned for a past day and still not done (last 30 days, any week shown).
    const missedRows = await plannedRows(
      and(
        gte(tasks.plannedFor, addDaysToKey(today, -MISSED_DAYS)),
        lt(tasks.plannedFor, today),
        inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
      ),
    );
    // Who may change each one: its planning step's planners (or a manager).
    const planningSteps = isTaskManager(role)
      ? null
      : await this.planningSteps(orgId);
    const canChange = (templateId: string, fromStepKey: string) =>
      !planningSteps ||
      planningSteps.some(
        (r) =>
          r.template.id === templateId &&
          r.step.key === fromStepKey &&
          plannersOf(r.step).includes(userId),
      );
    const names = await this.names(
      [...rows, ...missedRows].flatMap((r) => [
        ...(r.candidateUserIds ?? []),
        ...(r.assignedToId ? [r.assignedToId] : []),
      ]),
    );
    type Row = (typeof rows)[number];
    const toItem = (r: Row) => {
      const p = readPlanned(r.metadata)!;
      const ids = r.candidateUserIds?.length
        ? r.candidateUserIds
        : r.assignedToId
          ? [r.assignedToId]
          : [];
      return {
        taskId: r.id,
        date: r.plannedFor,
        order: p.order,
        number:
          typeof r.metadata?.blockNumber === 'string'
            ? r.metadata.blockNumber
            : null,
        chainName: r.chainName,
        templateId: r.templateId,
        stepId: r.stepId,
        stepName: r.stepName,
        status: r.status,
        started: r.status !== 'todo' && r.status !== 'on_hold',
        urgent: r.priority === 'urgent',
        missed:
          String(r.plannedFor) < today &&
          ['todo', 'in_progress', 'blocked'].includes(r.status),
        // Done on its planned day (or before) vs on a later day.
        doneOnDay:
          r.status === 'done' && r.completedAt
            ? zonedDateKey(r.completedAt, timeZone) <= String(r.plannedFor)
            : null,
        people: ids.map((id) => ({ id, name: names.get(id) ?? '' })),
        doneBy:
          r.status === 'done' && r.assignedToId
            ? (names.get(r.assignedToId) ?? null)
            : null,
        batch: p.batch,
        shift: p.shift,
        note: p.note,
        canChange:
          (r.status === 'todo' || r.status === 'on_hold') &&
          canChange(r.templateId, p.fromStepKey),
      };
    };
    type Item = ReturnType<typeof toItem>;
    const visible = (i: Item) =>
      isTaskManager(role) ||
      i.canChange ||
      i.people.some((p) => p.id === userId);
    const byDay = (a: Item, b: Item) =>
      String(a.date).localeCompare(String(b.date)) ||
      String(a.stepName).localeCompare(String(b.stepName)) ||
      a.order - b.order;
    const items = rows.map(toItem).filter(visible).sort(byDay);
    const missed = missedRows.map(toItem).filter(visible).sort(byDay);

    // Plan vs actual per day: planned, done on the day, done later, still open, missed.
    const summary: Record<
      string,
      {
        planned: number;
        done: number;
        doneLater: number;
        skipped: number;
        open: number;
        missed: number;
      }
    > = {};
    for (const i of items) {
      const d = String(i.date);
      const row = (summary[d] ??= {
        planned: 0,
        done: 0,
        doneLater: 0,
        skipped: 0,
        open: 0,
        missed: 0,
      });
      row.planned += 1;
      if (i.status === 'done') {
        if (i.doneOnDay) row.done += 1;
        else row.doneLater += 1;
      } else if (i.status === 'skipped') row.skipped += 1;
      else if (i.missed) row.missed += 1;
      else row.open += 1;
    }
    // Load per step per day against its daily limit (all planned work, not only visible).
    const stepIds = [...new Set(rows.map((r) => r.stepId).filter(Boolean))];
    const limits = stepIds.length
      ? await this.db
          .select({ id: processSteps.id, dailyLimit: processSteps.dailyLimit })
          .from(processSteps)
          .where(inArray(processSteps.id, stepIds as string[]))
      : [];
    const limitOf = new Map(limits.map((l) => [l.id, l.dailyLimit]));
    const loadBy = new Map<
      string,
      {
        stepId: string;
        stepName: string;
        chainName: string;
        dailyLimit: number | null;
        days: Record<string, number>;
      }
    >();
    for (const r of rows) {
      if (!r.stepId || r.status === 'skipped') continue;
      const l =
        loadBy.get(r.stepId) ??
        loadBy
          .set(r.stepId, {
            stepId: r.stepId,
            stepName: r.stepName,
            chainName: r.chainName,
            dailyLimit: limitOf.get(r.stepId) ?? null,
            days: {},
          })
          .get(r.stepId)!;
      const d = String(r.plannedFor);
      l.days[d] = (l.days[d] ?? 0) + 1;
    }
    const load = [...loadBy.values()].sort(
      (a, b) =>
        a.chainName.localeCompare(b.chainName) ||
        a.stepName.localeCompare(b.stepName),
    );
    return { from, to, today, items, summary, missed, load };
  }

  /**
   * Open work nobody started, at any step of any chain, that this person may plan
   * (owner / admin / manager: all; a step's planners: that step). For plan-open.
   */
  async openWork(orgId: string, userId: string, role: string) {
    const rows = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        metadata: tasks.metadata,
        dueAt: tasks.dueAt,
        priority: tasks.priority,
        assignedToId: tasks.assignedToId,
        candidateUserIds: tasks.candidateUserIds,
        createdAt: tasks.createdAt,
        instanceId: tasks.processInstanceId,
        subjectSubmissionId: processInstances.subjectSubmissionId,
        step: processSteps,
        chainName: processTemplates.name,
        templateId: processTemplates.id,
        startFormId: processTemplates.startFormId,
        infoFields: processTemplates.infoFields,
        subjectKeyField: processTemplates.subjectKeyField,
      })
      .from(tasks)
      .innerJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .innerJoin(
        processTemplates,
        eq(processTemplates.id, processSteps.templateId),
      )
      .innerJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          eq(tasks.status, 'todo'),
          isNull(tasks.deletedAt),
          eq(processInstances.status, 'running'),
          sql`${tasks.metadata}->'planned' IS NULL`,
          sql`${tasks.metadata}->'plan' IS NULL`,
          sql`${tasks.metadata}->'claim' IS NULL`,
          sql`${tasks.metadata}->'decision' IS NULL`,
          sql`${tasks.metadata}->'hold' IS NULL`,
        ),
      )
      .orderBy(asc(tasks.createdAt))
      .limit(3000);
    const mine = rows.filter((r) => this.engine.canPlan(r.step, userId, role));
    const path = await this.paths(mine);
    const info = await this.infoOf(mine);
    const names = await this.names(
      mine.flatMap((r) => [
        ...(r.candidateUserIds ?? []),
        ...(r.assignedToId ? [r.assignedToId] : []),
      ]),
    );
    return {
      items: mine.map((r) => {
        const ids = r.candidateUserIds?.length
          ? r.candidateUserIds
          : r.assignedToId
            ? [r.assignedToId]
            : [];
        return {
          taskId: r.id,
          title: r.title,
          number:
            typeof r.metadata?.blockNumber === 'string'
              ? r.metadata.blockNumber
              : null,
          chainName: r.chainName,
          templateId: r.templateId,
          stepId: r.step.id,
          stepName: r.step.name,
          dailyLimit: r.step.dailyLimit ?? null,
          dueAt: r.dueAt,
          urgent: r.priority === 'urgent',
          people: ids.map((id) => ({ id, name: names.get(id) ?? '' })),
          stepPeople: r.step.assigneeUserIds,
          openedAt: r.createdAt,
          info: info.get(r.id) ?? [],
          path: path.get(r.id) ?? { done: [], next: [] },
        };
      }),
    };
  }

  /** Where each open item came from (closed steps with dates) and where it goes next (chain order). */
  private async paths(
    rows: {
      id: string;
      instanceId: string | null;
      templateId: string;
      step: { id: string; seq: number };
    }[],
  ) {
    const out = new Map<
      string,
      { done: { stepName: string; at: string | null }[]; next: string[] }
    >();
    const instanceIds = [
      ...new Set(rows.map((r) => r.instanceId).filter((x): x is string => !!x)),
    ];
    if (!instanceIds.length) return out;
    const closed = await this.db
      .select({
        instanceId: tasks.processInstanceId,
        stepName: processSteps.name,
        at: tasks.completedAt,
      })
      .from(tasks)
      .innerJoin(processSteps, eq(processSteps.id, tasks.processStepId))
      .where(
        and(
          inArray(tasks.processInstanceId, instanceIds),
          eq(tasks.status, 'done'),
          isNull(tasks.deletedAt),
        ),
      )
      .orderBy(asc(tasks.completedAt));
    const templateIds = [...new Set(rows.map((r) => r.templateId))];
    const steps = await this.db
      .select({
        templateId: processSteps.templateId,
        name: processSteps.name,
        seq: processSteps.seq,
        active: processSteps.active,
      })
      .from(processSteps)
      .where(inArray(processSteps.templateId, templateIds))
      .orderBy(asc(processSteps.seq));
    for (const r of rows) {
      out.set(r.id, {
        done: closed
          .filter((c) => c.instanceId === r.instanceId)
          .map((c) => ({
            stepName: c.stepName,
            at: c.at ? c.at.toISOString() : null,
          })),
        next: steps
          .filter(
            (s) =>
              s.templateId === r.templateId && s.active && s.seq > r.step.seq,
          )
          .map((s) => s.name),
      });
    }
    return out;
  }

  /** Each item's info answers (the chain's info fields from its start form). */
  private async infoOf(
    rows: {
      id: string;
      subjectSubmissionId: string | null;
      startFormId: string | null;
      infoFields: string[] | null;
      subjectKeyField: string | null;
    }[],
  ) {
    const out = new Map<
      string,
      { key: string; label: string; value: string }[]
    >();
    const subIds = [
      ...new Set(
        rows.map((r) => r.subjectSubmissionId).filter((x): x is string => !!x),
      ),
    ];
    const formIds = [
      ...new Set(
        rows.map((r) => r.startFormId).filter((x): x is string => !!x),
      ),
    ];
    if (!subIds.length) return out;
    const subs = await this.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
      })
      .from(opsFormSubmissions)
      .where(inArray(opsFormSubmissions.id, subIds));
    const forms = formIds.length
      ? await this.db
          .select({ id: opsForms.id, fields: opsForms.fields })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      : [];
    const payloadOf = new Map(subs.map((x) => [x.id, x.payload ?? {}]));
    for (const r of rows) {
      const payload =
        (r.subjectSubmissionId && payloadOf.get(r.subjectSubmissionId)) || {};
      const labels = new Map(
        (forms.find((f) => f.id === r.startFormId)?.fields ?? []).map((f) => [
          f.key,
          f.label ?? f.key,
        ]),
      );
      out.set(
        r.id,
        (r.infoFields ?? [])
          .filter((k) => k !== r.subjectKeyField)
          .map((key) => ({
            key,
            label: labels.get(key) ?? key,
            value: scalar(payload[key]) ?? '',
          }))
          .filter((i) => i.value),
      );
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Scheduler
  // -------------------------------------------------------------------------

  /** Once a day: planners hear about items that waited past the step's days. */
  async remindWaiting(orgId: string, settings: TaskEngineSettings, now: Date) {
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const local = zonedParts(now, timeZone);
    const [hh, mm] = settings.alerts.morningDigestAt.split(':').map(Number);
    // After the morning list, so it reads as part of the day's work.
    if (local.hour * 60 + local.minute < hh * 60 + mm) return;
    const today = zonedDateKey(now, timeZone);
    const steps = (await this.planningSteps(orgId)).filter(
      (r) => readPlanning(r.step)!.remindAfterDays != null,
    );
    let ladder:
      Awaited<ReturnType<TaskEngineSettingsService['ladder']>> | undefined;
    for (const { step } of steps) {
      const days = readPlanning(step)!.remindAfterDays!;
      const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString();
      const due = await this.db
        .select({ id: tasks.id, metadata: tasks.metadata })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, orgId),
            eq(tasks.processStepId, step.id),
            eq(tasks.status, 'on_hold'),
            isNull(tasks.deletedAt),
            sql`${tasks.metadata}->'plan' IS NOT NULL`,
            sql`(${tasks.metadata}->'plan'->>'since') <= ${cutoff}`,
            sql`coalesce(${tasks.metadata}->'plan'->>'remindedOn', '') <> ${today}`,
          ),
        )
        .limit(2000);
      if (!due.length) continue;
      for (const t of due) {
        const plan = readPlanWait(t.metadata)!;
        await this.db
          .update(tasks)
          .set({
            metadata: {
              ...(t.metadata as Record<string, unknown>),
              plan: { ...plan, remindedOn: today },
            },
          })
          .where(eq(tasks.id, t.id));
      }
      await this.db.insert(taskEvents).values({
        organizationId: orgId,
        event: 'plan_reminded',
        data: { stepKey: step.key, count: due.length, days },
      });
      const to = await this.awayAware(orgId, settings, plannersOf(step), today);
      // The step's chain decides WhatsApp (alerts.late can be on / off per chain).
      ladder ??= await this.settingsService.ladder(orgId);
      const chainSettings = ladder.resolve({
        templateId: step.templateId,
      }).settings;
      try {
        await this.notifier.notify(
          { orgId, settings: chainSettings, timeZone, now },
          to,
          {
            title: (lang) => tr(lang, 'planning.reminderTitle'),
            text: (lang) =>
              tr(lang, 'planning.reminderText', {
                step: step.name,
                n: due.length,
                days,
              }),
            channels: chainSettings.alerts.late
              ? ['inapp', 'whatsapp']
              : ['inapp'],
            kind: 'planning',
          },
        );
      } catch (err: any) {
        this.logger.warn(`Planning reminder not sent: ${err?.message || err}`);
      }
    }
  }

  /** Planners not on leave; all away (or none set) → their backups, else the owners. */
  private async awayAware(
    orgId: string,
    settings: TaskEngineSettings,
    planners: string[],
    today: string,
  ): Promise<string[]> {
    const leave = (id: string) =>
      settings.leaves.find(
        (l) => l.userId === id && l.from <= today && today <= l.to,
      );
    const here = planners.filter((id) => !leave(id));
    if (here.length) return here;
    const backups = planners
      .map((id) => leave(id)?.backupUserId)
      .filter((x): x is string => !!x);
    if (backups.length) return [...new Set(backups)];
    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.role, 'owner'),
        ),
      );
    return owners.map((o) => o.userId);
  }

  /** At the evening summary time: each person hears what is planned for them tomorrow. */
  async tellTomorrow(orgId: string, settings: TaskEngineSettings, now: Date) {
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const local = zonedParts(now, timeZone);
    const [hh, mm] = settings.alerts.eveningSummaryAt.split(':').map(Number);
    if (local.hour * 60 + local.minute < hh * 60 + mm) return;
    const today = zonedDateKey(now, timeZone);
    const tomorrow = addDaysToKey(today, 1);
    const rows = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        metadata: tasks.metadata,
        assignedToId: tasks.assignedToId,
        candidateUserIds: tasks.candidateUserIds,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.plannedFor, tomorrow),
          eq(tasks.status, 'on_hold'),
          isNull(tasks.deletedAt),
          sql`(${tasks.metadata}->'planned'->>'waiting') = 'true'`,
          sql`coalesce(${tasks.metadata}->'planned'->>'toldOn', '') <> ${today}`,
        ),
      )
      .limit(2000);
    if (!rows.length) return;
    const perPerson = new Map<string, string[]>();
    for (const r of rows) {
      const ids = r.candidateUserIds?.length
        ? r.candidateUserIds
        : r.assignedToId
          ? [r.assignedToId]
          : [];
      const label =
        typeof r.metadata?.blockNumber === 'string'
          ? r.metadata.blockNumber
          : r.title;
      for (const id of ids)
        perPerson.set(id, [...(perPerson.get(id) ?? []), label]);
      await this.db
        .update(tasks)
        .set({
          metadata: {
            ...(r.metadata as Record<string, unknown>),
            planned: {
              ...(r.metadata?.planned as Record<string, unknown>),
              toldOn: today,
            },
          },
        })
        .where(eq(tasks.id, r.id));
    }
    for (const [userId, list] of perPerson) {
      try {
        await this.notifier.notify(
          { orgId, settings, timeZone, now },
          [userId],
          {
            title: (lang) => tr(lang, 'planning.tomorrowTitle'),
            text: (lang) =>
              tr(lang, 'planning.tomorrowText', {
                n: list.length,
                list: list.slice(0, 12).join(', '),
              }),
            channels: ['inapp'],
            kind: 'planning',
          },
        );
      } catch (err: any) {
        this.logger.warn(`Tomorrow's plan not sent: ${err?.message || err}`);
      }
    }
  }

  /** Scheduler tick for one org: open today's planned work, claims, reminders. */
  async tick(orgId: string, settings: TaskEngineSettings, now: Date) {
    await this.engine.openPlannedTasks(orgId, now);
    await this.engine.releaseExpiredClaims(orgId, now);
    await this.remindWaiting(orgId, settings, now);
    await this.tellTomorrow(orgId, settings, now);
  }

  /** Settings for callers that only have the org (MCP). */
  settingsFor(orgId: string) {
    return this.settingsService.get(orgId);
  }
}
