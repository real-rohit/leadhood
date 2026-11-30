import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks, type WorkKind } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  taskEngineWaState,
  taskEvents,
  type TaskEngineLanguage,
  type TaskEngineSettings,
  type WaStateKind,
} from '../../core/database/schema/task_engine.js';
import {
  TASK_ENGINE_WA_REPLY_EVENT,
  type TaskEngineWaReplyEvent,
} from '../../shared/events/task-engine-wa.event.js';
import {
  loadOrgTimezone,
  zonedDateKey,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  TaskEngineNotifierService,
  type NotifyContext,
} from './task-engine-notifier.service.js';
import { TaskEngineQuestionsService } from './task-engine-questions.service.js';
import { TaskEngineLanguageService } from './task-engine-language.service.js';
import {
  TeError,
  lateLabelIn,
  tr,
  type MessageKey,
  type MessageParams,
} from './i18n/translate.js';
import { hoursLate } from './utils/sla.util.js';
import {
  assignNumbers,
  guessCategory,
  parseWaCommand,
  type NumberedItem,
} from './utils/wa-reply.util.js';

const OPEN = ['todo', 'in_progress', 'blocked'] as const;
/** What a doer can close or get help on by WhatsApp (sales leads have their own flow). */
const LIST_KINDS: WorkKind[] = ['fms', 'checklist', 'delegation', 'material'];
const MIN_MS = 60_000;
const DAY_MS = 24 * 60 * MIN_MS;

type Task = typeof tasks.$inferSelect;

interface Ctx {
  orgId: string;
  userId: string;
  settings: TaskEngineSettings;
  timeZone: string;
  now: Date;
  messageId: string;
  /** The person's language — every reply is written in it. */
  lang: TaskEngineLanguage;
}

const t = (ctx: Ctx, key: MessageKey, params?: MessageParams) =>
  tr(ctx.lang, key, params);

/**
 * WhatsApp replies (docs/task-engine-phase2-plan.md S5): a doer answers the
 * notifier number with "2 DONE", "3 DONE 450", a photo, "GALAT 2", "HELP 4 …",
 * "LIST" or a time. Off unless Rules setup turns it on (and, during the first
 * test, only for the listed people). All state lives in task_engine_wa_state
 * with an expiry; nothing is kept in memory. Chain steps are never closed by text.
 */
