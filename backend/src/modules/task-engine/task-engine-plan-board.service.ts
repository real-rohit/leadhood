import { Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { opsForms } from '../../core/database/schema/operations.js';
import {
  checklistTemplates,
  planEntries,
  workTeams,
  type PlanEntryKind,
  type PlanEntryPayload,
  type PlanEntryRepeat,
} from '../../core/database/schema/task_engine.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedDateKey,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineDelegationService } from './task-engine-delegation.service.js';
import { TaskEngineChecklistService } from './task-engine-checklist.service.js';
import { TaskEngineService } from './task-engine.service.js';
import { TaskEngineTeamsService } from './task-engine-teams.service.js';
import { isTaskManager } from './utils/access.util.js';
import { TeError } from './i18n/translate.js';

const KINDS: PlanEntryKind[] = ['form', 'task', 'checklist', 'route'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Delegation sends at most this many at once. */
const CHUNK = 20;

export interface TeamInput {
  name?: string;
  color?: string | null;
  leadUserId?: string | null;
  memberUserIds?: string[];
  note?: string | null;
  handles?: { stepIds?: string[]; checklistIds?: string[]; formIds?: string[] };
  dailyCapacity?: number | null;
  shift?: string | null;
  /** userId → role key (worker when left out). */
  memberRoles?: Record<string, string>;
}

export interface PlanEntryInput {
  kind?: PlanEntryKind;
  title?: string;
  note?: string | null;
  date?: string;
  endDate?: string | null;
  teamId?: string | null;
  userIds?: string[];
  payload?: PlanEntryPayload;
  repeat?: PlanEntryRepeat | null;
}

type Entry = typeof planEntries.$inferSelect;

/**
 * Plan playground (docs/plan-playground.md): teams (named sets of people) and
 * plan cards — a form to fill, a one-off job, a checklist to start / pause /
 * stop, or a route for chain items — put on a day. On its day the scheduler
 * makes the work (tasks for the people) or applies the checklist change;
 * routes apply at once (each stage plans itself when the item gets there).
 */
@Injectable()
export class TaskEnginePlanBoardService {
  private readonly logger = new Logger(TaskEnginePlanBoardService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly delegation: TaskEngineDelegationService,
    private readonly checklists: TaskEngineChecklistService,
    private readonly engine: TaskEngineService,
    private readonly teamsSvc: TaskEngineTeamsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Teams
  // -------------------------------------------------------------------------

  async listTeams(orgId: string) {
    const rows = await this.db
      .select()
      .from(workTeams)
      .where(
        and(eq(workTeams.organizationId, orgId), isNull(workTeams.deletedAt)),
      )
      .orderBy(asc(workTeams.name));
    const names = await this.names(
      rows.flatMap((r) => [
        ...(r.memberUserIds ?? []),
        ...(r.leadUserId ? [r.leadUserId] : []),
      ]),
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      note: r.note,
      leadUserId: r.leadUserId,
      leadName: r.leadUserId ? (names.get(r.leadUserId) ?? null) : null,
      members: (r.memberUserIds ?? []).map((id) => ({
        id,
        name: names.get(id) ?? '',
      })),
    }));
  }

  async saveTeam(
    orgId: string,
    role: string,
    id: string | null,
    input: TeamInput,
    userId = '',
  ) {
    if (!(await this.teamsSvc.canEdit(orgId, userId, role, id)))
      throw new TeError('teams.notAllowed', {}, 'forbidden');
    const name = input.name !== undefined ? String(input.name).trim() : null;
    if (!id && !name) throw new TeError('teams.nameRequired');
    const members =
      input.memberUserIds !== undefined
        ? await this.memberIds(orgId, input.memberUserIds)
        : undefined;
    const lead =
      input.leadUserId !== undefined
        ? input.leadUserId
          ? (await this.memberIds(orgId, [input.leadUserId]))[0]
          : null
        : undefined;
    const values = {
      ...(name ? { name: name.slice(0, 80) } : {}),
      ...(input.color !== undefined
        ? { color: input.color ? String(input.color).slice(0, 16) : null }
        : {}),
      ...(input.note !== undefined
        ? { note: input.note ? String(input.note).slice(0, 300) : null }
        : {}),
      ...(members !== undefined ? { memberUserIds: members } : {}),
      ...(lead !== undefined ? { leadUserId: lead } : {}),
      ...(input.handles !== undefined
        ? { handles: await this.teamsSvc.cleanHandles(orgId, input.handles) }
        : {}),
      ...(input.dailyCapacity !== undefined
        ? {
            dailyCapacity:
              input.dailyCapacity == null ||
              !Number.isFinite(Number(input.dailyCapacity))
                ? null
                : Math.max(
                    1,
                    Math.min(10000, Math.round(Number(input.dailyCapacity))),
                  ),
          }
        : {}),
      ...(input.shift !== undefined
        ? { shift: input.shift ? String(input.shift).slice(0, 40) : null }
        : {}),
    };
    if (input.memberRoles !== undefined || members !== undefined) {
      const [cur] = id
        ? await this.db
            .select({ m: workTeams.memberUserIds, r: workTeams.memberRoles })
            .from(workTeams)
            .where(eq(workTeams.id, id))
            .limit(1)
        : [];
      (values as Record<string, unknown>).memberRoles =
        await this.teamsSvc.cleanMemberRoles(
          orgId,
          members ?? cur?.m ?? [],
          input.memberRoles ?? cur?.r ?? {},
        );
    }
    if (id) {
      const [old] = await this.db
        .select({ m: workTeams.memberUserIds })
        .from(workTeams)
        .where(and(eq(workTeams.id, id), eq(workTeams.organizationId, orgId)))
        .limit(1);
      const [row] = await this.db
        .update(workTeams)
        .set({ ...values, updatedAt: new Date() })
        .where(
          and(
            eq(workTeams.id, id),
            eq(workTeams.organizationId, orgId),
            isNull(workTeams.deletedAt),
          ),
        )
        .returning({ id: workTeams.id });
      if (!row) throw new TeError('teams.notFound', {}, 'notFound');
      // People or what it handles changed: its steps and checklists follow.
      if (
        members !== undefined ||
        lead !== undefined ||
        input.handles !== undefined ||
        input.memberRoles !== undefined
      )
        await this.teamsSvc.sync(orgId, 'owner', id, old?.m ?? []);
    } else {
      const [row] = await this.db
        .insert(workTeams)
        .values({
          organizationId: orgId,
          name: name!.slice(0, 80),
          ...values,
        })
        .returning({ id: workTeams.id });
      await this.teamsSvc.sync(orgId, 'owner', row.id);
    }
    return this.listTeams(orgId);
  }

  async deleteTeam(orgId: string, role: string, id: string) {
    if (!isTaskManager(role))
      throw new TeError('teams.notAllowed', {}, 'forbidden');
    await this.db
      .update(workTeams)
      .set({ deletedAt: new Date() })
      .where(and(eq(workTeams.id, id), eq(workTeams.organizationId, orgId)));
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Plan cards
  // -------------------------------------------------------------------------

  /** Cards on days from..to (repeats expanded onto each day they fall on). */
  async listEntries(orgId: string, from: string, to: string) {
    const rows = await this.db
      .select()
      .from(planEntries)
      .where(
        and(
          eq(planEntries.organizationId, orgId),
          isNull(planEntries.deletedAt),
          sql`${planEntries.status} <> 'cancelled'`,
          lte(planEntries.date, to),
          or(
            gte(planEntries.date, from),
            sql`${planEntries.repeat} IS NOT NULL`,
            gte(planEntries.endDate, from),
          ),
        ),
      )
      .orderBy(asc(planEntries.date))
      .limit(2000);
    const teams = await this.listTeams(orgId);
    const names = await this.names(rows.flatMap((r) => r.userIds ?? []));
    const out: ReturnType<typeof this.view>[] = [];
    for (const r of rows) {
      for (const day of this.daysOf(r, from, to))
        out.push(this.view(r, day, teams, names));
    }
    return out;
  }

  async createEntry(
    orgId: string,
    userId: string,
    role: string,
    input: PlanEntryInput,
  ) {
    if (!isTaskManager(role))
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    const v = await this.clean(orgId, input, true);
    if (v.kind === 'route') {
      const res = await this.engine.setRoute(orgId, userId, role, {
        taskIds: v.payload?.taskIds,
        stages: v.payload?.stages,
      });
      const [row] = await this.db
        .insert(planEntries)
        .values({
          ...(v as typeof planEntries.$inferInsert),
          organizationId: orgId,
          status: 'done',
          createdBy: userId,
        })
        .returning();
      return { entry: row, ...res };
    }
    const [row] = await this.db
      .insert(planEntries)
      .values({
        ...(v as typeof planEntries.$inferInsert),
        organizationId: orgId,
        createdBy: userId,
      })
      .returning();
    // Today's card: make it now, not at the next tick.
    await this.makeDue(orgId, new Date(), row.id);
    return { entry: row };
  }

  /** Change a card that has not happened yet (a repeat changes from now on). */
  async updateEntry(
    orgId: string,
    role: string,
    id: string,
    input: PlanEntryInput,
  ) {
    if (!isTaskManager(role))
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    const existing = await this.load(orgId, id);
    if (existing.status !== 'planned' && !existing.repeat)
      throw new TeError('plan.entryDone');
    const v = await this.clean(orgId, { ...input, kind: existing.kind }, false);
    await this.db
      .update(planEntries)
      .set({ ...v, updatedAt: new Date() })
      .where(eq(planEntries.id, id));
    await this.makeDue(orgId, new Date(), id);
    return this.load(orgId, id);
  }

  async deleteEntry(orgId: string, role: string, id: string) {
    if (!isTaskManager(role))
      throw new TeError('planning.notPlanner', {}, 'forbidden');
    await this.load(orgId, id);
    await this.db
      .update(planEntries)
      .set({ status: 'cancelled', deletedAt: new Date() })
      .where(eq(planEntries.id, id));
    return { ok: true };
  }

  /** Scheduler: make every card whose day has come (repeats: today's once). */
  async makeDue(orgId: string, now: Date, onlyId?: string) {
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(now, timeZone);
    const rows = await this.db
      .select()
      .from(planEntries)
      .where(
        and(
          eq(planEntries.organizationId, orgId),
          eq(planEntries.status, 'planned'),
          isNull(planEntries.deletedAt),
          lte(planEntries.date, today),
          onlyId ? eq(planEntries.id, onlyId) : undefined,
        ),
      )
      .limit(500);
    let made = 0;
    for (const r of rows) {
      const day = r.repeat
        ? this.daysOf(r, today, today)[0]
        : r.date <= today
          ? today
          : null;
      if (!day || (r.madeOn ?? []).includes(day)) {
        // A repeat past its end is finished.
        if (r.repeat?.until && r.repeat.until < today)
          await this.db
            .update(planEntries)
            .set({ status: 'done' })
            .where(eq(planEntries.id, r.id));
        continue;
      }
      try {
        await this.make(orgId, r, day, timeZone);
        made++;
        await this.db
          .update(planEntries)
          .set({
            madeOn: [...(r.madeOn ?? []), day].slice(-60),
            status: r.repeat ? 'planned' : 'done',
            updatedAt: new Date(),
          })
          .where(eq(planEntries.id, r.id));
      } catch (err: any) {
        this.logger.warn(`Plan card ${r.id} not made: ${err?.message || err}`);
      }
    }
    return made;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async make(orgId: string, r: Entry, day: string, timeZone: string) {
    const owner = r.createdBy ?? '';
    if (r.kind === 'form' || r.kind === 'task') {
      const people = await this.peopleOf(orgId, r);
      const [hh, mm] = (r.payload?.time ?? '18:00').split(':').map(Number);
      const [y, m, d] = day.split('-').map(Number);
      const dueAt = zonedWallToUtc(y, m, d, hh, mm, timeZone).toISOString();
      const form = r.payload?.formId
        ? (
            await this.db
              .select({ name: opsForms.name })
              .from(opsForms)
              .where(eq(opsForms.id, r.payload.formId))
              .limit(1)
          )[0]
        : null;
      const drafts = people.map((assigneeUserId) => ({
        title: r.title,
        description: r.note ?? null,
        assigneeUserId,
        dueAt,
        proofType: r.payload?.proofType ?? 'none',
        // Done = fill that form (the worker gets the form screen).
        formId: form ? r.payload!.formId! : null,
      }));
      for (let i = 0; i < drafts.length; i += CHUNK)
        await this.delegation.createFromPlan(
          orgId,
          owner,
          drafts.slice(i, i + CHUNK),
        );
      return;
    }
    if (r.kind === 'checklist' && r.payload?.checklistId) {
      const id = r.payload.checklistId;
      switch (r.payload.checklistAction) {
        case 'pause':
          await this.checklists.pause(orgId, owner, 'owner', id, r.endDate);
          return;
        case 'stop':
          await this.checklists.stop(orgId, owner, 'owner', id, day);
          return;
        case 'handover': {
          const to = (await this.peopleOf(orgId, r))[0];
          if (to)
            await this.checklists.handover(orgId, owner, 'owner', id, to, day);
          return;
        }
        default:
          await this.checklists.resume(orgId, owner, 'owner', id);
      }
    }
  }

  /** The days a card shows on within from..to. */
  private daysOf(r: Entry, from: string, to: string): string[] {
    if (!r.repeat) {
      if (r.kind === 'checklist' && r.endDate)
        return r.date <= to && r.endDate >= from ? [r.date] : [];
      return r.date >= from && r.date <= to ? [r.date] : [];
    }
    const out: string[] = [];
    const start = r.date > from ? r.date : from;
    const end = r.repeat.until && r.repeat.until < to ? r.repeat.until : to;
    for (let d = start; d <= end && out.length < 62; d = addDaysToKey(d, 1)) {
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
      if (r.repeat.every === 'daily' || (r.repeat.weekdays ?? []).includes(wd))
        out.push(d);
    }
    return out;
  }

  private view(
    r: Entry,
    day: string,
    teams: Awaited<ReturnType<typeof this.listTeams>>,
    names: Map<string, string>,
  ) {
    const team = r.teamId ? teams.find((t) => t.id === r.teamId) : null;
    return {
      id: r.id,
      kind: r.kind,
      title: r.title,
      note: r.note,
      day,
      date: r.date,
      endDate: r.endDate,
      teamId: r.teamId,
      teamName: team?.name ?? null,
      userIds: r.userIds ?? [],
      people: (r.userIds ?? []).map((id) => ({
        id,
        name: names.get(id) ?? '',
      })),
      payload: r.payload ?? {},
      repeat: r.repeat,
      status: (r.madeOn ?? []).includes(day) ? 'done' : r.status,
    };
  }

  private async peopleOf(orgId: string, r: Entry): Promise<string[]> {
    const ids = new Set(r.userIds ?? []);
    // A team: its people whose role gets work (workers), not its supervisors.
    if (r.teamId)
      for (const id of await this.teamsSvc
        .workerIds(orgId, r.teamId)
        .catch(() => []))
        ids.add(id);
    return [...ids];
  }

  private async clean(orgId: string, input: PlanEntryInput, creating: boolean) {
    const out: Partial<typeof planEntries.$inferInsert> = {};
    if (creating) {
      if (!input.kind || !KINDS.includes(input.kind))
        throw new TeError('plan.entryKind');
      out.kind = input.kind;
    }
    if (creating || input.title !== undefined) {
      const title = String(input.title ?? '').trim();
      if (!title) throw new TeError('checklist.titleRequired');
      out.title = title.slice(0, 255);
    }
    if (input.note !== undefined)
      out.note = input.note ? String(input.note).slice(0, 2000) : null;
    if (creating || input.date !== undefined) {
      if (!DATE_RE.test(String(input.date ?? '')))
        throw new TeError('planning.pickDate');
      out.date = input.date!;
    }
    if (input.endDate !== undefined)
      out.endDate =
        input.endDate && DATE_RE.test(input.endDate) ? input.endDate : null;
    if (input.teamId !== undefined) {
      if (input.teamId) {
        const [t] = await this.db
          .select({ id: workTeams.id })
          .from(workTeams)
          .where(
            and(
              eq(workTeams.id, input.teamId),
              eq(workTeams.organizationId, orgId),
              isNull(workTeams.deletedAt),
            ),
          )
          .limit(1);
        if (!t) throw new TeError('teams.notFound', {}, 'notFound');
      }
      out.teamId = input.teamId || null;
    }
    if (input.userIds !== undefined)
      out.userIds = await this.memberIds(orgId, input.userIds);
    if (input.payload !== undefined) {
      const p = input.payload ?? {};
      if (p.time && !TIME_RE.test(p.time))
        throw new TeError('checklist.badTime');
      if (p.formId) {
        const [f] = await this.db
          .select({ id: opsForms.id })
          .from(opsForms)
          .where(
            and(eq(opsForms.id, p.formId), eq(opsForms.organizationId, orgId)),
          )
          .limit(1);
        if (!f) throw new TeError('plan.formMissing');
      }
      if (p.checklistId) {
        const [c] = await this.db
          .select({ id: checklistTemplates.id })
          .from(checklistTemplates)
          .where(
            and(
              eq(checklistTemplates.id, p.checklistId),
              eq(checklistTemplates.organizationId, orgId),
            ),
          )
          .limit(1);
        if (!c) throw new TeError('checklist.notFound', {}, 'notFound');
      }
      out.payload = p;
    }
    if (input.repeat !== undefined) {
      const r = input.repeat;
      out.repeat =
        r && (r.every === 'daily' || r.every === 'weekly')
          ? {
              every: r.every,
              weekdays: (r.weekdays ?? [])
                .map(Number)
                .filter((d) => d >= 0 && d <= 6),
              until: r.until && DATE_RE.test(r.until) ? r.until : null,
            }
          : null;
    }
    const kind = out.kind;
    if (creating && (kind === 'form' || kind === 'task')) {
      if (!(out.userIds?.length || out.teamId))
        throw new TeError('plan.pickPeople');
      if (kind === 'form' && !out.payload?.formId)
        throw new TeError('plan.formMissing');
    }
    if (creating && kind === 'checklist' && !out.payload?.checklistId)
      throw new TeError('checklist.notFound');
    return out;
  }

  private async load(orgId: string, id: string): Promise<Entry> {
    const [row] = await this.db
      .select()
      .from(planEntries)
      .where(
        and(
          eq(planEntries.id, id),
          eq(planEntries.organizationId, orgId),
          isNull(planEntries.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new TeError('plan.entryMissing', {}, 'notFound');
    return row;
  }

  private async memberIds(orgId: string, ids: unknown): Promise<string[]> {
    const list = Array.isArray(ids)
      ? [
          ...new Set(ids.filter((x): x is string => typeof x === 'string')),
        ].slice(0, 200)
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
    const ok = new Set(rows.map((r) => r.id));
    if (list.some((x) => !ok.has(x)))
      throw new TeError('template.peopleMissing', {
        list: list.filter((x) => !ok.has(x)).join(', '),
      });
    return list;
  }

  private async names(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((r) => [r.id, r.name ?? '']));
  }
}
