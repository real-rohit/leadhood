import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  checklistTemplates,
  processInstances,
  processSteps,
  processTemplates,
  taskEvents,
  taskThreads,
  type TaskEngineAlertChannel,
  type TaskEngineLanguage,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';
import {
  loadOrgTimezone,
  zonedDateKey,
  zonedParts,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineChecklistService } from './task-engine-checklist.service.js';
import { TaskEngineQuestionsService } from './task-engine-questions.service.js';
import { TaskEngineHelpSlipService } from './task-engine-help-slip.service.js';
import { TaskEngineWaReplyService } from './task-engine-wa-reply.service.js';
import { TaskEnginePlanBoardService } from './task-engine-plan-board.service.js';
import { TaskEngineTeamsService } from './task-engine-teams.service.js';
import { TaskEnginePlanningService } from './task-engine-planning.service.js';
import { TaskEngineScoreboardService } from './task-engine-scoreboard.service.js';
import {
  TaskEngineNotifierService,
  type NotifyContext,
} from './task-engine-notifier.service.js';
import {
  FMS_TASK_TYPE,
  HELP_SLIP_TASK_TYPE,
  TaskEngineService,
} from './task-engine.service.js';
import { ladderLevel, ladderRung } from './utils/escalation.util.js';
import { joinLinesIn, lateLabelIn, tr } from './i18n/translate.js';
import { hoursLate } from './utils/sla.util.js';
import { whatsappGroups } from '../../core/database/schema/whatsapp_groups.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';
import {
  REMINDER_TITLE,
  groupReminderDue,
  groupTaskLines,
  reminderExtraLine,
  type GroupReminderKind,
} from './utils/group-task-alert.util.js';
import { languageLocale } from '../../shared/i18n/app-languages.js';

export const TASK_ENGINE_QUEUE = 'task-engine';
const OPEN = ['todo', 'in_progress', 'blocked'] as const;
const HOUR_MS = 60 * 60 * 1000;
const DIGEST_WINDOW_MIN = 120;

type OpenTask = typeof tasks.$inferSelect;

/**
 * Every 15 minutes (plan §4.3): climb the late ladder, chase unanswered help slips,
 * and send the morning list / evening summary at the owner's times. Runs only for
 * orgs with an active FMS chain. `runOrg(orgId, now)` is the testable unit.
 */
