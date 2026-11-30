import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { loadOrgTimezone, zonedDateKey, zonedDayStart } from '../../shared/utils/org-timezone.util.js';
import { AssistantContextService, type AssistantMember } from './assistant-context.service.js';
import { canDirect } from './assistant-directives.service.js';
import { RunEngineService } from '../ai-employees/engine/run-engine.service.js';
import { AssistantEmployeesStore, type EmployeeMessageRow, type EmployeeRow, type EmployeeRunRow } from './assistant-employees.store.js';
import {
  DEFAULT_EMPLOYEE_DAILY_USD,
  EMPLOYEE_COLORS,
  EMPLOYEE_ICONS,
  EMPLOYEE_TEMPLATES,
  EMPLOYEE_TEMPLATE_KEYS,
  MAX_EMPLOYEES_PER_ORG,
  normalizeEmployeeInput,
  resolveWatched,
  type EmployeeSetup,
  type EmployeeTemplateKey,
} from './assistant-employees.util.js';
import type { AssistantBlock } from './assistant.types.js';
import { employeeCharacter } from '../agent-identity/employee-character.util.js';

export type EmployeeViewer = { organizationId: string; userId: string; role: string; permissions?: string[] };

export type EmployeeView = {
  id: string;
  name: string;
  title: string;
  avatar: { icon: string; color: string };
  /** Face + personality with role defaults (agent-identity/employee-character.util.ts). */
  character?: ReturnType<typeof employeeCharacter>;
  job: string;
  reportsTo: Array<{ userId: string; name: string }>;
  watches: { userIds: string[]; teamIds: string[]; aiBotChats: boolean };
  /** The members it looks after right now (listed members + team members, minus blocked). */
  watched: Array<{ userId: string; name: string }>;
  duties: EmployeeRow['duties'];
  /** Its v2 tool pack (null = by template); what it may do with it is its grants. */
  tools: { read: true; pack: string | null };
  customerContact: false;
  dailyBudgetUsd: number;
  status: 'active' | 'paused';
  template: string | null;
  createdAt: string;
  updatedAt: string;
  spendTodayUsd: number;
  spendWeekUsd: number;
  lastRunAt: string | null;
  lastReportAt: string | null;
  /** Only for the people it reports to. */
  lastReport: string | null;
};

/** One avatar on a person's AI team strip. */
export type EmployeeCard = {
  id: string;
  name: string;
  title: string;
  avatar: { icon: string; color: string };
  /** Face + personality with role defaults (agent-identity/employee-character.util.ts). */
  character?: ReturnType<typeof employeeCharacter>;
  status: 'active' | 'paused';
  /** boss = it reports to this person; member = it looks after this person. */
  relation: 'boss' | 'member';
  unread: number;
  lastText: string;
  lastAt: string | null;
  /** The member it acts for (v2 sponsor; v1: whoever hired it), for "AI Employee Riya (for Harshit)". */
  sponsorUserId: string | null;
  sponsorName: string | null;
};

export type EmployeeMessage = {
  id: string;
  role: 'user' | 'assistant';
  kind: string;
  text: string;
  blocks: AssistantBlock[];
  createdAt: string;
  day?: string;
  /** The engine run that wrote it (a duty, or the chat run that answers a message). */
  runId?: string;
};

export type EmployeeAccess = { boss: boolean; member: boolean; watchedIds: string[] };