@Injectable()
export class TaskEngineWaReplyService {
  private readonly logger = new Logger(TaskEngineWaReplyService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly language: TaskEngineLanguageService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly taskService: Pick<
      EscalationTaskService,
      'completeTaskById'
    >,
    private readonly questions: TaskEngineQuestionsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** Whether this person's WhatsApp replies are handled (switch + test list). */
  isOn(settings: TaskEngineSettings, userId: string): boolean {
    const wr = settings.whatsappReplies;
    return (
      wr.enabled && (!wr.testUserIds.length || wr.testUserIds.includes(userId))
    );
  }

  @OnEvent(TASK_ENGINE_WA_REPLY_EVENT, { async: true })
  async onReply(evt: TaskEngineWaReplyEvent): Promise<void> {
    try {
      await this.handle(evt);
    } catch (err: any) {
      // Never let a reply bug touch the message pipeline; the drop already happened.
      this.logger.warn(
        `WhatsApp reply failed for ${evt.userId}: ${err?.message || err}`,
      );
    }
  }

  async handle(
    evt: TaskEngineWaReplyEvent,
    now = new Date(),
  ): Promise<string | null> {
    const settings = await this.settingsService.get(evt.organizationId);
    if (!this.isOn(settings, evt.userId)) return null;
    const ctx: Ctx = {
      orgId: evt.organizationId,
      userId: evt.userId,
      settings,
      timeZone: await loadOrgTimezone(this.db, evt.organizationId),
      now,
      messageId: evt.message.id,
      lang: await this.language.forUser(evt.organizationId, evt.userId),
    };
    // Same message delivered twice → acted on once.
    if (!(await this.claim(ctx, 'msg', evt.message.id, 2 * DAY_MS)))
      return null;

    const isPhoto = evt.message.type === 'image';
    const cmd = parseWaCommand(evt.message.content);
    let photo: { storageKey: string; mimeType: string } | null = null;
    if (isPhoto && evt.storeMedia) {
      photo = await evt.storeMedia(
        `ops/${ctx.orgId}/wa-proof/${evt.message.id}.jpg`,
      );
    }

    let reply: string | null = null;
    if (cmd.type === 'done') {
      reply = await this.done(ctx, cmd.items, cmd.proofNumber, photo);
    } else if (isPhoto) {
      // A photo now, "N DONE" a little later: keep it for the photo window.
      if (photo) {
        await this.put(
          ctx,
          'photo',
          'last',
          { files: [photo] },
          settings.whatsappReplies.photoWindowMinutes * MIN_MS,
        );
        reply = t(ctx, 'wa.photoKept', {
          min: settings.whatsappReplies.photoWindowMinutes,
        });
      } else reply = t(ctx, 'wa.photoFailed');
    } else if (cmd.type === 'undo') {
      reply = await this.undo(ctx, cmd.item);
    } else if (cmd.type === 'help') {
      reply = await this.help(ctx, cmd.item, cmd.problem);
    } else if (cmd.type === 'question') {
      reply = await this.question(ctx, cmd.item, cmd.text);
    } else if (cmd.type === 'list') {
      reply = await this.listText(ctx);
    } else if (cmd.type === 'time') {
      reply = await this.promise(ctx, cmd.text);
    } else if (cmd.looksLikeCommand) {
      // At most one format hint per cooldown; plain chit-chat gets nothing.
      const fresh = await this.claim(
        ctx,
        'cooldown',
        'fail',
        settings.whatsappReplies.failReplyCooldownMinutes * MIN_MS,
        true,
      );
      reply = fresh ? t(ctx, 'wa.formatHint') : null;
    }
    if (reply) await this.send(ctx, reply);
    return reply;
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  private async done(
    ctx: Ctx,
    numbers: number[],
    proofNumber: number | null,
    photo: { storageKey: string; mimeType: string } | null,
  ): Promise<string> {
    const list = await this.todayList(ctx);
    let files = photo ? [photo] : null;
    if (!files) {
      const pending = await this.get(ctx, 'photo', 'last');
      if (pending?.files)
        files = pending.files as { storageKey: string; mimeType: string }[];
    }
    const lines: string[] = [];
    let usedPhoto = false;
    for (const n of numbers) {
      const item = list.items.find((i) => i.n === n);
      const task = item ? list.tasks.get(item.taskId) : undefined;
      if (!item || !task) {
        lines.push(t(ctx, 'wa.notInList', { n }));
        continue;
      }
      const label = `${n}. ${task.title}`;
      if (!this.mine(task, ctx.userId)) {
        lines.push(`${label} — ${t(ctx, 'wa.notYours')}`);
        continue;
      }
      if (!(OPEN as readonly string[]).includes(task.status)) {
        lines.push(`${label} — ${t(ctx, 'wa.alreadyDone')}`);
        continue;
      }
      if (task.workKind === 'fms') {
        // Chain steps close only by their form; a photo sent now is kept on the task.
        if (files) {
          await this.db
            .update(tasks)
            .set({
              metadata: { ...(task.metadata ?? {}), waPhotos: files },
              updatedAt: ctx.now,
            })
            .where(eq(tasks.id, task.id));
          usedPhoto = true;
        }
        lines.push(
          `${label} — ${t(ctx, 'wa.needsForm', { link: this.link(`task=${task.id}`) })}`,
        );
        continue;
      }
      try {
        await this.taskService.completeTaskById(
          ctx.orgId,
          ctx.userId,
          'agent',
          task.id,
          {
            proof: {
              files: files ?? undefined,
              number: proofNumber ?? undefined,
              via: 'whatsapp',
            },
          },
        );
        if (files) usedPhoto = true;
        await this.db.insert(taskEvents).values({
          organizationId: ctx.orgId,
          taskId: task.id,
          actorId: ctx.userId,
          event: 'done',
          data: { via: 'whatsapp', messageId: ctx.messageId, n },
        });
        await this.put(
          ctx,
          'undo',
          task.id,
          { n },
          ctx.settings.whatsappReplies.undoMinutes * MIN_MS,
        );
        lines.push(
          `${label} — ${proofNumber != null ? `${proofNumber}, ` : ''}${t(ctx, 'wa.done')} ✔`,
        );
      } catch (err: any) {
        const key = err instanceof TeError ? err.key : null;
        if (key === 'proof.photoRequired')
          lines.push(`${label} — ${t(ctx, 'wa.needsPhoto', { n })}`);
        else if (key === 'proof.numberRequired')
          lines.push(`${label} — ${t(ctx, 'wa.needsNumber', { n })}`);
        else {
          const msg =
            err instanceof TeError
              ? t(ctx, err.key, err.params)
              : String(err?.message ?? '');
          lines.push(
            `${label} — ${t(ctx, 'wa.failed', { why: msg || t(ctx, 'common.tryAgain') })}`,
          );
        }
      }
    }
    if (usedPhoto) await this.drop(ctx, 'photo', 'last');
    return lines.join('\n');
  }

  private async undo(ctx: Ctx, n: number | null): Promise<string> {
    const list = await this.todayList(ctx);
    let taskId: string | null = null;
    if (n != null) {
      taskId = list.items.find((i) => i.n === n)?.taskId ?? null;
      if (!taskId) return t(ctx, 'wa.notInList', { n });
    } else {
      const [last] = await this.db
        .select()
        .from(taskEngineWaState)
        .where(this.stateWhere(ctx, 'undo'))
        .orderBy(desc(taskEngineWaState.createdAt))
        .limit(1);
      taskId = last?.key ?? null;
    }
    const mark = taskId ? await this.get(ctx, 'undo', taskId) : null;
    const minutes = ctx.settings.whatsappReplies.undoMinutes;
    if (!taskId || !mark) return t(ctx, 'wa.nothingToUndo', { min: minutes });
    const [task] = await this.db
      .update(tasks)
      .set({
        status: 'todo',
        completedAt: null,
        completedReason: null,
        proof: null,
        updatedAt: ctx.now,
      })
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.status, 'done'),
          eq(tasks.organizationId, ctx.orgId),
        ),
      )
      .returning();
    await this.drop(ctx, 'undo', taskId);
    if (!task) return t(ctx, 'wa.cannotUndo');
    await this.db.insert(taskEvents).values({
      organizationId: ctx.orgId,
      taskId,
      actorId: ctx.userId,
      event: 'reopened',
      note: tr(ctx.settings.language, 'wa.wrongDoneNote'),
      data: { via: 'whatsapp', messageId: ctx.messageId },
    });
    const num = list.items.find((i) => i.taskId === taskId)?.n;
    return `${num ?? ''}${num ? '. ' : ''}${task.title} — ${t(ctx, 'wa.reopened')}`;
  }

  /** HELP: save a draft (problem + guessed category); solutions are written in the app. */
  private async help(
    ctx: Ctx,
    n: number | null,
    problem: string,
  ): Promise<string> {
    const list = await this.todayList(ctx);
    const open = list.items.filter((i) => {
      const t = list.tasks.get(i.taskId);
      return t && (OPEN as readonly string[]).includes(t.status);
    });
    let item = n != null ? list.items.find((i) => i.n === n) : undefined;
    if (n == null && open.length === 1) item = open[0];
    if (!item)
      return n != null ? t(ctx, 'wa.notInList', { n }) : t(ctx, 'wa.helpWhich');
    if (problem.trim().length < 3)
      return t(ctx, 'wa.helpWriteProblem', { n: item.n });
    const category = guessCategory(
      problem,
      ctx.settings.helpSlip.categories.map((c) => c.label),
    );
    await this.put(
      ctx,
      'help',
      item.taskId,
      { problem: problem.trim().slice(0, 1000), category },
      DAY_MS,
    );
    return `${item.n}. ${list.tasks.get(item.taskId)?.title ?? ''}\n${t(ctx, 'wa.helpLink', { link: this.link(`help=${item.taskId}`) })}`;
  }

  /**
   * Q <no.> <text>: a question on that task; Q <text>: to the office. Whether it
   * may be asked here, and who gets it, are the owner's settings (the same ones
   * the app and website follow); this only reads the message.
   */
  private async question(
    ctx: Ctx,
    n: number | null,
    text: string,
  ): Promise<string> {
    if (!text.trim()) return t(ctx, 'wa.questionWrite');
    let taskId: string | null = null;
    let title = '';
    if (n != null) {
      const list = await this.todayList(ctx);
      const item = list.items.find((i) => i.n === n);
      if (!item) return t(ctx, 'wa.notInList', { n });
      taskId = item.taskId;
      title = list.tasks.get(item.taskId)?.title ?? '';
    }
    const [member] = await this.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, ctx.orgId),
          eq(organizationMemberships.userId, ctx.userId),
        ),
      )
      .limit(1);
    try {
      await this.questions.ask(
        {
          orgId: ctx.orgId,
          userId: ctx.userId,
          role: String(member?.role ?? 'agent'),
        },
        { taskId, body: text, channel: 'whatsapp' },
      );
    } catch (err: any) {
      if (err instanceof TeError) {
        // Picking a person needs the app; everything else says why in plain words.
        if (
          err.key === 'questions.pickNeeded' ||
          err.key === 'questions.routeNotAllowed'
        )
          return t(ctx, 'wa.questionUseApp');
        return tr(ctx.lang, err.key, err.params);
      }
      throw err;
    }
    return t(ctx, 'wa.questionSent', { task: title ? ` · ${title}` : '' });
  }

  /** "5 baje": recorded on the person's late item and told to the PC — nothing moves. */
  private async promise(ctx: Ctx, text: string): Promise<string> {
    const list = await this.todayList(ctx);
    const late = list.items
      .map((i) => list.tasks.get(i.taskId))
      .filter(
        (t): t is Task =>
          !!t &&
          (OPEN as readonly string[]).includes(t.status) &&
          !!t.dueAt &&
          t.dueAt < ctx.now,
      )
      .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
    const task = late[0];
    if (!task) return t(ctx, 'wa.noLateTask');
    await this.db.insert(taskEvents).values({
      organizationId: ctx.orgId,
      taskId: task.id,
      actorId: ctx.userId,
      event: 'promised',
      note: text.slice(0, 200),
      data: { via: 'whatsapp', messageId: ctx.messageId },
    });
    const [me] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, ctx.userId))
      .limit(1);
    const pc = ctx.settings.roles.pcUserIds.length
      ? ctx.settings.roles.pcUserIds
      : await this.ownerIds(ctx.orgId);
    await this.notifier.notify(this.notifyCtx(ctx), pc, {
      title: (lang) => tr(lang, 'wa.promisedTitle'),
      text: (lang) =>
        `${me?.name ?? 'Team'} · ${task.title}: "${text}" — ${tr(lang, 'wa.promisedText')}`,
      channels: ['inapp'],
      kind: 'promised',
      taskId: task.id,
    });
    return t(ctx, 'wa.promiseNoted', { task: task.title, text });
  }

  // -------------------------------------------------------------------------
  // Today's numbered list (stable all day)
  // -------------------------------------------------------------------------

  /** Numbers kept for the day; new work gets the next number; LIST never renumbers. */
  async todayList(ctx: Ctx) {
    const today = zonedDateKey(ctx.now, ctx.timeZone);
    const [y, m, d] = today.split('-').map(Number);
    const endOfDay = zonedWallToUtc(y, m, d, 23, 59, ctx.timeZone, 59);
    const open = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          inArray(tasks.workKind, LIST_KINDS),
          lte(tasks.dueAt, endOfDay),
          or(
            eq(tasks.assignedToId, ctx.userId),
            sql`${tasks.candidateUserIds} @> ${JSON.stringify([ctx.userId])}::jsonb`,
          ),
        ),
      )
      .orderBy(asc(tasks.dueAt));
    const saved = await this.get(ctx, 'list', today);
    const items = assignNumbers(
      (saved?.items as NumberedItem[]) ?? [],
      open.map((t) => t.id),
    );
    const expires = endOfDay.getTime() + DAY_MS - ctx.now.getTime();
    await this.put(ctx, 'list', today, { items }, expires);
    const known = items.map((i) => i.taskId);
    const rows = known.length
      ? await this.db.select().from(tasks).where(inArray(tasks.id, known))
      : [];
    return { items, tasks: new Map(rows.map((t) => [t.id, t])), endOfDay };
  }

  /** The list as a message: open items only, each with its fixed number. */
  async listText(ctx: Ctx, header?: string): Promise<string | null> {
    const list = await this.todayList(ctx);
    const open = list.items
      .map((i) => ({ i, t: list.tasks.get(i.taskId) }))
      .filter(
        (x): x is { i: NumberedItem; t: Task } =>
          !!x.t && (OPEN as readonly string[]).includes(x.t.status),
      );
    if (!open.length) return header ? null : t(ctx, 'wa.nothingLeft');
    const [me] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, ctx.userId))
      .limit(1);
    const first = (me?.name ?? '').split(' ')[0];
    const lines = open.map(({ i, t: task }) => {
      const proof =
        task.proofType === 'photo'
          ? ` (${t(ctx, 'wa.photoNeeded')})`
          : task.proofType === 'number'
            ? ` (${t(ctx, 'wa.numberNeeded')})`
            : '';
      const when =
        task.dueAt && task.dueAt < ctx.now
          ? ` · ${t(ctx, 'alert.lateBy', { late: lateLabelIn(ctx.lang, hoursLate(task.dueAt, ctx.now)) })}`
          : task.dueAt
            ? ` · ${task.dueAt.toLocaleTimeString('en-IN', { timeZone: ctx.timeZone, hour: '2-digit', minute: '2-digit', hour12: false })}`
            : '';
      return `${i.n}. ${task.title}${proof}${when}`;
    });
    return [
      header ??
        (first
          ? t(ctx, 'wa.listHeaderNamed', { name: first, n: open.length })
          : t(ctx, 'wa.listHeader', { n: open.length })),
      ...lines,
      t(ctx, 'wa.listFooter'),
    ].join('\n');
  }

  /**
   * Scheduler, at the morning-list time: a numbered list to every person whose
   * replies are on. Returns who got one, so the old list skips them.
   */
  async sendMorningLists(nctx: NotifyContext, now: Date): Promise<Set<string>> {
    const sent = new Set<string>();
    if (!nctx.settings.whatsappReplies.enabled) return sent;
    const test = nctx.settings.whatsappReplies.testUserIds;
    const people = test.length
      ? test
      : (
          await this.db
            .select({ id: organizationMemberships.userId })
            .from(organizationMemberships)
            .where(eq(organizationMemberships.organizationId, nctx.orgId))
        ).map((r) => r.id);
    for (const userId of people) {
      const ctx: Ctx = {
        orgId: nctx.orgId,
        userId,
        settings: nctx.settings,
        timeZone: nctx.timeZone,
        now,
        messageId: `morning:${zonedDateKey(now, nctx.timeZone)}`,
        lang: await this.language.forUser(nctx.orgId, userId),
      };
      const text = await this.listText(ctx, undefined);
      if (!text || text === t(ctx, 'wa.nothingLeft')) continue;
      await this.notifier.notify(nctx, [userId], {
        title: t(ctx, 'digest.morningTitle'),
        text,
        channels: ['inapp', 'whatsapp'],
        kind: 'morning_digest',
      });
      sent.add(userId);
    }
    return sent;
  }

  /** The app reads a HELP draft to pre-fill the Help Slip form. */
  async helpDraft(orgId: string, userId: string, taskId: string) {
    const [row] = await this.db
      .select()
      .from(taskEngineWaState)
      .where(
        and(
          eq(taskEngineWaState.organizationId, orgId),
          eq(taskEngineWaState.userId, userId),
          eq(taskEngineWaState.kind, 'help'),
          eq(taskEngineWaState.key, taskId),
          gt(taskEngineWaState.expiresAt, new Date()),
        ),
      )
      .limit(1);
    return row
      ? {
          problem: (row.data.problem as string) ?? '',
          category: (row.data.category as string | null) ?? null,
        }
      : null;
  }

  /** Scheduler: drop expired state. */
  async cleanup(orgId: string, now: Date) {
    await this.db
      .delete(taskEngineWaState)
      .where(
        and(
          eq(taskEngineWaState.organizationId, orgId),
          lt(taskEngineWaState.expiresAt, now),
        ),
      );
  }

  // -------------------------------------------------------------------------
  // State helpers (task_engine_wa_state, always with an expiry)
  // -------------------------------------------------------------------------

  private stateWhere(ctx: Ctx, kind: WaStateKind, key?: string) {
    return and(
      eq(taskEngineWaState.organizationId, ctx.orgId),
      eq(taskEngineWaState.userId, ctx.userId),
      eq(taskEngineWaState.kind, kind),
      key ? eq(taskEngineWaState.key, key) : undefined,
      gt(taskEngineWaState.expiresAt, ctx.now),
    );
  }

  private async get(ctx: Ctx, kind: WaStateKind, key: string) {
    const [row] = await this.db
      .select()
      .from(taskEngineWaState)
      .where(this.stateWhere(ctx, kind, key))
      .limit(1);
    return row?.data ?? null;
  }

  private async put(
    ctx: Ctx,
    kind: WaStateKind,
    key: string,
    data: Record<string, unknown>,
    ttlMs: number,
  ) {
    const expiresAt = new Date(ctx.now.getTime() + ttlMs);
    await this.db
      .insert(taskEngineWaState)
      .values({
        organizationId: ctx.orgId,
        userId: ctx.userId,
        kind,
        key,
        data,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [
          taskEngineWaState.organizationId,
          taskEngineWaState.userId,
          taskEngineWaState.kind,
          taskEngineWaState.key,
        ],
        set: { data, expiresAt, updatedAt: ctx.now },
      });
  }

  private async drop(ctx: Ctx, kind: WaStateKind, key: string) {
    await this.db
      .delete(taskEngineWaState)
      .where(
        and(
          eq(taskEngineWaState.organizationId, ctx.orgId),
          eq(taskEngineWaState.userId, ctx.userId),
          eq(taskEngineWaState.kind, kind),
          eq(taskEngineWaState.key, key),
        ),
      );
  }

  /**
   * Take a key once. `reuseExpired`: an expired row counts as free (cooldowns).
   * Returns false when someone already holds it — a duplicate or a cooldown.
   */
  private async claim(
    ctx: Ctx,
    kind: WaStateKind,
    key: string,
    ttlMs: number,
    reuseExpired = false,
  ): Promise<boolean> {
    const expiresAt = new Date(ctx.now.getTime() + ttlMs);
    if (reuseExpired) {
      const rows = await this.db
        .insert(taskEngineWaState)
        .values({
          organizationId: ctx.orgId,
          userId: ctx.userId,
          kind,
          key,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: [
            taskEngineWaState.organizationId,
            taskEngineWaState.userId,
            taskEngineWaState.kind,
            taskEngineWaState.key,
          ],
          set: { expiresAt, updatedAt: ctx.now },
          setWhere: lte(taskEngineWaState.expiresAt, ctx.now),
        })
        .returning({ id: taskEngineWaState.id });
      return rows.length > 0;
    }
    const rows = await this.db
      .insert(taskEngineWaState)
      .values({
        organizationId: ctx.orgId,
        userId: ctx.userId,
        kind,
        key,
        expiresAt,
      })
      .onConflictDoNothing()
      .returning({ id: taskEngineWaState.id });
    return rows.length > 0;
  }

  // -------------------------------------------------------------------------
  // Misc
  // -------------------------------------------------------------------------

  private mine(task: Task, userId: string) {
    return (
      task.assignedToId === userId ||
      (task.candidateUserIds ?? []).includes(userId)
    );
  }

  private link(query: string) {
    const base = (process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(
      /\/+$/,
      '',
    );
    // My work on the Tasks page (old /dashboard/my-work links redirect there too).
    return `${base}/dashboard/tasks?view=my&${query}`;
  }

  private notifyCtx(ctx: Ctx): NotifyContext {
    return {
      orgId: ctx.orgId,
      settings: ctx.settings,
      timeZone: ctx.timeZone,
      now: ctx.now,
    };
  }

  /** The answer to the person's own message: WhatsApp only, outside the daily alert cap. */
  private async send(ctx: Ctx, text: string) {
    await this.notifier.notify(
      this.notifyCtx(ctx),
      [ctx.userId],
      { title: 'Leadhood', text, channels: ['whatsapp'], kind: 'wa_reply' },
      { skipCap: true },
    );
  }

  private async ownerIds(orgId: string) {
    const rows = await this.db
      .select({ id: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.role, 'owner'),
        ),
      );
    return rows.map((r) => r.id);
  }
}
