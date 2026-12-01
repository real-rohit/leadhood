import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  taskEvents,
  type TaskEngineLanguage,
} from '../../core/database/schema/task_engine.js';
import { TeError, tr } from './i18n/translate.js';
import {
  loadOrgTimezone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  TaskEngineNotifierService,
  type NotifyContext,
} from './task-engine-notifier.service.js';
import { canActOnTask } from './utils/access.util.js';
import {
  cleanSolutions,
  nextDigestTime,
  routeHelpSlip,
  type HelpSlipRecord,
} from './utils/help-slip.util.js';

export const HELP_SLIP_TYPE = 'help_slip';
const OPEN = ['todo', 'in_progress', 'blocked'] as const;
const HOUR_MS = 60 * 60 * 1000;
/** A digest goes out within this many minutes after its time, never later. */
const DIGEST_WINDOW_MIN = 120;

type Task = typeof tasks.$inferSelect;

export interface RaiseHelpSlipInput {
  problem?: string;
  solutions?: string[];
  category?: string | null;
  routeToUserId?: string | null;
  /** "Pata nahi": the doer has no solution (allowed per Rules setup). */
  noIdea?: boolean;
}

/**
 * Help Slip v2 (docs/task-engine-phase2-plan.md S4): the doer writes the problem
 * and their own solutions (count from Rules setup); it goes to the category's
 * solver (or the person chosen), who ticks one. Solvers get the slips together
 * at the digest times; unanswered ones move up the fallback chain (category's
 * fallback, else PC, then owner). The task it is about is "atka" until answered
 * — and still counts late (owner's rule).
 */