export const employeeSpendKey = (orgId: string, employeeId: string, day: string) => `assistant:employee:spend:${orgId}:${employeeId}:${day}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toEmployeeMessage(row: EmployeeMessageRow, tz?: string): EmployeeMessage {
  return {
    id: row.id,
    role: row.role === 'user' ? 'user' : 'assistant',
    kind: row.kind,
    text: row.text,
    blocks: (row.blocks as AssistantBlock[]) || [],
    createdAt: row.createdAt.toISOString(),
    ...(tz ? { day: zonedDateKey(row.createdAt, tz) } : {}),
    ...(row.runId ? { runId: row.runId } : {}),
  };
}

/**
 * AI Employees: setup (owner / admin only), who may open which thread, and the thread reads.
 * Running duties and chat turns is AssistantEmployeeRunnerService.
 */
@Injectable()
export class AssistantEmployeesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly store: AssistantEmployeesStore,
    private readonly context: AssistantContextService,
    private readonly redis: RedisService,
    @Optional() private readonly engine?: RunEngineService,
  ) {}

  /* ---------- permissions ---------- */

  assertManager(viewer: EmployeeViewer): void {
    if (!canDirect(viewer.role)) throw new ForbiddenException('Only the owner or an admin can manage AI employees');
  }

  async mustGet(orgId: string, id: string): Promise<EmployeeRow> {
    const row = UUID.test(id || '') ? await this.store.get(orgId, id) : null;
    if (!row) throw new NotFoundException('AI employee not found');
    return row;
  }

  /** What this person is to the employee: someone it reports to, someone it looks after, or neither. */
  async accessOf(employee: EmployeeRow, userId: string): Promise<EmployeeAccess> {
    const watchedIds = await this.watchedIds(employee);
    return { boss: (employee.reportsTo ?? []).includes(userId), member: watchedIds.includes(userId), watchedIds };
  }

  async watchedIds(employee: EmployeeRow): Promise<string[]> {
    const [members, teams] = await Promise.all([this.context.members(employee.organizationId), this.context.teams(employee.organizationId)]);
    return resolveWatched(employee.watches, members, teams);
  }

  /* ---------- setup ---------- */

  templates() {
    return {
      templates: EMPLOYEE_TEMPLATE_KEYS.map((key) => ({ key, ...EMPLOYEE_TEMPLATES[key] })),
      icons: [...EMPLOYEE_ICONS],
      colors: [...EMPLOYEE_COLORS],
      defaultDailyBudgetUsd: DEFAULT_EMPLOYEE_DAILY_USD,
    };
  }

  async list(viewer: EmployeeViewer): Promise<{ employees: EmployeeView[] }> {
    this.assertManager(viewer);
    const rows = await this.store.list(viewer.organizationId);
    return { employees: await this.views(viewer, rows) };
  }

  async get(viewer: EmployeeViewer, id: string): Promise<EmployeeView> {
    this.assertManager(viewer);
    const row = await this.mustGet(viewer.organizationId, id);
    return (await this.views(viewer, [row]))[0];
  }

  async create(viewer: EmployeeViewer, raw: Record<string, unknown>): Promise<EmployeeView> {
    this.assertManager(viewer);
    const org = viewer.organizationId;
    const existing = await this.store.list(org);
    if (existing.length >= MAX_EMPLOYEES_PER_ORG) throw new BadRequestException(`At most ${MAX_EMPLOYEES_PER_ORG} AI employees per organization`);
    const key = (EMPLOYEE_TEMPLATE_KEYS as readonly string[]).includes(String(raw?.template)) ? (String(raw.template) as EmployeeTemplateKey) : 'blank';
    const tpl = EMPLOYEE_TEMPLATES[key];
    const input = normalizeEmployeeInput(raw);
    const setup: EmployeeSetup = {
      name: input.name ?? tpl.name,
      title: input.title ?? tpl.title,
      avatar: input.avatar ? { ...tpl.avatar, ...input.avatar } : tpl.avatar,
      job: input.job ?? tpl.job,
      reportsTo: input.reportsTo?.length ? input.reportsTo : await this.defaultBosses(viewer),
      watches: input.watches ?? { userIds: [], teamIds: [] },
      duties: input.duties ?? tpl.duties.map((d) => ({ ...d, days: [...d.days] })),
      dailyBudgetUsd: input.dailyBudgetUsd ?? DEFAULT_EMPLOYEE_DAILY_USD,
      status: input.status ?? 'active',
    };
    await this.assertPeople(org, setup);
    const { toolPack, ...values } = setup;
    const row = await this.store.insert({ organizationId: org, ...values, tools: { pack: input.toolPack ?? toolPack ?? null }, customerContact: false, template: key, createdBy: viewer.userId });
    return (await this.views(viewer, [row]))[0];
  }

  /** Only the fields given change (a partial update never wipes saved setup). */
  async update(viewer: EmployeeViewer, id: string, raw: Record<string, unknown>): Promise<EmployeeView> {
    this.assertManager(viewer);
    const org = viewer.organizationId;
    const current = await this.mustGet(org, id);
    const { toolPack, ...fields } = normalizeEmployeeInput(raw);
    const patch: Partial<EmployeeRow> = { ...fields };
    // Face / personality / icon edits merge into the stored avatar (one key at a time).
    if (fields.avatar) {
      const cur = (current.avatar ?? {}) as Record<string, unknown>;
      const next = fields.avatar as Record<string, unknown>;
      const merge = (k: string) => (next[k] ? { [k]: { ...((cur[k] as object) ?? {}), ...(next[k] as object) } } : {});
      patch.avatar = { ...cur, ...next, ...merge('face'), ...merge('personality') } as EmployeeRow['avatar'];
    }
    // tools.pack lives in the tools JSON (the old suggest / act keys there are kept as stored, never read).
    if (toolPack !== undefined) patch.tools = { ...(current.tools ?? {}), pack: toolPack };
    // A watches edit that does not mention aiBotChats keeps the saved switch.
    if (patch.watches && patch.watches.aiBotChats === undefined && current.watches?.aiBotChats)
      patch.watches = { ...patch.watches, aiBotChats: true };
    if (patch.reportsTo && !patch.reportsTo.length) throw new BadRequestException('An AI employee must report to at least one person');
    await this.assertPeople(org, { reportsTo: patch.reportsTo ?? current.reportsTo, watches: patch.watches ?? current.watches });
    const row = Object.keys(patch).length ? await this.store.update(org, id, patch) : current;
    if (!row) throw new NotFoundException('AI employee not found');
    return (await this.views(viewer, [row]))[0];
  }

  setStatus(viewer: EmployeeViewer, id: string, status: 'active' | 'paused'): Promise<EmployeeView> {
    return this.update(viewer, id, { status });
  }

  async remove(viewer: EmployeeViewer, id: string): Promise<{ ok: true }> {
    this.assertManager(viewer);
    await this.mustGet(viewer.organizationId, id);
    await this.store.softDelete(viewer.organizationId, id);
    // Its queued work, wake-ups and holds go with it (journal rows stay: no FKs).
    await this.engine?.stopAll(viewer.organizationId, { kind: 'human', userId: viewer.userId }, id).catch(() => undefined);
    return { ok: true };
  }

  /** Default boss: whoever hires it; a Super Admin viewing the tenant (not a member) → the owner. */
  private async defaultBosses(viewer: EmployeeViewer): Promise<string[]> {
    const members = await this.context.members(viewer.organizationId);
    if (members.some((m) => m.userId === viewer.userId && !m.blocked)) return [viewer.userId];
    return members.filter((m) => m.role === 'owner' && !m.blocked).map((m) => m.userId).slice(0, 1);
  }

  private async assertPeople(orgId: string, setup: Pick<EmployeeSetup, 'reportsTo' | 'watches'>): Promise<void> {
    const [members, teams] = await Promise.all([this.context.members(orgId), this.context.teams(orgId)]);
    const live = new Set(members.filter((m) => !m.blocked).map((m) => m.userId));
    for (const id of setup.reportsTo) if (!live.has(id)) throw new BadRequestException('"Reports to" must be active members of this organization');
    for (const id of setup.watches.userIds) if (!members.some((m) => m.userId === id)) throw new BadRequestException('"Looks after" has someone who is not a member of this organization');
    const teamIds = new Set(teams.map((t) => t.id));
    for (const id of setup.watches.teamIds) if (!teamIds.has(id)) throw new BadRequestException('"Looks after" has a team that does not exist');
  }

  private async views(viewer: EmployeeViewer, rows: EmployeeRow[]): Promise<EmployeeView[]> {
    if (!rows.length) return [];
    const org = viewer.organizationId;
    const [members, teams, tz] = await Promise.all([this.context.members(org), this.context.teams(org), loadOrgTimezone(this.database.db, org)]);
    const names = new Map(members.map((m) => [m.userId, m.name]));
    const now = new Date();
    const day = zonedDateKey(now, tz);
    const stats = await this.store.runStats(org, rows.map((r) => r.id), zonedDayStart(now, tz, -6));
    const today = await Promise.all(rows.map((r) => this.redis.get(employeeSpendKey(org, r.id, day)).catch(() => null)));
    return rows.map((r, i) => {
      const s = stats.get(r.id);
      const boss = (r.reportsTo ?? []).includes(viewer.userId);
      return {
        id: r.id,
        name: r.name,
        title: r.title,
        avatar: r.avatar,
        character: employeeCharacter(r),
        job: r.job,
        reportsTo: (r.reportsTo ?? []).map((userId) => ({ userId, name: names.get(userId) || '' })),
        watches: { userIds: r.watches?.userIds ?? [], teamIds: r.watches?.teamIds ?? [], aiBotChats: r.watches?.aiBotChats === true },
        watched: resolveWatched(r.watches, members, teams).map((userId) => ({ userId, name: names.get(userId) || '' })),
        duties: r.duties ?? [],
        tools: { read: true, pack: r.tools?.pack ?? null },
        customerContact: false,
        dailyBudgetUsd: Number(r.dailyBudgetUsd ?? DEFAULT_EMPLOYEE_DAILY_USD),
        status: r.status === 'paused' ? 'paused' : 'active',
        template: r.template ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        spendTodayUsd: round4(Number(today[i]) || 0),
        spendWeekUsd: round4(s?.spendUsd ?? 0),
        lastRunAt: s?.lastRunAt ?? null,
        lastReportAt: s?.lastReportAt ?? null,
        // Reports go only to the people it reports to.
        lastReport: boss ? (s?.lastReport ?? null) : null,
      };
    });
  }

  /* ---------- a person's AI team + threads ---------- */

  /** The employees that talk to this person (it reports to them, or it looks after them). */
  async team(viewer: EmployeeViewer): Promise<{ employees: EmployeeCard[] }> {
    const org = viewer.organizationId;
    const rows = await this.store.list(org);
    if (!rows.length) return { employees: [] };
    const [members, teams, heads] = await Promise.all([this.context.members(org), this.context.teams(org), this.store.threadHeads(org, viewer.userId)]);
    const cards: EmployeeCard[] = [];
    for (const r of rows) {
      const boss = (r.reportsTo ?? []).includes(viewer.userId);
      const member = resolveWatched(r.watches, members, teams).includes(viewer.userId);
      if (!boss && !member) continue;
      const head = heads.get(r.id);
      cards.push({
        id: r.id,
        name: r.name,
        title: r.title,
        avatar: r.avatar,
        character: employeeCharacter(r),
        status: r.status === 'paused' ? 'paused' : 'active',
        relation: boss ? 'boss' : 'member',
        unread: head?.unread ?? 0,
        lastText: head?.lastText ?? '',
        lastAt: head?.lastAt ?? null,
        sponsorUserId: r.sponsorUserId ?? r.createdBy ?? null,
        sponsorName: members.find((m) => m.userId === (r.sponsorUserId ?? r.createdBy))?.name ?? null,
      });
    }
    return { employees: cards };
  }

  /**
   * One thread, oldest first. Default = the viewer's own thread with the employee (marks it read).
   * `withUserId`: a person it reports to may read its thread with a member it looks after (read-only).
   */
  async thread(
    viewer: EmployeeViewer,
    id: string,
    opts: { before?: string | null; limit?: number; withUserId?: string | null } = {},
  ): Promise<{ employee: EmployeeCard; messages: EmployeeMessage[]; readOnly: boolean; canApprove: boolean }> {
    const org = viewer.organizationId;
    const row = await this.mustGet(org, id);
    const access = await this.accessOf(row, viewer.userId);
    if (!access.boss && !access.member) throw new ForbiddenException('This AI employee does not work with you');
    let threadUser = viewer.userId;
    if (opts.withUserId && opts.withUserId !== viewer.userId) {
      if (!access.boss || !access.watchedIds.includes(opts.withUserId)) throw new ForbiddenException('You can only read the threads of members this AI employee looks after for you');
      threadUser = opts.withUserId;
    }
    const limit = Math.max(1, Math.min(100, Number(opts.limit) || 40));
    const before = opts.before ? new Date(opts.before) : null;
    const [rows, tz] = await Promise.all([
      this.store.thread(org, id, threadUser, before && !Number.isNaN(before.getTime()) ? before : null, limit),
      loadOrgTimezone(this.database.db, org),
    ]);
    const own = threadUser === viewer.userId;
    if (own && rows.some((r) => r.role === 'assistant' && !r.readAt)) await this.store.markRead(org, id, viewer.userId);
    return {
      employee: {
        id: row.id,
        name: row.name,
        title: row.title,
        avatar: row.avatar,
        character: employeeCharacter(row),
        status: row.status === 'paused' ? 'paused' : 'active',
        relation: access.boss ? 'boss' : 'member',
        unread: 0,
        lastText: '',
        lastAt: null,
        sponsorUserId: row.sponsorUserId ?? row.createdBy ?? null,
        sponsorName: (await this.context.members(org)).find((m) => m.userId === (row.sponsorUserId ?? row.createdBy))?.name ?? null,
      },
      messages: rows.reverse().map((r) => toEmployeeMessage(r, tz)),
      readOnly: !own,
      canApprove: access.boss,
    };
  }

  /** Reports (newest first) of the employees that report to this person. */
  async reports(viewer: EmployeeViewer, opts: { employeeId?: string | null; limit?: number } = {}): Promise<{ reports: Array<{ id: string; employeeId: string; employeeName: string; at: string; status: string; text: string; costUsd: number }> }> {
    const org = viewer.organizationId;
    const rows = (await this.store.list(org)).filter((r) => (r.reportsTo ?? []).includes(viewer.userId) && (!opts.employeeId || r.id === opts.employeeId));
    if (opts.employeeId && !rows.length) throw new ForbiddenException('This AI employee does not report to you');
    const limit = Math.max(1, Math.min(50, Number(opts.limit) || 10));
    const out: Array<{ id: string; employeeId: string; employeeName: string; at: string; status: string; text: string; costUsd: number }> = [];
    for (const r of rows) {
      const runs: EmployeeRunRow[] = await this.store.runs(org, r.id, { kind: 'report', limit });
      for (const run of runs) {
        out.push({
          id: run.id,
          employeeId: r.id,
          employeeName: r.name,
          at: (run.finishedAt ?? run.startedAt).toISOString(),
          status: run.status,
          text: run.outcome?.text || run.outcome?.summary || '',
          costUsd: round4(Number(run.costUsd) || 0),
        });
      }
    }
    out.sort((a, z) => z.at.localeCompare(a.at));
    return { reports: out.slice(0, limit) };
  }

  /** Members a setup form can pick (owner / admin): everyone live in the org + teams. */
  async people(viewer: EmployeeViewer): Promise<{ members: Array<Pick<AssistantMember, 'userId' | 'name' | 'role'>>; teams: Array<{ id: string; name: string }> }> {
    this.assertManager(viewer);
    const [members, teams] = await Promise.all([this.context.members(viewer.organizationId), this.context.teams(viewer.organizationId)]);
    return {
      members: members.filter((m) => !m.blocked).map((m) => ({ userId: m.userId, name: m.name, role: m.role })),
      teams: teams.map((t) => ({ id: t.id, name: t.name })),
    };
  }
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}
