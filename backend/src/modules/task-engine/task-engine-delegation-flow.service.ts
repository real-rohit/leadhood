import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import {
  taskEvents,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';
import { users } from '../../core/database/schema/users.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { TeError, tr } from './i18n/translate.js';
import { TaskEngineDelegationService } from './task-engine-delegation.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { canAccess } from './utils/access.util.js';
import {
  cleanNote,
  readDelegationFlow,
  type DoneCheck,
  type TimeAsk,
} from './utils/delegation-flow.util.js';
import { isMcpGivenTask } from './utils/mcp-given.util.js';
import { newDateDeciders } from './utils/new-date-deciders.util.js';

const OPEN = ['todo', 'in_progress', 'blocked'];
type Task = typeof tasks.$inferSelect;

/** "New date" on chain steps: on, and not hidden from workers. */
const newDateOn = (s: TaskEngineSettings) =>
  s.workerButtons.newDate && !s.workerButtons.hidden.includes('newDate');

/** The one it is given to, or anyone a shared step is open to. */
const isDoer = (task: Task, userId: string) =>
  task.assignedToId === userId ||
  (task.candidateUserIds ?? []).includes(userId);

/**
 * Delegation after it is given: Done with a remark and the next follow-up, the
 * giver's check of a Done (OK / send back), the doer's ask for more time, and
 * "how far" updates. Every switch is the owner's (settings.delegation). No
 * Leadhood AI tokens are spent here.
 */
@Injectable()
export class TaskEngineDelegationFlowService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly delegations: TaskEngineDelegationService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly taskService: Pick<EscalationTaskService, 'completeTaskById'>,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Done: remark + next follow-up
  // -------------------------------------------------------------------------

  async done(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: {
      remark?: string;
      next?: { dueAt?: string; note?: string } | null;
      proof?: { files?: unknown; number?: unknown };
    },
  ) {
    const { task, settings } = await this.load(orgId, taskId);
    if (!OPEN.includes(task.status)) throw new TeError('task.closed');
    const rules = settings.delegation;
    const remark = rules.remarkOnDone === 'off' ? null : cleanNote(body?.remark, 2000);
    if (rules.remarkOnDone === 'required' && !remark)
      throw new TeError('delegation.remarkNeeded');

    let nextAt: Date | null = null;
    if (body?.next && rules.followUpOnDone) {
      nextAt = new Date(String(body.next.dueAt ?? ''));
      if (Number.isNaN(nextAt.getTime())) throw new TeError('delegation.pickDate');
      if (nextAt.getTime() < Date.now() - 60 * 60 * 1000)
        throw new TeError('delegation.dateInPast');
    }

    await this.taskService.completeTaskById(orgId, userId, role, task.id, {
      remark: remark ?? undefined,
      proof: body?.proof
        ? { files: body.proof.files, number: body.proof.number, via: 'app' }
        : undefined,
    });

    const giver = this.giverOf(task);
    let nextTaskId: string | null = null;
    if (nextAt && task.assignedToId) {
      const note = cleanNote(body?.next?.note, 2000);
      const made = await this.delegations.createFollowUp(
        orgId,
        giver ?? userId,
        {
          title: task.title,
          description: note ?? task.description,
          assigneeUserId: task.assignedToId,
          dueAt: nextAt.toISOString(),
          proofType: (task.proofType ?? 'none') as 'none' | 'photo' | 'number',
          priority: task.priority,
          groupIds: Array.isArray(task.metadata?.groupIds)
            ? (task.metadata.groupIds as string[])
            : [],
        },
        task.id,
      );
      nextTaskId = made?.id ?? null;
    }

    // Waits for the giver only when someone else gave it.
    const check: DoneCheck | null =
      rules.giverCheck && giver && giver !== userId && !isMcpGivenTask(task)
        ? { state: 'pending', at: new Date().toISOString() }
        : null;
    if (check || nextTaskId) await this.patchMeta(task.id, { ...(check ? { doneCheck: check } : {}), ...(nextTaskId ? { nextTaskId } : {}) });

    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      actorId: userId,
      event: nextTaskId ? 'follow_up' : 'done',
      note: remark,
      data: nextTaskId ? { nextTaskId, to: nextAt!.toISOString() } : {},
    });

    if (giver && giver !== userId) {
      const doer = await this.nameOf(userId);
      await this.tell(orgId, settings, [giver], task.id, 'delegation_done', (lang) => ({
        title: tr(lang, check ? 'delegation.checkTitle' : 'delegation.doneTitle', { name: doer }),
        text: `${task.title}${remark ? ` — ${remark}` : ''}`,
      }));
    }
    return { ok: true, nextTaskId, waitingForCheck: !!check };
  }

  /** The giver (or owner / PC / manager) OKs a Done, or sends it back with a note. */
  async check(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { ok?: boolean; note?: string },
  ) {
    const { task, settings } = await this.load(orgId, taskId);
    this.assertGiverSide(task, settings, userId, role);
    const flow = readDelegationFlow(task.metadata);
    if (task.status !== 'done' || flow.doneCheck?.state !== 'pending')
      throw new TeError('delegation.nothingToCheck');
    const note = cleanNote(body?.note, 1000);
    const ok = body?.ok === true;
    if (!ok && !note) throw new TeError('delegation.sendBackWhy');
    const now = new Date();
    const doneCheck: DoneCheck = {
      state: ok ? 'ok' : 'sent_back',
      at: now.toISOString(),
      by: userId,
      note,
    };
    if (ok) {
      await this.patchMeta(task.id, { doneCheck });
    } else {
      const meta = { ...(task.metadata ?? {}), doneCheck };
      await this.db
        .update(tasks)
        .set({
          status: 'todo',
          completedAt: null,
          completedReason: null,
          metadata: meta,
          updatedAt: now,
        })
        .where(eq(tasks.id, task.id));
    }
    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      actorId: userId,
      event: ok ? 'check_ok' : 'sent_back',
      note,
    });
    if (task.assignedToId && task.assignedToId !== userId) {
      await this.tell(orgId, settings, [task.assignedToId], task.id, 'delegation_checked', (lang) => ({
        title: tr(lang, ok ? 'delegation.checkOkTitle' : 'delegation.sentBackTitle'),
        text: `${task.title}${note ? ` — ${note}` : ''}`,
      }));
    }
    return { ok: true, state: doneCheck.state };
  }

  // -------------------------------------------------------------------------
  // More time: the doer asks, the giver decides
  // -------------------------------------------------------------------------

  async askTime(
    orgId: string,
    userId: string,
    taskId: string,
    body: { dueAt?: string; reason?: string },
  ) {
    const { task, settings, chainStep } = await this.load(orgId, taskId, true);
    if (chainStep ? !newDateOn(settings) : !settings.delegation.doerAsksTime)
      throw new TeError('delegation.askTimeOff');
    if (!isDoer(task, userId)) throw new TeError('delegation.onlyDoer', {}, 'forbidden');
    if (!OPEN.includes(task.status)) throw new TeError('task.closed');
    if (readDelegationFlow(task.metadata).timeAsk?.state === 'pending')
      throw new TeError('delegation.askPending');
    const at = new Date(String(body?.dueAt ?? ''));
    if (Number.isNaN(at.getTime())) throw new TeError('delegation.pickDate');
    if (at.getTime() < Date.now()) throw new TeError('delegation.dateInPast');
    if (task.dueAt && task.dueAt.getTime() === at.getTime())
      throw new TeError('delegation.sameDate');
    const reason = cleanNote(body?.reason, 500);
    if (!reason) throw new TeError('delegation.askWhy');
    const timeAsk: TimeAsk = {
      state: 'pending',
      dueAt: at.toISOString(),
      reason,
      at: new Date().toISOString(),
      by: userId,
    };
    await this.patchMeta(task.id, { timeAsk });
    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      actorId: userId,
      event: 'time_asked',
      note: reason,
      data: { from: task.dueAt?.toISOString() ?? null, to: timeAsk.dueAt },
    });
    // A chain step has no giver: the chain's PC decides (else whoever answers its help slips).
    const deciders = chainStep
      ? newDateDeciders(settings)
      : [this.giverOf(task)].filter((x): x is string => !!x);
    const told = deciders.filter((id) => id !== userId);
    if (told.length) {
      const doer = await this.nameOf(userId);
      await this.tell(
        orgId,
        settings,
        told,
        task.id,
        'delegation_time_asked',
        (lang) => ({
          title: tr(lang, 'delegation.timeAskedTitle', { name: doer }),
          text: `${task.title} — ${reason}`,
        }),
        chainStep ? ['inapp', 'whatsapp'] : ['inapp'],
      );
    }
    return { ok: true, timeAsk };
  }

  async decideTime(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    body: { ok?: boolean; note?: string },
  ) {
    const { task, settings, chainStep } = await this.load(orgId, taskId, true);
    // On a chain step the people told about the ask may answer it too.
    const chainDecider =
      chainStep && newDateDeciders(settings).includes(userId);
    if (!chainDecider) this.assertGiverSide(task, settings, userId, role);
    const ask = readDelegationFlow(task.metadata).timeAsk;
    if (!ask || ask.state !== 'pending') throw new TeError('delegation.noTimeAsk');
    const ok = body?.ok === true;
    const note = cleanNote(body?.note, 500);
    // Yes moves the date the normal way: counted for the colour, doer told.
    if (ok)
      await this.delegations.changeDue(
        orgId,
        userId,
        role,
        task.id,
        { dueAt: ask.dueAt, note: note ?? ask.reason },
        { allowed: chainDecider },
      );
    const decided: TimeAsk = {
      ...ask,
      state: ok ? 'approved' : 'rejected',
      decidedBy: userId,
      note,
    };
    await this.patchMeta(task.id, { timeAsk: decided });
    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      actorId: userId,
      event: ok ? 'time_approved' : 'time_rejected',
      note,
    });
    const doers = task.candidateUserIds?.length
      ? task.candidateUserIds
      : task.assignedToId
        ? [task.assignedToId]
        : [];
    if (!ok && doers.length) {
      await this.tell(orgId, settings, doers, task.id, 'delegation_time_decided', (lang) => ({
        title: tr(lang, 'delegation.timeRejectedTitle'),
        text: `${task.title}${note ? ` — ${note}` : ''}`,
      }));
    }
    return { ok: true, state: decided.state };
  }

  // -------------------------------------------------------------------------
  // "How far" update
  // -------------------------------------------------------------------------

  async progress(
    orgId: string,
    userId: string,
    taskId: string,
    body: { note?: string },
  ) {
    const { task, settings } = await this.load(orgId, taskId);
    if (!settings.delegation.progressUpdates) throw new TeError('delegation.updatesOff');
    if (task.assignedToId !== userId) throw new TeError('delegation.onlyDoer', {}, 'forbidden');
    if (!OPEN.includes(task.status)) throw new TeError('task.closed');
    const note = cleanNote(body?.note, 1000);
    if (!note) throw new TeError('delegation.updateEmpty');
    const lastUpdate = { note, at: new Date().toISOString(), by: userId };
    await this.patchMeta(task.id, { lastUpdate });
    await this.db.insert(taskEvents).values({
      organizationId: orgId,
      taskId: task.id,
      actorId: userId,
      event: 'progress',
      note,
    });
    const giver = this.giverOf(task);
    if (giver && giver !== userId) {
      const doer = await this.nameOf(userId);
      await this.tell(orgId, settings, [giver], task.id, 'delegation_progress', (lang) => ({
        title: tr(lang, 'delegation.progressTitle', { name: doer }),
        text: `${task.title} — ${note}`,
      }));
    }
    return { ok: true, lastUpdate };
  }

  // -------------------------------------------------------------------------

  /**
   * The task and the settings it runs on. `chainSteps` lets a chain step through
   * (only "new date" uses it); then the settings are its chain's (G4 ladder).
   */
  private async load(orgId: string, taskId: string, chainSteps = false) {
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
    const chainStep = chainSteps && task.workKind === 'fms';
    // An MCP-given task works like a delegation on the doer's card.
    if (task.workKind !== 'delegation' && !isMcpGivenTask(task) && !chainStep)
      throw new TeError('delegation.notDelegation');
    const settings = chainStep
      ? (await this.settingsService.settingsForTask(orgId, task.id)).settings
      : await this.settingsService.get(orgId);
    return { task, settings, chainStep };
  }

  private giverOf(task: Task) {
    const g = task.metadata?.createdById;
    return typeof g === 'string' && g ? g : null;
  }

  /** Who gave it, or anyone allowed to manage delegations (owner / PC / manager). */
  private assertGiverSide(
    task: Task,
    settings: TaskEngineSettings,
    userId: string,
    role: string,
  ) {
    if (
      this.giverOf(task) !== userId &&
      !canAccess(settings.access, 'delegate', {
        userId,
        role,
        pcUserIds: settings.roles.pcUserIds,
      })
    )
      throw new TeError('delegation.editNotAllowed', {}, 'forbidden');
  }

  /** Merge keys into metadata without losing what other writers put there. */
  private async patchMeta(taskId: string, patch: Record<string, unknown>) {
    const [row] = await this.db
      .select({ metadata: tasks.metadata })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    await this.db
      .update(tasks)
      .set({
        metadata: { ...(row?.metadata ?? {}), ...patch },
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, taskId));
  }

  private async nameOf(userId: string) {
    const [u] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return u?.name ?? 'Team';
  }

  private async tell(
    orgId: string,
    settings: TaskEngineSettings,
    people: string[],
    taskId: string,
    kind: string,
    msg: (lang: Parameters<typeof tr>[0]) => { title: string; text: string },
    channels: ('inapp' | 'whatsapp')[] = ['inapp'],
  ) {
    const timeZone = await loadOrgTimezone(this.db, orgId);
    await this.notifier.notify({ orgId, settings, timeZone }, people, {
      title: (lang) => msg(lang).title,
      text: (lang) => msg(lang).text,
      channels,
      kind,
      taskId,
    });
  }
}
