import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { opsForms } from '../../core/database/schema/operations.js';
import {
  checklistTemplates,
  processSteps,
  processTemplates,
  workTeamRoles,
  workTeams,
  type TaskEngineSettings,
  type TeamHandles,
} from '../../core/database/schema/task_engine.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedDateKey,
  zonedKeyStart,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { isTaskManager } from './utils/access.util.js';
import { TeError, tr } from './i18n/translate.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';

const OPEN = ['todo', 'in_progress', 'blocked'] as const;
const DAY_MS = 86_400_000;
/** Kinds of work a team's people do (sales leads have their own pages). */
const WORK_TYPES = ['fms', 'checklist', 'delegation', 'help_slip'];

type Team = typeof workTeams.$inferSelect;

/**
 * Teams across Operations (docs/teams-page-plan.md): live numbers per team and
 * per person, the team's open work, its weekly on-time score, and what it looks
 * after — FMS steps (their people follow the team), checklists (doer = lead)
 * and forms.
 */
@Injectable()
export class TaskEngineTeamsService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
    private readonly notifier: TaskEngineNotifierService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** Every team with today's numbers, its people's numbers, and the people in no team. */
  async overview(orgId: string) {
    const teams = await this.teams(orgId);
    const members = await this.db
      .select({
        id: organizationMemberships.userId,
        role: organizationMemberships.role,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, orgId));
    const name = new Map(members.map((m) => [m.id, m.name ?? '']));
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(new Date(), timeZone);
    const startToday = zonedKeyStart(today, timeZone);
    const now = new Date();
    const people = [...new Set(teams.flatMap((t) => t.memberUserIds ?? []))];

    // Per person: open, late, done today, and done on time over 4 weeks.
    const per = new Map<
      string,
      {
        open: number;
        late: number;
        doneToday: number;
        done4w: number;
        onTime4w: number;
      }
    >();
    const get = (id: string) => {
      const v = per.get(id) ?? {
        open: 0,
        late: 0,
        doneToday: 0,
        done4w: 0,
        onTime4w: 0,
      };
      per.set(id, v);
      return v;
    };
    if (people.length) {
      const open = await this.db
        .select({
          who: tasks.assignedToId,
          n: sql<number>`count(*)::int`,
          late: sql<number>`count(*) filter (where ${tasks.dueAt} < now())::int`,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, orgId),
            inArray(tasks.assignedToId, people),
            inArray(tasks.status, [...OPEN]),
            inArray(tasks.taskType, WORK_TYPES),
            isNull(tasks.deletedAt),
          ),
        )
        .groupBy(tasks.assignedToId);
      for (const r of open)
        if (r.who) Object.assign(get(r.who), { open: r.n, late: r.late });
      const since = new Date(now.getTime() - 28 * DAY_MS);
      const done = await this.db
        .select({
          who: tasks.assignedToId,
          today: sql<number>`count(*) filter (where ${tasks.completedAt} >= ${startToday.toISOString()}::timestamptz)::int`,
          n: sql<number>`count(*)::int`,
          onTime: sql<number>`count(*) filter (where ${tasks.dueAt} is null or ${tasks.completedAt} <= ${tasks.dueAt})::int`,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, orgId),
            inArray(tasks.assignedToId, people),
            eq(tasks.status, 'done'),
            inArray(tasks.taskType, WORK_TYPES),
            isNull(tasks.deletedAt),
            gte(tasks.completedAt, since),
          ),
        )
        .groupBy(tasks.assignedToId);
      for (const r of done)
        if (r.who)
          Object.assign(get(r.who), {
            doneToday: r.today,
            done4w: r.n,
            onTime4w: r.onTime,
          });
    }
    const settings = await this.settingsService.get(orgId);
    const away = (id: string) =>
      settings.leaves.find(
        (l) => l.userId === id && l.from <= today && today <= l.to,
      );
    const handled = await this.handledNames(teams);

    const out = teams.map((t) => {
      const ids = t.memberUserIds ?? [];
      const sum = ids.reduce(
        (a, id) => {
          const v = per.get(id);
          if (v) {
            a.open += v.open;
            a.late += v.late;
            a.doneToday += v.doneToday;
            a.done4w += v.done4w;
            a.onTime4w += v.onTime4w;
          }
          return a;
        },
        { open: 0, late: 0, doneToday: 0, done4w: 0, onTime4w: 0 },
      );
      return {
        id: t.id,
        name: t.name,
        color: t.color,
        note: t.note,
        shift: t.shift,
        dailyCapacity: t.dailyCapacity,
        leadUserId: t.leadUserId,
        leadName: t.leadUserId ? (name.get(t.leadUserId) ?? null) : null,
        handles: t.handles ?? { stepIds: [], checklistIds: [], formIds: [] },
        handled: handled.get(t.id) ?? { steps: [], checklists: [], forms: [] },
        open: sum.open,
        late: sum.late,
        doneToday: sum.doneToday,
        onTimePct: sum.done4w
          ? Math.round((sum.onTime4w / sum.done4w) * 100)
          : null,
        members: ids.map((id) => {
          const v = per.get(id);
          const leave = away(id);
          return {
            id,
            role: t.memberRoles?.[id] ?? 'worker',
            name: name.get(id) ?? '',
            open: v?.open ?? 0,
            late: v?.late ?? 0,
            doneToday: v?.doneToday ?? 0,
            onLeave: !!leave,
            backupName: leave?.backupUserId
              ? (name.get(leave.backupUserId) ?? null)
              : null,
          };
        }),
      };
    });
    const inTeam = new Set(people);
    return {
      roles: await this.roles(orgId),
      summary: {
        teams: out.length,
        open: out.reduce((n, t) => n + t.open, 0),
        late: out.reduce((n, t) => n + t.late, 0),
        noTeam: members.filter((m) => !inTeam.has(m.id)).length,
      },
      teams: out,
      noTeam: members
        .filter((m) => !inTeam.has(m.id))
        .map((m) => ({ id: m.id, name: m.name ?? '', role: m.role })),
    };
  }

  /** The team's open work (any kind), late first. */
  async work(orgId: string, teamId: string) {
    const team = await this.load(orgId, teamId);
    const ids = team.memberUserIds ?? [];
    if (!ids.length) return [];
    const rows = await this.db
      .select({
        id: tasks.id,
        title: tasks.title,
        taskType: tasks.taskType,
        status: tasks.status,
        dueAt: tasks.dueAt,
        assignedToId: tasks.assignedToId,
        priority: tasks.priority,
        plannedFor: tasks.plannedFor,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          or(
            inArray(tasks.assignedToId, ids),
            sql`${tasks.candidateUserIds} ?| array[${sql.join(
              ids.map((i) => sql`${i}`),
              sql`, `,
            )}]`,
          ),
          inArray(tasks.status, [...OPEN, 'on_hold']),
          inArray(tasks.taskType, WORK_TYPES),
          isNull(tasks.deletedAt),
        ),
      )
      .orderBy(sql`${tasks.dueAt} asc nulls last`)
      .limit(500);
    const names = await this.names(
      rows.map((r) => r.assignedToId).filter((x): x is string => !!x),
    );
    const now = Date.now();
    return rows
      .map((r) => ({
        taskId: r.id,
        title: r.title,
        kind: r.taskType,
        status: r.status,
        dueAt: r.dueAt,
        plannedFor: r.plannedFor,
        late: !!r.dueAt && r.dueAt.getTime() < now && r.status !== 'on_hold',
        urgent: r.priority === 'urgent',
        who: r.assignedToId ? (names.get(r.assignedToId) ?? null) : null,
      }))
      .sort((a, b) => Number(b.late) - Number(a.late));
  }

  /** Done-on-time % per week (last 8 weeks) and per person. */
  async score(orgId: string, teamId: string) {
    const team = await this.load(orgId, teamId);
    const ids = team.memberUserIds ?? [];
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(new Date(), timeZone);
    const since = zonedKeyStart(addDaysToKey(today, -56), timeZone);
    if (!ids.length) return { weeks: [], people: [] };
    const rows = await this.db
      .select({
        who: tasks.assignedToId,
        week: sql<string>`to_char(date_trunc('week', ${tasks.completedAt} at time zone ${timeZone}), 'YYYY-MM-DD')`,
        n: sql<number>`count(*)::int`,
        onTime: sql<number>`count(*) filter (where ${tasks.dueAt} is null or ${tasks.completedAt} <= ${tasks.dueAt})::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          inArray(tasks.assignedToId, ids),
          eq(tasks.status, 'done'),
          inArray(tasks.taskType, WORK_TYPES),
          isNull(tasks.deletedAt),
          gte(tasks.completedAt, since),
        ),
      )
      .groupBy(tasks.assignedToId, sql`2`);
    const weeks = new Map<string, { n: number; onTime: number }>();
    const people = new Map<string, { n: number; onTime: number }>();
    for (const r of rows) {
      const w = weeks.get(r.week) ?? { n: 0, onTime: 0 };
      w.n += r.n;
      w.onTime += r.onTime;
      weeks.set(r.week, w);
      if (r.who) {
        const p = people.get(r.who) ?? { n: 0, onTime: 0 };
        p.n += r.n;
        p.onTime += r.onTime;
        people.set(r.who, p);
      }
    }
    const names = await this.names(ids);
    const pct = (v: { n: number; onTime: number }) =>
      v.n ? Math.round((v.onTime / v.n) * 100) : null;
    return {
      weeks: [...weeks.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([week, v]) => ({ week, done: v.n, pct: pct(v) })),
      people: ids
        .map((id) => ({
          id,
          name: names.get(id) ?? '',
          done: people.get(id)?.n ?? 0,
          pct: people.get(id) ? pct(people.get(id)!) : null,
        }))
        .sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1)),
    };
  }

  /**
   * Team changed (people or what it handles): its steps' people become the
   * team's people, its checklists' doer becomes the lead (when there is one).
   */
  /**
   * Steps the team handles get its workers as people; anyone else already on a step
   * (not a member before this change) stays as an extra. `before` = members before
   * the change (default: now), so people removed from the team leave its steps.
   */
  async sync(orgId: string, role: string, teamId: string, before?: string[]) {
    if (!isTaskManager(role))
      throw new TeError('teams.notAllowed', {}, 'forbidden');
    const team = await this.load(orgId, teamId);
    const h: TeamHandles = team.handles ?? {
      stepIds: [],
      checklistIds: [],
      formIds: [],
    };
    const ids = this.workersOf(team, await this.roles(orgId));
    let steps = 0;
    let checklists = 0;
    if (h.stepIds.length && ids.length) {
      const was = new Set([...(before ?? []), ...(team.memberUserIds ?? [])]);
      const rows = await this.db
        .select({ id: processSteps.id, people: processSteps.assigneeUserIds })
        .from(processSteps)
        .where(
          and(
            eq(processSteps.organizationId, orgId),
            inArray(processSteps.id, h.stepIds),
          ),
        );
      for (const row of rows) {
        const extras = (row.people ?? []).filter((u: string) => !was.has(u));
        await this.db
          .update(processSteps)
          .set({ assigneeUserIds: [...new Set([...ids, ...extras])] })
          .where(eq(processSteps.id, row.id));
      }
      steps = rows.length;
    }
    if (h.checklistIds.length && team.leadUserId) {
      const r = await this.db
        .update(checklistTemplates)
        .set({ doerUserId: team.leadUserId, updatedAt: new Date() })
        .where(
          and(
            eq(checklistTemplates.organizationId, orgId),
            inArray(checklistTemplates.id, h.checklistIds),
          ),
        )
        .returning({ id: checklistTemplates.id });
      checklists = r.length;
    }
    return { steps, checklists };
  }

  /** Clean a handles list (only the org's own steps / checklists / forms). */
  async cleanHandles(orgId: string, raw: unknown): Promise<TeamHandles> {
    const r = (raw ?? {}) as Partial<Record<keyof TeamHandles, unknown>>;
    const list = (v: unknown) =>
      Array.isArray(v)
        ? [
            ...new Set(v.filter((x): x is string => typeof x === 'string')),
          ].slice(0, 200)
        : [];
    const [stepIds, checklistIds, formIds] = [
      list(r.stepIds),
      list(r.checklistIds),
      list(r.formIds),
    ];
    const keep = async (table: any, col: any, org: any, wanted: string[]) =>
      wanted.length
        ? (
            await this.db
              .select({ id: col })
              .from(table)
              .where(and(eq(org, orgId), inArray(col, wanted)))
          ).map((x: any) => x.id)
        : [];
    return {
      stepIds: await keep(
        processSteps,
        processSteps.id,
        processSteps.organizationId,
        stepIds,
      ),
      checklistIds: await keep(
        checklistTemplates,
        checklistTemplates.id,
        checklistTemplates.organizationId,
        checklistIds,
      ),
      formIds: await keep(
        opsForms,
        opsForms.id,
        opsForms.organizationId,
        formIds,
      ),
    };
  }

  // -------------------------------------------------------------------------
  // Roles inside teams
  // -------------------------------------------------------------------------

  /** The org's team roles; the four built-in ones are made the first time. */
  async roles(orgId: string) {
    let rows = await this.db
      .select()
      .from(workTeamRoles)
      .where(
        and(
          eq(workTeamRoles.organizationId, orgId),
          isNull(workTeamRoles.deletedAt),
        ),
      )
      .orderBy(workTeamRoles.sortOrder, workTeamRoles.name);
    if (!rows.length) {
      await this.db
        .insert(workTeamRoles)
        .values(
          DEFAULT_ROLES.map((r, i) => ({
            organizationId: orgId,
            ...r,
            sortOrder: i,
          })),
        );
      rows = await this.db
        .select()
        .from(workTeamRoles)
        .where(
          and(
            eq(workTeamRoles.organizationId, orgId),
            isNull(workTeamRoles.deletedAt),
          ),
        )
        .orderBy(workTeamRoles.sortOrder);
    }
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      getsWork: r.getsWork,
      toldWhenLate: r.toldWhenLate,
      canEditTeam: r.canEditTeam,
      seesTeamWork: r.seesTeamWork,
      canReassign: r.canReassign,
      canDecide: r.canDecide,
      canFillForTeam: r.canFillForTeam,
      builtIn: DEFAULT_ROLES.some((d) => d.key === r.key),
    }));
  }

  /** Add or change a role (owner / admin / manager). Key is made from the name. */
  async saveRole(
    orgId: string,
    role: string,
    id: string | null,
    input: {
      name?: string;
      getsWork?: boolean;
      toldWhenLate?: boolean;
      canEditTeam?: boolean;
      seesTeamWork?: boolean;
      canReassign?: boolean;
      canDecide?: boolean;
      canFillForTeam?: boolean;
    },
  ) {
    if (!isTaskManager(role))
      throw new TeError('teams.notAllowed', {}, 'forbidden');
    const all = await this.roles(orgId);
    const name =
      input.name !== undefined
        ? String(input.name).trim().slice(0, 60)
        : undefined;
    if (!id && !name) throw new TeError('teams.nameRequired');
    const flags = {
      ...(input.getsWork !== undefined ? { getsWork: !!input.getsWork } : {}),
      ...(input.toldWhenLate !== undefined
        ? { toldWhenLate: !!input.toldWhenLate }
        : {}),
      ...(input.canEditTeam !== undefined
        ? { canEditTeam: !!input.canEditTeam }
        : {}),
      ...(input.seesTeamWork !== undefined ? { seesTeamWork: !!input.seesTeamWork } : {}),
      ...(input.canReassign !== undefined ? { canReassign: !!input.canReassign } : {}),
      ...(input.canDecide !== undefined ? { canDecide: !!input.canDecide } : {}),
      ...(input.canFillForTeam !== undefined ? { canFillForTeam: !!input.canFillForTeam } : {}),
    };
    if (id) {
      await this.db
        .update(workTeamRoles)
        .set({ ...(name ? { name } : {}), ...flags })
        .where(
          and(
            eq(workTeamRoles.id, id),
            eq(workTeamRoles.organizationId, orgId),
          ),
        );
    } else {
      let key =
        name!
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 30) || 'role';
      while (all.some((r) => r.key === key))
        key = `${key}_${Math.floor(Math.random() * 90 + 10)}`;
      await this.db.insert(workTeamRoles).values({
        organizationId: orgId,
        key,
        name: name!,
        ...flags,
        sortOrder: all.length,
      });
    }
    return this.roles(orgId);
  }

  /** Remove an owner-made role; its people become workers. Built-in ones stay. */
  async deleteRole(orgId: string, role: string, id: string) {
    if (!isTaskManager(role))
      throw new TeError('teams.notAllowed', {}, 'forbidden');
    const r = (await this.roles(orgId)).find((x) => x.id === id);
    if (!r) throw new TeError('teams.notFound', {}, 'notFound');
    if (r.builtIn) throw new TeError('teams.roleBuiltIn');
    await this.db
      .update(workTeamRoles)
      .set({ deletedAt: new Date() })
      .where(eq(workTeamRoles.id, id));
    const teams = await this.teams(orgId);
    for (const t of teams) {
      const mr = { ...(t.memberRoles ?? {}) };
      let changed = false;
      for (const [u, k] of Object.entries(mr))
        if (k === r.key) {
          delete mr[u];
          changed = true;
        }
      if (changed)
        await this.db
          .update(workTeams)
          .set({ memberRoles: mr })
          .where(eq(workTeams.id, t.id));
    }
    return this.roles(orgId);
  }

  /** Members whose role gets work (no role = worker). Empty → every member. */
  workersOf(team: Team, roles: { key: string; getsWork: boolean }[]) {
    const ids = team.memberUserIds ?? [];
    const gets = new Set(roles.filter((r) => r.getsWork).map((r) => r.key));
    const out = ids.filter((id) =>
      gets.has(team.memberRoles?.[id] ?? 'worker'),
    );
    return out.length ? out : ids;
  }

  /** The team's workers, by team id (plan cards, forms). */
  async workerIds(orgId: string, teamId: string) {
    const team = await this.load(orgId, teamId);
    return this.workersOf(team, await this.roles(orgId));
  }

  /** Owner / admin / manager, or a member whose role in this team may change it. */
  async canEdit(
    orgId: string,
    userId: string,
    role: string,
    teamId: string | null,
  ) {
    if (isTaskManager(role)) return true;
    if (!teamId) return false;
    const team = await this.load(orgId, teamId);
    if (!(team.memberUserIds ?? []).includes(userId)) return false;
    const key = team.memberRoles?.[userId] ?? 'worker';
    return (await this.roles(orgId)).some(
      (r) => r.key === key && r.canEditTeam,
    );
  }

  /** Clean member roles: only members, only known role keys. */
  async cleanMemberRoles(
    orgId: string,
    members: string[],
    raw: unknown,
  ): Promise<Record<string, string>> {
    const keys = new Set((await this.roles(orgId)).map((r) => r.key));
    const out: Record<string, string> = {};
    for (const [u, k] of Object.entries((raw ?? {}) as Record<string, unknown>))
      if (
        members.includes(u) &&
        typeof k === 'string' &&
        keys.has(k) &&
        k !== 'worker'
      )
        out[u] = k;
    return out;
  }

  /**
   * Once a day after the morning list: people whose role hears about late work
   * get one message per team with how many of the team's jobs are late.
   */
  async lateDigest(orgId: string, settings: TaskEngineSettings, now: Date) {
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const today = zonedDateKey(now, timeZone);
    const [hh, mm] = settings.alerts.morningDigestAt.split(':').map(Number);
    const local = new Date(now.toLocaleString('en-US', { timeZone }));
    if (local.getHours() * 60 + local.getMinutes() < hh * 60 + mm) return 0;
    const teams = (await this.teams(orgId)).filter(
      (t) => t.lateToldOn !== today,
    );
    if (!teams.length) return 0;
    const roles = await this.roles(orgId);
    const told = new Set(roles.filter((r) => r.toldWhenLate).map((r) => r.key));
    let sent = 0;
    for (const t of teams) {
      await this.db
        .update(workTeams)
        .set({ lateToldOn: today })
        .where(eq(workTeams.id, t.id));
      const listeners = (t.memberUserIds ?? []).filter((u) =>
        told.has(t.memberRoles?.[u] ?? 'worker'),
      );
      const workers = this.workersOf(t, roles).filter(
        (u) => !listeners.includes(u),
      );
      if (!listeners.length || !workers.length) continue;
      const late = await this.db
        .select({ title: tasks.title })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, orgId),
            inArray(tasks.assignedToId, workers),
            inArray(tasks.status, [...OPEN]),
            inArray(tasks.taskType, WORK_TYPES),
            isNull(tasks.deletedAt),
            sql`${tasks.dueAt} < ${now.toISOString()}::timestamptz`,
          ),
        )
        .limit(200);
      if (!late.length) continue;
      await this.notifier.notify(
        { orgId, settings, timeZone, now },
        listeners,
        {
          title: (lang) => tr(lang, 'teams.lateTitle', { team: t.name }),
          text: (lang) =>
            tr(lang, 'teams.lateText', {
              n: late.length,
              team: t.name,
              list: late
                .slice(0, 8)
                .map((x) => x.title)
                .join(', '),
            }),
          channels: settings.alerts.late ? ['inapp', 'whatsapp'] : ['inapp'],
          kind: 'late',
        },
      );
      sent++;
    }
    return sent;
  }

  // -------------------------------------------------------------------------

  private async handledNames(teams: Team[]) {
    const all = (k: keyof TeamHandles) => [
      ...new Set(teams.flatMap((t) => t.handles?.[k] ?? [])),
    ];
    const stepIds = all('stepIds');
    const clIds = all('checklistIds');
    const formIds = all('formIds');
    const steps = stepIds.length
      ? await this.db
          .select({
            id: processSteps.id,
            name: processSteps.name,
            chain: processTemplates.name,
          })
          .from(processSteps)
          .innerJoin(
            processTemplates,
            eq(processTemplates.id, processSteps.templateId),
          )
          .where(inArray(processSteps.id, stepIds))
      : [];
    const cls = clIds.length
      ? await this.db
          .select({ id: checklistTemplates.id, name: checklistTemplates.title })
          .from(checklistTemplates)
          .where(
            and(
              inArray(checklistTemplates.id, clIds),
              isNull(checklistTemplates.deletedAt),
            ),
          )
      : [];
    const forms = formIds.length
      ? await this.db
          .select({ id: opsForms.id, name: opsForms.name })
          .from(opsForms)
          .where(inArray(opsForms.id, formIds))
      : [];
    const out = new Map<
      string,
      {
        steps: { id: string; name: string }[];
        checklists: { id: string; name: string }[];
        forms: { id: string; name: string }[];
      }
    >();
    for (const t of teams) {
      const h = t.handles ?? { stepIds: [], checklistIds: [], formIds: [] };
      out.set(t.id, {
        steps: steps
          .filter((s) => h.stepIds.includes(s.id))
          .map((s) => ({ id: s.id, name: `${s.chain} · ${s.name}` })),
        checklists: cls.filter((c) => h.checklistIds.includes(c.id)),
        forms: forms.filter((f) => h.formIds.includes(f.id)),
      });
    }
    return out;
  }

  private async teams(orgId: string) {
    return this.db
      .select()
      .from(workTeams)
      .where(
        and(eq(workTeams.organizationId, orgId), isNull(workTeams.deletedAt)),
      )
      .orderBy(workTeams.name);
  }

  private async load(orgId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(workTeams)
      .where(
        and(
          eq(workTeams.id, id),
          eq(workTeams.organizationId, orgId),
          isNull(workTeams.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new TeError('teams.notFound', {}, 'notFound');
    return row;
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

/** Made for every org the first time teams are opened; the owner may rename or change them. */
const DEFAULT_ROLES = [
  {
    key: 'worker',
    name: 'Worker',
    getsWork: true,
    toldWhenLate: false,
    canEditTeam: false,
    seesTeamWork: false,
    canReassign: false,
    canDecide: false,
    canFillForTeam: false,
  },
  {
    key: 'supervisor',
    name: 'Supervisor',
    getsWork: false,
    toldWhenLate: true,
    canEditTeam: true,
    seesTeamWork: true,
    canReassign: true,
    canDecide: true,
    canFillForTeam: true,
  },
  {
    key: 'pc',
    name: 'PC',
    getsWork: false,
    toldWhenLate: true,
    canEditTeam: false,
    seesTeamWork: true,
    canReassign: false,
    canDecide: true,
    canFillForTeam: false,
  },
  {
    key: 'manager',
    name: 'Manager',
    getsWork: false,
    toldWhenLate: true,
    canEditTeam: true,
    seesTeamWork: true,
    canReassign: true,
    canDecide: true,
    canFillForTeam: true,
  },
];
