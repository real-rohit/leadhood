import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  processInstances,
  processSteps,
  taskEvents,
} from '../../core/database/schema/task_engine.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import { TeError, lateLabelIn, tr } from './i18n/translate.js';
import { holdAllowed } from './utils/hold.util.js';
import { canAccess, isTaskManager } from './utils/access.util.js';
import { readDelegationFlow } from './utils/delegation-flow.util.js';
import { newDateDeciders } from './utils/new-date-deciders.util.js';
import { hoursLate } from './utils/sla.util.js';
import { delegationColour } from './utils/delegation.util.js';
import { cardAnswers, itemLabelOf } from './utils/work-history.util.js';
import {
  opsForms,
  opsFormSubmissions,
  type OpsFieldDefinition,
} from '../../core/database/schema/operations.js';
import {
  isNotRequiredOpen,
  notRequiredDeciders,
  readNotRequired,
} from './utils/not-required.util.js';
import type { HelpSlipRecord } from './utils/help-slip.util.js';

const OPEN = ['todo', 'in_progress', 'blocked'];
const HISTORY_LIMIT = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read side for the PC's task drawer (docs/task-engine-phase2-plan.md §10):
 * one task of any kind with who gave it, every date move, its history, an open
 * help slip and what the caller may do next. Also: whose work a manager / PC
 * may open (another person's My Work or week).
 */
@Injectable()
export class TaskEngineOverviewService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly language: TaskEngineLanguageService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** userId (default: the caller); someone else only for owner / manager / PC. */
  async personInScope(
    orgId: string,
    actorId: string,
    actorRole: string,
    userId?: string | null,
  ): Promise<{ userId: string; role: string }> {
    if (!userId || userId === actorId)
      return { userId: actorId, role: actorRole };
    const settings = await this.settingsService.get(orgId);
    if (
      !isTaskManager(actorRole) &&
      !settings.roles.pcUserIds.includes(actorId)
    )
      throw new TeError('overview.othersNotAllowed', {}, 'forbidden');
    const [member] = await this.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (!member) throw new TeError('overview.notInTeam', {}, 'notFound');
    return { userId, role: String(member.role) };
  }

  async overview(orgId: string, userId: string, role: string, taskId: string) {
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
    const settings = await this.settingsService.get(orgId);
    const isPc = settings.roles.pcUserIds.includes(userId);
    const manager = isTaskManager(role);
    const giverId =
      typeof task.metadata?.createdById === 'string'
        ? task.metadata.createdById
        : null;
    const isDoer =
      task.assignedToId === userId ||
      (task.candidateUserIds ?? []).includes(userId);
    if (!manager && !isPc && !isDoer && giverId !== userId)
      throw new TeError('task.notYours', {}, 'forbidden');

    const lang = await this.language.forUser(orgId, userId);
    const now = new Date();
    const open = OPEN.includes(task.status);

    const events = await this.db
      .select()
      .from(taskEvents)
      .where(
        and(
          eq(taskEvents.organizationId, orgId),
          eq(taskEvents.taskId, task.id),
        ),
      )
      .orderBy(desc(taskEvents.createdAt))
      .limit(HISTORY_LIMIT);

    // Open help slip raised on this task.
    const [slip] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, 'help_slip'),
          isNull(tasks.deletedAt),
          inArray(tasks.status, OPEN as ('todo' | 'in_progress' | 'blocked')[]),
          sql`${tasks.metadata}->>'parentTaskId' = ${task.id}`,
        ),
      )
      .orderBy(desc(tasks.createdAt))
      .limit(1);
    const slipRec = slip?.metadata?.helpSlip as HelpSlipRecord | undefined;
    const slipSolvers = slip
      ? slip.candidateUserIds?.length
        ? slip.candidateUserIds
        : slip.assignedToId
          ? [slip.assignedToId]
          : []
      : [];
    const slipRaisedBy =
      typeof slip?.metadata?.raisedBy === 'string'
        ? slip.metadata.raisedBy
        : null;

    const nr = readNotRequired(task.metadata);
    const nrOpen = isNotRequiredOpen(nr);

    let block: {
      instanceId: string;
      blockNumber: string | null;
      stepName: string | null;
      /** The owner's "how to do this step" text. */
      howTo: string | null;
    } | null = null;
    let chainSteps: { key: string; name: string; id: string }[] = [];
    let instanceRunning = false;
    if (task.processInstanceId) {
      const [inst] = await this.db
        .select({
          subjectKey: processInstances.subjectKey,
          templateId: processInstances.templateId,
          status: processInstances.status,
        })
        .from(processInstances)
        .where(eq(processInstances.id, task.processInstanceId))
        .limit(1);
      const [step] = task.processStepId
        ? await this.db
            .select({
              name: processSteps.name,
              instructions: processSteps.instructions,
            })
            .from(processSteps)
            .where(eq(processSteps.id, task.processStepId))
            .limit(1)
        : [];
      instanceRunning = inst?.status === 'running';
      if (inst)
        chainSteps = await this.db
          .select({
            key: processSteps.key,
            name: processSteps.name,
            id: processSteps.id,
          })
          .from(processSteps)
          .where(
            and(
              eq(processSteps.templateId, inst.templateId),
              eq(processSteps.active, true),
            ),
          )
          .orderBy(asc(processSteps.seq));
      const meta = task.metadata ?? {};
      block = {
        instanceId: task.processInstanceId,
        blockNumber:
          (typeof meta.blockNumber === 'string' ? meta.blockNumber : null) ??
          inst?.subjectKey ??
          null,
        stepName: step?.name ?? null,
        howTo: step?.instructions?.trim() || null,
      };
    }

    const ids = new Set<string>();
    const add = (id: unknown) => {
      if (typeof id === 'string' && UUID.test(id)) ids.add(id);
    };
    add(task.assignedToId);
    add(giverId);
    (task.candidateUserIds ?? []).forEach(add);
    slipSolvers.forEach(add);
    add(slipRaisedBy);
    add(nr?.by);
    for (const e of events) {
      add(e.actorId);
      // due_changed carries dates in from / to, not people.
      if (e.event !== 'due_changed') {
        add(e.data?.from);
        add(e.data?.to);
      }
      add(e.data?.userId);
    }
    const hold =
      task.status === 'on_hold'
        ? ((task.metadata as Record<string, any> | null)?.hold ?? null)
        : null;
    add(hold?.by);
    const people = await this.people([...ids]);
    const nameOf = (id: unknown) =>
      typeof id === 'string' ? (people[id]?.name ?? null) : null;

    const isDelegation = task.workKind === 'delegation';
    // The owner's settings (Settings → Permissions); the giver always may change their own.
    const accessPerson = { userId, role, pcUserIds: settings.roles.pcUserIds };
    const canChange =
      canAccess(settings.access, 'delegate', accessPerson) ||
      (giverId !== null && giverId === userId);
    const overdue = Boolean(open && task.dueAt && task.dueAt < now);
    const deciders = notRequiredDeciders(settings);
    // Hold reasons, PC and "send a block" follow the task's chain (G4 ladder).
    const chainSettings = (
      await this.settingsService.settingsForTask(orgId, task.id)
    ).settings;
    const holdPerson = {
      userId,
      role,
      pcUserIds: chainSettings.roles.pcUserIds,
    };
    // A chain step's dates: the chain's PC counts too (same rule as changeDue).
    const canChangeStep =
      task.workKind === 'fms' &&
      canAccess(settings.access, 'delegate', holdPerson);
    const timeAskPending =
      readDelegationFlow(task.metadata).timeAsk?.state === 'pending';
    // Whoever is told about a chain step's "new date" ask may answer it.
    const stepDecider =
      task.workKind === 'fms' &&
      newDateDeciders(chainSettings).includes(userId);
    // Hold reasons this person may use on an open chain step.
    const holdReasons =
      open && task.workKind === 'fms'
        ? chainSettings.hold.reasons
            .filter((r) => r.active && holdAllowed(r.holdBy, holdPerson))
            .map((r) => ({
              id: r.id,
              label: r.label,
              pausesClock: r.pausesClock,
              noteRequired: r.noteRequired,
            }))
        : [];
    const holdReason = hold
      ? chainSettings.hold.reasons.find((r) => r.id === hold.reasonId)
      : undefined;

    // The slip that closed this task (History plan H4): its answers and a way to open it.
    const closingSlip = task.formSubmissionId
      ? await this.slipOf(orgId, task.formSubmissionId, settings.workHistory.cardKeys)
      : null;
    return {
      taskId: task.id,
      kind: task.workKind,
      title: task.title,
      description: task.description,
      status: task.status,
      proofType: task.proofType,
      doer: task.assignedToId
        ? {
            userId: task.assignedToId,
            name: nameOf(task.assignedToId),
            phone: people[task.assignedToId]?.phone ?? null,
          }
        : null,
      candidates: (task.candidateUserIds ?? []).map((id) => ({
        userId: id,
        name: nameOf(id),
      })),
      givenBy: giverId ? { userId: giverId, name: nameOf(giverId) } : null,
      createdAt: task.createdAt,
      dueAt: task.dueAt,
      firstDueAt: task.originalDueAt ?? task.dueAt,
      dueChangeCount: task.dueChangeCount,
      completedAt: task.completedAt,
      lateLabel: overdue ? lateLabelIn(lang, hoursLate(task.dueAt, now)) : null,
      colour: isDelegation
        ? delegationColour(
            {
              status: task.status,
              dueAt: task.dueAt,
              completedAt: task.completedAt,
              dueChangeCount: task.dueChangeCount,
            },
            settings.delegation,
            now,
          )
        : null,
      block,
      notRequired: nr
        ? {
            status: nr.status,
            reason: nr.reason,
            note: nr.note ?? null,
            by: nameOf(nr.by),
            at: nr.at,
            movedOn: nr.movedOn,
          }
        : null,
      helpSlip: slip
        ? {
            id: slip.id,
            problem: slipRec?.problem ?? slip.description,
            solutions: slipRec?.solutions ?? [],
            noIdea: slipRec?.noIdea === true,
            raisedBy: nameOf(slipRaisedBy),
            solvers: slipSolvers.map((id) => nameOf(id) ?? '—'),
            canAnswer: manager || slipSolvers.includes(userId),
            createdAt: slip.createdAt,
          }
        : null,
      hold: hold
        ? {
            reason: holdReason?.label ?? hold.label ?? null,
            note: hold.note ?? null,
            pausesClock: hold.pausesClock !== false,
            by: nameOf(hold.by),
            at: hold.at ?? null,
            until: hold.until ?? null,
            heldDays: hold.at
              ? Math.floor(
                  (now.getTime() - new Date(hold.at).getTime()) / 86_400_000,
                )
              : null,
          }
        : null,
      holdReasons,
      // Lead tasks: lets the peek drawer open the AI Agent on this lead.
      leadId: task.leadId ?? null,
      // A delegation's owner groups (G3); chain / checklist work shows its chain's.
      groupIds: Array.isArray(task.metadata?.groupIds)
        ? (task.metadata.groupIds as string[])
        : [],
      // Owner / PC (owner's setting): send the block to any step of its chain.
      moveBlock:
        block &&
        instanceRunning &&
        task.workKind === 'fms' &&
        holdAllowed(chainSettings.moveBlock.by, holdPerson)
          ? {
              instanceId: block.instanceId,
              reasons: chainSettings.moveBlock.reasons,
              steps: [
                ...chainSteps
                  .filter((s) => s.id !== task.processStepId)
                  .map((s) => ({ key: s.key, name: s.name })),
                { key: '@end', name: tr(lang, 'decision.end') },
                { key: '@stop', name: tr(lang, 'decision.stop') },
              ],
            }
          : null,
      priority: task.priority,
      formSlip: closingSlip
        ? {
            ...closingSlip,
            canEdit: manager || closingSlip.submittedBy === userId,
          }
        : null,
      attachments: Array.isArray(task.metadata?.attachments)
        ? (task.metadata.attachments as Record<string, unknown>[])
        : [],
      // Delegation after it is given (null for other kinds).
      // Delegation after it is given; on a chain step only its "new date" ask.
      delegationFlow:
        isDelegation ||
        (task.workKind === 'fms' && readDelegationFlow(task.metadata).timeAsk)
        ? (() => {
            const f = readDelegationFlow(task.metadata);
            return {
              remark: f.remark,
              doneCheck: f.doneCheck
                ? { ...f.doneCheck, by: nameOf(f.doneCheck.by) }
                : null,
              timeAsk: f.timeAsk
                ? {
                    ...f.timeAsk,
                    by: nameOf(f.timeAsk.by),
                    decidedBy: nameOf(f.timeAsk.decidedBy),
                  }
                : null,
              lastUpdate: f.lastUpdate
                ? { ...f.lastUpdate, by: nameOf(f.lastUpdate.by) }
                : null,
              followUpOf: f.followUpOf,
              nextTaskId: f.nextTaskId,
            };
          })()
        : null,
      history: events.map((e) => ({
        event: e.event,
        at: e.createdAt,
        by: nameOf(e.actorId),
        note: e.note,
        from:
          e.event === 'due_changed' || e.event === 'time_asked'
            ? ((e.data?.from as string | null) ?? null)
            : nameOf(e.data?.from),
        to:
          e.event === 'due_changed' ||
          e.event === 'time_asked' ||
          e.event === 'follow_up'
            ? ((e.data?.to as string | null) ?? null)
            : nameOf(e.data?.to),
        person: nameOf(e.data?.userId),
        channel: (e.data?.channel as string | undefined) ?? null,
        reason: (e.data?.reason as string | undefined) ?? null,
      })),
      can: {
        changeDue: open && (canChange || canChangeStep),
        // Delegation flow: the giver side OKs a Done / decides more time.
        checkDone:
          isDelegation &&
          canChange &&
          task.status === 'done' &&
          readDelegationFlow(task.metadata).doneCheck?.state === 'pending',
        decideTime:
          open &&
          timeAskPending &&
          (isDelegation ? canChange : canChangeStep || stepDecider),
        edit: open && isDelegation && canChange,
        cancel: open && isDelegation && canChange,
        // Same rule as reassignTask (Settings → Permissions → reassign).
        reassign:
          open &&
          task.workKind === 'fms' &&
          canAccess(settings.access, 'reassign', accessPerson),
        remind:
          overdue &&
          canAccess(settings.access, 'followUp', accessPerson) &&
          Boolean(task.assignedToId),
        decideNotRequired: nrOpen && (manager || deciders.includes(userId)),
        hold: holdReasons.length > 0,
        release:
          Boolean(hold) && holdAllowed(holdReason?.releaseBy, holdPerson),
      },
    };
  }

  private async people(
    ids: string[],
  ): Promise<Record<string, { name: string | null; phone: string | null }>> {
    if (!ids.length) return {};
    const rows = await this.db
      .select({ id: users.id, name: users.name, profile: users.profile })
      .from(users)
      .where(inArray(users.id, ids));
    return Object.fromEntries(
      rows.map((u) => {
        const phone = (u.profile as Record<string, unknown> | null)
          ?.whatsappNumber;
        return [
          u.id,
          {
            name: u.name,
            phone:
              typeof phone === 'string' && phone.trim() ? phone.trim() : null,
          },
        ];
      }),
    );
  }

  /** A slip as a short card: form, item, up to 6 answers (owner's picks first). */
  private async slipOf(orgId: string, submissionId: string, cardKeys: Record<string, string[]>) {
    const [row] = await this.db
      .select({
        id: opsFormSubmissions.id,
        formId: opsFormSubmissions.formId,
        formName: opsForms.name,
        fields: opsForms.fields,
        snapshot: opsFormSubmissions.formSnapshot,
        payload: opsFormSubmissions.payload,
        submittedBy: opsFormSubmissions.submittedBy,
        createdAt: opsFormSubmissions.createdAt,
        edited: sql<boolean>`exists (select 1 from ops_form_submission_versions v where v.submission_id = ${opsFormSubmissions.id})`,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.organizationId, orgId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      )
      .limit(1);
    if (!row) return null;
    const fields = (row.snapshot?.length ? row.snapshot : row.fields) as OpsFieldDefinition[];
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const item = itemLabelOf(fields, payload);
    const picked = cardKeys[row.formId] ?? [];
    const answers = [
      ...cardAnswers(fields, payload, picked.length ? picked : undefined, item.key, 3),
    ];
    for (const a of cardAnswers(fields, payload, undefined, item.key, 9)) {
      if (answers.length >= 6) break;
      if (!answers.some((x) => x.label === a.label)) answers.push(a);
    }
    return {
      formId: row.formId,
      formName: row.formName,
      submissionId: row.id,
      submittedBy: row.submittedBy,
      submittedAt: row.createdAt.toISOString(),
      edited: row.edited === true,
      answers,
    };
  }
}
