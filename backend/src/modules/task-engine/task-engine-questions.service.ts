import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { NotifyContext } from './task-engine-notifier.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  taskEvents,
  taskThreadMessages,
  taskThreads,
  type TaskEngineAskChannel,
  type TaskEngineSettings,
  type TaskThreadStatus,
} from '../../core/database/schema/task_engine.js';
import { TeError, tr } from './i18n/translate.js';
import {
  loadOrgTimezone,
  zonedDateKey,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { canActOnTask } from './utils/access.util.js';
import {
  attachmentAllowed,
  canAskFrom,
  canPick,
  nextThreadStep,
  routeInquiry,
  routeQuestion,
  shouldAutoClose,
  statusAfterMessage,
  type QuestionRoute,
  type ReceiverPeople,
} from './utils/questions.util.js';

export interface QuestionAttachment {
  storageKey: string;
  kind: 'photo' | 'voice';
}

export interface AskInput {
  /** null / missing = a general inquiry. */
  taskId?: string | null;
  body?: string;
  /** The person the worker picked (needs "pick" on); for an inquiry with delivery "worker_picks". */
  pickUserId?: string | null;
  channel?: TaskEngineAskChannel;
  attachment?: QuestionAttachment | null;
}

export interface Asker {
  orgId: string;
  userId: string;
  role: string;
}

/**
 * Worker questions (docs/task-engine-questions-plan.md Q2). A thread hangs off a
 * task (or none, for a general inquiry); who it goes to, where it can be asked
 * from and who is told are all owner settings. It is never scored and never
 * makes a task "atka" — that stays with the Help Slip.
 */
@Injectable()
export class TaskEngineQuestionsService {
  private readonly logger = new Logger(TaskEngineQuestionsService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // What the ask form needs
  // -------------------------------------------------------------------------

  /** Switches and people for the "Poochho" form (one task, or none for an inquiry). */
  async options(
    who: Asker,
    taskId: string | null,
    channel: TaskEngineAskChannel,
  ) {
    const settings = taskId
      ? (await this.settingsService.settingsForTask(who.orgId, taskId)).settings
      : await this.settingsService.get(who.orgId);
    const q = settings.questions;
    const members = await this.members(who.orgId);
    const pcIds = settings.roles.pcUserIds;
    const pickable = members.filter(
      (m) =>
        m.id !== who.userId &&
        canPick(q, m.id, { role: m.role, isPc: pcIds.includes(m.id) }),
    );
    const inquiryPeople = await this.inquiryChoices(who, settings, members);
    return {
      canAsk: canAskFrom(q, channel),
      canRoute: q.askModes.includes('route'),
      canPick: q.askModes.includes('pick'),
      pickable: q.askModes.includes('pick')
        ? pickable.map((m) => ({ id: m.id, name: m.name }))
        : [],
      allowGeneralInquiry: q.allowGeneralInquiry && canAskFrom(q, channel),
      inquiryDelivery: q.inquiryDelivery,
      inquiryChoices: q.inquiryDelivery === 'worker_picks' ? inquiryPeople : [],
      allowPhoto: q.allowPhoto,
      allowVoice: q.allowVoice,
      answerWithinHours: q.answerWithinHours,
    };
  }

  // -------------------------------------------------------------------------
  // Ask / reply / close
  // -------------------------------------------------------------------------

  async ask(who: Asker, input: AskInput) {
    const channel: TaskEngineAskChannel = input.channel ?? 'app';
    const taskId = input.taskId || null;
    const now = new Date();
    const { settings, task } = await this.context(who, taskId);
    const q = settings.questions;
    if (!q.enabled) throw new TeError('questions.off');
    if (!canAskFrom(q, channel)) throw new TeError('questions.channelOff');
    const { body, attachment } = this.clean(settings, input);

    const members = await this.members(who.orgId);
    const timeZone = await loadOrgTimezone(this.db, who.orgId);
    const people = this.people(
      settings,
      members,
      {
        assignerId:
          typeof task?.metadata?.createdById === 'string'
            ? (task.metadata.createdById as string)
            : null,
      },
      zonedDateKey(now, timeZone),
    );
    let route: QuestionRoute;
    if (taskId) {
      const pick = input.pickUserId || null;
      const picked = members.find((m) => m.id === pick);
      route = routeQuestion(
        q,
        people,
        who.userId,
        pick,
        picked
          ? {
              role: picked.role,
              isPc: settings.roles.pcUserIds.includes(pick!),
            }
          : null,
      );
    } else {
      route = routeInquiry(q, people, who.userId, input.pickUserId || null);
    }

    let threadId = '';
    let reused = false;
    await this.db.transaction(async (tx) => {
      // One running thread per person per task: a second question joins it.
      const [open] = taskId
        ? await tx
            .select({ id: taskThreads.id })
            .from(taskThreads)
            .where(
              and(
                eq(taskThreads.organizationId, who.orgId),
                eq(taskThreads.taskId, taskId),
                eq(taskThreads.openedById, who.userId),
                eq(taskThreads.kind, 'question'),
                inArray(taskThreads.status, ['open', 'answered']),
              ),
            )
            .limit(1)
        : [];
      if (open) {
        threadId = open.id;
        reused = true;
        await tx
          .update(taskThreads)
          .set({
            status: 'open',
            routedToUserIds: route.routedTo,
            fallbackChain: route.fallbackChain,
            escalationLevel: 0,
            remindedAt: null,
            lastMessageAt: now,
          })
          .where(eq(taskThreads.id, open.id));
      } else {
        const [row] = await tx
          .insert(taskThreads)
          .values({
            organizationId: who.orgId,
            taskId,
            kind: taskId ? 'question' : 'inquiry',
            openedById: who.userId,
            routedToUserIds: route.routedTo,
            fallbackChain: route.fallbackChain,
            channel,
            answerWithinHours: q.answerWithinHours,
            lastMessageAt: now,
          })
          .returning({ id: taskThreads.id });
        threadId = row.id;
      }
      await tx.insert(taskThreadMessages).values({
        organizationId: who.orgId,
        threadId,
        authorId: who.userId,
        body,
        attachmentUrl: attachment?.storageKey ?? null,
        attachmentKind: attachment?.kind ?? null,
        readBy: [who.userId],
      });
      if (taskId)
        await tx.insert(taskEvents).values({
          organizationId: who.orgId,
          taskId,
          instanceId: task?.processInstanceId ?? null,
          actorId: who.userId,
          event: 'question_asked',
          note: body.slice(0, 1000),
          data: { threadId, routedTo: route.routedTo, channel, reused },
        });
    });

    await this.alert(
      settings,
      who.orgId,
      route.routedTo,
      q.alertChannels,
      'questions.newTitle',
      await this.userName(who.userId),
      body,
      taskId,
      now,
    );
    return { ok: true, threadId, routedTo: route.routedTo };
  }

  async reply(
    who: Asker,
    threadId: string,
    input: { body?: string; attachment?: QuestionAttachment | null },
  ) {
    const thread = await this.thread(who.orgId, threadId);
    await this.assertParticipant(who, thread);
    if (thread.status === 'closed') throw new TeError('questions.closed');
    const { settings } = await this.context(who, thread.taskId);
    const { body, attachment } = this.clean(settings, input);
    const now = new Date();
    const next = statusAfterMessage(
      thread.status as TaskThreadStatus,
      who.userId,
      thread.openedById,
    );
    const isOpener = who.userId === thread.openedById;
    await this.db.transaction(async (tx) => {
      await tx.insert(taskThreadMessages).values({
        organizationId: who.orgId,
        threadId,
        authorId: who.userId,
        body,
        attachmentUrl: attachment?.storageKey ?? null,
        attachmentKind: attachment?.kind ?? null,
        readBy: [who.userId],
      });
      await tx
        .update(taskThreads)
        .set({
          status: next,
          lastMessageAt: now,
          // The clock restarts when the worker writes again.
          ...(isOpener ? { remindedAt: null } : {}),
          ...(!isOpener && !thread.answeredAt ? { answeredAt: now } : {}),
        })
        .where(eq(taskThreads.id, threadId));
      if (thread.taskId && !isOpener && thread.status === 'open')
        await tx.insert(taskEvents).values({
          organizationId: who.orgId,
          taskId: thread.taskId,
          actorId: who.userId,
          event: 'question_answered',
          note: body.slice(0, 1000),
          data: { threadId },
        });
    });
    const q = settings.questions;
    const name = await this.userName(who.userId);
    if (isOpener)
      await this.alert(
        settings,
        who.orgId,
        thread.routedToUserIds,
        q.alertChannels,
        'questions.replyTitle',
        name,
        body,
        thread.taskId,
        now,
      );
    else if (thread.openedById)
      await this.alert(
        settings,
        who.orgId,
        [thread.openedById],
        q.answerChannels,
        'questions.answerTitle',
        name,
        body,
        thread.taskId,
        now,
      );
    return { ok: true, status: next };
  }

  async close(who: Asker, threadId: string) {
    const thread = await this.thread(who.orgId, threadId);
    await this.assertParticipant(who, thread);
    if (thread.status === 'closed') return { ok: true };
    const now = new Date();
    await this.db.transaction(async (tx) => {
      await tx
        .update(taskThreads)
        .set({ status: 'closed', closedAt: now })
        .where(eq(taskThreads.id, threadId));
      if (thread.taskId)
        await tx.insert(taskEvents).values({
          organizationId: who.orgId,
          taskId: thread.taskId,
          actorId: who.userId,
          event: 'question_closed',
          data: { threadId },
        });
    });
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /**
   * scope mine = I asked · forMe = it is with me · all = everything (needs the
   * "questions" permission). taskId narrows to one task (the drawer).
   */
  async list(
    who: Asker,
    opts: {
      scope?: 'mine' | 'forMe' | 'all';
      status?: TaskThreadStatus;
      taskId?: string;
      limit?: number;
    } = {},
  ) {
    const scope = opts.scope ?? 'mine';
    const seeAll = await this.settingsService.can(
      who.orgId,
      who.userId,
      who.role,
      'questions',
    );
    if (scope === 'all' && !seeAll)
      throw new TeError('access.denied', {}, 'forbidden');
    const mineOrForMe = or(
      eq(taskThreads.openedById, who.userId),
      sql`${taskThreads.routedToUserIds} @> ${JSON.stringify([who.userId])}::jsonb`,
    );
    const where = [
      eq(taskThreads.organizationId, who.orgId),
      opts.status ? eq(taskThreads.status, opts.status) : undefined,
      opts.taskId ? eq(taskThreads.taskId, opts.taskId) : undefined,
      scope === 'mine'
        ? eq(taskThreads.openedById, who.userId)
        : scope === 'forMe'
          ? sql`${taskThreads.routedToUserIds} @> ${JSON.stringify([who.userId])}::jsonb`
          : // A drawer for a task shows what this person may see, others only their own.
            opts.taskId && !seeAll
            ? mineOrForMe
            : undefined,
    ].filter(Boolean) as ReturnType<typeof eq>[];
    const rows = await this.db
      .select({
        thread: taskThreads,
        openerName: users.name,
        taskTitle: tasks.title,
      })
      .from(taskThreads)
      .leftJoin(users, eq(users.id, taskThreads.openedById))
      .leftJoin(tasks, eq(tasks.id, taskThreads.taskId))
      .where(and(...where))
      .orderBy(desc(taskThreads.lastMessageAt))
      .limit(Math.min(Math.max(opts.limit ?? 50, 1), 200));
    if (!rows.length) return { threads: [] };
    const ids = rows.map((r) => r.thread.id);
    const last = await this.db
      .select({
        threadId: taskThreadMessages.threadId,
        body: taskThreadMessages.body,
        authorId: taskThreadMessages.authorId,
        createdAt: taskThreadMessages.createdAt,
      })
      .from(taskThreadMessages)
      .where(inArray(taskThreadMessages.threadId, ids))
      .orderBy(desc(taskThreadMessages.createdAt));
    const lastBy = new Map<string, (typeof last)[number]>();
    for (const m of last)
      if (!lastBy.has(m.threadId)) lastBy.set(m.threadId, m);
    const unread = await this.db
      .select({
        threadId: taskThreadMessages.threadId,
        n: sql<number>`count(*)::int`,
      })
      .from(taskThreadMessages)
      .where(
        and(
          inArray(taskThreadMessages.threadId, ids),
          sql`${taskThreadMessages.authorId} is distinct from ${who.userId}`,
          sql`not (${taskThreadMessages.readBy} @> ${JSON.stringify([who.userId])}::jsonb)`,
        ),
      )
      .groupBy(taskThreadMessages.threadId);
    const unreadBy = new Map(unread.map((u) => [u.threadId, u.n]));
    return {
      threads: rows.map((r) => ({
        id: r.thread.id,
        kind: r.thread.kind,
        status: r.thread.status,
        taskId: r.thread.taskId,
        taskTitle: r.taskTitle ?? null,
        openedById: r.thread.openedById,
        openedByName: r.openerName ?? null,
        routedToUserIds: r.thread.routedToUserIds,
        channel: r.thread.channel,
        lastMessage: lastBy.get(r.thread.id)?.body ?? '',
        lastMessageAt: r.thread.lastMessageAt,
        unread: unreadBy.get(r.thread.id) ?? 0,
        createdAt: r.thread.createdAt,
      })),
    };
  }

  /** One thread with its messages; marks the other side's messages read for the viewer. */
  async get(who: Asker, threadId: string) {
    const thread = await this.thread(who.orgId, threadId);
    await this.assertParticipant(who, thread);
    await this.db
      .update(taskThreadMessages)
      .set({
        readBy: sql`${taskThreadMessages.readBy} || ${JSON.stringify([who.userId])}::jsonb`,
      })
      .where(
        and(
          eq(taskThreadMessages.threadId, threadId),
          sql`not (${taskThreadMessages.readBy} @> ${JSON.stringify([who.userId])}::jsonb)`,
        ),
      );
    const messages = await this.db
      .select({
        id: taskThreadMessages.id,
        authorId: taskThreadMessages.authorId,
        authorName: users.name,
        body: taskThreadMessages.body,
        attachmentUrl: taskThreadMessages.attachmentUrl,
        attachmentKind: taskThreadMessages.attachmentKind,
        createdAt: taskThreadMessages.createdAt,
      })
      .from(taskThreadMessages)
      .leftJoin(users, eq(users.id, taskThreadMessages.authorId))
      .where(eq(taskThreadMessages.threadId, threadId))
      .orderBy(taskThreadMessages.createdAt);
    const [task] = thread.taskId
      ? await this.db
          .select({ title: tasks.title })
          .from(tasks)
          .where(eq(tasks.id, thread.taskId))
          .limit(1)
      : [];
    return {
      id: thread.id,
      kind: thread.kind,
      status: thread.status,
      taskId: thread.taskId,
      taskTitle: task?.title ?? null,
      openedById: thread.openedById,
      routedToUserIds: thread.routedToUserIds,
      messages,
    };
  }

  /** Bell badge: threads waiting for me to answer + answers I have not read. */
  async badge(who: Asker) {
    const mine = JSON.stringify([who.userId]);
    const [waiting] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(taskThreads)
      .where(
        and(
          eq(taskThreads.organizationId, who.orgId),
          eq(taskThreads.status, 'open'),
          sql`${taskThreads.routedToUserIds} @> ${mine}::jsonb`,
        ),
      );
    const [unread] = await this.db
      .select({
        n: sql<number>`count(distinct ${taskThreadMessages.threadId})::int`,
      })
      .from(taskThreadMessages)
      .innerJoin(taskThreads, eq(taskThreads.id, taskThreadMessages.threadId))
      .where(
        and(
          eq(taskThreads.organizationId, who.orgId),
          eq(taskThreads.openedById, who.userId),
          sql`${taskThreadMessages.authorId} is distinct from ${who.userId}`,
          sql`not (${taskThreadMessages.readBy} @> ${mine}::jsonb)`,
        ),
      );
    return { waiting: waiting?.n ?? 0, unread: unread?.n ?? 0 };
  }

  // -------------------------------------------------------------------------
  // Scheduler (every 15 minutes, from the Task Engine tick)
  // -------------------------------------------------------------------------

  /**
   * Chase unanswered questions and close old ones, all by the owner's settings:
   * after `answerWithinHours` the same people are reminded once; each following
   * window moves it one level up the fallback chain (the earlier people can
   * still answer). An open question on a late task can also tell the PC
   * (`remindPcWhenTaskLate`). Answered threads close after `autoCloseAfterDays`.
   */
  async tick(ctx: NotifyContext, now: Date) {
    const rows = await this.db
      .select({
        thread: taskThreads,
        dueAt: tasks.dueAt,
        taskStatus: tasks.status,
        completedAt: tasks.completedAt,
        taskDeletedAt: tasks.deletedAt,
        title: tasks.title,
      })
      .from(taskThreads)
      .leftJoin(tasks, eq(tasks.id, taskThreads.taskId))
      .where(
        and(
          eq(taskThreads.organizationId, ctx.orgId),
          inArray(taskThreads.status, ['open', 'answered']),
        ),
      );
    for (const r of rows) {
      try {
        await this.tickThread(ctx, now, r);
      } catch (err: any) {
        this.logger.warn(
          `Question ${r.thread.id} not chased: ${err?.message || err}`,
        );
      }
    }
  }

  private async tickThread(
    ctx: NotifyContext,
    now: Date,
    r: {
      thread: typeof taskThreads.$inferSelect;
      dueAt: Date | null;
      taskStatus: string | null;
      completedAt: Date | null;
      taskDeletedAt: Date | null;
      title: string | null;
    },
  ) {
    const t = r.thread;
    // The settings the question's own task runs on (its chain / group may differ).
    const settings = t.taskId
      ? (await this.settingsService.settingsForTask(ctx.orgId, t.taskId))
          .settings
      : ctx.settings;
    const q = settings.questions;
    const tctx = { ...ctx, settings };

    // Closing: a done task's thread after N days; an inquiry after N days quiet.
    const closeFrom = t.taskId
      ? r.taskStatus === 'done'
        ? r.completedAt
        : null
      : t.status === 'answered'
        ? t.lastMessageAt
        : null;
    if (shouldAutoClose(q, closeFrom, now)) {
      await this.db.transaction(async (tx) => {
        const done = await tx
          .update(taskThreads)
          .set({ status: 'closed', closedAt: now })
          .where(
            and(eq(taskThreads.id, t.id), eq(taskThreads.status, t.status)),
          )
          .returning({ id: taskThreads.id });
        if (done.length && t.taskId)
          await tx.insert(taskEvents).values({
            organizationId: ctx.orgId,
            taskId: t.taskId,
            event: 'question_closed',
            data: { threadId: t.id, auto: true },
            createdAt: now,
          });
      });
      return;
    }
    if (t.status !== 'open') return;

    const last = await this.lastMessage(t.id);
    const name = last?.authorId ? await this.userName(last.authorId) : '';
    const text = last?.body || '';

    // A late task with an open question: the PC hears about the delay once.
    if (
      q.remindPcWhenTaskLate &&
      t.taskId &&
      r.dueAt &&
      r.dueAt < now &&
      r.taskStatus !== 'done' &&
      !r.taskDeletedAt
    ) {
      const told = await this.db
        .select({ id: taskEvents.id })
        .from(taskEvents)
        .where(
          and(
            eq(taskEvents.taskId, t.taskId),
            eq(taskEvents.event, 'reminded'),
            sql`${taskEvents.data}->>'kind' = 'question_late'`,
            sql`${taskEvents.data}->>'threadId' = ${t.id}`,
          ),
        )
        .limit(1);
      const pc = settings.roles.pcUserIds.filter(
        (id) => id !== t.openedById && !t.routedToUserIds.includes(id),
      );
      if (!told.length && pc.length) {
        await this.db.insert(taskEvents).values({
          organizationId: ctx.orgId,
          taskId: t.taskId,
          event: 'reminded',
          data: { kind: 'question_late', threadId: t.id, recipients: pc },
          createdAt: now,
        });
        await this.alert(
          tctx.settings,
          ctx.orgId,
          pc,
          q.alertChannels,
          'questions.lateTitle',
          name,
          `${r.title ?? ''}: ${text}`,
          t.taskId,
          now,
        );
      }
    }

    const step = nextThreadStep(
      {
        status: t.status as TaskThreadStatus,
        lastMessageAt: t.lastMessageAt,
        answerWithinHours: t.answerWithinHours,
        escalationLevel: t.escalationLevel,
        remindedAt: t.remindedAt,
      },
      t.fallbackChain.length,
      now,
    );
    if (step === 'remind') {
      const done = await this.db
        .update(taskThreads)
        .set({ remindedAt: now })
        .where(and(eq(taskThreads.id, t.id), isNull(taskThreads.remindedAt)))
        .returning({ id: taskThreads.id });
      if (done.length)
        await this.alert(
          settings,
          ctx.orgId,
          t.routedToUserIds,
          q.alertChannels,
          'questions.remindTitle',
          name,
          text,
          t.taskId,
          now,
        );
    } else if (step === 'move_on') {
      const level = t.escalationLevel;
      const next = (t.fallbackChain[level] ?? []).filter(Boolean);
      if (!next.length) return;
      const people = [...new Set([...t.routedToUserIds, ...next])];
      const done = await this.db
        .update(taskThreads)
        .set({
          escalationLevel: level + 1,
          routedToUserIds: people,
          remindedAt: now,
        })
        .where(
          and(
            eq(taskThreads.id, t.id),
            eq(taskThreads.status, 'open'),
            eq(taskThreads.escalationLevel, level),
          ),
        )
        .returning({ id: taskThreads.id });
      if (!done.length) return;
      if (t.taskId)
        await this.db.insert(taskEvents).values({
          organizationId: ctx.orgId,
          taskId: t.taskId,
          event: 'escalated',
          data: {
            kind: 'question',
            threadId: t.id,
            level: level + 1,
            recipients: next,
          },
          createdAt: now,
        });
      await this.alert(
        settings,
        ctx.orgId,
        next,
        q.alertChannels,
        'questions.movedTitle',
        name,
        text,
        t.taskId,
        now,
      );
    }
  }

  private async lastMessage(threadId: string) {
    const [m] = await this.db
      .select({
        body: taskThreadMessages.body,
        authorId: taskThreadMessages.authorId,
      })
      .from(taskThreadMessages)
      .where(eq(taskThreadMessages.threadId, threadId))
      .orderBy(desc(taskThreadMessages.createdAt))
      .limit(1);
    return m ?? null;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /** Settings the question runs on, and the task it is about (checked: mine, or I manage). */
  private async context(who: Asker, taskId: string | null) {
    if (!taskId)
      return {
        settings: await this.settingsService.get(who.orgId),
        task: null,
      };
    const [task] = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.organizationId, who.orgId),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (!task) throw new TeError('task.notFound', {}, 'notFound');
    // Anyone who may see the thread may read the task's settings; asking needs the task to be theirs.
    if (!canActOnTask(task, who.userId, who.role))
      throw new TeError('task.notYours', {}, 'forbidden');
    const { settings } = await this.settingsService.settingsForTask(
      who.orgId,
      taskId,
    );
    return { settings, task };
  }

  private clean(
    settings: TaskEngineSettings,
    input: { body?: string; attachment?: QuestionAttachment | null },
  ) {
    const body = String(input?.body ?? '')
      .trim()
      .slice(0, 1000);
    const attachment = input?.attachment ?? null;
    if (attachment) {
      if (!attachmentAllowed(settings.questions, attachment.kind))
        throw new TeError('questions.attachmentOff');
      if (
        typeof attachment.storageKey !== 'string' ||
        !attachment.storageKey.replace(/^\/+/, '').startsWith('ops/')
      )
        throw new TeError('proof.photoNotUploaded');
    }
    if (!body && !attachment) throw new TeError('questions.empty');
    return {
      body,
      attachment: attachment
        ? {
            kind: attachment.kind,
            storageKey: attachment.storageKey.replace(/^\/+/, ''),
          }
        : null,
    };
  }

  private async thread(orgId: string, threadId: string) {
    const [thread] = await this.db
      .select()
      .from(taskThreads)
      .where(
        and(
          eq(taskThreads.id, threadId),
          eq(taskThreads.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!thread) throw new TeError('questions.notFound', {}, 'notFound');
    return thread;
  }

  /** The asker, whoever it is with now, or anyone the owner gave the "questions" permission. */
  private async assertParticipant(
    who: Asker,
    thread: typeof taskThreads.$inferSelect,
  ) {
    if (
      thread.openedById === who.userId ||
      thread.routedToUserIds.includes(who.userId)
    )
      return;
    if (
      await this.settingsService.can(
        who.orgId,
        who.userId,
        who.role,
        'questions',
      )
    )
      return;
    throw new TeError('questions.notFound', {}, 'notFound');
  }

  private async members(orgId: string) {
    return this.db
      .select({
        id: organizationMemberships.userId,
        role: organizationMemberships.role,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, orgId));
  }

  /** Reachable people today: members not on leave (their backup, if set, stands in). */
  private people(
    settings: TaskEngineSettings,
    members: { id: string; role: string }[],
    extra: { assignerId: string | null },
    dayKey: string,
  ): ReceiverPeople {
    const active = new Set(members.map((m) => m.id));
    for (const l of settings.leaves) {
      if (l.from <= dayKey && dayKey <= l.to) {
        active.delete(l.userId);
        if (l.backupUserId && members.some((m) => m.id === l.backupUserId))
          active.add(l.backupUserId);
      }
    }
    // A person on leave is replaced by their backup in every list.
    const sub = (ids: string[]) =>
      ids.map(
        (id) =>
          settings.leaves.find(
            (l) => l.userId === id && l.from <= dayKey && dayKey <= l.to,
          )?.backupUserId || id,
      );
    return {
      assignerId: extra.assignerId ? sub([extra.assignerId])[0] : null,
      pcIds: sub(settings.roles.pcUserIds),
      ownerIds: members.filter((m) => m.role === 'owner').map((m) => m.id),
      activeIds: active,
    };
  }

  private async inquiryChoices(
    who: Asker,
    settings: TaskEngineSettings,
    members: { id: string; role: string; name: string | null }[],
  ) {
    const q = settings.questions;
    if (!q.allowGeneralInquiry || q.inquiryDelivery !== 'worker_picks')
      return [];
    const people = this.people(
      settings,
      members,
      { assignerId: null },
      zonedDateKey(new Date(), await loadOrgTimezone(this.db, who.orgId)),
    );
    try {
      const r = routeInquiry(
        { ...q, inquiryDelivery: 'all' },
        people,
        who.userId,
        null,
      );
      return r.routedTo.map((id) => ({
        id,
        name: members.find((m) => m.id === id)?.name ?? null,
      }));
    } catch {
      return [];
    }
  }

  private async userName(userId: string) {
    const [u] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return u?.name ?? '';
  }

  /** Bell (+ WhatsApp if the owner chose it). A failed alert never fails the question. */
  private async alert(
    settings: TaskEngineSettings,
    orgId: string,
    userIds: string[],
    channels: ('inapp' | 'whatsapp')[],
    titleKey:
      | 'questions.newTitle'
      | 'questions.answerTitle'
      | 'questions.replyTitle'
      | 'questions.remindTitle'
      | 'questions.movedTitle'
      | 'questions.lateTitle',
    name: string,
    text: string,
    taskId: string | null,
    now: Date,
  ) {
    if (!userIds.length || !channels.length) return;
    try {
      const timeZone = await loadOrgTimezone(this.db, orgId);
      await this.notifier.notify({ orgId, settings, timeZone, now }, userIds, {
        title: (lang) => tr(lang, titleKey),
        text: (lang) => tr(lang, 'questions.newText', { name, text }),
        channels,
        kind: 'question',
        taskId,
      });
    } catch (err: any) {
      this.logger.warn(`Question alert failed: ${err?.message || err}`);
    }
  }
}