@Injectable()
export class TaskEngineHelpSlipService {
  private readonly logger = new Logger(TaskEngineHelpSlipService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Doer
  // -------------------------------------------------------------------------

  async raise(
    orgId: string,
    userId: string,
    role: string,
    taskId: string,
    input: RaiseHelpSlipInput,
  ) {
    // The task's chain / groups may route help slips their own way (G4 ladder).
    const { settings } = await this.settingsService.settingsForTask(
      orgId,
      taskId,
    );
    const problem = String(input?.problem ?? '').trim();
    if (problem.length < 3) throw new TeError('helpSlip.sayProblem');
    if (problem.length > 1000) throw new TeError('helpSlip.problemTooLong');
    const noIdea = input?.noIdea === true;
    if (noIdea && !settings.helpSlip.allowNoIdea)
      throw new TeError('helpSlip.noIdeaOff', {
        n: settings.helpSlip.requireSolutions,
      });
    let solutions: string[];
    try {
      solutions = cleanSolutions(
        input?.solutions,
        noIdea ? 0 : settings.helpSlip.requireSolutions,
      );
    } catch (err: any) {
      if (err instanceof TeError) throw err;
      throw new TeError('helpSlip.oneSolution');
    }
    const category = input?.category
      ? settings.helpSlip.categories.find((c) => c.label === input.category)
      : null;
    if (input?.category && !category)
      throw new TeError('helpSlip.unknownCategory');
    const memberIds = await this.memberIds(orgId);
    if (input?.routeToUserId && !memberIds.has(input.routeToUserId))
      throw new TeError('helpSlip.pickRecipient');

    const now = new Date();
    let slipId = '';
    let route: string[] = [];
    let parentTitle = '';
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
      if (!task || task.workKind === 'help_slip')
        throw new TeError('task.notFound', {}, 'notFound');
      if (!canActOnTask(task, userId, role))
        throw new TeError('task.notYours', {}, 'forbidden');
      // Chain steps move under this lock; take it so a submit can't race the slip.
      if (task.processInstanceId)
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${'te-inst:' + task.processInstanceId}))`,
        );
      const [fresh] = await tx
        .select()
        .from(tasks)
        .where(eq(tasks.id, taskId))
        .limit(1);
      if (!fresh || !(OPEN as readonly string[]).includes(fresh.status))
        throw new TeError('task.notOpen');
      if (fresh.status === 'blocked') throw new TeError('helpSlip.alreadyOpen');
      parentTitle = fresh.title;

      const owners = await this.ownerIds(orgId);
      const routed = routeHelpSlip(
        settings,
        category ?? null,
        input?.routeToUserId ?? null,
        owners,
      );
      route = routed.solvers;
      const [raiser] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      const record: HelpSlipRecord = {
        problem,
        solutions,
        category: category?.label ?? null,
        routeToUserId: input?.routeToUserId ?? null,
        ...(noIdea ? { noIdea: true } : {}),
        answerWithinHours: routed.answerWithinHours,
        fallbackChain: routed.fallbackChain,
      };
      const meta = (fresh.metadata as Record<string, unknown>) ?? {};
      await tx
        .update(tasks)
        .set({
          status: 'blocked',
          metadata: {
            ...meta,
            block: {
              reason: category?.label ?? 'Help slip',
              need: problem,
              by: userId,
              at: now.toISOString(),
            },
          },
          updatedAt: now,
        })
        .where(eq(tasks.id, fresh.id));
      const [slip] = await tx
        .insert(tasks)
        .values({
          organizationId: orgId,
          title: `Help: ${fresh.title}`.slice(0, 255),
          description: problem,
          status: 'todo',
          priority: 'high',
          assignedToId: route.length === 1 ? route[0] : null,
          candidateUserIds: route.length ? route : null,
          taskType: HELP_SLIP_TYPE,
          source:
            fresh.source === 'operations' ? 'operations' : 'owner_created',
          dueAt: new Date(now.getTime() + routed.answerWithinHours * HOUR_MS),
          // No processInstanceId: a slip must never be taken for the item's open step.
          metadata: {
            category: 'help_slip',
            parentTaskId: fresh.id,
            instanceId: fresh.processInstanceId,
            blockNumber: meta.blockNumber ?? null,
            reason: category?.label ?? 'Help slip',
            need: problem,
            raisedBy: userId,
            raisedByName: raiser?.name ?? null,
            proof: 'none',
            helpSlip: record,
          },
        })
        .returning({ id: tasks.id });
      slipId = slip.id;
      await tx.insert(taskEvents).values([
        {
          organizationId: orgId,
          taskId: fresh.id,
          instanceId: fresh.processInstanceId,
          actorId: userId,
          event: 'blocked',
          note: problem.slice(0, 1000),
          data: { helpSlipId: slip.id, previousStatus: fresh.status },
        },
        {
          organizationId: orgId,
          taskId: slip.id,
          actorId: userId,
          event: 'created',
          data: { kind: 'help_slip', parentTaskId: fresh.id, solvers: route },
        },
      ]);
    });
    // The solver sees it in the app now; the WhatsApp comes with the digest.
    if (settings.alerts.helpSlip) {
      const timeZone = await loadOrgTimezone(this.db, orgId);
      await this.notifier.notify({ orgId, settings, timeZone, now }, route, {
        title: (lang) => tr(lang, 'notify.helpSlipRaised'),
        text: `${parentTitle}: ${problem}`,
        channels: ['inapp'],
        kind: 'help_slip',
        taskId: slipId,
      });
    }
    return { ok: true, helpSlipId: slipId, solvers: route };
  }

  /** "Meri pichli slips": my last slips with the answer or when the next digest goes. */
  async mine(orgId: string, userId: string, now = new Date()) {
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const rows = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, HELP_SLIP_TYPE),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata}->>'raisedBy' = ${userId}`,
        ),
      )
      .orderBy(desc(tasks.createdAt))
      .limit(10);
    const next = nextDigestTime(settings.helpSlip.digestTimes, now, timeZone);
    return {
      digestTimes: settings.helpSlip.digestTimes,
      requireSolutions: settings.helpSlip.requireSolutions,
      allowNoIdea: settings.helpSlip.allowNoIdea,
      categories: settings.helpSlip.categories.map((c) => ({
        label: c.label,
        solverUserIds: c.solverUserIds,
      })),
      slips: rows.map((r) => {
        const rec = this.record(r);
        const open = (OPEN as readonly string[]).includes(r.status);
        return {
          id: r.id,
          title: r.title.replace(/^Help: /, ''),
          problem: rec?.problem ?? r.description,
          status: open ? 'open' : 'answered',
          chosen: rec?.chosen ?? null,
          answer:
            rec?.chosen && rec.solutions[rec.chosen - 1]
              ? rec.solutions[rec.chosen - 1]
              : (rec?.answerNote ?? null),
          nextDigest: open ? next : null,
          createdAt: r.createdAt,
        };
      }),
    };
  }

  // -------------------------------------------------------------------------
  // Solver
  // -------------------------------------------------------------------------

  /** Tick one solution (1…n), or 0 with a note for your own answer. */
  async answer(
    orgId: string,
    userId: string,
    role: string,
    slipId: string,
    body: { chosen?: number; note?: string },
  ) {
    const settings = await this.settingsService.get(orgId);
    const note = String(body?.note ?? '')
      .trim()
      .slice(0, 500);
    const chosen = Number(body?.chosen ?? 0);
    const now = new Date();
    let doer: string | null = null;
    let answer: (lang: TaskEngineLanguage) => string = () => '';
    let parentId: string | null = null;
    await this.db.transaction(async (tx) => {
      const [slip] = await tx
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.id, slipId),
            eq(tasks.organizationId, orgId),
            eq(tasks.taskType, HELP_SLIP_TYPE),
            isNull(tasks.deletedAt),
          ),
        )
        .for('update')
        .limit(1);
      if (!slip) throw new TeError('helpSlip.notFound', {}, 'notFound');
      if (!canActOnTask(slip, userId, role))
        throw new TeError('helpSlip.notYours', {}, 'forbidden');
      if (!(OPEN as readonly string[]).includes(slip.status))
        throw new TeError('helpSlip.alreadyAnswered');
      const rec = this.record(slip);
      if (!rec) throw new TeError('helpSlip.oldSlip');
      if (
        !Number.isInteger(chosen) ||
        chosen < 0 ||
        chosen > rec.solutions.length
      )
        throw new TeError('helpSlip.pickSolution');
      if (chosen === 0 && !note) throw new TeError('helpSlip.writeAnswer');
      const meta = (slip.metadata as Record<string, unknown>) ?? {};
      const answered: HelpSlipRecord = {
        ...rec,
        chosen: chosen || null,
        answerNote: note || null,
        answeredAt: now.toISOString(),
        answeredById: userId,
      };
      await tx
        .update(tasks)
        .set({
          status: 'done',
          completedAt: now,
          completedReason: 'answered',
          assignedToId: userId,
          metadata: {
            ...meta,
            helpSlip: answered,
            resolution: note || null,
            resolvedBy: userId,
          },
          updatedAt: now,
        })
        .where(eq(tasks.id, slip.id));
      await tx.insert(taskEvents).values({
        organizationId: orgId,
        taskId: slip.id,
        actorId: userId,
        event: 'done',
        note: note || null,
        data: { kind: 'help_slip', chosen: chosen || null },
      });
      doer = typeof meta.raisedBy === 'string' ? meta.raisedBy : null;
      answer = (lang) =>
        chosen
          ? tr(lang, 'helpSlip.answerChosen', {
              n: chosen,
              solution: rec.solutions[chosen - 1],
            }) + (note ? `. ${note}` : '')
          : tr(lang, 'helpSlip.answerOwn', { note });
      parentId =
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
        .set({ status: 'todo', updatedAt: now })
        .where(eq(tasks.id, parent.id));
      await tx.insert(taskEvents).values({
        organizationId: orgId,
        taskId: parent.id,
        instanceId: parent.processInstanceId,
        actorId: userId,
        event: 'unblocked',
        note: answer(settings.language).slice(0, 1000),
        data: { helpSlipId: slip.id },
      });
    });
    if (doer) {
      const timeZone = await loadOrgTimezone(this.db, orgId);
      await this.notifier.notify({ orgId, settings, timeZone, now }, [doer], {
        title: (lang) => tr(lang, 'helpSlip.answeredTitle'),
        text: (lang) => answer(lang),
        channels: ['inapp', 'whatsapp'],
        kind: 'help_resolved',
        taskId: parentId,
      });
    }
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Scheduler
  // -------------------------------------------------------------------------

  /** At each digest time: one WhatsApp per solver with every slip waiting on them. */
  async maybeDigest(ctx: NotifyContext, now: Date) {
    const { settings, orgId, timeZone } = ctx;
    const local = zonedParts(now, timeZone);
    const today = zonedDateKey(now, timeZone);
    for (const at of settings.helpSlip.digestTimes) {
      const [hh, mm] = at.split(':').map(Number);
      const past = local.hour * 60 + local.minute - (hh * 60 + mm);
      if (past < 0 || past >= DIGEST_WINDOW_MIN) continue;
      const kind = `help_digest_${at}`;
      const claimed = await this.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`te-digest:${orgId}:${kind}`}))`,
        );
        const [done] = await tx
          .select({ id: taskEvents.id })
          .from(taskEvents)
          .where(
            and(
              eq(taskEvents.organizationId, orgId),
              eq(taskEvents.event, 'reminded'),
              isNull(taskEvents.taskId),
              sql`${taskEvents.data}->>'kind' = ${kind}`,
              sql`${taskEvents.data}->>'date' = ${today}`,
            ),
          )
          .limit(1);
        if (done) return false;
        await tx.insert(taskEvents).values({
          organizationId: orgId,
          event: 'reminded',
          data: { kind, date: today },
          createdAt: now,
        });
        return true;
      });
      if (claimed) await this.sendDigest(ctx, now, at);
    }
  }

  private async sendDigest(ctx: NotifyContext, now: Date, at: string) {
    const open = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.taskType, HELP_SLIP_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata} ? 'helpSlip'`,
        ),
      )
      .orderBy(tasks.createdAt);
    const bySolver = new Map<string, Task[]>();
    for (const slip of open) {
      const people = slip.candidateUserIds?.length
        ? slip.candidateUserIds
        : slip.assignedToId
          ? [slip.assignedToId]
          : [];
      for (const p of people)
        bySolver.set(p, [...(bySolver.get(p) ?? []), slip]);
    }
    for (const [solver, list] of bySolver) {
      const lines = list.map((slip, i) => {
        const rec = this.record(slip)!;
        const meta = (slip.metadata as Record<string, unknown>) ?? {};
        const who =
          typeof meta.raisedByName === 'string' ? meta.raisedByName : 'Team';
        return (lang: TaskEngineLanguage) => {
          const sols = rec.solutions.length
            ? rec.solutions.map((s, j) => `   ${j + 1}) ${s}`).join('\n')
            : `   (${tr(lang, 'helpSlip.digestNoIdea')})`;
          return `${i + 1}. ${who} · ${slip.title.replace(/^Help: /, '')}\n   ${rec.problem}\n${sols}`;
        };
      });
      await this.notifier.notify(ctx, [solver], {
        title: (lang) =>
          tr(lang, 'helpSlip.digestTitle', { at, n: list.length }),
        text: (lang) =>
          `${lines.map((line) => line(lang)).join('\n')}\n\n${tr(lang, 'helpSlip.digestFooter')}`,
        channels: ['inapp', 'whatsapp'],
        kind: 'help_digest',
      });
    }
    if (open.length) {
      await this.db
        .update(tasks)
        .set({
          metadata: sql`jsonb_set(${tasks.metadata}, '{helpSlip,digestSentAt}', to_jsonb(${now.toISOString()}::text))`,
        })
        .where(
          inArray(
            tasks.id,
            open.map((s) => s.id),
          ),
        );
    }
  }

  /**
   * Unanswered in time → the next level of the slip's fallback chain can answer it
   * too (added to its people) and is told. One level per answer window.
   */
  async escalate(ctx: NotifyContext, now: Date) {
    const open = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.taskType, HELP_SLIP_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          sql`${tasks.metadata} ? 'helpSlip'`,
          lt(tasks.dueAt, now),
        ),
      );
    for (const slip of open) {
      const rec = this.record(slip);
      if (!rec) continue;
      const level = slip.escalationLevel;
      const chain = rec.fallbackChain ?? [];
      // Next window starts when the previous one ended.
      const levelDue =
        slip.dueAt!.getTime() + level * rec.answerWithinHours * HOUR_MS;
      if (level >= chain.length || now.getTime() < levelDue) continue;
      const next = chain[level].filter(Boolean);
      const people = [
        ...new Set([
          ...(slip.candidateUserIds ??
            (slip.assignedToId ? [slip.assignedToId] : [])),
          ...next,
        ]),
      ];
      await this.db
        .update(tasks)
        .set({
          escalationLevel: level + 1,
          candidateUserIds: people,
          assignedToId: people.length === 1 ? people[0] : null,
          updatedAt: now,
        })
        .where(and(eq(tasks.id, slip.id), eq(tasks.escalationLevel, level)));
      await this.db.insert(taskEvents).values({
        organizationId: ctx.orgId,
        taskId: slip.id,
        event: 'escalated',
        data: { kind: 'help_slip', level: level + 1, recipients: next },
        createdAt: now,
      });
      const meta = (slip.metadata as Record<string, unknown>) ?? {};
      await this.notifier.notify(ctx, next, {
        title: (lang) => tr(lang, 'helpSlip.escalatedTitle'),
        text: `${typeof meta.raisedByName === 'string' ? meta.raisedByName : 'Team'} · ${slip.title.replace(/^Help: /, '')}: ${rec.problem}`,
        channels: ['inapp', 'whatsapp'],
        kind: 'help_slip_escalated',
        taskId: slip.id,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private record(t: Task): HelpSlipRecord | null {
    const raw = t.metadata?.helpSlip;
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as HelpSlipRecord;
    return Array.isArray(r.solutions) ? r : null;
  }

  private async memberIds(orgId: string) {
    const rows = await this.db
      .select({ id: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, orgId));
    return new Set(rows.map((r) => r.id));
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
