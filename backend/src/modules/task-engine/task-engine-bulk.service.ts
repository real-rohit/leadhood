import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import {
  checklistTemplates,
  processInstances,
  processSteps,
  processTemplates,
  workGroups,
} from '../../core/database/schema/task_engine.js';
import { TaskEngineGroupsService } from './task-engine-groups.service.js';
import {
  TaskEngineTemplatesService,
  type ChangeActor,
} from './task-engine-templates.service.js';
import { TeError } from './i18n/translate.js';
import { inScope, scopeFor } from './utils/group-scope.util.js';

const OPEN = ['todo', 'in_progress', 'blocked', 'on_hold'];

/** Old person id → new person id; null = "choose later" (left out). */
export type PeopleMap = Record<string, string | null>;

/**
 * Acting on a whole group (groups plan G5): switch its chains on / off, move
 * chains between groups, copy a chain or a whole group. Every action has a dry
 * run with its effect on running work, and is written to the setup history.
 * Copies always start switched off.
 */
@Injectable()
export class TaskEngineBulkService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly groups: TaskEngineGroupsService,
    private readonly templates: TaskEngineTemplatesService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private async liveGroups(orgId: string) {
    return this.db
      .select()
      .from(workGroups)
      .where(
        and(eq(workGroups.organizationId, orgId), isNull(workGroups.deletedAt)),
      );
  }

  private async chainsOf(orgId: string) {
    return this.db
      .select()
      .from(processTemplates)
      .where(
        and(
          eq(processTemplates.organizationId, orgId),
          isNull(processTemplates.deletedAt),
          eq(processTemplates.kind, 'fms'),
        ),
      );
  }

  /** Items running and open tasks per chain — the "effect" of a bulk action. */
  private async load(orgId: string, templateIds: string[]) {
    if (!templateIds.length)
      return {
        running: new Map<string, number>(),
        open: new Map<string, number>(),
      };
    const running = await this.db
      .select({
        id: processInstances.templateId,
        n: sql<number>`count(*)::int`,
      })
      .from(processInstances)
      .where(
        and(
          inArray(processInstances.templateId, templateIds),
          eq(processInstances.status, 'running'),
        ),
      )
      .groupBy(processInstances.templateId);
    const open = await this.db
      .select({
        id: processInstances.templateId,
        n: sql<number>`count(*)::int`,
      })
      .from(tasks)
      .innerJoin(
        processInstances,
        eq(processInstances.id, tasks.processInstanceId),
      )
      .where(
        and(
          inArray(processInstances.templateId, templateIds),
          inArray(tasks.status, OPEN as any),
          isNull(tasks.deletedAt),
        ),
      )
      .groupBy(processInstances.templateId);
    return {
      running: new Map(running.map((r) => [r.id, r.n])),
      open: new Map(open.map((r) => [r.id, r.n])),
    };
  }

  // -------------------------------------------------------------------------
  // Switch a group's chains on / off
  // -------------------------------------------------------------------------

  async switchGroupChains(
    orgId: string,
    groupId: string,
    on: boolean,
    opts: { dryRun: boolean; actor: ChangeActor },
  ) {
    const groups = await this.liveGroups(orgId);
    const scope = scopeFor(groups, groupId);
    if (!scope || scope.none)
      throw new TeError('group.notFound', {}, 'notFound');
    const group = groups.find((g) => g.id === groupId)!;
    const chains = (await this.chainsOf(orgId)).filter((c) =>
      inScope(c.groupIds, scope),
    );
    const change = chains.filter((c) => c.active !== on);
    const { running, open } = await this.load(
      orgId,
      change.map((c) => c.id),
    );
    const effect = {
      group: { id: group.id, name: group.name },
      on,
      chains: change.map((c) => ({
        id: c.id,
        name: c.name,
        running: running.get(c.id) ?? 0,
        open: open.get(c.id) ?? 0,
      })),
      unchanged: chains.length - change.length,
      running: change.reduce((n, c) => n + (running.get(c.id) ?? 0), 0),
      open: change.reduce((n, c) => n + (open.get(c.id) ?? 0), 0),
      // Off stops new items only: what is running carries on to the end.
      note: on ? 'new_items_start' : 'running_items_continue',
    };
    if (opts.dryRun || !change.length)
      return { dryRun: opts.dryRun, ...effect };
    await this.db
      .update(processTemplates)
      .set({ active: on, updatedAt: new Date() })
      .where(
        inArray(
          processTemplates.id,
          change.map((c) => c.id),
        ),
      );
    await this.templates.logChange(orgId, null, opts.actor, {
      action: 'chains_switched',
      scope: 'bulk',
      targetId: group.id,
      targetName: group.name,
      before: { active: !on, templateIds: change.map((c) => c.id) },
      after: { active: on, templateIds: change.map((c) => c.id) },
      effects: { running: effect.running, open: effect.open },
    });
    return { dryRun: false, ...effect };
  }

  // -------------------------------------------------------------------------
  // Move chains between groups
  // -------------------------------------------------------------------------

  async moveChains(
    orgId: string,
    body: {
      templateIds?: string[];
      fromGroupId?: string;
      addGroupIds?: string[];
      removeGroupIds?: string[];
    },
    actor: ChangeActor,
  ) {
    const add = await this.groups.cleanIds(orgId, body.addGroupIds ?? []);
    const remove = await this.groups.cleanIds(orgId, body.removeGroupIds ?? []);
    const all = await this.chainsOf(orgId);
    // "Move all chains of A": every chain directly in A.
    const ids = body.fromGroupId
      ? all
          .filter((c) => c.groupIds.includes(body.fromGroupId!))
          .map((c) => c.id)
      : (body.templateIds ?? []);
    const chains = all.filter((c) => ids.includes(c.id));
    if (!chains.length) throw new TeError('task.chainNotFound', {}, 'notFound');
    const before: Record<string, string[]> = {};
    const after: Record<string, string[]> = {};
    for (const c of chains) {
      const next = [
        ...new Set([...c.groupIds.filter((g) => !remove.includes(g)), ...add]),
      ];
      if (JSON.stringify(next) === JSON.stringify(c.groupIds)) continue;
      before[c.id] = c.groupIds;
      after[c.id] = next;
      await this.db
        .update(processTemplates)
        .set({
          groupIds: next,
          // A primary group the chain left no longer applies.
          ...(c.primaryGroupId && !next.includes(c.primaryGroupId)
            ? { primaryGroupId: null }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(processTemplates.id, c.id));
    }
    if (Object.keys(after).length)
      await this.templates.logChange(orgId, null, actor, {
        action: 'chains_moved',
        scope: 'bulk',
        targetId: body.fromGroupId ?? null,
        targetName: null,
        before: { groupIds: before },
        after: { groupIds: after },
      });
    return { moved: Object.keys(after).length };
  }

  // -------------------------------------------------------------------------
  // Copy a chain / a group
  // -------------------------------------------------------------------------

  /** Everyone a chain (or a group's chains and checklists) uses — for the people map. */
  async peopleUsed(
    orgId: string,
    target: { templateId?: string; groupId?: string },
  ) {
    const { chains, checklists } = await this.copySet(orgId, target);
    const steps = chains.length
      ? await this.db
          .select()
          .from(processSteps)
          .where(
            inArray(
              processSteps.templateId,
              chains.map((c) => c.id),
            ),
          )
      : [];
    const where = new Map<string, Set<string>>();
    const note = (id: string | null | undefined, label: string) => {
      if (!id) return;
      where.set(id, (where.get(id) ?? new Set()).add(label));
    };
    for (const s of steps) {
      const chain = chains.find((c) => c.id === s.templateId)?.name ?? '';
      for (const id of s.assigneeUserIds) note(id, `${chain} · ${s.name}`);
      for (const id of s.decision?.deciderUserIds ?? [])
        note(id, `${chain} · ${s.name}`);
    }
    for (const c of checklists) note(c.doerUserId, c.title);
    const ids = [...where.keys()];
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
    return ids.map((id) => ({
      userId: id,
      name: names.get(id) ?? null,
      usedIn: [...(where.get(id) ?? [])].filter(Boolean),
    }));
  }

  private async copySet(
    orgId: string,
    target: { templateId?: string; groupId?: string },
  ) {
    const groups = await this.liveGroups(orgId);
    const allChains = await this.chainsOf(orgId);
    if (target.templateId) {
      const chain = allChains.find((c) => c.id === target.templateId);
      if (!chain) throw new TeError('task.chainNotFound', {}, 'notFound');
      return { groups: [], chains: [chain], checklists: [] as Checklist[] };
    }
    const scope = target.groupId ? scopeFor(groups, target.groupId) : null;
    if (!scope || scope.none)
      throw new TeError('group.notFound', {}, 'notFound');
    const checklists = (
      await this.db
        .select()
        .from(checklistTemplates)
        .where(
          and(
            eq(checklistTemplates.organizationId, orgId),
            isNull(checklistTemplates.deletedAt),
          ),
        )
    ).filter((c) => inScope(c.groupIds, scope));
    return {
      groups: groups.filter((g) => scope.ids.includes(g.id)),
      chains: allChains.filter((c) => inScope(c.groupIds, scope)),
      checklists,
    };
  }

  private async freeName(orgId: string, wanted: string) {
    const taken = new Set(
      (await this.chainsOf(orgId)).map((c) => c.name.toLowerCase()),
    );
    let name = wanted.trim().slice(0, 240) || 'Copy';
    for (let i = 2; taken.has(name.toLowerCase()) && i < 100; i += 1)
      name = `${wanted.trim().slice(0, 230)} (${i})`;
    return name;
  }

  /** Copy one chain with its steps, rules, decisions and own settings; it starts off. */
  private async copyOneChain(
    orgId: string,
    chain: typeof processTemplates.$inferSelect,
    opts: { name: string; groupIds: string[]; people: PeopleMap },
  ) {
    const map = (id: string) =>
      Object.prototype.hasOwnProperty.call(opts.people, id)
        ? opts.people[id]
        : id;
    const mapList = (ids: string[]) => [
      ...new Set(ids.map(map).filter((x): x is string => !!x)),
    ];
    const [row] = await this.db
      .insert(processTemplates)
      .values({
        organizationId: orgId,
        name: await this.freeName(orgId, opts.name),
        kind: chain.kind,
        subjectType: chain.subjectType,
        startFormId: chain.startFormId,
        subjectKeyField: chain.subjectKeyField,
        subjectLabel: chain.subjectLabel,
        infoFields: chain.infoFields,
        groupIds: opts.groupIds,
        primaryGroupId: null,
        settings: chain.settings ?? {},
        active: false,
      })
      .returning();
    const steps = await this.db
      .select()
      .from(processSteps)
      .where(eq(processSteps.templateId, chain.id));
    for (const s of steps)
      await this.db.insert(processSteps).values({
        organizationId: orgId,
        templateId: row.id,
        key: s.key,
        name: s.name,
        seq: s.seq,
        formIds: s.formIds,
        assigneeMode:
          s.assigneeMode === 'fixed' && !mapList(s.assigneeUserIds).length
            ? 'anyone'
            : s.assigneeMode,
        assigneeUserIds: mapList(s.assigneeUserIds),
        slaHours: s.slaHours,
        slaFrom: s.slaFrom,
        slaAnchorStepKeys: s.slaAnchorStepKeys,
        proof: s.proof,
        skipMode: s.skipMode,
        kittingItems: s.kittingItems,
        nextRules: s.nextRules,
        active: s.active,
        decision: s.decision
          ? {
              ...s.decision,
              deciderUserIds: mapList(s.decision.deciderUserIds),
            }
          : null,
        retiredForms: [],
      });
    return row;
  }

  async copyChain(
    orgId: string,
    templateId: string,
    body: { name?: string; groupIds?: string[]; peopleMap?: PeopleMap },
    actor: ChangeActor,
  ) {
    const { chains } = await this.copySet(orgId, { templateId });
    const source = chains[0];
    const groupIds = await this.groups.cleanIds(
      orgId,
      body.groupIds ?? source.groupIds,
    );
    const copy = await this.copyOneChain(orgId, source, {
      name: body.name?.trim() || `${source.name} (copy)`,
      groupIds,
      people: body.peopleMap ?? {},
    });
    await this.templates.logChange(orgId, copy.id, actor, {
      action: 'chain_copied',
      scope: 'chain',
      targetId: copy.id,
      targetName: copy.name,
      after: { from: source.id, fromName: source.name },
    });
    return { templateId: copy.id, name: copy.name, active: false };
  }

  /**
   * "Make Plant 2 like Plant 1": the group with its sub-groups and their own
   * settings, every chain in them (off) and every checklist (off); one people
   * map for all. dryRun = only what would be copied.
   */
  async copyGroup(
    orgId: string,
    groupId: string,
    body: {
      name?: string;
      parentId?: string | null;
      peopleMap?: PeopleMap;
      dryRun?: boolean;
    },
    actor: ChangeActor,
  ) {
    const set = await this.copySet(orgId, { groupId });
    const root = set.groups.find((g) => g.id === groupId)!;
    const people = await this.peopleUsed(orgId, { groupId });
    if (body.dryRun)
      return {
        dryRun: true,
        groups: set.groups.length,
        chains: set.chains.map((c) => c.name),
        checklists: set.checklists.map((c) => c.title),
        people,
      };
    const name = body.name?.trim();
    if (!name) throw new TeError('template.nameRequired');
    const peopleMap = body.peopleMap ?? {};

    // Groups first, parents before children, ids mapped old → new.
    const idMap = new Map<string, string>();
    const ordered = [...set.groups].sort(
      (a, b) => depth(set.groups, a) - depth(set.groups, b),
    );
    for (const g of ordered) {
      const isRoot = g.id === root.id;
      const made = await this.groups.create(orgId, {
        name: isRoot ? name : g.name,
        color: g.color,
        parentId: isRoot
          ? (body.parentId ?? root.parentId ?? null)
          : (idMap.get(g.parentId ?? '') ?? null),
      });
      idMap.set(g.id, made.id);
      if (g.settings && Object.keys(g.settings).length)
        await this.db
          .update(workGroups)
          .set({ settings: g.settings })
          .where(eq(workGroups.id, made.id));
    }
    const mapGroups = (ids: string[]) =>
      ids.map((id) => idMap.get(id)).filter((x): x is string => !!x);

    const newChains: string[] = [];
    for (const c of set.chains) {
      const copy = await this.copyOneChain(orgId, c, {
        name: `${c.name} (${name})`,
        groupIds: mapGroups(c.groupIds),
        people: peopleMap,
      });
      newChains.push(copy.id);
    }
    const newChecklists: string[] = [];
    for (const c of set.checklists) {
      const doer = c.doerUserId
        ? Object.prototype.hasOwnProperty.call(peopleMap, c.doerUserId)
          ? peopleMap[c.doerUserId]
          : c.doerUserId
        : null;
      const [made] = await this.db
        .insert(checklistTemplates)
        .values({
          organizationId: orgId,
          title: c.title,
          department: c.department,
          groupIds: mapGroups(c.groupIds),
          doerUserId: doer ?? null,
          frequency: c.frequency,
          proofType: c.proofType,
          graceMinutes: c.graceMinutes,
          holidayRule: c.holidayRule,
          startsOn: c.startsOn,
          active: false,
          createdBy: actor.userId,
        })
        .returning({ id: checklistTemplates.id });
      newChecklists.push(made.id);
    }
    await this.templates.logChange(orgId, null, actor, {
      action: 'group_copied',
      scope: 'group',
      targetId: idMap.get(root.id) ?? null,
      targetName: name,
      after: {
        from: root.id,
        fromName: root.name,
        groupIds: [...idMap.values()],
        templateIds: newChains,
        checklistIds: newChecklists,
      },
    });
    return {
      dryRun: false,
      groupId: idMap.get(root.id),
      groups: idMap.size,
      chains: newChains.length,
      checklists: newChecklists.length,
    };
  }
}

type Checklist = typeof checklistTemplates.$inferSelect;

function depth(
  groups: { id: string; parentId: string | null }[],
  g: { parentId: string | null },
) {
  let d = 0;
  let parent = g.parentId;
  for (; parent && d < 20; d += 1)
    parent = groups.find((x) => x.id === parent)?.parentId ?? null;
  return d;
}
