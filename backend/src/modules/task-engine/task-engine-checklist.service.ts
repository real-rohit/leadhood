import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { cleanFormPrefill, orgFormIds } from './utils/worker-form.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  checklistTemplates,
  processTemplateChanges,
  taskEvents,
  type ChecklistHolidayRule,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedDateKey,
  zonedKeyStart,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TaskEngineGroupsService } from './task-engine-groups.service.js';
import {
  HOLIDAY_RULES,
  normalizeFrequency,
  occurrencesBetween,
  occurrencesToEnsure,
  type WorkCalendar,
} from './utils/checklist.util.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { weekScore, weekStart, type ScoreRow } from './utils/score.util.js';
import { canAccess } from './utils/access.util.js';
import { changedKeys, writeSetupChange } from './utils/change-log.util.js';

/** Checklist fields the setup history records and undo writes back (G6). */
export const CHECKLIST_FIELDS = [
  'title',
  'department',
  'groupIds',
  'doerUserId',
  'frequency',
  'proofType',
  'graceMinutes',
  'holidayRule',
  'startsOn',
  'active',
  'pausedUntil',
  'endsOn',
  'skipDates',
  'escalateTo',
  'remindBeforeMinutes',
  'formId',
  'formPrefill',
] as const;
const pickKeys = (row: object, keys: readonly string[]) =>
  Object.fromEntries(
    keys.map((k) => [k, (row as Record<string, unknown>)[k] ?? null]),
  );
import { inScope, type GroupScope } from './utils/group-scope.util.js';
import { TeError, tr } from './i18n/translate.js';

export const CHECKLIST_TASK_TYPE = 'checklist';
const OPEN = ['todo', 'in_progress', 'blocked'] as const;
const PROOF_TYPES = ['none', 'photo', 'number'] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Always allowed to change a checklist, before and after it starts. */

type Template = typeof checklistTemplates.$inferSelect;

export interface ChecklistInput {
  title?: string;
  department?: string | null;
  groupIds?: string[];
  doerUserId?: string;
  frequency?: unknown;
  proofType?: 'none' | 'photo' | 'number';
  graceMinutes?: number | null;
  holidayRule?: ChecklistHolidayRule;
  startsOn?: string;
  active?: boolean;
  pausedUntil?: string | null;
  endsOn?: string | null;
  escalateTo?: string[];
  remindBeforeMinutes?: number | null;
  /** Done = fill this Ops Form (null takes it off). */
  formId?: string | null;
  formPrefill?: Record<string, unknown> | null;
}

/** One action on many checklists (Checklist Master bulk bar, MCP). */
export interface ChecklistBulkInput {
  ids?: string[];
  action?: 'pause' | 'resume' | 'stop' | 'handover' | 'groups' | 'delete';
  /** pause: through this day (empty = until resumed); stop: last day. */
  date?: string | null;
  /** handover: the new doer. */
  toUserId?: string;
  /** groups: replaces the groups. */
  groupIds?: string[];
}

/**
 * Checklist Master (docs/task-engine-phase2-plan.md S2): repeating work written
 * once; the scheduler makes each day's task from the calendar — whether or not
 * yesterday's was done — so a missed day is counted, never silently dropped.
 */
