import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import {
  opsFormSubmissions,
  opsForms,
} from '../../core/database/schema/operations.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import {
  PROCESS_END,
  PROCESS_STOP,
  processInstances,
  processSteps,
  processTemplates,
  type TaskEngineLanguage,
} from '../../core/database/schema/task_engine.js';
import {
  loadOrgTimezone,
  zonedDateKey,
  zonedParts,
  zonedWallToUtc,
  addDaysToKey,
} from '../../shared/utils/org-timezone.util.js';
import { FMS_TASK_TYPE, HELP_SLIP_TASK_TYPE } from './task-engine.service.js';
import { isTaskManager } from './utils/access.util.js';
import { inScope, type GroupScope } from './utils/group-scope.util.js';
import { evaluateNextRules } from './utils/rules.util.js';
import { nthInfoAnswer } from './utils/subjects.util.js';
import { groupOf, NOT_FILLED } from './utils/grouping.util.js';
import { computeDueAt, hoursLate } from './utils/sla.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TeError, lateLabelIn, tr } from './i18n/translate.js';

const OPEN = ['todo', 'in_progress', 'blocked'] as const;
type Step = typeof processSteps.$inferSelect;
type Task = typeof tasks.$inferSelect;

function text(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number') return String(value);
  return null;
}

/**
 * Read models for the owner and PC: one block's journey (kundli) and the
 * production board. Counts only — no rupee anywhere (spec rule 9).
 */
