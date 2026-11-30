/**
 * The AI calendar (docs/calendar/spec.md): one read that merges everything scheduled in an org —
 * follow-ups and visits, tasks, delegations, personal reminders, plan entries, AI employee wakeups
 * and duties, Veda's own schedules (Morning Edition, wrap-up, nightly prep), WhatsApp status posts,
 * email campaigns and social posts — with one visibility rule (calendar-visibility.util.ts):
 * owner / admin see everyone and every AI employee, a manager their team, an agent themself plus the
 * AI employees that report to, act for or look after them.
 *
 * Moves and "done" go through each item's own service (same checks as its own page). Those
 * services are looked up lazily through ModuleRef so this module stays free of their imports.
 *
 * `getEvents` is the original follow-ups + tasks read, kept for older callers.
 */
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DatabaseService } from '../../core/database/database.service.js';
import { leadFollowups, leads } from '../../core/database/schema/leads.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { users } from '../../core/database/schema/users.js';
import { aiEmployees, type AiEmployeeDuty } from '../../core/database/schema/ai_employees.js';
import { aiEmployeeWakeups } from '../../core/database/schema/ai_employees_v2.js';
import { personalTaskReminders } from '../../core/database/schema/personal_task_reminders.js';
import { planEntries, workTeams } from '../../core/database/schema/task_engine.js';
import { whatsappStatusPosts } from '../../core/database/schema/whatsapp_status.js';
import { emailCampaigns } from '../../core/database/schema/email_marketing.js';
import { socialPosts } from '../../core/database/schema/social.js';
import { and, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import {
  assignedUserCondition,
  RequestScope,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { loadOrgTimezone, resolveOrgTimezone, zonedDateKey, parseNaiveInZone } from '../../shared/utils/org-timezone.util.js';
import { resolveTaskLoadSettings } from '../organizations/task-load.util.js';
import { calendarVisibility, type CalendarVisibility } from './calendar-visibility.util.js';
import {
  calendarWarnings,
  dailyAtHour,
  dayKeysBetween,
  expandDuties,
  freeSlots,
  hourMinuteIn,
  isDateOnlyDue,
  planEntryDays,
} from './calendar-schedule.util.js';
import {
  CALENDAR_ITEM_TYPES,
  type CalendarItem,
  type CalendarItemType,
  type CalendarOwner,
  type CalendarPerson,
  type CalendarView,
  type FreeSlot,
  WORK_TYPES,
} from './calendar.types.js';

/** Tasks still to do; done, skipped and on-hold tasks are not on the old calendar read. */
const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'] as const;
/** The unified view also shows today's finished work (struck through). */
const SHOWN_TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done'] as const;
const SHOWN_FOLLOWUP_STATUSES = ['scheduled', 'snoozed', 'completed'] as const;
/** Follow-ups that are really a meeting at a place (same words Veda's "visits tomorrow" uses). */
const VISIT_RE = /\b(visit|site|showroom|factory|meeting|demo)\b/i;
/** Longest range one read may ask for. */
export const MAX_RANGE_DAYS = 62;
const ROW_CAP = 2000;
const VEDA_KEYS = ['edition', 'wrapup', 'nightlyPrep'] as const;

export interface CalendarEvent {
  id: string;
  type: 'followup' | 'task';
  title: string;
  dueAt: Date;
  leadId: string | null;
  leadName: string | null;
  status: string;
}

export interface CalendarViewer {
  organizationId: string;
  userId: string;
  role: string;
}

type Ctx = {
  viewer: CalendarViewer;
  vis: CalendarVisibility;
  tz: string;
  now: Date;
  names: Map<string, string>;
  aiNames: Map<string, string>;
  /** Work-day end ("19:00"): a task due exactly then is date-only. */
  workEnd: string;
};

/** Work items whose due time may only mean "by this day". */
const DATE_ONLY_TYPES = new Set<CalendarItemType>(['followup', 'task', 'delegation']);

const ownerNone: CalendarOwner = { kind: 'none', id: null, name: '' };

@Injectable()
export class CalendarService {
  private readonly logger = new Logger(CalendarService.name);

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /* ------------------------------------------------------------------ old read */

  async getEvents(
    organizationId: string,
    from: Date,
    to: Date,
    scope?: RequestScope,
  ): Promise<CalendarEvent[]> {
    const teamScope = await resolveTeamDataScope(this.db.db, organizationId, scope);

    const followupConditions = [
      eq(leadFollowups.organizationId, organizationId),
      eq(leadFollowups.status, 'scheduled'),
      isNull(leads.deletedAt),
      gte(leadFollowups.dueAt, from),
      lte(leadFollowups.dueAt, to),
    ];
    const followupTeamCond = assignedUserCondition(leads.assignedUserId, teamScope);
    if (followupTeamCond) followupConditions.push(followupTeamCond);

    const taskConditions = [
      eq(tasks.organizationId, organizationId),
      inArray(tasks.status, [...OPEN_TASK_STATUSES]),
      isNull(tasks.deletedAt),
      sql`${tasks.dueAt} is not null`,
      gte(tasks.dueAt, from),
      lte(tasks.dueAt, to),
    ];
    const taskTeamCond = assignedUserCondition(tasks.assignedToId, teamScope);
    if (taskTeamCond) taskConditions.push(taskTeamCond);

    const [followupRows, taskRows] = await Promise.all([
      this.db.db
        .select({
          id: leadFollowups.id,
          title: leadFollowups.subject,
          dueAt: leadFollowups.dueAt,
          status: leadFollowups.status,
          leadId: leadFollowups.leadId,
          leadName: leads.name,
        })
        .from(leadFollowups)
        .innerJoin(leads, eq(leadFollowups.leadId, leads.id))
        .where(and(...followupConditions)),
      this.db.db
        .select({
          id: tasks.id,
          title: tasks.title,
          dueAt: tasks.dueAt,
          status: tasks.status,
          leadId: tasks.leadId,
          leadName: leads.name,
        })
        .from(tasks)
        .leftJoin(leads, eq(tasks.leadId, leads.id))
        .where(and(...taskConditions)),
    ]);

    const events: CalendarEvent[] = [
      ...followupRows.map((r: any) => ({
        id: r.id,
        type: 'followup' as const,
        title: r.title,
        dueAt: r.dueAt,
        leadId: r.leadId,
        leadName: r.leadName,
        status: r.status,
      })),
      ...taskRows.map((r: any) => ({
        id: r.id,
        type: 'task' as const,
        title: r.title,
        dueAt: r.dueAt,
        leadId: r.leadId,
        leadName: r.leadName,
        status: r.status,
      })),
    ];

    events.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    return events;
  }

  /* ------------------------------------------------------------------ unified view */

  /** Checks a requested range: valid dates, from ≤ to, at most MAX_RANGE_DAYS. */
  static parseRange(fromStr?: string, toStr?: string, defaultDays = 7): { from: Date; to: Date } {
    const from = fromStr ? new Date(fromStr) : new Date();
    const to = toStr ? new Date(toStr) : new Date(from.getTime() + defaultDays * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('Valid "from" and "to" dates are required');
    }
    if (to.getTime() < from.getTime()) throw new BadRequestException('"to" must not be before "from"');
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86_400_000) {
      throw new BadRequestException('The calendar range can be at most 62 days');
    }
    return { from, to };
  }

  async getView(
    viewer: CalendarViewer,
    from: Date,
    to: Date,
    opts: { types?: CalendarItemType[] } = {},
  ): Promise<CalendarView> {
    const org = viewer.organizationId;
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, org))
      .limit(1);
    const orgSettings = (orgRow?.settings as Record<string, any>) || {};
    const tz = resolveOrgTimezone(orgSettings);
    const load = resolveTaskLoadSettings(orgSettings);

    const [members, employees, teams] = await Promise.all([
      this.db.db
        .select({
          userId: organizationMemberships.userId,
          role: organizationMemberships.role,
          reportsToUserId: organizationMemberships.reportsToUserId,
          canSeeUnassigned: organizationMemberships.canSeeUnassigned,
          blockedAt: organizationMemberships.blockedAt,
          name: users.name,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .where(and(eq(organizationMemberships.organizationId, org), isNull(users.deletedAt))),
      this.db.db
        .select({
          id: aiEmployees.id,
          name: aiEmployees.name,
          title: aiEmployees.title,
          reportsTo: aiEmployees.reportsTo,
          sponsorUserId: aiEmployees.sponsorUserId,
          watches: aiEmployees.watches,
          duties: aiEmployees.duties,
          status: aiEmployees.status,
          stoppedAt: aiEmployees.stoppedAt,
        })
        .from(aiEmployees)
        .where(and(eq(aiEmployees.organizationId, org), isNull(aiEmployees.deletedAt), isNull(aiEmployees.archivedAt))),
      this.db.db
        .select({ id: workTeams.id, memberUserIds: workTeams.memberUserIds })
        .from(workTeams)
        .where(eq(workTeams.organizationId, org)),
    ]);

    const liveMembers = members.filter((m: any) => !m.blockedAt || m.userId === viewer.userId);
    const vis = calendarVisibility({
      viewer,
      members: liveMembers.map((m: any) => ({
        userId: m.userId,
        role: m.role,
        reportsToUserId: m.reportsToUserId,
        canSeeUnassigned: m.canSeeUnassigned,
      })),
      employees: employees.map((e: any) => ({
        id: e.id,
        reportsTo: Array.isArray(e.reportsTo) ? e.reportsTo : [],
        sponsorUserId: e.sponsorUserId,
        watches: e.watches,
      })),
      teams: teams.map((t: any) => ({ id: t.id, memberUserIds: Array.isArray(t.memberUserIds) ? t.memberUserIds.map(String) : [] })),
    });

    const ctx: Ctx = {
      viewer,
      vis,
      tz,
      now: new Date(),
      names: new Map(members.map((m: any) => [m.userId, m.name || ''])),
      aiNames: new Map(employees.map((e: any) => [e.id, e.name || ''])),
      workEnd: load.workEnd || '19:00',
    };

    const want = new Set<CalendarItemType>(opts.types?.length ? opts.types : CALENDAR_ITEM_TYPES);
    const visibleEmployees = employees.filter((e: any) => vis.employeeIds.has(e.id));
    const jobs: Array<Promise<CalendarItem[]>> = [];
    const run = (name: string, fn: () => Promise<CalendarItem[]>) =>
      jobs.push(
        fn().catch((err) => {
          // One broken source must not blank the whole calendar.
          this.logger.warn(`calendar source ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        }),
      );
    if (want.has('followup') || want.has('visit')) run('followups', () => this.followupItems(ctx, from, to));
    if (want.has('task') || want.has('delegation')) run('tasks', () => this.taskItems(ctx, from, to));
    if (want.has('reminder')) run('reminders', () => this.reminderItems(ctx, from, to));
    if (want.has('plan')) run('plan', () => this.planItems(ctx, from, to));
    if (want.has('ai_wakeup')) run('wakeups', () => this.wakeupItems(ctx, from, to));
    if (want.has('ai_duty')) run('duties', async () => this.dutyItems(ctx, visibleEmployees, from, to));
    if (want.has('veda')) run('veda', () => this.vedaItems(ctx, from, to));
    if (want.has('status_post')) run('status', () => this.statusPostItems(ctx, from, to));
    if (want.has('email_campaign')) run('email', () => this.emailItems(ctx, from, to));
    if (want.has('social_post')) run('social', () => this.socialItems(ctx, from, to));

    const items = (await Promise.all(jobs))
      .flat()
      .filter((i) => want.has(i.type))
      .sort((a, b) => a.startAt.localeCompare(b.startAt) || a.key.localeCompare(b.key));

    const people: CalendarPerson[] = [
      ...liveMembers
        .filter((m: any) => vis.memberIds.has(m.userId))
        .map((m: any) => ({
          kind: 'member' as const,
          id: m.userId,
          name: m.name || '',
          role: m.role,
          me: m.userId === viewer.userId,
          mine: false,
        })),
      ...visibleEmployees.map((e: any) => ({
        kind: 'ai' as const,
        id: e.id,
        name: e.name || '',
        role: e.title || '',
        me: false,
        mine: vis.myEmployeeIds.has(e.id),
      })),
    ].sort((a, b) => Number(b.me) - Number(a.me) || Number(b.mine) - Number(a.mine) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));

    const capFor = (userId: string) => {
      const m = load.members[userId];
      if (m && m.dailyCap != null) return m.dailyCap || null;
      return load.dailyCap || null;
    };

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      timezone: tz,
      now: ctx.now.toISOString(),
      viewer: { userId: viewer.userId, role: viewer.role, orgWide: vis.orgWide },
      people,
      items,
      warnings: calendarWarnings(items, tz, capFor),
      workHours: { start: load.workStart || '10:00', end: load.workEnd || '19:00' },
    };
  }

  /**
   * One person's day: the items, counts by type, overdue work, warnings and free slots
   * (for "what's my schedule tomorrow", "plan my day", "find a free slot").
   * `personId` is a member the viewer may see (default: the viewer).
   */
  async getDay(viewer: CalendarViewer, dayKey: string | undefined, opts: { personId?: string; minutes?: number } = {}) {
    const tz = await loadOrgTimezone(this.db.db, viewer.organizationId);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(dayKey || '') ? dayKey! : zonedDateKey(new Date(), tz);
    const start = parseNaiveInZone(`${day}T00:00`, tz);
    const end = parseNaiveInZone(`${day}T23:59`, tz);
    if (!start || !end) throw new BadRequestException('Pick a valid date');
    const personId = opts.personId || viewer.userId;
    const view = await this.getView(viewer, start, new Date(end.getTime() + 59_999));
    const isAi = view.people.some((p) => p.kind === 'ai' && p.id === personId);
    if (!view.people.some((p) => p.id === personId)) throw new ForbiddenException('You cannot see this person\'s calendar');
    const mine = view.items.filter((i) => (i.owner.id === personId) || (!isAi && personId === viewer.userId && i.owner.kind === 'veda'));
    const counts: Partial<Record<CalendarItemType, number>> = {};
    for (const i of mine) counts[i.type] = (counts[i.type] ?? 0) + 1;
    const open = mine.filter((i) => !i.done);
    const nowMs = Date.now();
    const next = open.find((i) => !i.allDay && Date.parse(i.startAt) >= nowMs) ?? null;
    const slots: FreeSlot[] = isAi
      ? []
      : freeSlots({
          day,
          timeZone: tz,
          workStart: view.workHours.start,
          workEnd: view.workHours.end,
          minutes: opts.minutes ?? 30,
          busy: open.filter((i) => WORK_TYPES.includes(i.type) || i.type === 'plan'),
          notBefore: new Date(),
        });
    return {
      day,
      timezone: tz,
      person: view.people.find((p) => p.id === personId)!,
      counts,
      total: mine.length,
      open: open.length,
      overdue: open.filter((i) => i.overdue).length,
      next,
      warnings: view.warnings.filter((w) => w.ownerId === personId),
      freeSlots: slots,
      workHours: view.workHours,
      items: mine,
    };
  }

  /* ------------------------------------------------------------------ actions */

  /** Move one item to a new start time (follow-ups, visits, tasks, delegations, your reminders). */
  async move(viewer: CalendarViewer, key: string, startAtRaw: string) {
    const { type, id } = parseKey(key);
    const startAt = new Date(String(startAtRaw || ''));
    if (Number.isNaN(startAt.getTime())) throw new BadRequestException('Pick a valid date and time');
    const scope = { userId: viewer.userId, role: viewer.role };
    const org = viewer.organizationId;
    switch (type) {
      case 'followup':
      case 'visit': {
        const svc = await this.lazy<any>('FollowupsService', () => import('../followups/followups.service.js'));
        await svc.updateFollowup(org, id, { dueAt: startAt.toISOString() }, scope);
        break;
      }
      case 'task': {
        const svc = await this.lazy<any>('EscalationTaskService', () => import('../tasks/escalation-task.service.js'));
        await svc.updateTask(org, viewer.userId, viewer.role, id, { dueAt: startAt.toISOString(), via: 'ui' });
        break;
      }
      case 'delegation': {
        const svc = await this.lazy<any>('TaskEngineDelegationService', () => import('../task-engine/task-engine-delegation.service.js'));
        await svc.changeDue(org, viewer.userId, viewer.role, id, { dueAt: startAt.toISOString() });
        break;
      }
      case 'reminder': {
        const res = await this.db.db
          .update(personalTaskReminders)
          .set({ dueAt: startAt, notifiedAt: null, pushDeliveredAt: null, nextPushAt: null, pushAttempts: 0 })
          .where(
            and(
              eq(personalTaskReminders.id, id),
              eq(personalTaskReminders.organizationId, org),
              eq(personalTaskReminders.userId, viewer.userId),
              isNull(personalTaskReminders.deletedAt),
            ),
          )
          .returning({ id: personalTaskReminders.id });
        if (!res.length) throw new NotFoundException('Reminder not found');
        break;
      }
      default:
        throw new BadRequestException('This item cannot be moved from the calendar');
    }
    return { ok: true, key, startAt: startAt.toISOString() };
  }

  /** Mark one item done (follow-ups, visits, tasks, delegations; a reminder is cleared). */
  async complete(viewer: CalendarViewer, key: string) {
    const { type, id } = parseKey(key);
    const scope = { userId: viewer.userId, role: viewer.role };
    const org = viewer.organizationId;
    switch (type) {
      case 'followup':
      case 'visit': {
        const svc = await this.lazy<any>('FollowupsService', () => import('../followups/followups.service.js'));
        await svc.completeFollowup(org, id, undefined, scope);
        break;
      }
      case 'task':
      case 'delegation': {
        const svc = await this.lazy<any>('EscalationTaskService', () => import('../tasks/escalation-task.service.js'));
        await svc.completeTaskById(org, viewer.userId, viewer.role, id, { proof: { via: 'app' } });
        break;
      }
      case 'reminder': {
        const svc = await this.lazy<any>('PersonalTaskRemindersService', () => import('../tasks/personal-task-reminders.service.js'));
        await svc.remove(org, viewer.userId, id);
        break;
      }
      default:
        throw new BadRequestException('This item cannot be marked done from the calendar');
    }
    return { ok: true, key };
  }

  /** The item as the viewer sees it now (for the show-first preview of a move). */
  async findItem(viewer: CalendarViewer, key: string): Promise<CalendarItem | null> {
    const { type, id } = parseKey(key);
    const now = Date.now();
    const view = await this.getView(viewer, new Date(now - 30 * 86_400_000), new Date(now + 30 * 86_400_000), { types: [type] });
    return view.items.find((i) => i.key === key || i.id === id) ?? null;
  }

  private async lazy<T>(name: string, load: () => Promise<Record<string, any>>): Promise<T> {
    if (!this.moduleRef) throw new BadRequestException('This action is not available here');
    const mod = await load();
    return this.moduleRef.get(mod[name], { strict: false }) as T;
  }

  /* ------------------------------------------------------------------ sources */

  private memberOwner(ctx: Ctx, userId: string | null | undefined): CalendarOwner {
    return userId ? { kind: 'member', id: userId, name: ctx.names.get(userId) || '' } : ownerNone;
  }

  private aiOwner(ctx: Ctx, id: string): CalendarOwner {
    return { kind: 'ai', id, name: ctx.aiNames.get(id) || '' };
  }

  /** Member-owned rows: visible when the owner is in the viewer's set (org-wide also sees nobody's). */
  private canSeeMember(ctx: Ctx, userId: string | null | undefined): boolean {
    if (!userId) return ctx.vis.orgWide;
    return ctx.vis.memberIds.has(userId);
  }

  /** Rows made by a member or an AI employee (posts, campaigns). */
  private creatorOwner(ctx: Ctx, userId: string | null, employeeId: string | null): CalendarOwner | null {
    if (employeeId) return ctx.vis.employeeIds.has(employeeId) || ctx.vis.orgWide ? this.aiOwner(ctx, employeeId) : null;
    if (userId) return this.canSeeMember(ctx, userId) ? this.memberOwner(ctx, userId) : null;
    return ctx.vis.orgWide ? ownerNone : null;
  }

  private memberFilter(ctx: Ctx, column: any) {
    if (ctx.vis.orgWide) return undefined;
    const ids = [...ctx.vis.memberIds];
    return ids.length ? inArray(column, ids) : sql`false`;
  }

  private item(ctx: Ctx, p: Omit<CalendarItem, 'dueAt' | 'overdue' | 'key' | 'detail' | 'subtype' | 'recurring' | 'endAt' | 'allDay' | 'leadId' | 'leadName'> & Partial<CalendarItem>): CalendarItem {
    const key = p.key ?? `${p.type}:${p.id}`;
    const overdue =
      !p.done &&
      (WORK_TYPES.includes(p.type) || p.type === 'reminder') &&
      Date.parse(p.startAt) < ctx.now.getTime();
    const dateOnly = DATE_ONLY_TYPES.has(p.type) && isDateOnlyDue(new Date(p.startAt), ctx.tz, ctx.workEnd);
    return {
      key,
      allDay: dateOnly,
      subtype: null,
      detail: null,
      endAt: null,
      leadId: null,
      leadName: null,
      recurring: false,
      ...p,
      overdue,
      dueAt: p.startAt,
    };
  }

  private async followupItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const conds = [
      eq(leadFollowups.organizationId, ctx.viewer.organizationId),
      inArray(leadFollowups.status, [...SHOWN_FOLLOWUP_STATUSES]),
      isNull(leads.deletedAt),
      gte(leadFollowups.dueAt, from),
      lte(leadFollowups.dueAt, to),
    ];
    // Same owner rule as the Follow-ups page: the lead's owner.
    const f = this.memberFilter(ctx, leads.assignedUserId);
    if (f) conds.push(f);
    const rows = await this.db.db
      .select({
        id: leadFollowups.id,
        subject: leadFollowups.subject,
        dueAt: leadFollowups.dueAt,
        status: leadFollowups.status,
        leadId: leadFollowups.leadId,
        leadName: leads.name,
        ownerId: leads.assignedUserId,
      })
      .from(leadFollowups)
      .innerJoin(leads, eq(leadFollowups.leadId, leads.id))
      .where(and(...conds))
      .limit(ROW_CAP);
    return rows.map((r: any) => {
      const visit = VISIT_RE.test(r.subject || '');
      const start: Date = r.dueAt;
      const done = r.status === 'completed';
      return this.item(ctx, {
        id: r.id,
        type: visit ? 'visit' : 'followup',
        title: r.subject || '',
        startAt: start.toISOString(),
        endAt: visit ? new Date(start.getTime() + 60 * 60_000).toISOString() : null,
        owner: this.memberOwner(ctx, r.ownerId),
        leadId: r.leadId,
        leadName: r.leadName,
        link: r.leadId ? `/dashboard/leads/${r.leadId}` : '/dashboard/followups',
        status: r.status,
        done,
        canMove: !done,
        canComplete: !done,
      });
    });
  }

  private async taskItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const conds = [
      eq(tasks.organizationId, ctx.viewer.organizationId),
      inArray(tasks.status, [...SHOWN_TASK_STATUSES]),
      isNull(tasks.deletedAt),
      sql`${tasks.dueAt} is not null`,
      gte(tasks.dueAt, from),
      lte(tasks.dueAt, to),
    ];
    if (!ctx.vis.orgWide) {
      const ids = [...ctx.vis.memberIds];
      // Your team's tasks, and the delegations you gave.
      conds.push(
        or(
          ids.length ? inArray(tasks.assignedToId, ids) : sql`false`,
          and(eq(tasks.workKind, 'delegation'), sql`${tasks.metadata}->>'createdById' = ${ctx.viewer.userId}`),
        )!,
      );
    }
    const rows = await this.db.db
      .select({
        id: tasks.id,
        title: tasks.title,
        dueAt: tasks.dueAt,
        status: tasks.status,
        leadId: tasks.leadId,
        leadName: leads.name,
        ownerId: tasks.assignedToId,
        workKind: tasks.workKind,
      })
      .from(tasks)
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .where(and(...conds))
      .limit(ROW_CAP);
    const agent = ctx.viewer.role === 'agent';
    return rows.map((r: any) => {
      const delegation = r.workKind === 'delegation';
      const done = r.status === 'done';
      return this.item(ctx, {
        id: r.id,
        type: delegation ? 'delegation' : 'task',
        title: r.title || '',
        startAt: (r.dueAt as Date).toISOString(),
        owner: this.memberOwner(ctx, r.ownerId),
        leadId: r.leadId,
        leadName: r.leadName,
        link: delegation ? '/dashboard/operations/kaam-do' : `/dashboard/tasks?task=${r.id}`,
        status: r.status,
        done,
        // Only managers edit task dates; a delegation's date is moved by its giver (the service checks).
        canMove: !done && (delegation || !agent),
        canComplete: !done,
      });
    });
  }

  /** Personal reminders are private: only their owner sees them. */
  private async reminderItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const rows = await this.db.db
      .select({
        id: personalTaskReminders.id,
        title: personalTaskReminders.title,
        description: personalTaskReminders.description,
        dueAt: personalTaskReminders.dueAt,
        notifiedAt: personalTaskReminders.notifiedAt,
      })
      .from(personalTaskReminders)
      .where(
        and(
          eq(personalTaskReminders.organizationId, ctx.viewer.organizationId),
          eq(personalTaskReminders.userId, ctx.viewer.userId),
          isNull(personalTaskReminders.deletedAt),
          gte(personalTaskReminders.dueAt, from),
          lte(personalTaskReminders.dueAt, to),
        ),
      )
      .limit(ROW_CAP);
    return rows.map((r: any) =>
      this.item(ctx, {
        id: r.id,
        type: 'reminder',
        title: r.title || '',
        detail: r.description || null,
        startAt: (r.dueAt as Date).toISOString(),
        owner: this.memberOwner(ctx, ctx.viewer.userId),
        link: null,
        status: r.notifiedAt ? 'sent' : 'scheduled',
        done: false,
        canMove: true,
        canComplete: true,
      }),
    );
  }

  private async planItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const days = dayKeysBetween(from, to, ctx.tz);
    if (!days.length) return [];
    const rows = await this.db.db
      .select({
        id: planEntries.id,
        kind: planEntries.kind,
        title: planEntries.title,
        note: planEntries.note,
        date: planEntries.date,
        endDate: planEntries.endDate,
        userIds: planEntries.userIds,
        payload: planEntries.payload,
        repeat: planEntries.repeat,
        status: planEntries.status,
        createdBy: planEntries.createdBy,
      })
      .from(planEntries)
      .where(
        and(
          eq(planEntries.organizationId, ctx.viewer.organizationId),
          ne(planEntries.status, 'cancelled'),
          lte(planEntries.date, days[days.length - 1]),
          or(gte(planEntries.date, days[0]), sql`${planEntries.repeat} is not null`, sql`${planEntries.endDate} >= ${days[0]}`),
        ),
      )
      .limit(ROW_CAP);
    const out: CalendarItem[] = [];
    for (const r of rows as any[]) {
      const userIds: string[] = Array.isArray(r.userIds) ? r.userIds : [];
      const ownerId = ctx.vis.orgWide ? (userIds[0] ?? r.createdBy ?? null) : userIds.find((u) => ctx.vis.memberIds.has(u));
      if (!ctx.vis.orgWide && !ownerId) continue;
      const time = typeof r.payload?.time === 'string' && /^\d{2}:\d{2}$/.test(r.payload.time) ? r.payload.time : null;
      for (const day of planEntryDays(r, days)) {
        const at = parseNaiveInZone(`${day}T${time ?? '00:00'}`, ctx.tz);
        if (!at) continue;
        out.push(
          this.item(ctx, {
            key: r.repeat ? `plan:${r.id}:${day}` : `plan:${r.id}`,
            id: r.id,
            type: 'plan',
            subtype: r.kind,
            title: r.title || '',
            detail: r.note || null,
            startAt: at.toISOString(),
            allDay: !time,
            owner: this.memberOwner(ctx, ownerId),
            link: '/dashboard/operations/planning',
            status: r.status,
            done: r.status === 'done',
            canMove: false,
            canComplete: false,
            recurring: !!r.repeat,
          }),
        );
      }
    }
    return out;
  }

  private async wakeupItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const ids = [...ctx.vis.employeeIds];
    if (!ids.length) return [];
    const rows = await this.db.db
      .select({
        id: aiEmployeeWakeups.id,
        employeeId: aiEmployeeWakeups.employeeId,
        fireAt: aiEmployeeWakeups.fireAt,
        instruction: aiEmployeeWakeups.instruction,
        leadId: aiEmployeeWakeups.leadId,
        leadName: leads.name,
        status: aiEmployeeWakeups.status,
      })
      .from(aiEmployeeWakeups)
      .leftJoin(leads, eq(aiEmployeeWakeups.leadId, leads.id))
      .where(
        and(
          eq(aiEmployeeWakeups.organizationId, ctx.viewer.organizationId),
          inArray(aiEmployeeWakeups.employeeId, ids),
          inArray(aiEmployeeWakeups.status, ['open', 'fired']),
          gte(aiEmployeeWakeups.fireAt, from),
          lte(aiEmployeeWakeups.fireAt, to),
        ),
      )
      .limit(ROW_CAP);
    return rows.map((r: any) =>
      this.item(ctx, {
        id: r.id,
        type: 'ai_wakeup',
        title: String(r.instruction || '').slice(0, 200),
        startAt: (r.fireAt as Date).toISOString(),
        owner: this.aiOwner(ctx, r.employeeId),
        leadId: r.leadId,
        leadName: r.leadName,
        link: r.leadId ? `/dashboard/leads/${r.leadId}` : null,
        status: r.status,
        done: r.status === 'fired',
        canMove: false,
        canComplete: false,
      }),
    );
  }

  private dutyItems(ctx: Ctx, employees: any[], from: Date, to: Date): CalendarItem[] {
    const out: CalendarItem[] = [];
    for (const e of employees) {
      if (e.status !== 'active' || e.stoppedAt) continue;
      for (const occ of expandDuties<AiEmployeeDuty>(Array.isArray(e.duties) ? e.duties : [], from, to, ctx.tz)) {
        const past = occ.at.getTime() < ctx.now.getTime();
        out.push(
          this.item(ctx, {
            key: `ai_duty:${e.id}.${occ.duty.id}:${occ.day}`,
            id: `${e.id}.${occ.duty.id}`,
            type: 'ai_duty',
            subtype: occ.duty.kind ?? null,
            title: String(occ.duty.text || '').slice(0, 200),
            startAt: occ.at.toISOString(),
            owner: this.aiOwner(ctx, e.id),
            link: null,
            status: past ? 'ran' : 'planned',
            done: past,
            canMove: false,
            canComplete: false,
            recurring: true,
          }),
        );
      }
    }
    return out;
  }

  /** Veda's daily schedules for the viewer (their own Morning Edition, wrap-up, nightly prep). */
  private async vedaItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    if (!this.moduleRef) return [];
    const mod = await import('../assistant/assistant-brain.service.js');
    let brain: any;
    try {
      brain = this.moduleRef.get(mod.AssistantBrainService, { strict: false });
    } catch {
      return [];
    }
    const { rows } = (await brain.schedules(ctx.viewer, ctx.viewer.userId)) as {
      rows: Array<{ key: string; label: string; effective: boolean; nextRunAt?: string | null }>;
    };
    const out: CalendarItem[] = [];
    for (const row of rows) {
      if (!(VEDA_KEYS as readonly string[]).includes(row.key) || !row.effective || !row.nextRunAt) continue;
      const { hour, minute } = hourMinuteIn(new Date(row.nextRunAt), ctx.tz);
      for (const slot of dailyAtHour(hour, minute, from, to, ctx.tz)) {
        out.push(
          this.item(ctx, {
            key: `veda:${row.key}:${slot.day}`,
            id: row.key,
            type: 'veda',
            subtype: row.key,
            title: row.label || '',
            startAt: slot.at.toISOString(),
            owner: { kind: 'veda', id: null, name: 'Veda' },
            link: '/dashboard/agent',
            status: slot.at.getTime() < ctx.now.getTime() ? 'ran' : 'planned',
            done: slot.at.getTime() < ctx.now.getTime(),
            canMove: false,
            canComplete: false,
            recurring: true,
          }),
        );
      }
    }
    return out;
  }

  private async statusPostItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const rows = await this.db.db
      .select({
        id: whatsappStatusPosts.id,
        text: whatsappStatusPosts.text,
        scheduledAt: whatsappStatusPosts.scheduledAt,
        status: whatsappStatusPosts.status,
        createdBy: whatsappStatusPosts.createdBy,
        createdByEmployeeId: whatsappStatusPosts.createdByEmployeeId,
      })
      .from(whatsappStatusPosts)
      .where(
        and(
          eq(whatsappStatusPosts.organizationId, ctx.viewer.organizationId),
          ne(whatsappStatusPosts.status, 'cancelled'),
          gte(whatsappStatusPosts.scheduledAt, from),
          lte(whatsappStatusPosts.scheduledAt, to),
        ),
      )
      .limit(ROW_CAP);
    return this.creatorRows(ctx, rows, (r) => ({
      id: r.id,
      type: 'status_post',
      title: String(r.text || '').slice(0, 200),
      startAt: (r.scheduledAt as Date).toISOString(),
      link: '/dashboard/social',
      status: r.status,
      done: r.status === 'posted',
    }));
  }

  private async emailItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const rows = await this.db.db
      .select({
        id: emailCampaigns.id,
        name: emailCampaigns.name,
        subject: emailCampaigns.subject,
        scheduledAt: emailCampaigns.scheduledAt,
        status: emailCampaigns.status,
        createdBy: emailCampaigns.createdById,
        createdByEmployeeId: emailCampaigns.createdByEmployeeId,
      })
      .from(emailCampaigns)
      .where(
        and(
          eq(emailCampaigns.organizationId, ctx.viewer.organizationId),
          inArray(emailCampaigns.status, ['scheduled', 'sending', 'sent']),
          gte(emailCampaigns.scheduledAt, from),
          lte(emailCampaigns.scheduledAt, to),
        ),
      )
      .limit(ROW_CAP);
    return this.creatorRows(ctx, rows, (r) => ({
      id: r.id,
      type: 'email_campaign',
      title: r.name || '',
      detail: r.subject || null,
      startAt: (r.scheduledAt as Date).toISOString(),
      link: `/dashboard/email-marketing/campaigns/${r.id}`,
      status: r.status,
      done: r.status === 'sent',
    }));
  }

  private async socialItems(ctx: Ctx, from: Date, to: Date): Promise<CalendarItem[]> {
    const rows = await this.db.db
      .select({
        id: socialPosts.id,
        caption: socialPosts.caption,
        scheduledAt: socialPosts.scheduledAt,
        status: socialPosts.status,
        createdBy: socialPosts.createdBy,
      })
      .from(socialPosts)
      .where(
        and(
          eq(socialPosts.organizationId, ctx.viewer.organizationId),
          inArray(socialPosts.status, ['pending_approval', 'scheduled', 'publishing', 'published', 'partially_published']),
          gte(socialPosts.scheduledAt, from),
          lte(socialPosts.scheduledAt, to),
        ),
      )
      .limit(ROW_CAP);
    return this.creatorRows(ctx, rows.map((r: any) => ({ ...r, createdByEmployeeId: null })), (r) => ({
      id: r.id,
      type: 'social_post',
      title: String(r.caption || '').slice(0, 200),
      startAt: (r.scheduledAt as Date).toISOString(),
      link: '/dashboard/social',
      status: r.status,
      done: r.status === 'published' || r.status === 'partially_published',
    }));
  }

  private creatorRows(
    ctx: Ctx,
    rows: any[],
    map: (r: any) => Pick<CalendarItem, 'id' | 'type' | 'title' | 'startAt' | 'link' | 'status' | 'done'> & Partial<CalendarItem>,
  ): CalendarItem[] {
    const out: CalendarItem[] = [];
    for (const r of rows) {
      const owner = this.creatorOwner(ctx, r.createdBy ?? null, r.createdByEmployeeId ?? null);
      if (!owner) continue;
      out.push(this.item(ctx, { ...map(r), owner, canMove: false, canComplete: false }));
    }
    return out;
  }
}

/** `<type>:<id>[:<day>]` → type + id. */
export function parseKey(key: string): { type: CalendarItemType; id: string } {
  const [type, id] = String(key || '').split(':');
  if (!(CALENDAR_ITEM_TYPES as readonly string[]).includes(type) || !id) {
    throw new BadRequestException('Unknown calendar item');
  }
  return { type: type as CalendarItemType, id };
}
