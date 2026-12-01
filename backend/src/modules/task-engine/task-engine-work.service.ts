import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  forwardRef,
  NotFoundException,
} from '@nestjs/common';
import { canBeDoneFor, type OnBehalfRecord } from './utils/on-behalf.util.js';
import {
  activeClaim,
  readClaim,
  readPlanned,
} from './utils/planning.util.js';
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
  or,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { leads } from '../../core/database/schema/leads.js';
import {
  opsForms,
  opsFormSubmissions,
  type OpsFieldDefinition,
} from '../../core/database/schema/operations.js';
import {
  PROCESS_END,
  PROCESS_STOP,
  checklistTemplates,
  processInstances,
  workGroups,
  processSteps,
  processTemplates,
  type TaskEngineLanguage,
  type TaskEngineSettings,
  type TaskEngineWorkerButtons,
} from '../../core/database/schema/task_engine.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedDateKey,
  zonedParts,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { blockPrefill, enforceLocked, lockedFormView } from './utils/worker-form.util.js';
import { walkLookupFields } from '../operations/forms/lookup-answer-pull.util.js';
import { readDelegationFlow } from './utils/delegation-flow.util.js';
import { isMcpGivenTask, mcpGivenTaskSql } from './utils/mcp-given.util.js';
import { FMS_TASK_TYPE, HELP_SLIP_TASK_TYPE } from './task-engine.service.js';
import { canActOnTask, isTaskManager } from './utils/access.util.js';
import { loadTeamPowers, taskInPeople } from './utils/team-powers.util.js';
import { evaluateNextRules, stepPathAhead } from './utils/rules.util.js';
import { hoursLate } from './utils/sla.util.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import { TeError, lateLabelIn, tr } from './i18n/translate.js';
import { decisionOptions, readDecisionMeta } from './utils/decision.util.js';
import { holdAllowed } from './utils/hold.util.js';
import { scoreColour, weekScore, weekStart } from './utils/score.util.js';
import { delegationColour } from './utils/delegation.util.js';
import { groupPaths } from './utils/groups.util.js';
import { scopeFor } from './utils/group-scope.util.js';
import {
  isNotRequiredOpen,
  notRequiredDeciders,
  readNotRequired,
} from './utils/not-required.util.js';

const OPEN = ['todo', 'in_progress', 'blocked'] as const;
/** Mera kaam is a phone list — a sales desk with hundreds of follow-ups gets the first ones. */
const MY_WORK_LIMIT = 300;

type Task = typeof tasks.$inferSelect;

function scalar(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  if (typeof value === 'object' && !Array.isArray(value)) {
    const v =
      (value as Record<string, unknown>).value ??
      (value as Record<string, unknown>).label;
    return typeof v === 'string' || typeof v === 'number' ? String(v) : null;
  }
  return null;
}

/**
 * Read side for workers (Mera kaam, task drawer) plus the kitting tick.
 * Everything a worker needs to act on one task in one call, no rupee anywhere.
 */