@Injectable()
@Processor(TASK_ENGINE_QUEUE)
export class TaskEngineSchedulerService
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(TaskEngineSchedulerService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly engine: TaskEngineService,
    private readonly checklists: TaskEngineChecklistService,
    private readonly helpSlips: TaskEngineHelpSlipService,
    private readonly questions: TaskEngineQuestionsService,
    private readonly waReplies: TaskEngineWaReplyService,
    private readonly scoreboard: TaskEngineScoreboardService,
    private readonly planning: TaskEnginePlanningService,
    private readonly planBoard: TaskEnginePlanBoardService,
    private readonly teamsSvc: TaskEngineTeamsService,
    @InjectQueue(TASK_ENGINE_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  private get db() {
    return this.dbService.db;
  }

  onModuleInit() {
    // Same pattern as the follow-up crons: register after boot, never block startup.
    setTimeout(() => {
      this.queue
        .add(
          'tick',
          {},
          {
            repeat: { pattern: '*/15 * * * *' },
            jobId: 'task-engine-tick',
            removeOnComplete: true,
            removeOnFail: true,
          },
        )
        .catch((err) =>
          this.logger.warn(
            `Task Engine tick not scheduled: ${err?.message || err}`,
          ),
        );
    }, 5000);
  }

  async process(job: Job): Promise<void> {
    if (job.name !== 'tick') return;
    const orgs = await this.db
      .selectDistinct({ orgId: processTemplates.organizationId })
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.active, true),
          eq(processTemplates.kind, 'fms'),
          isNull(processTemplates.deletedAt),
        ),
      );
    // Orgs that only use Checklist Master need the tick too.
    const checklistOrgs = await this.db
      .selectDistinct({ orgId: checklistTemplates.organizationId })
      .from(checklistTemplates)
      .where(
        and(
          eq(checklistTemplates.active, true),
          isNull(checklistTemplates.deletedAt),
        ),
      );
    // Orgs with a live worker question need the chase too, even with no chain.
    // (A server whose migration 0192 has not run yet must not lose the whole tick.)
    const questionOrgs = await this.db
      .selectDistinct({ orgId: taskThreads.organizationId })
      .from(taskThreads)
      .where(inArray(taskThreads.status, ['open', 'answered']))
      .catch((err: any) => {
        this.logger.warn(`Question orgs not read: ${err?.message || err}`);
        return [] as { orgId: string }[];
      });
    // Orgs that only give delegations need the no-date reminder.
    const delegationOrgs = await this.db
      .selectDistinct({ orgId: tasks.organizationId })
      .from(tasks)
      .where(
        and(
          eq(tasks.workKind, 'delegation'),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          // Work from a create_task group is reminded on WhatsApp, dated or not.
          or(isNull(tasks.dueAt), sql`${tasks.metadata} ? 'groupId'`),
          isNull(tasks.deletedAt),
        ),
      );
    const orgIds = [
      ...new Set(
        [...orgs, ...checklistOrgs, ...questionOrgs, ...delegationOrgs].map(
          (o) => o.orgId,
        ),
      ),
    ];
    for (const orgId of orgIds) {
      try {
        await this.runOrg(orgId, new Date());
      } catch (err: any) {
        this.logger.error(
          `Task Engine tick failed for ${orgId}: ${err?.message || err}`,
          err?.stack,
        );
      }
    }
  }

  async runOrg(orgId: string, now: Date): Promise<void> {
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const ctx: NotifyContext = { orgId, settings, timeZone, now };
    try {
      await this.checklists.generate(orgId, now);
      await this.checklists.remindDue(orgId, now);
      await this.planBoard.makeDue(orgId, now);
      await this.teamsSvc.lateDigest(orgId, settings, now);
    } catch (err: any) {
      this.logger.error(
        `Checklist generation failed for ${orgId}: ${err?.message || err}`,
      );
    }
    await this.escalateLateTasks(ctx, settings, now);
    try {
      await this.remindNoDue(ctx, settings, now);
    } catch (err: any) {
      this.logger.error(
        `No-date reminder failed for ${orgId}: ${err?.message || err}`,
      );
    }
    try {
      await this.remindGroupTasks(ctx, settings, now);
    } catch (err: any) {
      this.logger.error(
        `Group task reminder failed for ${orgId}: ${err?.message || err}`,
      );
    }
    await this.escalateHelpSlips(ctx, settings, now);
    await this.helpSlips.escalate(ctx, now);
    await this.helpSlips.maybeDigest(ctx, now);
    try {
      await this.questions.tick(ctx, now);
    } catch (err: any) {
      this.logger.error(
        `Question chase failed for ${orgId}: ${err?.message || err}`,
      );
    }
    await this.waReplies.cleanup(orgId, now);
    // Freeze the week that just closed (once; a closed week never changes after).
    await this.scoreboard.maybeSnapshot(orgId, now);
    await this.engine.chaseNotRequired(orgId, settings, now);
    await this.engine.remindHolds(orgId, settings, now);
    await this.engine.autoDecide(orgId, now);
    // Planned work opens on its day; "I'm doing it" runs out; planners are reminded.
    await this.planning.tick(orgId, settings, now);
    await this.engine.cleanupRetiredForms(orgId);
    await this.maybeDigest(ctx, settings, now, 'morning');
    await this.maybeDigest(ctx, settings, now, 'evening');
  }

  // -------------------------------------------------------------------------
  // Late ladder
  // -------------------------------------------------------------------------

  private async escalateLateTasks(
    ctx: NotifyContext,
    settings: TaskEngineSettings,
    now: Date,
  ) {
    // No org-level early return: a chain / group can switch late alerts on (or off) by itself.
    const late = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          isNotNull(tasks.dueAt),
          lt(tasks.dueAt, now),
        ),
      )
      .orderBy(asc(tasks.dueAt));
    if (!late.length) return;

    // Each chain may have its own late ladder and WhatsApp number (G4 settings ladder).
    const ladder = await this.settingsService.ladder(ctx.orgId);
    const instanceIds = [
      ...new Set(
        late.map((t) => t.processInstanceId).filter((x): x is string => !!x),
      ),
    ];
    const templateOf = new Map(
      instanceIds.length
        ? (
            await this.db
              .select({
                id: processInstances.id,
                templateId: processInstances.templateId,
              })
              .from(processInstances)
              .where(inArray(processInstances.id, instanceIds))
          ).map((r) => [r.id, r.templateId])
        : [],
    );
    const settingsOf = (t: (typeof late)[number]) =>
      t.processInstanceId && templateOf.has(t.processInstanceId)
        ? ladder.resolve({ templateId: templateOf.get(t.processInstanceId) })
            .settings
        : settings;

    const names = await this.userNames(late.flatMap((t) => this.peopleOf(t)));
    // recipient (+ the WhatsApp number it goes from) → channels → lines,
    // so each person gets one message per tick per number.
    const outbox = new Map<
      string,
      {
        userId: string;
        settings: TaskEngineSettings;
        channels: Set<TaskEngineAlertChannel>;
        lines: ((lang: TaskEngineLanguage) => string)[];
        taskIds: string[];
      }
    >();
    let taskSettings: TaskEngineSettings = settings;
    const add = (
      userId: string,
      channels: TaskEngineAlertChannel[],
      line: (lang: TaskEngineLanguage) => string,
      taskId: string,
    ) => {
      const key = `${userId}|${taskSettings.notifierInstanceId ?? ''}`;
      const box = outbox.get(key) ?? {
        userId,
        settings: taskSettings,
        channels: new Set(),
        lines: [],
        taskIds: [],
      };
      channels.forEach((c) => box.channels.add(c));
      box.lines.push(line);
      box.taskIds.push(taskId);
      outbox.set(key, box);
    };

    for (const task of late) {
      taskSettings = settingsOf(task);
      if (!taskSettings.alerts.late) continue;
      const steps = taskSettings.escalationLadder;
      if (!steps.length) continue;
      const maxLevel = steps.length;
      const h = hoursLate(task.dueAt, now);
      const level = ladderLevel(h, steps);
      if (level <= task.escalationLevel) continue;
      // Only the highest rung newly reached alerts (a missed tick never sends a burst).
      const rung = ladderRung(level, steps)!;
      const people = this.peopleOf(task);
      const who = (lang: TaskEngineLanguage) =>
        people.map((id) => names.get(id) ?? 'Team').join(' / ') ||
        tr(lang, 'alert.unassigned');
      const late = (lang: TaskEngineLanguage) => lateLabelIn(lang, h);
      const recipients = new Set<string>();
      if (rung.notify.includes('assignee')) {
        for (const id of people) {
          recipients.add(id);
          add(
            id,
            rung.channels,
            (lang) =>
              `${task.title} · ${tr(lang, 'alert.lateBy', { late: late(lang) })}`,
            task.id,
          );
        }
      }
      if (rung.notify.includes('users')) {
        for (const id of rung.userIds ?? []) {
          if (recipients.has(id)) continue;
          recipients.add(id);
          const lastRung = level === maxLevel;
          add(
            id,
            rung.channels,
            (lang) =>
              `${task.title} · ${tr(lang, 'alert.lateBy', { late: late(lang) })} · ${who(lang)}${lastRung ? ` · ${tr(lang, 'alert.reassign')}` : ''}`,
            task.id,
          );
        }
      }
      await this.db
        .update(tasks)
        .set({ escalationLevel: level, updatedAt: new Date() })
        .where(eq(tasks.id, task.id));
      await this.db.insert(taskEvents).values({
        organizationId: ctx.orgId,
        taskId: task.id,
        instanceId: task.processInstanceId,
        event: 'escalated',
        data: {
          level,
          afterHours: rung.afterHours,
          hoursLate: h,
          recipients: [...recipients],
        },
        createdAt: now,
      });
    }

    for (const box of outbox.values()) {
      await this.notifier.notify(
        { ...ctx, settings: box.settings },
        [box.userId],
        {
          title: (lang) =>
            box.lines.length === 1
              ? tr(lang, 'alert.oneLate')
              : tr(lang, 'alert.manyLate', { n: box.lines.length }),
          text: (lang) =>
            joinLinesIn(
              lang,
              box.lines.map((line) => line(lang)),
            ),
          channels: [...box.channels],
          kind: 'late',
          taskId: box.taskIds.length === 1 ? box.taskIds[0] : null,
        },
      );
    }
  }

  // -------------------------------------------------------------------------
  // Help slips
  // -------------------------------------------------------------------------

  /**
   * Delegations with no date never go late, so nobody chases them. Every
   * `noDueRemindDays` (owner's setting, 0 = off) the doer and who gave it get a
   * bell for each one still open. In-app only, no WhatsApp.
   */
  private async remindNoDue(
    ctx: NotifyContext,
    settings: TaskEngineSettings,
    now: Date,
  ) {
    const days = settings.delegation.noDueRemindDays;
    if (!days) return;
    const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const lastAt = sql`(${tasks.metadata}->>'noDueRemindedAt')::timestamptz`;
    const rows = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.workKind, 'delegation'),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          isNull(tasks.dueAt),
          isNull(tasks.deletedAt),
          lt(tasks.createdAt, cutoff),
          or(
            sql`${tasks.metadata}->>'noDueRemindedAt' IS NULL`,
            sql`${lastAt} < ${cutoff.toISOString()}::timestamptz`,
          ),
        ),
      )
      .limit(200);
    for (const t of rows) {
      const giver =
        typeof t.metadata?.createdById === 'string'
          ? t.metadata.createdById
          : null;
      const ageDays = Math.floor(
        (now.getTime() - t.createdAt.getTime()) / (24 * 60 * 60 * 1000),
      );
      const people = [
        ...new Set([t.assignedToId, giver].filter((x): x is string => !!x)),
      ];
      await this.notifier.notify(ctx, people, {
        title: (lang) => tr(lang, 'delegation.noDueTitle'),
        text: (lang) =>
          `${t.title} · ${tr(lang, 'delegation.noDueText', { n: ageDays })}`,
        channels: ['inapp'],
        kind: 'no_due_reminder',
        taskId: t.id,
      });
      await this.db
        .update(tasks)
        .set({
          metadata: {
            ...(t.metadata ?? {}),
            noDueRemindedAt: now.toISOString(),
          },
        })
        .where(eq(tasks.id, t.id));
      await this.db.insert(taskEvents).values({
        organizationId: ctx.orgId,
        taskId: t.id,
        event: 'reminded',
        data: { reason: 'no_due', days: ageDays },
      });
    }
  }

  /**
   * Work given in a create_task group: WhatsApp reminders to the doer and the people the group
   * also tells — before the due time, then every few hours while late, or every few days when it
   * has no date (the group's settings). One message per person per kind per tick. The owner named
   * these people, so the WhatsApp test list does not hold it back.
   */
  private async remindGroupTasks(
    ctx: NotifyContext,
    settings: TaskEngineSettings,
    now: Date,
  ) {
    const rows = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.workKind, 'delegation'),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          isNotNull(tasks.assignedToId),
          sql`${tasks.metadata} ? 'groupId'`,
        ),
      )
      .limit(500);
    if (!rows.length) return;
    const groupIds = [
      ...new Set(
        rows
          .map((t) => t.metadata?.groupId)
          .filter((x): x is string => typeof x === 'string' && !!x),
      ),
    ];
    if (!groupIds.length) return;
    const groups = await this.db
      .select({ id: whatsappGroups.id, actionConfig: whatsappGroups.actionConfig })
      .from(whatsappGroups)
      .where(
        and(
          eq(whatsappGroups.organizationId, ctx.orgId),
          inArray(whatsappGroups.id, groupIds),
        ),
      );
    const configs = new Map(
      groups.map((g) => [g.id, resolveGroupActionConfig(g.actionConfig)]),
    );
    type Due = { task: OpenTask; kind: GroupReminderKind; alsoTell: string[] };
    const due: Due[] = [];
    for (const t of rows) {
      const config = configs.get(String(t.metadata?.groupId ?? ''));
      if (!config || config.type !== 'create_task') continue;
      const last = (t.metadata?.groupRemind ?? {}) as Partial<
        Record<GroupReminderKind, string>
      >;
      const kind = groupReminderDue(
        { dueAt: t.dueAt, createdAt: t.createdAt, last },
        config,
        now,
      );
      // The org's own late ladder already chases late work on WhatsApp when it is on.
      if (!kind || (kind === 'late' && settings.alerts.late)) continue;
      // The people saved on the task, else the group's list now.
      const saved = t.metadata?.alsoTellUserIds;
      const alsoTell = Array.isArray(saved)
        ? saved.filter((x): x is string => typeof x === 'string')
        : config.alsoTellUserIds;
      due.push({ task: t, kind, alsoTell });
    }
    if (!due.length) return;

    const people = [
      ...new Set(
        due.flatMap((d) => [
          d.task.assignedToId!,
          ...d.alsoTell,
          ...(typeof d.task.metadata?.createdById === 'string'
            ? [d.task.metadata.createdById]
            : []),
        ]),
      ),
    ];
    const nameRows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, people));
    const names = new Map(nameRows.map((u) => [u.id, u.name ?? 'Team']));
    const when = (at: Date, lang: TaskEngineLanguage) =>
      at.toLocaleString(languageLocale(lang), {
        timeZone: ctx.timeZone,
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
    const block = (d: Due, lang: TaskEngineLanguage) => {
      const giver =
        typeof d.task.metadata?.createdById === 'string'
          ? d.task.metadata.createdById
          : null;
      return groupTaskLines(
        lang,
        {
          title: d.task.title,
          doerName: names.get(d.task.assignedToId!) ?? 'Team',
          giverName: giver ? (names.get(giver) ?? null) : null,
          alsoTellNames: d.alsoTell
            .filter((id) => id !== d.task.assignedToId)
            .map((id) => names.get(id) ?? 'Team'),
          dueText: d.task.dueAt ? when(d.task.dueAt, lang) : null,
        },
        reminderExtraLine(lang, d.kind, d.task, now),
      ).join('\n');
    };

    // Who reads which reminders: the doer and everyone the group also tells.
    const inbox = new Map<string, Map<GroupReminderKind, Due[]>>();
    for (const d of due) {
      for (const id of new Set([d.task.assignedToId!, ...d.alsoTell])) {
        const byKind = inbox.get(id) ?? new Map<GroupReminderKind, Due[]>();
        byKind.set(d.kind, [...(byKind.get(d.kind) ?? []), d]);
        inbox.set(id, byKind);
      }
    }
    for (const [userId, byKind] of inbox) {
      for (const [kind, list] of byKind) {
        await this.notifier.notify(
          ctx,
          [userId],
          {
            title: (lang) => tr(lang, REMINDER_TITLE[kind]),
            text: (lang) => {
              const shown = list.slice(0, 5).map((d) => block(d, lang));
              const rest = list.length - shown.length;
              return (
                shown.join('\n\n') +
                (rest > 0 ? `\n\n${tr(lang, 'common.andMore', { n: rest })}` : '')
              );
            },
            channels: ['whatsapp'],
            kind: `group_task_${kind}`,
            taskId: list.length === 1 ? list[0].task.id : null,
          },
          { skipTestMode: true },
        );
      }
    }
    // Mark each task as reminded for its kind (even when someone had no number: tried once).
    for (const d of due) {
      await this.db
        .update(tasks)
        // In SQL, so a change made to the task meanwhile (Done, a note) is kept.
        .set({
          metadata: sql`jsonb_set(COALESCE(${tasks.metadata}, '{}'::jsonb), '{groupRemind}', COALESCE(${tasks.metadata}->'groupRemind', '{}'::jsonb) || jsonb_build_object(${d.kind}::text, ${now.toISOString()}::text))`,
        })
        .where(eq(tasks.id, d.task.id));
    }
  }

  private async escalateHelpSlips(
    ctx: NotifyContext,
    settings: TaskEngineSettings,
    now: Date,
  ) {
    const to = settings.helpSlip.escalateToUserIds;
    if (!to.length) return;
    const cutoff = new Date(
      now.getTime() - settings.helpSlip.escalateAfterHours * HOUR_MS,
    );
    const slips = await this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.taskType, HELP_SLIP_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          eq(tasks.escalationLevel, 0),
          lt(tasks.createdAt, cutoff),
          // v2 slips (with solutions) climb their own fallback chain.
          sql`NOT (${tasks.metadata} ? 'helpSlip')`,
        ),
      );
    if (!slips.length) return;
    const lines: string[] = [];
    for (const slip of slips) {
      const meta = (slip.metadata as Record<string, unknown>) ?? {};
      const who =
        typeof meta.raisedByName === 'string' ? meta.raisedByName : 'Team';
      lines.push(
        `${who} · ${slip.title.replace(/^Help: /, '')} — ${slip.description ?? ''}`.trim(),
      );
      await this.db
        .update(tasks)
        .set({ escalationLevel: 1, updatedAt: new Date() })
        .where(eq(tasks.id, slip.id));
      await this.db.insert(taskEvents).values({
        organizationId: ctx.orgId,
        taskId: slip.id,
        event: 'escalated',
        data: { kind: 'help_slip', recipients: to },
        createdAt: now,
      });
    }
    await this.notifier.notify(ctx, to, {
      title: (lang) =>
        tr(lang, 'alert.helpSlipUnanswered', {
          time: lateLabelIn(lang, settings.helpSlip.escalateAfterHours),
        }),
      text: (lang) => joinLinesIn(lang, lines),
      channels: ['inapp', 'whatsapp'],
      kind: 'help_slip_escalated',
      taskId: slips.length === 1 ? slips[0].id : null,
    });
  }

  // -------------------------------------------------------------------------
  // Morning list / evening summary
  // -------------------------------------------------------------------------

  private async maybeDigest(
    ctx: NotifyContext,
    settings: TaskEngineSettings,
    now: Date,
    which: 'morning' | 'evening',
  ) {
    const at =
      which === 'morning'
        ? settings.alerts.morningDigestAt
        : settings.alerts.eveningSummaryAt;
    const [hh, mm] = at.split(':').map(Number);
    const local = zonedParts(now, ctx.timeZone);
    const minutesPast = local.hour * 60 + local.minute - (hh * 60 + mm);
    // Only in the 2 hours after the set time — a late deploy or outage skips the day.
    if (minutesPast < 0 || minutesPast >= DIGEST_WINDOW_MIN) return;
    const today = zonedDateKey(now, ctx.timeZone);
    const kind = which === 'morning' ? 'morning_digest' : 'evening_summary';

    // Claim today's send first, so a slow or repeated tick cannot send it twice.
    const claimed = await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`te-digest:${ctx.orgId}:${kind}`}))`,
      );
      const [done] = await tx
        .select({ id: taskEvents.id })
        .from(taskEvents)
        .where(
          and(
            eq(taskEvents.organizationId, ctx.orgId),
            eq(taskEvents.event, 'reminded'),
            isNull(taskEvents.taskId),
            sql`${taskEvents.data}->>'kind' = ${kind}`,
            sql`${taskEvents.data}->>'date' = ${today}`,
          ),
        )
        .limit(1);
      if (done) return false;
      await tx.insert(taskEvents).values({
        organizationId: ctx.orgId,
        event: 'reminded',
        data: { kind, date: today },
        createdAt: now,
      });
      return true;
    });
    if (!claimed) return;

    if (which === 'morning') await this.sendMorningLists(ctx, now, today);
    else await this.sendEveningSummary(ctx, now, today);
  }

  private async sendMorningLists(ctx: NotifyContext, now: Date, today: string) {
    // People whose WhatsApp replies are on get the numbered list instead (S5).
    const numbered = await this.waReplies.sendMorningLists(ctx, now);
    const open = await this.openFmsTasks(ctx.orgId);
    const [y, m, d] = today.split('-').map(Number);
    const endOfDay = zonedWallToUtc(y, m, d, 23, 59, ctx.timeZone, 59);
    const byPerson = new Map<string, OpenTask[]>();
    for (const t of open) {
      for (const id of this.peopleOf(t))
        byPerson.set(id, [...(byPerson.get(id) ?? []), t]);
    }
    for (const [userId, list] of byPerson) {
      if (numbered.has(userId)) continue;
      const late = list.filter((t) => t.dueAt && t.dueAt < now);
      const todayDue = list.filter(
        (t) => t.dueAt && t.dueAt >= now && t.dueAt <= endOfDay,
      );
      if (!late.length && !todayDue.length) continue;
      const first = [...late, ...todayDue].sort(
        (a, b) => a.dueAt!.getTime() - b.dueAt!.getTime(),
      )[0];
      await this.notifier.notify(ctx, [userId], {
        title: (lang) => tr(lang, 'digest.morningTitle'),
        text: (lang) =>
          tr(lang, 'digest.morningText', {
            n: late.length + todayDue.length,
            late: late.length,
            first: first.title,
          }),
        channels: ['inapp', 'whatsapp'],
        kind: 'morning_digest',
      });
    }
  }

  private async sendEveningSummary(
    ctx: NotifyContext,
    now: Date,
    today: string,
  ) {
    const [y, m, d] = today.split('-').map(Number);
    const startOfDay = zonedWallToUtc(y, m, d, 0, 0, ctx.timeZone);
    const [doneRow] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          eq(tasks.status, 'done'),
          isNull(tasks.deletedAt),
          gte(tasks.completedAt, startOfDay),
        ),
      );
    const open = await this.openFmsTasks(ctx.orgId);
    const late = open.filter((t) => t.dueAt && t.dueAt < now);
    const stepIds = [
      ...new Set(
        late
          .map((t) => t.processStepId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const stepNames = stepIds.length
      ? new Map(
          (
            await this.db
              .select({ id: processSteps.id, name: processSteps.name })
              .from(processSteps)
              .where(inArray(processSteps.id, stepIds))
          ).map((s) => [s.id, s.name]),
        )
      : new Map<string, string>();
    const perStep = new Map<string, number>();
    for (const t of late) {
      const name = stepNames.get(t.processStepId ?? '') ?? 'Other';
      perStep.set(name, (perStep.get(name) ?? 0) + 1);
    }
    const busiest = [...perStep.entries()].sort((a, b) => b[1] - a[1])[0];
    const [slips] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, ctx.orgId),
          eq(tasks.taskType, HELP_SLIP_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
        ),
      );
    const owners = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, ctx.orgId),
          eq(organizationMemberships.role, 'owner'),
        ),
      );
    const text = (lang: TaskEngineLanguage) =>
      tr(lang, 'digest.eveningDone', {
        done: doneRow?.n ?? 0,
        late: late.length,
      }) +
      (busiest
        ? tr(lang, 'digest.eveningBusiest', { step: busiest[0], n: busiest[1] })
        : '') +
      tr(lang, 'digest.eveningBlocked', { n: slips?.n ?? 0 });
    await this.notifier.notify(
      ctx,
      owners.map((o) => o.userId),
      {
        title: (lang) => tr(lang, 'digest.eveningTitle'),
        text,
        channels: ['whatsapp', 'inapp'],
        kind: 'evening_summary',
      },
    );
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async openFmsTasks(orgId: string): Promise<OpenTask[]> {
    return this.db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, FMS_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          or(isNotNull(tasks.assignedToId), isNotNull(tasks.candidateUserIds)),
        ),
      );
  }

  /** Everyone the task belongs to: "sabko dikhe" candidates, else the assignee. */
  private peopleOf(task: OpenTask): string[] {
    if (task.candidateUserIds?.length) return task.candidateUserIds;
    return task.assignedToId ? [task.assignedToId] : [];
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
}
