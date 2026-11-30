import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import {
  processInstances,
  processTemplates,
} from '../../core/database/schema/task_engine.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { TaskEngineGroupsService } from './task-engine-groups.service.js';
import { TaskEngineHealthService } from './task-engine-health.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { TeError } from './i18n/translate.js';
import { isTaskManager } from './utils/access.util.js';
import { weekScore, weekStart, type ScoreRow } from './utils/score.util.js';

/** "Not in any group" — the card for work the owner has not sorted yet. */
export const NO_GROUP = 'none';

const OPEN = ['todo', 'in_progress', 'blocked', 'on_hold'];

interface WorkRow {
  id: string;
  title: string;
  status: string;
  work_kind: string | null;
  due_at: Date | null;
  completed_at: Date | null;
  completed_reason: string | null;
  assigned_to_id: string | null;
  candidate_user_ids: string[] | null;
  template_id: string | null;
  checklist_id: string | null;
  group_ids: string[] | null;
  block_number: string | null;
  step_key: string | null;
  is_decision: boolean;
  not_required: string | null;
}

export interface GroupNumbers {
  chains: number;
  chainsOn: number;
  checklists: number;
  running: number;
  open: number;
  late: number;
  blocked: number;
  held: number;
  decisions: number;
  blockers: number;
  warnings: number;
  notDonePct: number | null;
  latePct: number | null;
}

/**
 * Group Overview (groups plan G2): each owner group with its work, its sub-groups
 * rolled in, and a card for work in no group. A task in two sub-groups counts
 * once in their parent. Read-only; who may see it is the board's rule.
 */