@Injectable()
export class TaskEngineWorkService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly language: TaskEngineLanguageService,
    private readonly opsForms: OpsFormsService,
    @Optional()
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly taskService?: {
      completeTaskById(
        orgId: string,
        userId: string,
        role: string,
        taskId: string,
        body: { formSubmissionId?: string },
      ): Promise<unknown>;
    },
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** Whether this org runs any chain or checklist — the sidebar shows "Mera kaam" only then. */
  async status(orgId: string) {
    const [chains, checklists] = await Promise.all([
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(processTemplates)
        .where(
          and(
            eq(processTemplates.organizationId, orgId),
            eq(processTemplates.active, true),
            isNull(processTemplates.deletedAt),
          ),
        ),
      this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(checklistTemplates)
        .where(
          and(
            eq(checklistTemplates.organizationId, orgId),
            eq(checklistTemplates.active, true),
            isNull(checklistTemplates.deletedAt),
          ),
        ),
    ]);
    if ((chains[0]?.n ?? 0) > 0 || (checklists[0]?.n ?? 0) > 0)
      return { active: true };
    // An org that only gives delegations still needs the work cards (Done sheet,
    // updates, more time).
    const [delegation] = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          or(eq(tasks.workKind, 'delegation'), mcpGivenTaskSql),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    return { active: !!delegation };
  }

  // -------------------------------------------------------------------------
  // Mera kaam
  // -------------------------------------------------------------------------

  /** viewerId: who is looking (a PC opening someone's work) — labels in their language. */
  async myWork(
    orgId: string,
    userId: string,
    role: string,
    viewerId: string = userId,
  ) {
    const now = new Date();
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const settings = await this.settingsService.get(orgId);
    const mine = or(
      eq(tasks.assignedToId, userId),
      sql`${tasks.candidateUserIds} @> ${JSON.stringify([userId])}::jsonb`,
    );
    // Every kind of work assigned to me; sales follow-ups only with a due time.
    const open = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          or(
            and(
              sql`${tasks.workKind} IS NOT NULL`,
              or(sql`${tasks.workKind} <> 'lead'`, sql`${tasks.dueAt} IS NOT NULL`),
            ),
            mcpGivenTaskSql,
          ),
          mine,
        ),
      )
      .orderBy(asc(tasks.dueAt))
      .limit(MY_WORK_LIMIT);

    // An MCP-given task gets the delegation card (Done, Update, more time, Help slip).
    const work = open
      .filter((t) => t.workKind !== 'help_slip')
      .map((t) => (isMcpGivenTask(t) ? { ...t, workKind: 'delegation' as const } : t));
    const slips = open.filter((t) => t.workKind === 'help_slip');
    const lang = await this.language.forUser(orgId, viewerId);
    // Each chain's own worker buttons (names, hidden ones, new date, pin to top).
    const ladder = await this.settingsService.ladder(orgId);
    const unsorted = await this.cards(
      work,
      now,
      timeZone,
      settings.delegation,
      lang,
      (templateId) => ladder.resolve({ templateId }).settings.workerButtons,
    );
    // Pinned chains first; otherwise the order stays as it was (soonest due first).
    const cards = [
      ...unsorted.filter((c) => c.pinned),
      ...unsorted.filter((c) => !c.pinned),
    ];

    const today = zonedDateKey(now, timeZone);
    const [y, m, d] = today.split('-').map(Number);
    const startOfDay = zonedWallToUtc(y, m, d, 0, 0, timeZone);
    const endOfDay = zonedWallToUtc(y, m, d, 23, 59, timeZone, 59);
    const week = weekStart(now, timeZone, settings.score.weekStartsOn);

    // This week so far: due since the week began, plus older work finished this week.
    const weekRows = await this.db
      .select({
        workKind: tasks.workKind,
        status: tasks.status,
        dueAt: tasks.dueAt,
        completedAt: tasks.completedAt,
        notRequired: sql<
          string | null
        >`${tasks.metadata}->'notRequired'->>'status'`,
        completedReason: tasks.completedReason,
        graceMinutes: sql<
          number | null
        >`(${tasks.metadata}->>'graceMinutes')::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          isNull(tasks.deletedAt),
          sql`${tasks.workKind} IS NOT NULL AND ${tasks.workKind} <> 'help_slip'`,
          mine,
          or(
            and(gte(tasks.dueAt, week.at), lte(tasks.dueAt, now)),
            and(lt(tasks.dueAt, week.at), gte(tasks.completedAt, week.at)),
          ),
        ),
      );
    const score = weekScore(weekRows, settings.score, week.at, now);
    const dueToday = await this.db
      .select({ status: tasks.status })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          isNull(tasks.deletedAt),
          sql`${tasks.workKind} IS NOT NULL AND ${tasks.workKind} <> 'help_slip'`,
          mine,
          gte(tasks.dueAt, startOfDay),
          lte(tasks.dueAt, endOfDay),
        ),
      );

    // For the PC (or whoever Rules setup names): "Not required" waiting for an OK.
    const deciders = notRequiredDeciders(settings);
    const canDecide =
      deciders.includes(userId) || (!deciders.length && isTaskManager(role));
    const nrRows = canDecide
      ? await this.db
          .select()
          .from(tasks)
          .where(
            and(
              eq(tasks.organizationId, orgId),
              eq(tasks.taskType, FMS_TASK_TYPE),
              isNull(tasks.deletedAt),
              sql`${tasks.metadata}->'notRequired'->>'status' IN ('pending', 'escalated')`,
            ),
          )
          .orderBy(asc(tasks.updatedAt))
          .limit(50)
      : [];
    const nrNames = await this.peopleNames(
      nrRows
        .map((t) => readNotRequired(t.metadata)?.by)
        .filter((x): x is string => !!x),
    );

    return {
      counts: {
        late: cards.filter((c) => c.isLate).length,
        today: cards.filter(
          (c) => !c.isLate && c.dueAt && new Date(c.dueAt) <= endOfDay,
        ).length,
        upcoming: cards.filter(
          (c) => !c.isLate && (!c.dueAt || new Date(c.dueAt) > endOfDay),
        ).length,
        blocked: cards.filter((c) => c.status === 'blocked').length,
        dueToday: dueToday.length,
        doneToday: dueToday.filter((t) => t.status === 'done').length,
        helpSlipsOpen: slips.length,
      },
      week: {
        start: week.key,
        plan: score.plan,
        done: score.done,
        late: score.late,
        notDonePct: score.notDonePct,
        latePct: score.latePct,
        colour: scoreColour(score.notDonePct, settings.score.thresholds),
        lateColour: scoreColour(score.latePct, settings.score.thresholds),
      },
      tasks: cards,
      helpSlips: slips.map((s) => {
        const meta = (s.metadata as Record<string, unknown>) ?? {};
        const v2 = meta.helpSlip as
          | { problem?: string; solutions?: string[]; category?: string | null }
          | undefined;
        return {
          id: s.id,
          title: s.title,
          description: s.description,
          // Help Slip v2: the doer's problem and own solutions to pick from.
          problem: v2?.problem ?? null,
          solutions: Array.isArray(v2?.solutions) ? v2.solutions : null,
          categoryLabel: v2?.category ?? null,
          raisedByName:
            typeof meta.raisedByName === 'string' ? meta.raisedByName : null,
          parentTaskId:
            typeof meta.parentTaskId === 'string' ? meta.parentTaskId : null,
          createdAt: s.createdAt,
          dueAt: s.dueAt,
          isLate: Boolean(s.dueAt && s.dueAt < now),
        };
      }),
      notRequiredPending: nrRows.map((t) => {
        const nr = readNotRequired(t.metadata)!;
        return {
          taskId: t.id,
          title: t.title,
          reason: nr.reason,
          note: nr.note ?? null,
          byName: nrNames[nr.by] ?? 'Team',
          at: nr.at,
          status: nr.status,
          movedOn: nr.movedOn,
        };
      }),
      canDecideNotRequired: canDecide,
      cameraOnly: settings.proof.cameraOnly,
      groups: await this.groupsOf(orgId, cards),
      endOfDay,
    };
  }

  /**
   * The owner groups these cards are in (and their parents), for the filter on
   * top of Mera kaam. `includes` = the group and its sub-groups: a card is in
   * the group when one of its groupIds is in it.
   */
  private async groupsOf(orgId: string, cards: { groupIds: string[] }[]) {
    const direct = new Set(cards.flatMap((c) => c.groupIds));
    if (!direct.size) return [];
    const rows = await this.db
      .select({
        id: workGroups.id,
        name: workGroups.name,
        color: workGroups.color,
        parentId: workGroups.parentId,
      })
      .from(workGroups)
      .where(
        and(eq(workGroups.organizationId, orgId), isNull(workGroups.deletedAt)),
      )
      .orderBy(asc(workGroups.sortOrder), asc(workGroups.name));
    const paths = groupPaths(rows);
    const used = new Set<string>();
    for (const id of direct) {
      let cur = rows.find((g) => g.id === id);
      for (let i = 0; cur && i < 20; i += 1) {
        used.add(cur.id);
        cur = cur.parentId
          ? rows.find((g) => g.id === cur!.parentId)
          : undefined;
      }
    }
    return rows
      .filter((g) => used.has(g.id))
      .map((g) => ({
        id: g.id,
        name: paths.get(g.id) ?? g.name,
        color: g.color,
        includes: scopeFor(rows, g.id)?.ids ?? [g.id],
      }));
  }

  /**
   * Card rows for every kind of work. Chain steps add the item's label and number,
   * the start form's info fields (whatever the owner picked), arrival, and the last
   * step done and by whom; delegations add who gave them; leads add the lead.
   */
  private async cards(
    list: Task[],
    now: Date,
    timeZone: string,
    delegationRules: TaskEngineSettings['delegation'],
    lang: TaskEngineLanguage,
    buttonsOf: (templateId: string) => TaskEngineWorkerButtons,
  ) {
    if (!list.length) return [];
    const instanceIds = [
      ...new Set(
        list.map((t) => t.processInstanceId).filter((x): x is string => !!x),
      ),
    ];
    const instances = instanceIds.length
      ? await this.db
          .select()
          .from(processInstances)
          .where(inArray(processInstances.id, instanceIds))
      : [];
    const templateIds = [...new Set(instances.map((i) => i.templateId))];
    const templates = templateIds.length
      ? await this.db
          .select({
            id: processTemplates.id,
            name: processTemplates.name,
            subjectLabel: processTemplates.subjectLabel,
            subjectKeyField: processTemplates.subjectKeyField,
            infoFields: processTemplates.infoFields,
            groupIds: processTemplates.groupIds,
            startFormId: processTemplates.startFormId,
          })
          .from(processTemplates)
          .where(inArray(processTemplates.id, templateIds))
      : [];
    // Question labels on each chain's start form, so card details read "Quality: Botticino".
    const startFormIds = [
      ...new Set(
        templates.map((t) => t.startFormId).filter((x): x is string => !!x),
      ),
    ];
    const startForms = startFormIds.length
      ? await this.db
          .select({ id: opsForms.id, fields: opsForms.fields })
          .from(opsForms)
          .where(inArray(opsForms.id, startFormIds))
      : [];
    const labelsByForm = new Map(
      startForms.map((f) => [
        f.id,
        new Map((f.fields ?? []).map((q) => [q.key, q.label || q.key])),
      ]),
    );
    // Owner groups of each checklist, for the group filter.
    const checklistIds = [
      ...new Set(
        list.map((t) => t.checklistId).filter((x): x is string => !!x),
      ),
    ];
    const checklistRows = checklistIds.length
      ? await this.db
          .select({
            id: checklistTemplates.id,
            groupIds: checklistTemplates.groupIds,
          })
          .from(checklistTemplates)
          .where(inArray(checklistTemplates.id, checklistIds))
      : [];
    const checklistGroups = new Map(
      checklistRows.map((c) => [c.id, c.groupIds ?? []]),
    );
    const subIds = instances
      .map((i) => i.subjectSubmissionId)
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
    const stepIds = [
      ...new Set(
        list.map((t) => t.processStepId).filter((x): x is string => !!x),
      ),
    ];
    const steps = stepIds.length
      ? await this.db
          .select({
            id: processSteps.id,
            name: processSteps.name,
            key: processSteps.key,
            skipMode: processSteps.skipMode,
            claimHours: processSteps.claimHours,
            templateId: processSteps.templateId,
            nextRules: processSteps.nextRules,
            instructions: processSteps.instructions,
          })
          .from(processSteps)
          .where(inArray(processSteps.id, stepIds))
      : [];
    // "Who is next": the steps this step can lead to, with their people.
    const chainTemplateIds = [...new Set(steps.map((s) => s.templateId))];
    const chainSteps = chainTemplateIds.length
      ? await this.db
          .select({
            templateId: processSteps.templateId,
            key: processSteps.key,
            name: processSteps.name,
            assigneeUserIds: processSteps.assigneeUserIds,
          })
          .from(processSteps)
          .where(
            and(
              inArray(processSteps.templateId, chainTemplateIds),
              eq(processSteps.active, true),
            ),
          )
      : [];
    const nextPeople = await this.peopleNames(
      chainSteps.flatMap((c) => c.assigneeUserIds ?? []),
    );
    // Last step closed on each item, for "Dressing hua 11 Oct (Ajay ji)".
    const lastDone = instanceIds.length
      ? await this.db.execute<{
          instance_id: string;
          title: string;
          completed_at: Date;
          status: string;
          name: string | null;
        }>(sql`
          SELECT DISTINCT ON (t.process_instance_id)
            t.process_instance_id AS instance_id, t.title, t.completed_at, t.status, u.name
          FROM tasks t LEFT JOIN users u ON u.id = t.assigned_to_id
          WHERE t.process_instance_id IN (${sql.join(
            instanceIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})
            AND t.status IN ('done', 'skipped') AND t.deleted_at IS NULL
          ORDER BY t.process_instance_id, t.completed_at DESC`)
      : [];
    const lastByInstance = new Map(
      [
        ...(lastDone as unknown as {
          instance_id: string;
          title: string;
          completed_at: Date;
          status: string;
          name: string | null;
        }[]),
      ].map((r) => [r.instance_id, r]),
    );
    const leadIds = [
      ...new Set(list.map((t) => t.leadId).filter((x): x is string => !!x)),
    ];
    const leadRows = leadIds.length
      ? await this.db
          .select({ id: leads.id, name: leads.name, phone: leads.phone })
          .from(leads)
          .where(inArray(leads.id, leadIds))
      : [];
    const givers = await this.peopleNames(
      list
        .flatMap((t) => [
          t.metadata?.createdById,
          readClaim(t.metadata)?.by,
          t.assignedToId,
          ...(t.candidateUserIds ?? []),
        ])
        .filter((x): x is string => typeof x === 'string'),
    );
    // The newest help slip raised on each card: its status shows on the card
    // ("waiting for an answer" / "Answer: Sol. 2") instead of a separate list.
    const slipRows = await this.db
      .select({
        id: tasks.id,
        parentTaskId: sql<string>`${tasks.metadata}->>'parentTaskId'`,
        status: tasks.status,
        createdAt: tasks.createdAt,
        completedAt: tasks.completedAt,
        helpSlip: sql<Record<string, unknown> | null>`${tasks.metadata}->'helpSlip'`,
        resolution: sql<string | null>`${tasks.metadata}->>'resolution'`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.taskType, 'help_slip'),
          isNull(tasks.deletedAt),
          inArray(
            sql`${tasks.metadata}->>'parentTaskId'`,
            list.map((t) => t.id),
          ),
        ),
      )
      .orderBy(desc(tasks.createdAt));
    const slipByParent = new Map<string, (typeof slipRows)[number]>();
    for (const r of slipRows) {
      if (!slipByParent.has(r.parentTaskId)) slipByParent.set(r.parentTaskId, r);
    }
    const instanceById = new Map(instances.map((i) => [i.id, i]));
    const templateById = new Map(templates.map((t) => [t.id, t]));
    const payloadBySub = new Map(subs.map((s) => [s.id, s.payload ?? {}]));
    const stepById = new Map(steps.map((s) => [s.id, s]));
    const leadById = new Map(leadRows.map((l) => [l.id, l]));

    return list.map((t) => {
      const instance = t.processInstanceId
        ? instanceById.get(t.processInstanceId)
        : undefined;
      const template = instance
        ? templateById.get(instance.templateId)
        : undefined;
      const payload = instance?.subjectSubmissionId
        ? (payloadBySub.get(instance.subjectSubmissionId) ?? {})
        : {};
      const meta = (t.metadata as Record<string, unknown>) ?? {};
      const last = instance ? lastByInstance.get(instance.id) : undefined;
      const late = hoursLate(t.dueAt, now);
      const step = stepById.get(t.processStepId ?? '');
      const nr = readNotRequired(meta);
      const lead = t.leadId ? leadById.get(t.leadId) : undefined;
      const giver =
        typeof meta.createdById === 'string' ? meta.createdById : null;
      const slip = slipByParent.get(t.id);
      const slipMeta = (slip?.helpSlip ?? {}) as Record<string, unknown>;
      const chosen =
        typeof slipMeta.chosen === 'number' ? slipMeta.chosen : null;
      const solutions = Array.isArray(slipMeta.solutions)
        ? (slipMeta.solutions as string[])
        : [];
      const buttons =
        t.workKind === 'fms' && template ? buttonsOf(template.id) : null;
      return {
        id: t.id,
        kind: t.workKind as string,
        title: t.title,
        description:
          t.workKind === 'fms' || t.workKind === 'checklist'
            ? null
            : t.description,
        stepName: step?.name ?? null,
        chainName: template?.name ?? null,
        groupIds: template
          ? (template.groupIds ?? [])
          : t.checklistId
            ? (checklistGroups.get(t.checklistId) ?? [])
            : Array.isArray(meta.groupIds)
              ? (meta.groupIds as string[])
              : [],
        subjectLabel: template?.subjectLabel ?? null,
        blockNumber:
          typeof meta.blockNumber === 'string' ? meta.blockNumber : null,
        // The owner's chosen start-form questions, never a hard-coded field.
        info: (template?.infoFields ?? [])
          .filter((key) => key !== template?.subjectKeyField)
          .map((key) => scalar(payload[key]))
          .filter((v): v is string => !!v)
          .slice(0, 2),
        // Every info question the owner picked, with its label (older apps read `info`).
        details: (template?.infoFields ?? [])
          .filter((key) => key !== template?.subjectKeyField)
          .map((key) => ({
            key,
            label:
              labelsByForm.get(template?.startFormId ?? '')?.get(key) ?? key,
            value: scalar(payload[key]),
          }))
          .filter(
            (d): d is { key: string; label: string; value: string } =>
              !!d.value,
          )
          .slice(0, 8),
        arrivedAt: instance?.startedAt ?? null,
        instanceId: instance?.id ?? null,
        status: t.status,
        dueAt: t.dueAt,
        createdAt: t.createdAt,
        isLate: Boolean(t.dueAt && t.dueAt < now),
        lateLabel: t.dueAt && t.dueAt < now ? lateLabelIn(lang, late) : null,
        shared: (t.candidateUserIds?.length ?? 0) > 1,
        proofType: t.proofType ?? 'none',
        // Done = fill a form (a delegation / checklist with a form, or a missing-info fix):
        // the card opens the same form screen as a chain step.
        hasForm:
          !!t.formId ||
          !!(meta.missingInfo as { formId?: string } | undefined)?.formId,
        canSkip:
          t.workKind === 'fms' &&
          step?.skipMode !== 'off' &&
          !meta.sideTask &&
          !meta.decision,
        // Decision at a step: the card asks to choose the next step, not for a form.
        isDecision: !!meta.decision,
        // Planned by a planner: the day, its place in the day's list, lot and shift.
        planned: (() => {
          const p = readPlanned(meta);
          return p
            ? {
                date: p.date,
                order: p.order,
                batch: p.batch,
                shift: p.shift,
                note: p.note,
              }
            : null;
        })(),
        // "I'm doing it": who took this shared task, until when.
        claim: (() => {
          const c = activeClaim(meta, now);
          return c
            ? { by: c.by, name: givers[c.by] ?? null, until: c.until }
            : null;
        })(),
        canClaim:
          t.workKind === 'fms' &&
          step?.claimHours != null &&
          (t.candidateUserIds?.length ?? 0) > 1,
        notRequired:
          nr && isNotRequiredOpen(nr)
            ? { status: nr.status, reason: nr.reason }
            : null,
        sideTask: meta.sideTask === true,
        // Missed task → DoubleTick fallback went to the customer for this task.
        fallbackSentAt: typeof meta.fallbackSentAt === 'string' ? meta.fallbackSentAt : null,
        givenBy: giver ? (givers[giver] ?? null) : null,
        priority: t.priority,
        // Photo / voice / file the giver added (delegation).
        attachments: Array.isArray(meta.attachments)
          ? (meta.attachments as Record<string, unknown>[])
          : [],
        // The owner's names for this chain's buttons, and the ones workers don't see.
        buttons: buttons
          ? { labels: buttons.labels, hidden: buttons.hidden }
          : null,
        // This chain's tasks come first in the list (owner's setting).
        pinned: !!buttons?.pinTop,
        // "New date" on a chain step: the doer asks, the PC says yes or no.
        newDate:
          buttons?.newDate && !buttons.hidden.includes('newDate')
            ? (() => {
                const ask = readDelegationFlow(meta).timeAsk;
                return {
                  canAsk: ask?.state !== 'pending',
                  ask: ask
                    ? {
                        state: ask.state,
                        dueAt: ask.dueAt,
                        reason: ask.reason,
                        note: ask.note ?? null,
                      }
                    : null,
                  changes: t.dueChangeCount ?? 0,
                };
              })()
            : null,
        // Delegation after it is given: what Done asks for, more time, updates, sent back.
        delegationFlow:
          t.workKind === 'delegation'
            ? (() => {
                const f = readDelegationFlow(meta);
                return {
                  remarkOnDone: delegationRules.remarkOnDone,
                  followUpOnDone: delegationRules.followUpOnDone,
                  canAskTime: delegationRules.doerAsksTime,
                  canUpdate: delegationRules.progressUpdates,
                  timeAsk: f.timeAsk
                    ? {
                        state: f.timeAsk.state,
                        dueAt: f.timeAsk.dueAt,
                        reason: f.timeAsk.reason,
                        note: f.timeAsk.note ?? null,
                      }
                    : null,
                  sentBack:
                    f.doneCheck?.state === 'sent_back'
                      ? { note: f.doneCheck.note ?? null, at: f.doneCheck.at }
                      : null,
                  lastUpdate: f.lastUpdate
                    ? { note: f.lastUpdate.note, at: f.lastUpdate.at }
                    : null,
                };
              })()
            : null,
        // Who does this step: everyone it is shared with, else the one assignee.
        doers: (t.candidateUserIds?.length
          ? t.candidateUserIds
          : t.assignedToId
            ? [t.assignedToId]
            : []
        )
          .map((id) => givers[id])
          .filter((n): n is string => !!n)
          .slice(0, 4),
        // The owner's "how to do it" for this step.
        howTo: step?.instructions ?? null,
        // The doer rule that gave this block to the worker ("Category: Granite").
        ruleFacts: (() => {
          const rule = (t.metadata as Record<string, any> | null)?.doerRule;
          if (!rule?.matched || !rule.facts) return null;
          const facts = Object.values(rule.facts as Record<string, string>)
            .filter(Boolean)
            .join(' · ');
          return facts || null;
        })(),
        // The step(s) after this one and who does them (null at the last step).
        next: (() => {
          if (!step) return null;
          const keys = [
            ...new Set((step.nextRules ?? []).map((r) => r.go)),
          ].filter((k) => !k.startsWith('@'));
          const out = keys
            .map((k) =>
              chainSteps.find(
                (c) => c.templateId === step.templateId && c.key === k,
              ),
            )
            .filter((c): c is NonNullable<typeof c> => !!c)
            .slice(0, 3)
            .map((c) => ({
              name: c.name,
              people: (c.assigneeUserIds ?? [])
                .map((id) => nextPeople[id])
                .filter((n): n is string => !!n)
                .slice(0, 3),
            }));
          return out.length ? out : null;
        })(),
        // Where the task was made: 'mcp' (owner's Claude), 'whatsapp' (group), 'app'.
        via:
          typeof meta.via === 'string'
            ? meta.via
            : typeof meta.createdVia === 'string'
              ? meta.createdVia
              : null,
        delegation:
          t.workKind === 'delegation'
            ? {
                colour: delegationColour(
                  {
                    status: t.status,
                    dueAt: t.dueAt,
                    completedAt: t.completedAt,
                    dueChangeCount: t.dueChangeCount,
                  },
                  delegationRules,
                  now,
                ),
                dueChangeCount: t.dueChangeCount,
              }
            : null,
        checklist:
          t.workKind === 'checklist'
            ? {
                frequencyKind:
                  typeof meta.frequencyKind === 'string'
                    ? meta.frequencyKind
                    : null,
                department:
                  typeof meta.department === 'string' ? meta.department : null,
              }
            : null,
        lead: lead
          ? { id: lead.id, name: lead.name ?? lead.phone ?? null }
          : null,
        helpSlip: slip
          ? {
              id: slip.id,
              status: slip.status === 'done' ? 'answered' : 'open',
              problem:
                typeof slipMeta.problem === 'string' ? slipMeta.problem : null,
              chosen,
              answer:
                (chosen && solutions[chosen - 1]) ||
                (typeof slipMeta.answerNote === 'string'
                  ? slipMeta.answerNote
                  : slip.resolution),
              at: slip.completedAt ?? slip.createdAt,
            }
          : null,
        lastStep: last
          ? {
              title: last.title,
              at: last.completed_at,
              by: last.name,
              skipped: last.status === 'skipped',
              day: zonedDateKey(new Date(last.completed_at), timeZone),
            }
          : null,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Task drawer
  // -------------------------------------------------------------------------

  async taskDetail(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
  ) {
    const task = await this.loadTask(orgId, taskId);
    // Own work, a manager, or a team role that may see / fill this member's work.
    if (!canActOnTask(task, userId, role)) {
      const p = await loadTeamPowers(this.db, orgId, userId);
      if (!taskInPeople(task, [...p.seeIds, ...p.fillIds]))
        throw new TeError('task.notYours', {}, 'forbidden');
    }
    const lang = await this.language.forUser(orgId, userId);
    if (
      task.taskType !== FMS_TASK_TYPE ||
      !task.processInstanceId ||
      !task.processStepId
    ) {
      // Any other task that carries a form (or a missing-info fix) opens the same screen.
      const formTask = await this.formTaskDetail(orgId, task, lang);
      if (formTask) return formTask;
      throw new TeError('task.notFound', {}, 'notFound');
    }
    const [instance] = await this.db
      .select()
      .from(processInstances)
      .where(eq(processInstances.id, task.processInstanceId))
      .limit(1);
    if (!instance) throw new TeError('task.chainNotFound', {}, 'notFound');
    const [template] = await this.db
      .select()
      .from(processTemplates)
      .where(eq(processTemplates.id, instance.templateId))
      .limit(1);
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, instance.templateId))
      .orderBy(asc(processSteps.seq));
    const step = steps.find((s) => s.id === task.processStepId);
    if (!template || !step) throw new TeError('task.stepGone', {}, 'notFound');

    // This chain's reasons, rules and calendar (G4 ladder; the org's by default).
    const resolved = await this.settingsService.settingsFor(orgId, {
      templateId: instance.templateId,
    });
    const settings = resolved.settings;
    const now = new Date();
    const meta = (task.metadata as Record<string, unknown>) ?? {};
    const blockNumber =
      typeof meta.blockNumber === 'string' ? meta.blockNumber : '';

    // Forms of this step, each with the block already filled in.
    const formRows = step.formIds.length
      ? await this.db
          .select({
            id: opsForms.id,
            name: opsForms.name,
            fields: opsForms.fields,
            status: opsForms.status,
          })
          .from(opsForms)
          .where(
            and(inArray(opsForms.id, step.formIds), isNull(opsForms.deletedAt)),
          )
      : [];
    // The item card: the owner's info fields, then what this step's item lookups
    // showed as chips or copied in, so nothing is lost when that lookup is hidden.
    const cardKeys = [...template.infoFields];
    for (const f of formRows) {
      walkLookupFields(f.fields ?? [], (field) => {
        if (
          !template.startFormId ||
          field.referenceFormId !== template.startFormId
        )
          return;
        for (const k of [
          ...(field.lookupLabelKeys ?? []),
          ...Object.values(field.lookupFillMap ?? {}),
        ]) {
          const key = k?.trim();
          if (key && key !== template.subjectKeyField && !cardKeys.includes(key))
            cardKeys.push(key);
        }
      });
    }
    const forms = await Promise.all(
      step.formIds
        .map((id) => formRows.find((f) => f.id === id))
        .filter((f): f is (typeof formRows)[number] => Boolean(f))
        .map(async (f) => {
          const fields = f.fields ?? [];
          const base = this.prefill(
            fields,
            template.startFormId,
            template.subjectKeyField,
            instance.subjectSubmissionId,
            blockNumber,
          );
          // The block's answers that its lookups copy in arrive filled, not only on save.
          const prefill = await this.opsForms.applyLookupFill(
            orgId,
            fields,
            base,
          );
          return {
            id: f.id,
            name: f.name,
            published: f.status === 'published',
            prefill,
            ...lockedFormView(fields, base, {
              showsItem: true,
              keys: cardKeys,
            }),
            edit: null as { submissionId: string } | null,
            next: this.nextPreview(steps, step, f.id, lang),
          };
        }),
    );
    const names = await this.peopleNames(
      forms.flatMap((f) => (f.next.kind === 'step' ? f.next.peopleIds : [])),
    );
    const formsOut = forms.map((f) => ({
      ...f,
      next:
        f.next.kind === 'step'
          ? {
              ...f.next,
              people: f.next.peopleIds.map((id) => names[id] ?? 'Team'),
            }
          : f.next,
    }));

    // Block info from the start form, labelled as the owner named the questions.
    const [startSub] = instance.subjectSubmissionId
      ? await this.db
          .select({ payload: opsFormSubmissions.payload })
          .from(opsFormSubmissions)
          .where(eq(opsFormSubmissions.id, instance.subjectSubmissionId))
          .limit(1)
      : [];
    const [startForm] = template.startFormId
      ? await this.db
          .select({ fields: opsForms.fields })
          .from(opsForms)
          .where(eq(opsForms.id, template.startFormId))
          .limit(1)
      : [];
    const labels = new Map<string, string>();
    const walk = (list: OpsFieldDefinition[] | undefined) => {
      for (const f of list ?? []) {
        if (f.key) labels.set(f.key, f.label?.trim() || f.key);
        walk(f.fields);
      }
    };
    walk(startForm?.fields ?? []);
    const startPayload = startSub?.payload ?? {};
    const info = cardKeys
      .map((key) => ({
        key,
        label: labels.get(key) ?? key,
        value: scalar(startPayload[key]),
      }))
      .filter((row) => row.value);

    const activeSteps = steps.filter((s) => s.active);
    const stepLabel = (key: string) =>
      key === '@end'
        ? tr(lang, 'decision.end')
        : key === '@stop'
          ? tr(lang, 'decision.stop')
          : (steps.find((s) => s.key === key)?.name ?? key);

    // A decision task: the choices, the suggested one, and the answers it was based on.
    const decisionMeta = readDecisionMeta(meta);
    let decision: {
      suggested: string | null;
      options: {
        key: string;
        name: string;
        suggested: boolean;
        back: boolean;
      }[];
      answers: { label: string; value: string }[];
      autoAt: string | null;
    } | null = null;
    if (decisionMeta) {
      const answers: { label: string; value: string }[] = [];
      if (decisionMeta.formSubmissionId) {
        const [sub] = await this.db
          .select({
            payload: opsFormSubmissions.payload,
            formId: opsFormSubmissions.formId,
          })
          .from(opsFormSubmissions)
          .where(eq(opsFormSubmissions.id, decisionMeta.formSubmissionId))
          .limit(1);
        if (sub) {
          const [form] = await this.db
            .select({ fields: opsForms.fields })
            .from(opsForms)
            .where(eq(opsForms.id, sub.formId))
            .limit(1);
          const flat: OpsFieldDefinition[] = [];
          const collect = (list: OpsFieldDefinition[] | undefined) => {
            for (const f of list ?? []) {
              if (f.key) flat.push(f);
              collect(f.fields);
            }
          };
          collect(form?.fields ?? []);
          for (const f of flat) {
            const value = scalar((sub.payload ?? {})[f.key]);
            if (value) answers.push({ label: f.label?.trim() || f.key, value });
            if (answers.length >= 12) break;
          }
        }
      }
      decision = {
        suggested: decisionMeta.suggested,
        options: decisionOptions(steps, step).map((key) => {
          const target = steps.find((s) => s.key === key);
          return {
            key,
            name: stepLabel(key),
            suggested: key === decisionMeta.suggested,
            back: !!target && target.seq < step.seq,
          };
        }),
        answers,
        autoAt: decisionMeta.autoAt,
      };
    }

    // Send the block to another step by hand (owner's setting says who).
    const canMove = holdAllowed(settings.moveBlock.by, {
      userId,
      role,
      pcUserIds: settings.roles.pcUserIds,
    });
    const moveBlock = canMove
      ? {
          reasons: settings.moveBlock.reasons,
          steps: [
            ...activeSteps
              .filter((s) => s.id !== step.id)
              .map((s) => ({ key: s.key, name: s.name })),
            { key: '@end', name: tr(lang, 'decision.end') },
            { key: '@stop', name: tr(lang, 'decision.stop') },
          ],
        }
      : null;

    const kittingDone = Array.isArray(meta.kittingDone)
      ? (meta.kittingDone as unknown[]).filter(
          (x): x is string => typeof x === 'string',
        )
      : [];

    return {
      kind: 'fms' as 'fms' | 'form',
      task: {
        id: task.id,
        title: task.title,
        status: task.status,
        dueAt: task.dueAt,
        createdAt: task.createdAt,
        isLate: Boolean(task.dueAt && task.dueAt < now),
        lateLabel:
          task.dueAt && task.dueAt < now
            ? lateLabelIn(lang, hoursLate(task.dueAt, now))
            : null,
        block: (meta.block as Record<string, unknown> | undefined) ?? null,
        shared: (task.candidateUserIds?.length ?? 0) > 1,
        sideTask: meta.sideTask === true,
        notRequired: readNotRequired(meta),
        isDecision: !!decisionMeta,
        /** The group / chain whose calendar this deadline counts on; null = the org's. */
        calendarFrom:
          resolved.sources.workingDays?.name ??
          resolved.sources.holidays?.name ??
          null,
      },
      step: {
        key: step.key,
        name: step.name,
        proof: step.proof,
        skipMode: step.skipMode,
        kittingItems: step.kittingItems,
        kittingDone: kittingDone.filter((k) => step.kittingItems.includes(k)),
        ...this.stepPosition(activeSteps, step.key),
      },
      block: {
        label: template.subjectLabel ?? null,
        number: blockNumber,
        instanceId: instance.id,
        arrivedAt: instance.startedAt,
        info,
      },
      // A decision task has no form to fill — the choice is the work.
      forms: decisionMeta ? [] : formsOut,
      decision,
      moveBlock,
      skipReasons: settings.skipReasons,
      helpReasons: settings.helpSlip.reasons,
      // The owner's names for this chain's buttons, the hidden ones, and "new date".
      buttons: {
        labels: settings.workerButtons.labels,
        hidden: settings.workerButtons.hidden,
      },
      newDate:
        settings.workerButtons.newDate &&
        !settings.workerButtons.hidden.includes('newDate')
          ? (() => {
              const ask = readDelegationFlow(meta).timeAsk;
              return {
                canAsk: ask?.state !== 'pending',
                ask: ask
                  ? {
                      state: ask.state,
                      dueAt: ask.dueAt,
                      reason: ask.reason,
                      note: ask.note ?? null,
                    }
                  : null,
                changes: task.dueChangeCount ?? 0,
              };
            })()
          : null,
      cameraOnly: settings.proof.cameraOnly,
      notRequiredNeedsConfirm:
        step.skipMode === 'confirm_first' || settings.notRequired.needsConfirm,
      notRequiredWaits:
        step.skipMode === 'confirm_first' ||
        settings.notRequired.whilePending === 'wait',
    };
  }

  /**
   * A task that is not a chain step but carries a form: a delegation, checklist,
   * plan entry or owner task with `form_id`, or a missing-info fix of a saved slip.
   * Same shape as a chain step so web and app draw one screen. The item card shows
   * the record a locked lookup points at (e.g. a button pressed on a record).
   */
  private async formTaskDetail(
    orgId: string,
    task: typeof tasks.$inferSelect,
    lang: Awaited<ReturnType<TaskEngineLanguageService['forUser']>>,
  ) {
    const meta = (task.metadata as Record<string, unknown>) ?? {};
    const mi = meta.missingInfo as
      | { formId?: string; submissionId?: string }
      | undefined;
    const editId =
      !task.formId && mi?.formId && mi?.submissionId ? mi.submissionId : null;
    const formId = task.formId ?? (editId ? mi!.formId! : null);
    if (!formId) return null;
    const [form] = await this.db
      .select({
        id: opsForms.id,
        name: opsForms.name,
        fields: opsForms.fields,
        status: opsForms.status,
      })
      .from(opsForms)
      .where(
        and(
          eq(opsForms.id, formId),
          eq(opsForms.organizationId, orgId),
          isNull(opsForms.deletedAt),
        ),
      )
      .limit(1);
    if (!form) throw new TeError('task.formGone', {}, 'notFound');
    const fields = form.fields ?? [];

    let base: Record<string, unknown> = {};
    let prefill: Record<string, unknown> = {};
    if (editId) {
      // Missing info: the saved slip opens as it is; the worker fills the blanks.
      const [sub] = await this.db
        .select({ payload: opsFormSubmissions.payload })
        .from(opsFormSubmissions)
        .where(
          and(
            eq(opsFormSubmissions.id, editId),
            eq(opsFormSubmissions.organizationId, orgId),
          ),
        )
        .limit(1);
      prefill = { ...(sub?.payload ?? {}) };
    } else {
      base = { ...(task.formPrefill ?? {}) };
      prefill = await this.opsForms.applyLookupFill(orgId, fields, base);
    }

    // The record a locked lookup points at becomes the item card.
    let card: {
      label: string | null;
      number: string;
      info: { key: string; label: string; value: string | null }[];
      keys: string[];
    } = { label: null, number: '', info: [], keys: [] };
    let itemLookup: OpsFieldDefinition | null = null;
    walkLookupFields(fields, (field) => {
      if (!itemLookup && base[field.key] !== undefined) itemLookup = field;
    });
    const lookup = itemLookup as OpsFieldDefinition | null;
    const recordId =
      lookup && typeof base[lookup.key] === 'string'
        ? (base[lookup.key] as string)
        : null;
    if (lookup && recordId && lookup.referenceFormId) {
      const [[rec], [recForm]] = await Promise.all([
        this.db
          .select({ payload: opsFormSubmissions.payload })
          .from(opsFormSubmissions)
          .where(
            and(
              eq(opsFormSubmissions.id, recordId),
              eq(opsFormSubmissions.organizationId, orgId),
              isNull(opsFormSubmissions.deletedAt),
            ),
          )
          .limit(1),
        this.db
          .select({ name: opsForms.name, fields: opsForms.fields })
          .from(opsForms)
          .where(eq(opsForms.id, lookup.referenceFormId))
          .limit(1),
      ]);
      if (rec) {
        const labels = new Map<string, string>();
        const walk = (list: OpsFieldDefinition[] | undefined) => {
          for (const f of list ?? []) {
            if (f.key) labels.set(f.key, f.label?.trim() || f.key);
            walk(f.fields);
          }
        };
        walk(recForm?.fields ?? []);
        const labelKeys = lookup.lookupLabelKeys ?? [];
        const keys = [
          ...labelKeys.slice(1),
          ...Object.values(lookup.lookupFillMap ?? {}),
        ]
          .map((k) => k?.trim())
          .filter((k): k is string => !!k)
          .filter((k, i, all) => all.indexOf(k) === i && k !== labelKeys[0]);
        const payload = rec.payload ?? {};
        card = {
          label: recForm?.name ?? null,
          number: labelKeys[0] ? (scalar(payload[labelKeys[0]]) ?? '') : '',
          info: keys
            .map((key) => ({
              key,
              label: labels.get(key) ?? key,
              value: scalar(payload[key]),
            }))
            .filter((row) => row.value),
          keys,
        };
      }
    }

    const resolved = await this.settingsService.settingsFor(orgId, {});
    const settings = resolved.settings;
    const now = new Date();
    const view = editId
      ? { locked: [] as string[], hidden: [] as string[] }
      : lockedFormView(fields, base, {
          showsItem: card.number !== '' || card.info.length > 0,
          keys: card.keys,
        });
    return {
      kind: 'form' as 'fms' | 'form',
      task: {
        id: task.id,
        title: task.title,
        status: task.status,
        dueAt: task.dueAt,
        createdAt: task.createdAt,
        isLate: Boolean(task.dueAt && task.dueAt < now),
        lateLabel:
          task.dueAt && task.dueAt < now
            ? lateLabelIn(lang, hoursLate(task.dueAt, now))
            : null,
        block: null,
        shared: (task.candidateUserIds?.length ?? 0) > 1,
        sideTask: false,
        notRequired: null,
        isDecision: false,
        calendarFrom: null,
        description: task.description ?? null,
      },
      step: {
        key: '',
        name: task.title,
        proof: 'form',
        skipMode: 'none',
        kittingItems: [] as string[],
        kittingDone: [] as string[],
        number: 0,
        total: 0,
      },
      block: {
        label: card.label,
        number: card.number,
        instanceId: '',
        arrivedAt: task.createdAt,
        info: card.info,
      },
      forms: [
        {
          id: form.id,
          name: form.name,
          published: form.status === 'published',
          prefill,
          ...view,
          edit: editId ? { submissionId: editId } : null,
          next: { kind: 'none' as const, dependsOnAnswer: false },
        },
      ],
      decision: null,
      moveBlock: null,
      skipReasons: [] as string[],
      helpReasons: settings.helpSlip.reasons,
      // Not required is a chain-step choice; the rest of the owner's buttons apply.
      buttons: {
        labels: settings.workerButtons.labels,
        hidden: [...new Set([...settings.workerButtons.hidden, 'skip'])],
      },
      newDate:
        settings.workerButtons.newDate &&
        !settings.workerButtons.hidden.includes('newDate')
          ? (() => {
              const ask = readDelegationFlow(meta).timeAsk;
              return {
                canAsk: ask?.state !== 'pending',
                ask: ask
                  ? {
                      state: ask.state,
                      dueAt: ask.dueAt,
                      reason: ask.reason,
                      note: ask.note ?? null,
                    }
                  : null,
                changes: task.dueChangeCount ?? 0,
              };
            })()
          : null,
      cameraOnly: settings.proof.cameraOnly,
      notRequiredNeedsConfirm: false,
      notRequiredWaits: false,
    };
  }

  /**
   * The worker's form for this task, sent through the task: answers the system
   * filled (the item, its copied answers) go in as filled, so a changed lookup can
   * never close another item's task.
   */
  async submitTaskForm(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: {
      formId: string;
      payload: Record<string, unknown>;
      clientSubmissionId?: string;
      /** Done from this member's Tasks view: the step stays theirs, the record says who did it. */
      onBehalfOf?: string;
    },
  ) {
    const task = await this.loadTask(orgId, taskId);
    if (!canActOnTask(task, userId, role)) {
      const p = await loadTeamPowers(this.db, orgId, userId);
      if (!taskInPeople(task, p.fillIds))
        throw new TeError('task.notYours', {}, 'forbidden');
    }
    const forUserId = String(body.onBehalfOf ?? '').trim();
    const behalf =
      forUserId && forUserId !== userId && canBeDoneFor(task, forUserId) ? forUserId : null;
    if (forUserId && forUserId !== userId && !behalf)
      throw new TeError('task.notTheirs', {}, 'forbidden');
    const detail = await this.taskDetail(orgId, userId, role, taskId);
    const form = detail.forms.find((f) => f.id === body.formId);
    if (!form) throw new TeError('task.formNotOnTask', {}, 'bad');
    const payload = enforceLocked(
      body.payload ?? {},
      form.prefill,
      form.locked,
    );
    // Missing info: the saved slip is fixed in place; its task closes on that edit.
    if (form.edit) {
      return this.opsForms.updateSubmission(
        orgId,
        userId,
        body.formId,
        form.edit.submissionId,
        { payload },
      );
    }
    // Marked before the slip goes in: the chain closes the step from the slip itself.
    if (behalf) await this.markOnBehalf(task, { forUserId: behalf, byUserId: userId, at: new Date().toISOString() });
    let sub: any;
    try {
      sub = await this.opsForms.submitForm(orgId, userId, body.formId, {
        payload,
        clientSubmissionId: body.clientSubmissionId,
      });
    } catch (err) {
      if (behalf) await this.markOnBehalf(task, null);
      throw err;
    }
    // A chain step closes from the slip itself; any other form task closes here.
    if (detail.kind === 'form' && sub?.id && this.taskService) {
      await this.taskService.completeTaskById(orgId, userId, role, taskId, {
        formSubmissionId: sub.id,
      });
    }
    return sub;
  }

  async setKitting(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    done: string[],
  ) {
    const task = await this.loadTask(orgId, taskId);
    if (!canActOnTask(task, userId, role))
      throw new TeError('task.notYours', {}, 'forbidden');
    if (
      task.taskType !== FMS_TASK_TYPE ||
      !(OPEN as readonly string[]).includes(task.status)
    ) {
      throw new TeError('task.notOpen');
    }
    const [step] = await this.db
      .select({ kittingItems: processSteps.kittingItems })
      .from(processSteps)
      .where(eq(processSteps.id, task.processStepId!))
      .limit(1);
    const allowed = new Set(step?.kittingItems ?? []);
    const kept = [
      ...new Set(
        (done ?? []).filter((d) => typeof d === 'string' && allowed.has(d)),
      ),
    ];
    const meta = (task.metadata as Record<string, unknown>) ?? {};
    await this.db
      .update(tasks)
      .set({ metadata: { ...meta, kittingDone: kept }, updatedAt: new Date() })
      .where(eq(tasks.id, task.id));
    return { kittingDone: kept, complete: kept.length === allowed.size };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** Sets (or clears, with null) the "done for someone" mark on an open task. */
  private async markOnBehalf(task: Task, mark: OnBehalfRecord | null) {
    await this.db
      .update(tasks)
      .set({
        metadata: mark
          ? sql`COALESCE(${tasks.metadata}, '{}'::jsonb) || ${JSON.stringify({ onBehalf: mark })}::jsonb`
          : sql`COALESCE(${tasks.metadata}, '{}'::jsonb) - 'onBehalf'`,
      })
      .where(eq(tasks.id, task.id));
  }

  private async loadTask(orgId: string, taskId: string): Promise<Task> {
    const [task] = await this.db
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
    if (!task) throw new TeError('task.notFound', {}, 'notFound');
    return task;
  }

  /**
   * Values that put this block into the form: every top-level lookup into the start
   * form gets the block slip id, a plain field named like the subject key gets the number.
   */
  private prefill(
    fields: OpsFieldDefinition[],
    startFormId: string | null,
    subjectKeyField: string | null,
    blockSubmissionId: string | null,
    blockNumber: string,
  ): Record<string, unknown> {
    return blockPrefill(fields, startFormId, subjectKeyField, blockSubmissionId, blockNumber);
  }

  /**
   * "Step 2 / 10" on this block's own route: start → this step by the shortest
   * rule path, then onward by default rules to the end (the other branch is not counted).
   */
  private stepPosition(
    active: (typeof processSteps.$inferSelect)[],
    key: string,
  ) {
    const first = active[0]?.key;
    if (!first) return { number: 1, total: 1 };
    const toHere =
      first === key ? [key] : (stepPathAhead(active, first, key) ?? [key]);
    const seen = new Set(toHere);
    let cur = key;
    let after = 0;
    for (let i = 0; i < active.length; i += 1) {
      const step = active.find((s) => s.key === cur);
      // The default rule, else the first rule that moves forward: a default that
      // loops back ("not found → look again") must not end the count early.
      const fallback = step
        ? evaluateNextRules(step.nextRules, { formId: null, payload: null })
        : null;
      const forward = (g: string | null | undefined) =>
        !!g &&
        g !== PROCESS_END &&
        g !== PROCESS_STOP &&
        !seen.has(g) &&
        active.some((s) => s.key === g);
      const go = forward(fallback)
        ? fallback
        : (step?.nextRules ?? []).map((r) => r.go).find(forward);
      if (!go) break;
      seen.add(go);
      after += 1;
      cur = go;
    }
    return { number: toHere.length, total: toHere.length + after };
  }

  /** "Done ke baad apne aap: Fiber Italian → Sukhdev, 2 din mein" for one form. */
  private nextPreview(
    steps: (typeof processSteps.$inferSelect)[],
    step: typeof processSteps.$inferSelect,
    formId: string,
    lang: TaskEngineLanguage,
  ) {
    const dependsOnAnswer = step.nextRules.some(
      (r) => r.when?.field && (!r.when.formId || r.when.formId === formId),
    );
    const go = evaluateNextRules(step.nextRules, { formId, payload: {} });
    if (go === PROCESS_END) return { kind: 'end' as const, dependsOnAnswer };
    if (go === PROCESS_STOP) return { kind: 'stop' as const, dependsOnAnswer };
    const next = steps.find((s) => s.key === go);
    if (!next) return { kind: 'none' as const, dependsOnAnswer };
    return {
      kind: 'step' as const,
      dependsOnAnswer,
      stepName: next.name,
      peopleIds: next.assigneeUserIds,
      within: next.slaHours == null ? null : lateLabelIn(lang, next.slaHours),
    };
  }

  async peopleNames(ids: string[]): Promise<Record<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return {};
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, unique));
    return Object.fromEntries(rows.map((r) => [r.id, r.name]));
  }
}