@Injectable()
export class TaskEngineChecklistService {
  private readonly logger = new Logger(TaskEngineChecklistService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly groups: TaskEngineGroupsService,
    private readonly notifier: TaskEngineNotifierService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Owner / PC
  // -------------------------------------------------------------------------

  async list(orgId: string, now = new Date(), scope: GroupScope | null = null) {
    const all = await this.db
      .select()
      .from(checklistTemplates)
      .where(
        and(
          eq(checklistTemplates.organizationId, orgId),
          isNull(checklistTemplates.deletedAt),
        ),
      )
      .orderBy(asc(checklistTemplates.title));
    const rows = scope ? all.filter((r) => inScope(r.groupIds, scope)) : all;
    const names = await this.names(
      rows.map((r) => r.doerUserId).filter((x): x is string => !!x),
    );
    const pct = await this.lastFourWeeks(orgId, rows, now);
    const today = await this.todayKey(orgId);
    const cals = await this.calendars(orgId);
    return rows.map((r) => ({
      ...this.view(r),
      status: this.status(r, today),
      nextDue: this.nextDates(r, cals(r), today, 1)[0] ?? null,
      doerName: r.doerUserId ? (names[r.doerUserId] ?? null) : null,
      lastFourWeeksPct: pct.get(r.id) ?? null,
    }));
  }

  async create(
    orgId: string,
    userId: string,
    role: string,
    input: ChecklistInput,
    via: 'web' | 'mcp' = 'web',
  ) {
    const settings = await this.settingsService.get(orgId);
    if (!this.canEdit(settings, userId, role, null))
      throw new TeError('checklist.createNotAllowed', {}, 'forbidden');
    const values = await this.clean(orgId, input, true);
    const [row] = await this.db
      .insert(checklistTemplates)
      .values({
        organizationId: orgId,
        title: values.title!,
        department: values.department ?? null,
        groupIds: values.groupIds ?? [],
        doerUserId: values.doerUserId!,
        frequency: values.frequency!,
        proofType: values.proofType ?? 'none',
        graceMinutes: values.graceMinutes ?? null,
        holidayRule: values.holidayRule ?? 'next_working_day',
        startsOn: values.startsOn ?? (await this.todayKey(orgId)),
        active: values.active ?? true,
        pausedUntil: values.pausedUntil ?? null,
        endsOn: values.endsOn ?? null,
        escalateTo: values.escalateTo ?? [],
        remindBeforeMinutes: values.remindBeforeMinutes ?? null,
        formId: values.formId ?? null,
        formPrefill: values.formPrefill ?? null,
        createdBy: userId,
      })
      .returning();
    await writeSetupChange(
      this.db,
      orgId,
      { userId, via },
      {
        action: 'checklist_created',
        scope: 'checklist',
        targetId: row.id,
        targetName: row.title,
        after: pickKeys(row, CHECKLIST_FIELDS),
      },
    );
    await this.generate(orgId, new Date(), row.id);
    return this.one(orgId, row.id);
  }

  /** Changes apply from the next occurrence; open ones not yet due are remade. */
  async update(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    input: ChecklistInput,
    via: 'web' | 'mcp' = 'web',
  ) {
    const existing = await this.load(orgId, id);
    const settings = await this.settingsService.get(orgId);
    if (!this.canEdit(settings, userId, role, existing))
      throw new TeError('checklist.editStarted', {}, 'forbidden');
    const values = await this.clean(orgId, input, false);
    await this.db
      .update(checklistTemplates)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(checklistTemplates.id, id));
    const diff = changedKeys(
      existing,
      { ...existing, ...definedOnly(values) },
      CHECKLIST_FIELDS,
    );
    if (diff)
      await writeSetupChange(
        this.db,
        orgId,
        { userId, via },
        {
          action: 'checklist_updated',
          scope: 'checklist',
          targetId: id,
          targetName: values.title ?? existing.title,
          ...diff,
        },
      );
    await this.dropFutureOccurrences(orgId, id);
    await this.generate(orgId, new Date(), id);
    return this.one(orgId, id);
  }