@Injectable()
export class TaskEngineGroupOverviewService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly groups: TaskEngineGroupsService,
    private readonly health: TaskEngineHealthService,
    private readonly settings: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** Owner / admin / manager / PC — the same people who see the board and Ek nazar. */
  private async assertCanSee(orgId: string, userId: string, role: string) {
    const s = await this.settings.get(orgId);
    if (!isTaskManager(role) && !s.roles.pcUserIds.includes(userId))
      throw new TeError('board.notAllowed', {}, 'forbidden');
  }

  async overview(orgId: string, userId: string, role: string) {
    await this.assertCanSee(orgId, userId, role);
    const ctx = await this.load(orgId);
    const cards = [...ctx.groups, { id: NO_GROUP, parentId: null }].map((g) => {
      const full = ctx.groups.find((x) => x.id === g.id);
      return {
        id: g.id,
        name: full?.name ?? null,
        path: full?.path ?? null,
        color: full?.color ?? null,
        parentId: g.parentId,
        ...this.numbers(ctx, g.id),
      };
    });
    return {
      groups: cards.filter((c) => c.id !== NO_GROUP),
      // Shown only when something is left unsorted.
      noGroup: cards.find((c) => c.id === NO_GROUP)!,
    };
  }

  /** One group (or "none"): its chains, open work and the people holding it. */
  async detail(orgId: string, userId: string, role: string, groupId: string) {
    await this.assertCanSee(orgId, userId, role);
    const ctx = await this.load(orgId);
    const group = ctx.groups.find((g) => g.id === groupId);
    if (!group && groupId !== NO_GROUP)
      throw new TeError('group.notFound', {}, 'notFound');
    const inGroup = (ids: string[] | null) => this.inGroup(ctx, ids, groupId);
    const now = new Date();

    const chains = ctx.templates
      .filter((t) => inGroup(t.groupIds))
      .map((t) => {
        const h = ctx.health.find((x) => x.templateId === t.id);
        const work = ctx.open.filter((w) => w.template_id === t.id);
        return {
          id: t.id,
          name: t.name,
          active: t.active,
          running: ctx.running.get(t.id) ?? 0,
          open: work.length,
          late: work.filter((w) => this.isLate(w, now)).length,
          blockers: h?.blockers ?? 0,
          warnings: h?.warnings ?? 0,
        };
      });

    const work = ctx.open.filter((w) => inGroup(w.group_ids));
    const holders = new Map<string, { open: number; late: number }>();
    for (const w of work) {
      const people = w.assigned_to_id
        ? [w.assigned_to_id]
        : (w.candidate_user_ids ?? []);
      for (const p of people) {
        const row = holders.get(p) ?? { open: 0, late: 0 };
        row.open += 1;
        if (this.isLate(w, now)) row.late += 1;
        holders.set(p, row);
      }
    }
    const ids = [
      ...new Set([
        ...holders.keys(),
        ...work.flatMap((w) =>
          w.assigned_to_id ? [w.assigned_to_id] : (w.candidate_user_ids ?? []),
        ),
      ]),
    ];
    const names = ids.length
      ? new Map(
          (
            await this.db
              .select({ id: users.id, name: users.name })
              .from(users)
              .where(inArray(users.id, ids))
          ).map((u) => [u.id, u.name]),
        )
      : new Map<string, string | null>();
    const chainName = new Map(ctx.templates.map((t) => [t.id, t.name]));

    return {
      group: group
        ? {
            id: group.id,
            name: group.name,
            path: group.path,
            color: group.color,
            parentId: group.parentId,
          }
        : { id: NO_GROUP, name: null, path: null, color: null, parentId: null },
      numbers: this.numbers(ctx, groupId),
      subGroups: ctx.groups
        .filter((g) => g.parentId === groupId)
        .map((g) => ({ id: g.id, name: g.name, ...this.numbers(ctx, g.id) })),
      chains,
      tasks: work
        .sort(
          (a, b) =>
            (a.due_at?.getTime() ?? Infinity) -
            (b.due_at?.getTime() ?? Infinity),
        )
        .slice(0, 300)
        .map((w) => ({
          id: w.id,
          title: w.title,
          kind: w.is_decision ? 'decision' : w.work_kind,
          status: w.status,
          dueAt: w.due_at,
          isLate: this.isLate(w, now),
          blockNumber: w.block_number,
          chainName: w.template_id
            ? (chainName.get(w.template_id) ?? null)
            : null,
          holder: w.assigned_to_id
            ? (names.get(w.assigned_to_id) ?? null)
            : (w.candidate_user_ids ?? [])
                .map((id) => names.get(id) ?? '')
                .filter(Boolean)
                .join(' / ') || null,
        })),
      people: [...holders.entries()]
        .map(([id, n]) => ({ userId: id, name: names.get(id) ?? null, ...n }))
        .sort((a, b) => b.late - a.late || b.open - a.open),
    };
  }

  // -------------------------------------------------------------------------

  private isLate(w: WorkRow, now: Date) {
    return w.status !== 'on_hold' && !!w.due_at && w.due_at < now;
  }

  /** Every group with its sub-groups below it, for roll-ups. */
  private descendants(
    groups: { id: string; parentId: string | null }[],
  ): Map<string, Set<string>> {
    const out = new Map<string, Set<string>>();
    for (const g of groups) {
      const set = new Set<string>([g.id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const c of groups)
          if (c.parentId && set.has(c.parentId) && !set.has(c.id)) {
            set.add(c.id);
            grew = true;
          }
      }
      out.set(g.id, set);
    }
    return out;
  }

  /** In `groupId` or one of its sub-groups; "none" = in no group (that still exists). */
  private inGroup(ctx: Ctx, ids: string[] | null, groupId: string) {
    const live = (ids ?? []).filter((id) => ctx.known.has(id));
    if (groupId === NO_GROUP) return live.length === 0;
    const family = ctx.family.get(groupId);
    return !!family && live.some((id) => family.has(id));
  }

  private numbers(ctx: Ctx, groupId: string): GroupNumbers {
    const now = new Date();
    const inGroup = (ids: string[] | null) => this.inGroup(ctx, ids, groupId);
    const chains = ctx.templates.filter((t) => inGroup(t.groupIds));
    const open = ctx.open.filter((w) => inGroup(w.group_ids));
    const week = ctx.week.filter((w) => inGroup(w.group_ids));
    const score = weekScore(
      week.map((w): ScoreRow => ({
        workKind: w.is_decision ? 'decision' : w.work_kind,
        status: w.status,
        dueAt: w.due_at,
        completedAt: w.completed_at,
        completedReason: w.completed_reason,
        notRequired: w.not_required,
      })),
      ctx.score,
      ctx.weekFrom,
      now,
    );
    return {
      chains: chains.length,
      chainsOn: chains.filter((t) => t.active).length,
      checklists: ctx.checklistGroups.filter((ids) => inGroup(ids)).length,
      running: chains.reduce((n, t) => n + (ctx.running.get(t.id) ?? 0), 0),
      open: open.length,
      late: open.filter((w) => this.isLate(w, now)).length,
      blocked: open.filter((w) => w.status === 'blocked').length,
      held: open.filter((w) => w.status === 'on_hold').length,
      decisions: open.filter((w) => w.is_decision).length,
      blockers: chains.reduce(
        (n, t) =>
          n + (ctx.health.find((h) => h.templateId === t.id)?.blockers ?? 0),
        0,
      ),
      warnings: chains.reduce(
        (n, t) =>
          n + (ctx.health.find((h) => h.templateId === t.id)?.warnings ?? 0),
        0,
      ),
      notDonePct: score.notDonePct,
      latePct: score.latePct,
    };
  }

  async load(orgId: string) {
    const settings = await this.settings.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const weekFrom = weekStart(
      new Date(),
      timeZone,
      settings.score.weekStartsOn,
    ).at;
    const [groups, templates, health, runningRows, checklistRows] =
      await Promise.all([
        this.groups.list(orgId),
        this.db
          .select({
            id: processTemplates.id,
            name: processTemplates.name,
            active: processTemplates.active,
            groupIds: processTemplates.groupIds,
          })
          .from(processTemplates)
          .where(
            and(
              eq(processTemplates.organizationId, orgId),
              isNull(processTemplates.deletedAt),
            ),
          ),
        this.health.summary(orgId),
        this.db
          .select({
            templateId: processInstances.templateId,
            n: sql<number>`count(*)::int`,
          })
          .from(processInstances)
          .where(
            and(
              eq(processInstances.organizationId, orgId),
              eq(processInstances.status, 'running'),
            ),
          )
          .groupBy(processInstances.templateId),
        this.db.execute<{ group_ids: string[] | null }>(sql`
          SELECT group_ids FROM checklist_templates
          WHERE organization_id = ${orgId} AND deleted_at IS NULL`),
      ]);
    // Open work, plus this week's work (done or not) for the score.
    const rows = (await this.db.execute(sql`
      SELECT t.id, t.title, t.status, t.work_kind, t.due_at, t.completed_at,
             t.completed_reason, t.assigned_to_id, t.candidate_user_ids,
             pi.template_id, t.checklist_id,
             COALESCE(pt.group_ids, ct.group_ids, t.metadata->'groupIds', '[]'::jsonb) AS group_ids,
             t.metadata->>'blockNumber' AS block_number,
             t.metadata->>'stepKey' AS step_key,
             (t.metadata->'decision') IS NOT NULL AS is_decision,
             t.metadata->'notRequired'->>'status' AS not_required
      FROM tasks t
      LEFT JOIN process_instances pi ON pi.id = t.process_instance_id
      LEFT JOIN process_templates pt ON pt.id = pi.template_id
      LEFT JOIN checklist_templates ct ON ct.id = t.checklist_id
      WHERE t.organization_id = ${orgId}
        AND t.deleted_at IS NULL
        AND t.work_kind IN ('fms', 'checklist', 'delegation')
        AND (
          t.status IN ('todo', 'in_progress', 'blocked', 'on_hold')
          OR (t.due_at >= ${weekFrom.toISOString()}::timestamptz
              AND t.due_at <= now())
          OR (t.due_at < ${weekFrom.toISOString()}::timestamptz
              AND t.completed_at >= ${weekFrom.toISOString()}::timestamptz)
        )`)) as unknown as WorkRow[];
    const work = rows.map((r) => ({
      ...r,
      due_at: r.due_at ? new Date(r.due_at) : null,
      completed_at: r.completed_at ? new Date(r.completed_at) : null,
    }));
    return {
      groups,
      known: new Set(groups.map((g) => g.id)),
      family: this.descendants(groups),
      templates,
      health,
      running: new Map(runningRows.map((r) => [r.templateId, r.n])),
      checklistGroups: (
        checklistRows as unknown as { group_ids: string[] | null }[]
      ).map((r) => r.group_ids),
      open: work.filter((w) => OPEN.includes(w.status)),
      week: work.filter(
        (w) =>
          w.due_at &&
          ((w.due_at >= weekFrom && w.due_at <= new Date()) ||
            (w.due_at < weekFrom &&
              !!w.completed_at &&
              w.completed_at >= weekFrom)),
      ),
      score: settings.score,
      weekFrom,
    };
  }
}

type Ctx = Awaited<ReturnType<TaskEngineGroupOverviewService['load']>>;