@Injectable()
export class TaskEngineBoardService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Block ka safar
  // -------------------------------------------------------------------------

  async searchBlocks(orgId: string, q: string) {
    const needle = q.trim().toLowerCase();
    if (needle.length < 1) return [];
    const rows = await this.db
      .select({
        id: processInstances.id,
        subjectKey: processInstances.subjectKey,
        metadata: processInstances.metadata,
        status: processInstances.status,
        startedAt: processInstances.startedAt,
      })
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          ilike(processInstances.subjectKey, `%${needle}%`),
        ),
      )
      .orderBy(desc(processInstances.startedAt))
      .limit(20);
    // Where each one is now: its open (or held / waiting) task, its step and who has it.
    const ids = rows.map((r) => r.id);
    const open = ids.length
      ? await this.db
          .select({
            instanceId: tasks.processInstanceId,
            status: tasks.status,
            assignedToId: tasks.assignedToId,
            candidateUserIds: tasks.candidateUserIds,
            metadata: tasks.metadata,
            createdAt: tasks.createdAt,
            stepName: processSteps.name,
            chainName: processTemplates.name,
            subjectLabel: processTemplates.subjectLabel,
          })
          .from(tasks)
          .leftJoin(processSteps, eq(processSteps.id, tasks.processStepId))
          .leftJoin(
            processTemplates,
            eq(processTemplates.id, processSteps.templateId),
          )
          .where(
            and(
              inArray(tasks.processInstanceId, ids),
              inArray(tasks.status, [
                'todo',
                'in_progress',
                'blocked',
                'on_hold',
              ]),
              isNull(tasks.deletedAt),
              sql`coalesce(${tasks.metadata}->>'sideTask', '') <> 'true'`,
            ),
          )
          .orderBy(desc(tasks.createdAt))
      : [];
    const nowAt = new Map<string, (typeof open)[number]>();
    for (const o of open)
      if (o.instanceId && !nowAt.has(o.instanceId)) nowAt.set(o.instanceId, o);
    const people = await this.userNames(
      open.flatMap((o) => [
        ...(o.candidateUserIds ?? []),
        ...(o.assignedToId ? [o.assignedToId] : []),
      ]),
    );
    return rows.map((r) => {
      const o = nowAt.get(r.id);
      const ids = o
        ? o.candidateUserIds?.length
          ? o.candidateUserIds
          : o.assignedToId
            ? [o.assignedToId]
            : []
        : [];
      const meta = (o?.metadata as Record<string, any>) ?? {};
      return {
        instanceId: r.id,
        blockNumber: text(r.metadata?.blockNumber) ?? r.subjectKey,
        status: r.status,
        startedAt: r.startedAt,
        // Now: step and people; "waiting" = in a To plan list, "planned" = kept for its day, "held" = on hold.
        now: o
          ? {
              stepName: o.stepName,
              chainName: o.chainName,
              subjectLabel: o.subjectLabel,
              state: meta.plan
                ? 'waiting'
                : meta.planned?.waiting
                  ? 'planned'
                  : o.status === 'on_hold'
                    ? 'held'
                    : o.status,
              plannedFor: meta.planned?.date ?? null,
              since: o.createdAt,
              people: ids.map((id) => people.get(id) ?? '').filter(Boolean),
            }
          : null,
      };
    });
  }

  private async userNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((u) => [u.id, u.name ?? '']));
  }

  async journey(
    orgId: string,
    instanceId: string,
    lang: TaskEngineLanguage = 'english',
  ) {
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
    if (!instance) throw new TeError('board.itemNotFound', {}, 'notFound');
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, instance.templateId))
      .orderBy(asc(processSteps.seq));
    const stepById = new Map(steps.map((s) => [s.id, s]));
    const now = new Date();

    // A piece's earlier steps happened on the block it was cut from.
    const lineage: (typeof instance)[] = [instance];
    let parentId = instance.parentInstanceId;
    for (let i = 0; parentId && i < 6; i += 1) {
      const [parent] = await this.db
        .select()
        .from(processInstances)
        .where(eq(processInstances.id, parentId))
        .limit(1);
      if (!parent) break;
      lineage.unshift(parent);
      parentId = parent.parentInstanceId;
    }
    const lineageIds = lineage.map((l) => l.id);
    const taskRows = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          inArray(tasks.processInstanceId, lineageIds),
          eq(tasks.taskType, FMS_TASK_TYPE),
          isNull(tasks.deletedAt),
        ),
      )
      .orderBy(asc(tasks.createdAt));
    const people = await this.names([
      ...taskRows.flatMap((t) => [
        t.assignedToId,
        ...(t.candidateUserIds ?? []),
      ]),
      ...steps.flatMap((s) => s.assigneeUserIds),
    ]);

    const meta = instance.metadata ?? {};
    const root = lineage[0];
    const [startSub] = root.subjectSubmissionId
      ? await this.db
          .select({
            payload: opsFormSubmissions.payload,
            submittedBy: opsFormSubmissions.submittedBy,
          })
          .from(opsFormSubmissions)
          .where(eq(opsFormSubmissions.id, root.subjectSubmissionId))
          .limit(1)
      : [];
    const startPayload = startSub?.payload ?? {};
    // What the chain calls one item ("Block", "Order"…); unset = a neutral "Started".
    const [chain] = await this.db
      .select({
        subjectLabel: processTemplates.subjectLabel,
        infoFields: processTemplates.infoFields,
        subjectKeyField: processTemplates.subjectKeyField,
        startFormId: processTemplates.startFormId,
      })
      .from(processTemplates)
      .where(eq(processTemplates.id, instance.templateId))
      .limit(1);
    const itemWord = chain?.subjectLabel?.trim();
    // The owner's info questions; chains without any keep the first chain's old fields.
    const hasInfo = Boolean(chain?.infoFields?.length);
    const info = (n: number) =>
      nthInfoAnswer(startPayload, chain?.infoFields, chain?.subjectKeyField, n);
    // Every info answer with the start form's label, in the owner's order.
    const [startForm] = chain?.startFormId
      ? await this.db
          .select({ fields: opsForms.fields })
          .from(opsForms)
          .where(eq(opsForms.id, chain.startFormId))
          .limit(1)
      : [];
    const labelOf = new Map(
      (startForm?.fields ?? []).map((f) => [f.key, f.label || f.key]),
    );
    const facts = (chain?.infoFields ?? [])
      .filter((k) => k !== chain?.subjectKeyField)
      .map((key) => ({
        key,
        label: labelOf.get(key) ?? key,
        value: text(startPayload[key]),
      }))
      .filter((f): f is { key: string; label: string; value: string } =>
        Boolean(f.value),
      );

    const rows: JourneyRow[] = [
      {
        kind: 'arrived',
        stepName: itemWord
          ? tr(lang, 'board.itemArrived', { item: itemWord })
          : tr(lang, 'board.started'),
        status: 'done',
        at: root.startedAt,
        by: startSub?.submittedBy
          ? (people.get(startSub.submittedBy) ?? null)
          : null,
        // Old field; goes in A4 when the journey shows the owner's info answers.
        note: text(startPayload.factory_name),
      },
    ];
    const goLive = meta.goLive as { lastStepKey?: string | null } | undefined;
    if (goLive && typeof meta.goLiveAt === 'string') {
      const last = steps.find((s) => s.key === goLive.lastStepKey);
      rows.push({
        kind: 'golive',
        stepName: tr(lang, 'board.goLive'),
        status: 'note',
        at: new Date(meta.goLiveAt),
        note: last
          ? tr(lang, 'board.beforeGoLiveUpTo', { step: last.name })
          : tr(lang, 'board.beforeGoLive'),
      });
    }
    for (const t of taskRows) {
      const step = t.processStepId ? stepById.get(t.processStepId) : undefined;
      const open = (OPEN as readonly string[]).includes(t.status);
      const late = open
        ? Boolean(t.dueAt && t.dueAt < now)
        : Boolean(
            t.status === 'done' &&
            t.dueAt &&
            t.completedAt &&
            t.completedAt > t.dueAt,
          );
      const tMeta = (t.metadata as Record<string, unknown>) ?? {};
      const who = t.assignedToId
        ? people.get(t.assignedToId)
        : (t.candidateUserIds ?? [])
            .map((id) => people.get(id) ?? '')
            .filter(Boolean)
            .join(' / ');
      rows.push({
        kind: 'step',
        taskId: t.id,
        stepKey: step?.key ?? null,
        stepName: step?.name ?? t.title.split(' · ')[0],
        status:
          t.status === 'blocked'
            ? 'blocked'
            : open
              ? 'open'
              : (t.status as 'done' | 'skipped'),
        at: t.completedAt ?? null,
        dueAt: t.dueAt,
        by: who || null,
        late,
        lateLabel: late
          ? lateLabelIn(
              lang,
              open
                ? hoursLate(t.dueAt, now)
                : hoursLate(t.dueAt, t.completedAt ?? now),
            )
          : null,
        note:
          t.status === 'done' && tMeta.decided
            ? tr(lang, 'board.decidedTo', {
                step: (() => {
                  const raw = (tMeta.decided as Record<string, unknown>).to;
                  const to = typeof raw === 'string' ? raw : '';
                  return to === '@end'
                    ? tr(lang, 'decision.end')
                    : to === '@stop'
                      ? tr(lang, 'decision.stop')
                      : (steps.find((s) => s.key === to)?.name ?? to);
                })(),
              })
            : t.status === 'skipped'
              ? (text(tMeta.skipReason) ?? tr(lang, 'board.notNeeded'))
              : t.status === 'blocked'
                ? text(
                    (tMeta.block as Record<string, unknown> | undefined)
                      ?.reason,
                  )
                : null,
        fromParent: t.processInstanceId !== instance.id,
      });
    }

    // What comes next, by default rules from where the block stands.
    let reachedEnd = false;
    let routeDepends = false;
    if (instance.status === 'running') {
      const active = steps.filter((s) => s.active);
      const openRow = [...taskRows]
        .reverse()
        .find((t) => (OPEN as readonly string[]).includes(t.status));
      let cur =
        (openRow?.processStepId
          ? stepById.get(openRow.processStepId)
          : undefined) ??
        (instance.currentStepId
          ? stepById.get(instance.currentStepId)
          : undefined);
      // The step it is at now is already on the list: a loop in the rules
      // (e.g. Dressing → Gantry) must not show it again as a step ahead.
      const seen = new Set<string>(cur ? [cur.key] : []);
      // Expected dates: each step's deadline from the one before (or from arrival
      // for steps counted that way), on the org's working days. A step with no
      // deadline makes the rest unknown.
      const settings = await this.settingsService.get(orgId);
      const cal = {
        timeZone: await loadOrgTimezone(this.db, orgId),
        workingDays: settings.workingDays,
        holidays: settings.holidays,
      };
      let eta: Date | null =
        openRow?.dueAt && openRow.dueAt > now ? openRow.dueAt : now;
      for (let i = 0; cur && i < active.length; i += 1) {
        const go = evaluateNextRules(cur.nextRules, {
          formId: null,
          payload: null,
        });
        if (go === PROCESS_END) reachedEnd = true;
        if (!go || go === PROCESS_END || go === PROCESS_STOP || seen.has(go))
          break;
        const next = active.find((s) => s.key === go);
        if (!next) break;
        seen.add(go);
        if (eta) {
          const fromPrev = computeDueAt(eta, next.slaHours, cal);
          const fromStart =
            next.slaFrom === 'chain_start'
              ? computeDueAt(root.startedAt, next.slaHours, cal)
              : null;
          eta =
            fromPrev && fromStart && fromStart > fromPrev
              ? fromStart
              : fromPrev;
        }
        if (cur.nextRules.some((r) => r.when?.field || r.when?.formId))
          routeDepends = true;
        rows.push({
          kind: 'future',
          stepKey: next.key,
          stepName: next.name,
          status: 'future',
          by:
            next.assigneeUserIds
              .map((id) => people.get(id) ?? '')
              .filter(Boolean)
              .join(' / ') || null,
          note: this.slaNote(next, cur, steps, lang),
          dependsOnAnswer: cur.nextRules.some(
            (r) => r.when?.field || r.when?.formId,
          ),
          expectedAt: eta,
        });
        cur = next;
      }
    }

    const stepRows = rows.filter((r) => r.kind === 'step');
    return {
      instance: {
        id: instance.id,
        templateId: instance.templateId,
        blockNumber: text(meta.blockNumber) ?? instance.subjectKey,
        status: instance.status,
        startedAt: root.startedAt,
        endedAt: instance.endedAt,
        buyToSaleDays:
          typeof meta.buyToSaleDays === 'number' ? meta.buyToSaleDays : null,
        quality: hasInfo
          ? info(0)
          : text(startPayload.block_quality ?? startPayload.quality),
        marka: hasInfo ? info(1) : text(startPayload.marka),
        subjectLabel: itemWord || null,
        facts,
        parentInstanceId: instance.parentInstanceId,
        // When the whole route should be done, on today's deadlines; null = can't tell.
        expectedFinish: reachedEnd
          ? (rows.filter((r) => r.kind === 'future').at(-1)?.expectedAt ?? null)
          : null,
        expectedFinishDependsOnAnswers: routeDepends,
      },
      counts: {
        done: stepRows.filter((r) => r.status === 'done').length + 1,
        late: stepRows.filter((r) => r.late && r.status !== 'skipped').length,
        remaining:
          rows.filter((r) => r.kind === 'future').length +
          stepRows.filter((r) => r.status === 'open' || r.status === 'blocked')
            .length,
      },
      rows,
    };
  }

  /** "Shuru se 10 din tak" / "<step> ke 10 din baad" — from the chain's own step names. */
  private slaNote(
    step: Step,
    prev: Step,
    steps: Step[],
    lang: TaskEngineLanguage,
  ): string {
    if (step.slaHours == null) return tr(lang, 'board.noDeadline');
    const span = lateLabelIn(lang, step.slaHours);
    if (step.slaFrom === 'chain_start')
      return tr(lang, 'board.withinFromStart', { span });
    if (step.slaFrom === 'step_done' && step.slaAnchorStepKeys?.length) {
      const names = steps
        .filter((s) => step.slaAnchorStepKeys.includes(s.key))
        .map((s) => s.name);
      if (names.length)
        return tr(lang, 'board.after', { step: names.join(' / '), span });
    }
    return tr(lang, 'board.after', { step: prev.name, span });
  }

  // -------------------------------------------------------------------------
  // Production board
  // -------------------------------------------------------------------------

  /** One chain's board; templateId picks it (default: the first, active ones first). */
  /**
   * Group board (G3): every chain of a group (and its sub-groups) on one
   * screen, one lane each — the single-chain board per lane.
   */
  async groupBoard(
    orgId: string,
    role: string,
    lang: TaskEngineLanguage,
    scope: GroupScope,
  ) {
    if (!isTaskManager(role))
      throw new TeError('board.notAllowed', {}, 'forbidden');
    const chains = await this.db
      .select({
        id: processTemplates.id,
        groupIds: processTemplates.groupIds,
        active: processTemplates.active,
      })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          eq(processTemplates.kind, 'fms'),
          isNull(processTemplates.deletedAt),
        ),
      )
      .orderBy(desc(processTemplates.active), asc(processTemplates.createdAt));
    const lanes = [];
    for (const c of chains.filter((x) => inScope(x.groupIds, scope)))
      lanes.push(await this.board(orgId, role, lang, c.id));
    return { lanes };
  }

  async board(
    orgId: string,
    role: string,
    lang: TaskEngineLanguage = 'english',
    templateId?: string,
  ) {
    if (!isTaskManager(role))
      throw new TeError('board.notAllowed', {}, 'forbidden');
    const all = await this.db
      .select()
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          eq(processTemplates.kind, 'fms'),
          isNull(processTemplates.deletedAt),
        ),
      )
      .orderBy(desc(processTemplates.active), asc(processTemplates.createdAt));
    // Every chain, for the picker on top of the board.
    const chains = all.map((t) => ({
      id: t.id,
      name: t.name,
      active: t.active,
      groupIds: t.groupIds ?? [],
    }));
    const template = templateId ? all.find((t) => t.id === templateId) : all[0];
    if (templateId && !template)
      throw new TeError('task.chainNotFound', {}, 'notFound');
    if (!template)
      return {
        template: null,
        chains,
        steps: [],
        stuck: [],
        people: [],
        totals: null,
      };

    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, template.id))
      .orderBy(asc(processSteps.seq));
    const stepIds = steps.map((s) => s.id);
    const now = new Date();
    const open: Task[] = stepIds.length
      ? await this.db
          .select()
          .from(tasks)
          .where(
            and(
              eq(tasks.organizationId, orgId),
              eq(tasks.taskType, FMS_TASK_TYPE),
              inArray(tasks.status, [...OPEN]),
              isNull(tasks.deletedAt),
              inArray(tasks.processStepId, stepIds),
            ),
          )
          .orderBy(asc(tasks.dueAt))
      : [];
    const people = await this.names(
      open.flatMap((t) => [t.assignedToId, ...(t.candidateUserIds ?? [])]),
    );
    const whoOf = (t: Task) =>
      t.assignedToId ? [t.assignedToId] : (t.candidateUserIds ?? []);
    // The owner's groupings of this chain (e.g. quality → category), read from the start form.
    const groupings = (
      await this.settingsService.get(orgId)
    ).itemGroupings.filter((g) => g.templateId === template.id);
    const answersOf = await this.startAnswers(
      groupings.length
        ? open.map((t) => t.processInstanceId).filter((x): x is string => !!x)
        : [],
    );
    const card = (t: Task) => {
      const late = Boolean(t.dueAt && t.dueAt < now);
      const meta = (t.metadata as Record<string, unknown>) ?? {};
      return {
        taskId: t.id,
        instanceId: t.processInstanceId,
        blockNumber: text(meta.blockNumber),
        title: t.title,
        status: t.status,
        dueAt: t.dueAt,
        isLate: late,
        lateHours: late ? hoursLate(t.dueAt, now) : 0,
        lateLabel: late ? lateLabelIn(lang, hoursLate(t.dueAt, now)) : null,
        people: whoOf(t).map((id) => people.get(id) ?? 'Team'),
        peopleIds: whoOf(t),
        groups: Object.fromEntries(
          groupings.map((g) => [
            g.id,
            groupOf(g, answersOf.get(t.processInstanceId ?? '')?.[g.field]),
          ]),
        ) as Record<string, string | null>,
      };
    };

    const stepCols = steps
      .filter((s) => s.active || open.some((t) => t.processStepId === s.id))
      .map((s: Step) => {
        const here = open.filter((t) => t.processStepId === s.id).map(card);
        return {
          key: s.key,
          name: s.name,
          count: here.length,
          late: here.filter((c) => c.isLate).length,
          blocked: here.filter((c) => c.status === 'blocked').length,
          blocks: here.sort((a, b) => b.lateHours - a.lateHours),
        };
      });

    const stuck = open
      .map(card)
      .filter((c) => c.isLate || c.status === 'blocked')
      .sort((a, b) => b.lateHours - a.lateHours)
      .slice(0, 50)
      .map((c) => ({
        ...c,
        stepName:
          steps.find(
            (s) => s.id === open.find((t) => t.id === c.taskId)?.processStepId,
          )?.name ?? null,
      }));

    const perPerson = new Map<
      string,
      { open: number; late: number; blocked: number }
    >();
    for (const t of open) {
      for (const id of whoOf(t)) {
        const row = perPerson.get(id) ?? { open: 0, late: 0, blocked: 0 };
        row.open += 1;
        if (t.dueAt && t.dueAt < now) row.late += 1;
        if (t.status === 'blocked') row.blocked += 1;
        perPerson.set(id, row);
      }
    }

    // This week: done, done late, skipped — counts per person and total.
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(now, timeZone);
    const weekday = zonedParts(now, timeZone).weekday;
    const [wy, wm, wd] = addDaysToKey(today, -((weekday + 6) % 7))
      .split('-')
      .map(Number);
    const weekStart = zonedWallToUtc(wy, wm, wd, 0, 0, timeZone);
    const week = await this.db
      .select({
        userId: tasks.assignedToId,
        done: sql<number>`count(*) FILTER (WHERE ${tasks.status} = 'done')::int`,
        doneLate: sql<number>`count(*) FILTER (WHERE ${tasks.status} = 'done' AND ${tasks.dueAt} IS NOT NULL AND ${tasks.completedAt} > ${tasks.dueAt})::int`,
        skipped: sql<number>`count(*) FILTER (WHERE ${tasks.status} = 'skipped' AND ${tasks.completedReason} = 'skipped')::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          isNull(tasks.deletedAt),
          gte(tasks.completedAt, weekStart),
        ),
      )
      .groupBy(tasks.assignedToId);
    const weekBy = new Map(week.map((w) => [w.userId, w]));
    const allIds = [
      ...new Set([
        ...perPerson.keys(),
        ...week.map((w) => w.userId).filter((x): x is string => !!x),
      ]),
    ];
    const moreNames = await this.names(allIds);
    const peopleRows = allIds
      .map((id) => {
        const o = perPerson.get(id) ?? { open: 0, late: 0, blocked: 0 };
        const w = weekBy.get(id);
        const done = w?.done ?? 0;
        return {
          userId: id,
          name: moreNames.get(id) ?? 'Team',
          open: o.open,
          late: o.late,
          blocked: o.blocked,
          doneThisWeek: done,
          lateDonePct: done
            ? Math.round(((w?.doneLate ?? 0) / done) * 100)
            : null,
          skippedThisWeek: w?.skipped ?? 0,
        };
      })
      .sort((a, b) => b.late - a.late || b.open - a.open);

    const [slips] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, HELP_SLIP_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
        ),
      );
    const [running] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(processInstances)
      .where(
        and(
          eq(processInstances.templateId, template.id),
          eq(processInstances.status, 'running'),
        ),
      );

    return {
      template: {
        id: template.id,
        name: template.name,
        active: template.active,
        /** What the chain calls one item ("Block", "Order"…); null = generic. */
        subjectLabel: template.subjectLabel ?? null,
      },
      chains,
      groupings: groupings.map((g) => ({
        id: g.id,
        name: g.name,
        groups: [
          ...g.groups.map((x) => x.name),
          ...(g.otherName ? [g.otherName] : []),
          NOT_FILLED,
        ],
      })),
      steps: stepCols,
      stuck,
      people: peopleRows,
      totals: {
        runningBlocks: running?.n ?? 0,
        openTasks: open.length,
        late: open.filter((t) => t.dueAt && t.dueAt < now).length,
        blocked: open.filter((t) => t.status === 'blocked').length,
        helpSlips: slips?.n ?? 0,
        doneThisWeek: week.reduce((n, w) => n + w.done, 0),
      },
    };
  }

  /** Start-form answers of each item (a piece reads its own start entry). */
  private async startAnswers(instanceIds: string[]) {
    const ids = [...new Set(instanceIds)];
    if (!ids.length) return new Map<string, Record<string, unknown>>();
    const rows = await this.db
      .select({
        id: processInstances.id,
        payload: opsFormSubmissions.payload,
      })
      .from(processInstances)
      .innerJoin(
        opsFormSubmissions,
        eq(opsFormSubmissions.id, processInstances.subjectSubmissionId),
      )
      .where(inArray(processInstances.id, ids));
    return new Map(rows.map((r) => [r.id, r.payload ?? {}]));
  }

  // -------------------------------------------------------------------------
  // Settings helpers
  // -------------------------------------------------------------------------

  /** WhatsApp numbers the owner can pick for alerts. */
  async notifierOptions(orgId: string) {
    const rows = await this.db
      .select({
        id: whatsappInstances.id,
        name: whatsappInstances.name,
        status: whatsappInstances.status,
        isDefaultAgentNotifier: whatsappInstances.isDefaultAgentNotifier,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, orgId));
    return rows;
  }

  private async names(
    ids: (string | null | undefined)[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((x): x is string => Boolean(x)))];
    if (!unique.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((r) => [r.id, r.name]));
  }
}

export interface JourneyRow {
  kind: 'arrived' | 'golive' | 'step' | 'future';
  taskId?: string;
  stepKey?: string | null;
  stepName: string;
  status: 'done' | 'skipped' | 'open' | 'blocked' | 'future' | 'note';
  at?: Date | null;
  dueAt?: Date | null;
  by?: string | null;
  late?: boolean;
  lateLabel?: string | null;
  note?: string | null;
  fromParent?: boolean;
  dependsOnAnswer?: boolean;
  /** Future steps: when it should be done on today's deadlines; null = unknown. */
  expectedAt?: Date | null;
}