  /** Stop a checklist: no new occurrences, open ones not yet due are removed. */
  async remove(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    via: 'web' | 'mcp' = 'web',
  ) {
    const existing = await this.load(orgId, id);
    const settings = await this.settingsService.get(orgId);
    if (!this.canEdit(settings, userId, role, existing))
      throw new TeError('checklist.deleteStarted', {}, 'forbidden');
    await this.db
      .update(checklistTemplates)
      .set({ deletedAt: new Date(), active: false, updatedAt: new Date() })
      .where(eq(checklistTemplates.id, id));
    await writeSetupChange(
      this.db,
      orgId,
      { userId, via },
      {
        action: 'checklist_deleted',
        scope: 'checklist',
        targetId: id,
        targetName: existing.title,
        before: pickKeys(existing, CHECKLIST_FIELDS),
      },
    );
    await this.dropFutureOccurrences(orgId, id);
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Owner controls: pause, resume, stop, skip, handover, duplicate, bulk, detail
  // -------------------------------------------------------------------------

  /** Pause through `until` (runs again the day after), or until resumed (no date). */
  pause(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    until: string | null,
    via: 'web' | 'mcp' = 'web',
  ) {
    return this.update(
      orgId,
      userId,
      role,
      id,
      until
        ? { pausedUntil: until, active: true }
        : { pausedUntil: null, active: false },
      via,
    );
  }

  resume(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    via: 'web' | 'mcp' = 'web',
  ) {
    return this.update(
      orgId,
      userId,
      role,
      id,
      { pausedUntil: null, active: true, endsOn: null },
      via,
    );
  }

  /** Last day it runs (empty = today). */
  async stop(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    lastDay: string | null,
    via: 'web' | 'mcp' = 'web',
  ) {
    return this.update(
      orgId,
      userId,
      role,
      id,
      { endsOn: lastDay || (await this.todayKey(orgId)) },
      via,
    );
  }

  /** Skip one day (the next one by default); its task goes if not started. */
  async skipDay(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    date: string | null,
    via: 'web' | 'mcp' = 'web',
  ) {
    const existing = await this.load(orgId, id);
    const today = await this.todayKey(orgId);
    const cals = await this.calendars(orgId);
    const day =
      date ?? this.nextDates(existing, cals(existing), today, 1)[0]?.plannedFor;
    if (!day || !ISO_DATE.test(day))
      throw new TeError('checklist.badStartDate');
    const skipDates = [...new Set([...(existing.skipDates ?? []), day])]
      .filter((d) => d >= today)
      .sort();
    const settings = await this.settingsService.get(orgId);
    if (!this.canEdit(settings, userId, role, existing))
      throw new TeError('checklist.editStarted', {}, 'forbidden');
    await this.db
      .update(checklistTemplates)
      .set({ skipDates, updatedAt: new Date() })
      .where(eq(checklistTemplates.id, id));
    await writeSetupChange(
      this.db,
      orgId,
      { userId, via },
      {
        action: 'checklist_updated',
        scope: 'checklist',
        targetId: id,
        targetName: existing.title,
        before: { skipDates: existing.skipDates ?? [] },
        after: { skipDates },
      },
    );
    await this.db
      .update(tasks)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.checklistId, id),
          eq(tasks.plannedFor, day),
          eq(tasks.status, 'todo'),
          isNull(tasks.deletedAt),
        ),
      );
    await this.generate(orgId, new Date(), id);
    return this.one(orgId, id);
  }

  /** New doer from `from` (default today): open tasks from that day move too. */
  async handover(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    toUserId: string,
    from: string | null,
    via: 'web' | 'mcp' = 'web',
  ) {
    const row = await this.update(
      orgId,
      userId,
      role,
      id,
      { doerUserId: toUserId },
      via,
    );
    const fromKey =
      from && ISO_DATE.test(from) ? from : await this.todayKey(orgId);
    await this.db
      .update(tasks)
      .set({ assignedToId: toUserId, updatedAt: new Date() })
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.checklistId, id),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          gte(tasks.plannedFor, fromKey),
        ),
      );
    return row;
  }

  /** A copy (paused, so the owner checks it before it runs). */
  async duplicate(
    orgId: string,
    userId: string,
    role: string,
    id: string,
    via: 'web' | 'mcp' = 'web',
  ) {
    const r = await this.load(orgId, id);
    return this.create(
      orgId,
      userId,
      role,
      {
        title: `${r.title} (copy)`,
        department: r.department,
        groupIds: r.groupIds,
        doerUserId: r.doerUserId ?? undefined,
        frequency: r.frequency,
        proofType: r.proofType,
        graceMinutes: r.graceMinutes,
        holidayRule: r.holidayRule,
        escalateTo: r.escalateTo,
        remindBeforeMinutes: r.remindBeforeMinutes,
        formId: r.formId,
        formPrefill: r.formPrefill,
        active: false,
      },
      via,
    );
  }

  /** One action on many; each checked on its own, failures listed. */
  async bulk(
    orgId: string,
    userId: string,
    role: string,
    input: ChecklistBulkInput,
    via: 'web' | 'mcp' = 'web',
  ) {
    const ids = [
      ...new Set((input.ids ?? []).filter((x) => typeof x === 'string')),
    ].slice(0, 300);
    if (!ids.length) throw new TeError('checklist.pickSome');
    const date = input.date && ISO_DATE.test(input.date) ? input.date : null;
    let done = 0;
    const failed: { id: string; error: string }[] = [];
    for (const id of ids) {
      try {
        switch (input.action) {
          case 'pause':
            await this.pause(orgId, userId, role, id, date, via);
            break;
          case 'resume':
            await this.resume(orgId, userId, role, id, via);
            break;
          case 'stop':
            await this.stop(orgId, userId, role, id, date, via);
            break;
          case 'handover':
            if (!input.toUserId) throw new BadRequestException('Select a doer');
            await this.handover(
              orgId,
              userId,
              role,
              id,
              input.toUserId,
              date,
              via,
            );
            break;
          case 'groups':
            await this.update(
              orgId,
              userId,
              role,
              id,
              { groupIds: input.groupIds ?? [] },
              via,
            );
            break;
          case 'delete':
            await this.remove(orgId, userId, role, id, via);
            break;
          default:
            throw new BadRequestException('Unknown action');
        }
        done++;
      } catch (err: any) {
        failed.push({ id, error: err?.message || String(err) });
      }
    }
    return { done, failed };
  }

  /**
   * One checklist in full: the next dates (holiday shift, pauses and skips shown),
   * every occurrence of the last `days` with how it went, weekly done % and
   * the change log.
   */
  async detail(orgId: string, id: string, days = 90) {
    const r = await this.load(orgId, id);
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(new Date(), timeZone);
    const cals = await this.calendars(orgId);
    const since = addDaysToKey(today, -Math.min(Math.max(days, 7), 365));
    const rows = await this.db
      .select({
        id: tasks.id,
        plannedFor: tasks.plannedFor,
        status: tasks.status,
        dueAt: tasks.dueAt,
        completedAt: tasks.completedAt,
        completedReason: tasks.completedReason,
        assignedToId: tasks.assignedToId,
        proof: tasks.proof,
        graceMinutes: sql<
          number | null
        >`(${tasks.metadata}->>'graceMinutes')::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.checklistId, id),
          isNull(tasks.deletedAt),
          gte(tasks.plannedFor, since),
          lte(tasks.plannedFor, addDaysToKey(today, 60)),
        ),
      )
      .orderBy(desc(tasks.plannedFor))
      .limit(500);
    const grace = (r.graceMinutes ?? settings.score.graceMinutes) * 60_000;
    const names = await this.names(
      [
        ...rows.map((x) => x.assignedToId),
        ...(r.escalateTo ?? []),
        r.doerUserId,
      ].filter((x): x is string => !!x),
    );
    const history = rows.map((x) => {
      const late =
        x.status === 'done' && x.completedAt && x.dueAt
          ? x.completedAt.getTime() > x.dueAt.getTime() + grace
          : false;
      const outcome =
        x.status === 'done'
          ? late
            ? 'late'
            : 'on_time'
          : x.status === 'skipped'
            ? x.completedReason === 'missed'
              ? 'missed'
              : 'skipped'
            : x.dueAt && x.dueAt.getTime() < Date.now()
              ? 'overdue'
              : 'upcoming';
      return {
        taskId: x.id,
        plannedFor: x.plannedFor,
        dueAt: x.dueAt,
        completedAt: x.completedAt,
        outcome,
        doerName: x.assignedToId ? (names[x.assignedToId] ?? null) : null,
        proof: x.proof ?? null,
      };
    });
    // Done on time per week (Monday weeks), oldest first.
    const weeks = new Map<string, { total: number; onTime: number }>();
    for (const h of history) {
      if (
        h.outcome === 'upcoming' ||
        h.outcome === 'overdue' ||
        h.outcome === 'skipped' ||
        !h.plannedFor
      )
        continue;
      const d = new Date(`${h.plannedFor}T00:00:00Z`);
      const wk = addDaysToKey(String(h.plannedFor), -((d.getUTCDay() + 6) % 7));
      const w = weeks.get(wk) ?? { total: 0, onTime: 0 };
      w.total++;
      if (h.outcome === 'on_time') w.onTime++;
      weeks.set(wk, w);
    }
    const changes = await this.db
      .select({
        id: processTemplateChanges.id,
        action: processTemplateChanges.action,
        before: processTemplateChanges.before,
        after: processTemplateChanges.after,
        createdAt: processTemplateChanges.createdAt,
        actorName: users.name,
        via: processTemplateChanges.via,
      })
      .from(processTemplateChanges)
      .leftJoin(users, eq(users.id, processTemplateChanges.actorId))
      .where(
        and(
          eq(processTemplateChanges.organizationId, orgId),
          eq(processTemplateChanges.targetId, id),
        ),
      )
      .orderBy(desc(processTemplateChanges.createdAt))
      .limit(50);
    return {
      ...this.view(r),
      status: this.status(r, today),
      doerName: r.doerUserId ? (names[r.doerUserId] ?? null) : null,
      escalateNames: (r.escalateTo ?? []).map((u) => names[u] ?? u),
      today,
      next: this.nextDates(r, cals(r), today, 10),
      history,
      weeks: [...weeks.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([week, w]) => ({
          week,
          ...w,
          pct: w.total ? Math.round((w.onTime / w.total) * 100) : null,
        })),
      changes,
    };
  }

  /** Scheduler: remind doers before the due time (checklists with remindBeforeMinutes). */
  async remindDue(orgId: string, now: Date) {
    const rows = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        assignedToId: tasks.assignedToId,
        dueAt: tasks.dueAt,
        metadata: tasks.metadata,
        before: checklistTemplates.remindBeforeMinutes,
      })
      .from(tasks)
      .innerJoin(
        checklistTemplates,
        eq(checklistTemplates.id, tasks.checklistId),
      )
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, CHECKLIST_TASK_TYPE),
          eq(tasks.status, 'todo'),
          isNull(tasks.deletedAt),
          sql`${checklistTemplates.remindBeforeMinutes} IS NOT NULL`,
          sql`${tasks.metadata}->>'remindedAt' IS NULL`,
          gt(tasks.dueAt, now),
          sql`${tasks.dueAt} <= ${now.toISOString()}::timestamptz + (${checklistTemplates.remindBeforeMinutes} * interval '1 minute')`,
        ),
      )
      .limit(500);
    if (!rows.length) return 0;
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    for (const t of rows) {
      await this.db
        .update(tasks)
        .set({
          metadata: {
            ...(t.metadata as Record<string, unknown>),
            remindedAt: now.toISOString(),
          },
        })
        .where(eq(tasks.id, t.id));
      if (!t.assignedToId) continue;
      try {
        await this.notifier.notify(
          { orgId, settings, timeZone, now },
          [t.assignedToId],
          {
            title: (lang) => tr(lang, 'checklist.remindTitle'),
            text: (lang) =>
              tr(lang, 'checklist.remindText', {
                task: t.title,
                n: t.before ?? 0,
              }),
            channels: ['inapp', 'whatsapp'],
            kind: 'new_task',
            taskId: t.id,
          },
        );
      } catch (err: any) {
        this.logger.warn(`Checklist reminder not sent: ${err?.message || err}`);
      }
    }
    return rows.length;
  }

  // -------------------------------------------------------------------------
  // Scheduler
  // -------------------------------------------------------------------------

  /**
   * Make today's occurrences and the next one of each active checklist, then
   * expire daily items left undone from earlier days (when the rule says so).
   * Idempotent: the unique (checklist_id, planned_for) index absorbs re-runs.
   */
  async generate(orgId: string, now: Date, onlyId?: string) {
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const todayKey = zonedDateKey(now, timeZone);
    const cal: WorkCalendar = {
      workingDays: settings.workingDays,
      holidays: settings.holidays.map((h) => h.date),
    };
    const templates = await this.db
      .select()
      .from(checklistTemplates)
      .where(
        and(
          eq(checklistTemplates.organizationId, orgId),
          eq(checklistTemplates.active, true),
          isNull(checklistTemplates.deletedAt),
          onlyId ? eq(checklistTemplates.id, onlyId) : undefined,
        ),
      );
    let created = 0;
    // A checklist in groups follows its group's calendar (G4 ladder); org's by default.
    const ladder = await this.settingsService.ladder(orgId);
    for (const t of templates) {
      if (!t.doerUserId) continue;
      const own = ladder.resolve({ groupIds: t.groupIds }).settings;
      const tCal: WorkCalendar =
        own === ladder.org
          ? cal
          : {
              workingDays: own.workingDays,
              holidays: own.holidays.map((h) => h.date),
            };
      // Started = an occurrence is due today; from then on only owner / PC edit.
      let startedToday = false;
      const due = occurrencesToEnsure(
        t.frequency,
        t.holidayRule,
        tCal,
        t.startsOn,
        todayKey,
      );
      for (const occ of due) {
        if (!this.runsOn(t, occ)) continue;
        const [hh, mm] = t.frequency.time.split(':').map(Number);
        const [y, m, d] = occ.dueKey.split('-').map(Number);
        const dueAt = zonedWallToUtc(y, m, d, hh, mm, timeZone);
        const doer = this.onDuty(settings, t.doerUserId, occ.dueKey);
        const [row] = await this.db
          .insert(tasks)
          .values({
            organizationId: orgId,
            title: t.title,
            description: t.department,
            status: 'todo',
            priority: 'medium',
            assignedToId: doer,
            taskType: CHECKLIST_TASK_TYPE,
            source: 'owner_created',
            dueAt,
            proofType: t.proofType,
            formId: t.formId,
            formPrefill: t.formPrefill,
            checklistId: t.id,
            plannedFor: occ.plannedFor,
            metadata: {
              frequencyKind: t.frequency.kind,
              department: t.department,
              createdById: t.createdBy,
              ...(t.graceMinutes != null
                ? { graceMinutes: t.graceMinutes }
                : {}),
              ...(doer !== t.doerUserId ? { onLeaveFor: t.doerUserId } : {}),
            },
          })
          .onConflictDoNothing()
          .returning({ id: tasks.id });
        if (occ.dueKey === todayKey) startedToday = true;
        if (!row) continue;
        created++;
        await this.db.insert(taskEvents).values({
          organizationId: orgId,
          taskId: row.id,
          event: 'created',
          data: { checklistId: t.id, plannedFor: occ.plannedFor },
        });
      }
      if (startedToday && !t.lockedAt) {
        await this.db
          .update(checklistTemplates)
          .set({ lockedAt: now })
          .where(
            and(
              eq(checklistTemplates.id, t.id),
              isNull(checklistTemplates.lockedAt),
            ),
          );
      }
    }
    const expired = onlyId
      ? 0
      : await this.expireMissed(orgId, settings, now, todayKey, timeZone);
    return { created, expired };
  }

  /** Daily items from earlier days still open → "missed" (counted as nahi hua). */
  private async expireMissed(
    orgId: string,
    settings: TaskEngineSettings,
    now: Date,
    todayKey: string,
    timeZone: string,
  ): Promise<number> {
    if (!settings.checklist.expireDaily) return 0;
    const startOfToday = zonedKeyStart(todayKey, timeZone);
    const rows = await this.db
      .update(tasks)
      .set({
        status: 'skipped',
        completedAt: now,
        completedReason: 'missed',
        updatedAt: now,
      })
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.taskType, CHECKLIST_TASK_TYPE),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          lt(tasks.dueAt, startOfToday),
          sql`${tasks.metadata}->>'frequencyKind' = 'daily'`,
        ),
      )
      .returning({
        id: tasks.id,
        title: tasks.title,
        checklistId: tasks.checklistId,
      });
    if (rows.length) {
      await this.escalateMissed(orgId, settings, now, timeZone, rows);
      await this.db.insert(taskEvents).values(
        rows.map((r) => ({
          organizationId: orgId,
          taskId: r.id,
          event: 'auto_skipped' as const,
          note: tr(settings.language, 'checklist.missedNote'),
          data: { missed: true },
          createdAt: now,
        })),
      );
    }
    return rows.length;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * The owner's setting (Settings → Permissions → checklists). A manager let in
   * by role only changes a checklist before it starts — the rule from before
   * permissions became settings; by name or as PC they always may.
   */
  private canEdit(
    settings: TaskEngineSettings,
    userId: string,
    role: string,
    existing: Template | null,
  ): boolean {
    const pcUserIds = settings.roles.pcUserIds;
    if (!canAccess(settings.access, 'checklists', { userId, role, pcUserIds }))
      return false;
    const who = settings.access.checklists;
    const byNameOrPc =
      who.userIds.includes(userId) ||
      (who.roles.includes('pc') && pcUserIds.includes(userId));
    if (role === 'manager' && !byNameOrPc) return !existing?.lockedAt;
    return true;
  }

  /** On leave that day with a backup set → the backup does it. */
  private onDuty(settings: TaskEngineSettings, userId: string, dayKey: string) {
    const leave = settings.leaves.find(
      (l) => l.userId === userId && l.from <= dayKey && dayKey <= l.to,
    );
    return leave?.backupUserId || userId;
  }

  private async dropFutureOccurrences(orgId: string, id: string) {
    await this.db
      .update(tasks)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.checklistId, id),
          eq(tasks.status, 'todo'),
          isNull(tasks.deletedAt),
          gt(tasks.dueAt, new Date()),
        ),
      );
  }

  private async clean(
    orgId: string,
    input: ChecklistInput,
    creating: boolean,
  ): Promise<Partial<typeof checklistTemplates.$inferInsert>> {
    const out: Partial<typeof checklistTemplates.$inferInsert> = {};
    const has = (k: keyof ChecklistInput) => creating || input[k] !== undefined;
    if (has('title')) {
      const title = String(input.title ?? '').trim();
      if (!title) throw new TeError('checklist.titleRequired');
      out.title = title.slice(0, 255);
    }
    if (input.department !== undefined)
      out.department =
        String(input.department ?? '')
          .trim()
          .slice(0, 120) || null;
    if (input.groupIds !== undefined)
      out.groupIds = await this.groups.cleanIds(orgId, input.groupIds);
    if (has('doerUserId')) {
      if (!input.doerUserId) throw new BadRequestException('Select a doer');
      const [member] = await this.db
        .select({ id: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            eq(organizationMemberships.userId, input.doerUserId),
          ),
        )
        .limit(1);
      if (!member) throw new TeError('checklist.doerNotMember');
      out.doerUserId = input.doerUserId;
    }
    if (has('frequency')) {
      try {
        out.frequency = normalizeFrequency(input.frequency);
      } catch (err: any) {
        const key = String(err?.message ?? '');
        throw new TeError(
          key === 'checklist.badTime' ? key : 'checklist.pickFrequency',
        );
      }
    }
    if (input.proofType !== undefined) {
      if (!(PROOF_TYPES as readonly string[]).includes(input.proofType))
        throw new TeError('checklist.badProof');
      out.proofType = input.proofType;
    }
    if (input.graceMinutes !== undefined) {
      const g = input.graceMinutes == null ? null : Number(input.graceMinutes);
      if (g != null && (!Number.isInteger(g) || g < 0 || g > 1440))
        throw new TeError('checklist.badGrace');
      out.graceMinutes = g;
    }
    if (input.holidayRule !== undefined) {
      if (!HOLIDAY_RULES.includes(input.holidayRule))
        throw new TeError('checklist.pickHolidayRule');
      out.holidayRule = input.holidayRule;
    }
    if (input.startsOn !== undefined) {
      if (!ISO_DATE.test(String(input.startsOn)))
        throw new TeError('checklist.badStartDate');
      out.startsOn = input.startsOn;
    }
    if (input.active !== undefined) out.active = Boolean(input.active);
    const day = (v: unknown) => {
      if (v == null || v === '') return null;
      if (!ISO_DATE.test(String(v)))
        throw new TeError('checklist.badStartDate');
      return String(v);
    };
    if (input.pausedUntil !== undefined)
      out.pausedUntil = day(input.pausedUntil);
    if (input.endsOn !== undefined) out.endsOn = day(input.endsOn);
    if (input.escalateTo !== undefined)
      out.escalateTo = await this.memberIds(orgId, input.escalateTo);
    if (input.remindBeforeMinutes !== undefined) {
      const m =
        input.remindBeforeMinutes == null
          ? null
          : Number(input.remindBeforeMinutes);
      if (m != null && (!Number.isInteger(m) || m < 5 || m > 1440))
        throw new TeError('checklist.badRemind');
      out.remindBeforeMinutes = m;
    }
    if (input.formId !== undefined) {
      if (input.formId) {
        const ok = await orgFormIds(this.db, orgId, [input.formId]);
        if (!ok.has(input.formId)) throw new TeError('checklist.badForm');
      }
      out.formId = input.formId || null;
      if (!input.formId) out.formPrefill = null;
    }
    if (input.formPrefill !== undefined && input.formId !== null)
      out.formPrefill = cleanFormPrefill(input.formPrefill);
    return out;
  }

  /** Missed occurrences → the checklist's escalation people (one message each). */
  private async escalateMissed(
    orgId: string,
    settings: TaskEngineSettings,
    now: Date,
    timeZone: string,
    rows: { id: string; title: string; checklistId: string | null }[],
  ) {
    const ids = [
      ...new Set(
        rows.map((r) => r.checklistId).filter((x): x is string => !!x),
      ),
    ];
    if (!ids.length) return;
    const lists = await this.db
      .select({
        id: checklistTemplates.id,
        escalateTo: checklistTemplates.escalateTo,
      })
      .from(checklistTemplates)
      .where(inArray(checklistTemplates.id, ids));
    const perPerson = new Map<string, string[]>();
    for (const r of rows) {
      const to = lists.find((l) => l.id === r.checklistId)?.escalateTo ?? [];
      for (const u of to)
        perPerson.set(u, [...(perPerson.get(u) ?? []), r.title]);
    }
    for (const [userId, titles] of perPerson) {
      try {
        await this.notifier.notify(
          { orgId, settings, timeZone, now },
          [userId],
          {
            title: (lang) => tr(lang, 'checklist.missedTitle'),
            text: (lang) =>
              tr(lang, 'checklist.missedText', {
                n: titles.length,
                list: titles.slice(0, 10).join(', '),
              }),
            channels: ['inapp', 'whatsapp'],
            kind: 'late',
          },
        );
      } catch (err: any) {
        this.logger.warn(
          `Checklist escalation not sent: ${err?.message || err}`,
        );
      }
    }
  }

  /** Chalu / Ruka (till a day or until resumed) / Band (end date passed). */
  private status(r: Template, today: string): 'active' | 'paused' | 'stopped' {
    if (r.endsOn && r.endsOn < today) return 'stopped';
    if (!r.active || (r.pausedUntil && r.pausedUntil >= today)) return 'paused';
    return 'active';
  }

  /** Whether an occurrence runs: not paused that day, before the end, not skipped. */
  private runsOn(r: Template, occ: { plannedFor: string; dueKey: string }) {
    if (r.pausedUntil && occ.dueKey <= r.pausedUntil) return false;
    if (r.endsOn && occ.plannedFor > r.endsOn) return false;
    return !(r.skipDates ?? []).includes(occ.plannedFor);
  }

  /** The next `n` days it will run, from today (a year ahead at most). */
  private nextDates(r: Template, cal: WorkCalendar, today: string, n: number) {
    if (!r.active) return [];
    const from = [r.startsOn, today].sort()[1];
    return occurrencesBetween(
      r.frequency,
      r.holidayRule,
      cal,
      from,
      addDaysToKey(from, 400),
    )
      .filter((o) => o.dueKey >= today && this.runsOn(r, o))
      .slice(0, n)
      .map((o) => ({ ...o, time: r.frequency.time }));
  }

  /** Each checklist's work calendar (its group's, else the org's). */
  private async calendars(orgId: string) {
    const ladder = await this.settingsService.ladder(orgId);
    return (r: Template): WorkCalendar => {
      const own = ladder.resolve({ groupIds: r.groupIds }).settings;
      return {
        workingDays: own.workingDays,
        holidays: own.holidays.map((h) => h.date),
      };
    };
  }

  private async memberIds(orgId: string, ids: unknown): Promise<string[]> {
    const list = Array.isArray(ids)
      ? [
          ...new Set(ids.filter((x): x is string => typeof x === 'string')),
        ].slice(0, 20)
      : [];
    if (!list.length) return [];
    const rows = await this.db
      .select({ id: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          inArray(organizationMemberships.userId, list),
        ),
      );
    const ok = new Set(rows.map((x) => x.id));
    if (list.some((x) => !ok.has(x)))
      throw new TeError('checklist.doerNotMember');
    return list;
  }

  private async load(orgId: string, id: string): Promise<Template> {
    const [row] = await this.db
      .select()
      .from(checklistTemplates)
      .where(
        and(
          eq(checklistTemplates.id, id),
          eq(checklistTemplates.organizationId, orgId),
          isNull(checklistTemplates.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new TeError('checklist.notFound', {}, 'notFound');
    return row;
  }

  private async one(orgId: string, id: string) {
    const all = await this.list(orgId);
    return all.find((r) => r.id === id)!;
  }

  private view(r: Template) {
    return {
      id: r.id,
      title: r.title,
      department: r.department,
      groupIds: r.groupIds ?? [],
      doerUserId: r.doerUserId,
      frequency: r.frequency,
      proofType: r.proofType,
      graceMinutes: r.graceMinutes,
      holidayRule: r.holidayRule,
      startsOn: r.startsOn,
      active: r.active,
      locked: Boolean(r.lockedAt),
      pausedUntil: r.pausedUntil,
      endsOn: r.endsOn,
      skipDates: r.skipDates ?? [],
      escalateTo: r.escalateTo ?? [],
      remindBeforeMinutes: r.remindBeforeMinutes,
      formId: r.formId ?? null,
      formPrefill: r.formPrefill ?? null,
    };
  }

  /** "Pichle 4 hafte": % nahi hua over the four closed weeks before this one. */
  private async lastFourWeeks(orgId: string, rows: Template[], now: Date) {
    const out = new Map<string, number | null>();
    if (!rows.length) return out;
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const week = weekStart(now, timeZone, settings.score.weekStartsOn);
    const from = zonedKeyStart(addDaysToKey(week.key, -28), timeZone);
    const until = new Date(week.at.getTime() - 1);
    const done = await this.db
      .select({
        checklistId: tasks.checklistId,
        workKind: tasks.workKind,
        status: tasks.status,
        dueAt: tasks.dueAt,
        completedAt: tasks.completedAt,
        completedReason: tasks.completedReason,
        graceMinutes: sql<
          number | null
        >`(${tasks.metadata}->>'graceMinutes')::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(
            tasks.checklistId,
            rows.map((r) => r.id),
          ),
          isNull(tasks.deletedAt),
          gte(tasks.dueAt, from),
          lt(tasks.dueAt, week.at),
        ),
      );
    const rules = {
      kinds: {
        fms: true,
        checklist: true,
        delegation: true,
        material: true,
        lead: true,
        decision: true,
      },
      graceMinutes: settings.score.graceMinutes,
    };
    for (const r of rows) {
      const mine = done.filter((t) => t.checklistId === r.id) as ScoreRow[];
      out.set(r.id, weekScore(mine, rules, from, until).notDonePct);
    }
    return out;
  }

  private async names(ids: string[]): Promise<Record<string, string>> {
    if (!ids.length) return {};
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, [...new Set(ids)]));
    return Object.fromEntries(rows.map((u) => [u.id, u.name ?? 'Team']));
  }

  private async todayKey(orgId: string) {
    return zonedDateKey(new Date(), await loadOrgTimezone(this.db, orgId));
  }
}
