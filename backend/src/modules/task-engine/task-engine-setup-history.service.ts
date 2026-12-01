import { Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { users } from '../../core/database/schema/users.js';
import {
  checklistTemplates,
  processInstances,
  processTemplateChanges,
  processTemplates,
  workGroups,
  type ProcessChangeAction,
  type TaskEngineSettings,
  type TaskEngineSettingsOverride,
} from '../../core/database/schema/task_engine.js';
import { TaskEngineGroupsService } from './task-engine-groups.service.js';
import {
  TaskEngineTemplatesService,
  type ChangeActor,
} from './task-engine-templates.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  TaskEngineChecklistService,
  type ChecklistInput,
} from './task-engine-checklist.service.js';
import { TaskEngineMissingInfoService } from './task-engine-missing-info.service.js';
import { TeError } from './i18n/translate.js';
import { isOwnerRole } from './utils/access.util.js';
import { scopeFor } from './utils/group-scope.util.js';
import { writeSetupChange } from './utils/change-log.util.js';

type Row = typeof processTemplateChanges.$inferSelect;

/** Chain changes undo goes through the chain editor (TaskEngineTemplatesService). */
const CHAIN_UNDO: ProcessChangeAction[] = [
  'step_updated',
  'step_created',
  'step_deleted',
  'steps_reordered',
  'chain_updated',
];
const OTHER_UNDO: ProcessChangeAction[] = [
  'settings_changed',
  'group_created',
  'group_updated',
  'checklist_created',
  'checklist_updated',
  'chains_switched',
  'chains_moved',
  'chain_copied',
  'group_copied',
  'missing_info_changed',
];

/**
 * Setup history for the whole Task Engine (groups plan G6): chains, groups,
 * settings at every level, checklists, bulk actions and copies — who changed
 * what, filtered by group (with its sub-groups, chains and checklists) or
 * chain, and undo of the latest change of each thing.
 */
@Injectable()
export class TaskEngineSetupHistoryService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly groups: TaskEngineGroupsService,
    private readonly templates: TaskEngineTemplatesService,
    private readonly settings: TaskEngineSettingsService,
    private readonly checklists: TaskEngineChecklistService,
    private readonly missingInfo: TaskEngineMissingInfoService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** What one change is "about", so only its latest change can be undone. */
  private undoKey(r: Row): string | null {
    if (CHAIN_UNDO.includes(r.action))
      return r.action === 'steps_reordered' || r.action === 'chain_updated'
        ? `chain:${r.templateId}:${r.action}`
        : `step:${r.templateId}:${r.stepKey}`;
    if (!OTHER_UNDO.includes(r.action)) return null;
    if (r.action === 'missing_info_changed') {
      const a = r.after ?? r.before ?? {};
      const target = typeof a.targetId === 'string' ? a.targetId : '';
      return `missing:${String(a.scope)}:${target}`;
    }
    if (r.action === 'settings_changed')
      return `settings:${r.templateId ?? r.targetId ?? 'org'}`;
    return `${r.scope}:${r.targetId ?? r.templateId ?? r.id}`;
  }

  async list(
    orgId: string,
    opts: {
      groupId?: string;
      templateId?: string;
      scope?: string;
      since?: string;
      limit?: number;
    } = {},
  ) {
    const since = opts.since ? new Date(opts.since) : null;
    const rows = await this.db
      .select({ change: processTemplateChanges, actorName: users.name })
      .from(processTemplateChanges)
      .leftJoin(users, eq(users.id, processTemplateChanges.actorId))
      .where(
        and(
          eq(processTemplateChanges.organizationId, orgId),
          opts.scope
            ? eq(processTemplateChanges.scope, opts.scope as Row['scope'])
            : undefined,
          since && !Number.isNaN(since.getTime())
            ? gte(processTemplateChanges.createdAt, since)
            : undefined,
        ),
      )
      .orderBy(desc(processTemplateChanges.createdAt))
      .limit(1000);

    // Undo: the latest change of each thing, not undone yet.
    const seen = new Set<string>();
    const undoable = new Set<string>();
    for (const { change } of rows) {
      const key = this.undoKey(change);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (!change.undoneAt) undoable.add(change.id);
    }

    let picked = rows;
    if (opts.templateId)
      picked = picked.filter(
        ({ change: c }) =>
          c.templateId === opts.templateId ||
          c.targetId === opts.templateId ||
          JSON.stringify(c.after ?? {}).includes(opts.templateId!),
      );
    if (opts.groupId) {
      // The group, its sub-groups, their chains and checklists (live or in the change).
      const groups = await this.db
        .select({ id: workGroups.id, parentId: workGroups.parentId })
        .from(workGroups)
        .where(eq(workGroups.organizationId, orgId));
      const family = new Set(
        scopeFor(groups, opts.groupId)?.ids ?? [opts.groupId],
      );
      const chainIds = new Set(
        (
          await this.db
            .select({
              id: processTemplates.id,
              groupIds: processTemplates.groupIds,
            })
            .from(processTemplates)
            .where(eq(processTemplates.organizationId, orgId))
        )
          .filter((c) => c.groupIds.some((g) => family.has(g)))
          .map((c) => c.id),
      );
      const checklistIds = new Set(
        (
          await this.db
            .select({
              id: checklistTemplates.id,
              groupIds: checklistTemplates.groupIds,
            })
            .from(checklistTemplates)
            .where(eq(checklistTemplates.organizationId, orgId))
        )
          .filter((c) => c.groupIds.some((g) => family.has(g)))
          .map((c) => c.id),
      );
      const about = (id: string | null) =>
        !!id && (family.has(id) || chainIds.has(id) || checklistIds.has(id));
      picked = picked.filter(({ change: c }) => {
        if (about(c.targetId) || about(c.templateId)) return true;
        const text = JSON.stringify([c.before, c.after]);
        return [...family].some((g) => text.includes(g));
      });
    }
    return picked
      .slice(0, Math.min(Math.max(opts.limit ?? 50, 1), 200))
      .map(({ change, actorName }) => ({
        ...change,
        actorName,
        canUndo: undoable.has(change.id),
      }));
  }

  async undo(
    orgId: string,
    changeId: string,
    actor: ChangeActor & { role: string },
  ) {
    const [c] = await this.db
      .select()
      .from(processTemplateChanges)
      .where(
        and(
          eq(processTemplateChanges.id, changeId),
          eq(processTemplateChanges.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!c) throw new NotFoundException('Change not found');
    const latest = await this.list(orgId, { limit: 200 });
    const row = latest.find((r) => r.id === c.id);
    // Older than 200 rows back, or not the latest of its thing.
    if (!row?.canUndo) throw new TeError('history.notUndoable');

    if (CHAIN_UNDO.includes(c.action)) {
      await this.templates.undoChange(orgId, c.templateId!, c.id, actor);
      return { ok: true };
    }
    const before = c.before ?? {};
    const after = c.after ?? {};
    const who = { userId: actor.userId, via: actor.via };
    const undoOf = { undoOf: c.id };

    switch (c.action) {
      case 'settings_changed': {
        if (!c.templateId && !c.targetId) {
          await this.settings.update(orgId, before, {
            byOwner: isOwnerRole(actor.role),
          });
        } else {
          const target = c.templateId
            ? { templateId: c.templateId }
            : { groupId: c.targetId! };
          const clear = Object.keys(after).filter((k) => !(k in before));
          // Alert switches merge one by one: rebuild them from `before` exactly.
          if ('alerts' in after && !clear.includes('alerts'))
            clear.push('alerts');
          await this.settings.setOverrides(orgId, target, before, clear);
        }
        break;
      }
      case 'missing_info_changed': {
        const rule = after.scope ? after : before;
        await this.missingInfo.restoreRule(
          orgId,
          actor.userId ?? '',
          rule.scope as 'org',
          (rule.targetId as string | null) ?? null,
          c.before,
        );
        await writeSetupChange(this.db, orgId, who, {
          action: 'missing_info_changed',
          scope: 'settings',
          targetId: c.targetId,
          targetName: c.targetName,
          before: c.after,
          after: c.before,
          effects: undoOf,
        });
        break;
      }
      case 'group_updated':
        await this.groups.update(orgId, c.targetId!, before, who);
        break;
      case 'group_created':
        await this.groups.remove(orgId, c.targetId!, who);
        break;
      case 'checklist_updated':
        await this.checklists.update(
          orgId,
          actor.userId ?? '',
          actor.role,
          c.targetId!,
          before,
          actor.via === 'mcp' ? 'mcp' : 'web',
        );
        break;
      case 'checklist_created':
        await this.checklists.remove(
          orgId,
          actor.userId ?? '',
          actor.role,
          c.targetId!,
          actor.via === 'mcp' ? 'mcp' : 'web',
        );
        break;
      case 'chains_switched': {
        const ids = (before.templateIds as string[]) ?? [];
        if (ids.length)
          await this.db
            .update(processTemplates)
            .set({ active: before.active === true, updatedAt: new Date() })
            .where(
              and(
                eq(processTemplates.organizationId, orgId),
                inArray(processTemplates.id, ids),
              ),
            );
        await writeSetupChange(this.db, orgId, who, {
          action: 'chains_switched',
          scope: 'bulk',
          targetId: c.targetId,
          targetName: c.targetName,
          before: after,
          after: before,
          effects: undoOf,
        });
        break;
      }
      case 'chains_moved': {
        const map = (before.groupIds as Record<string, string[]>) ?? {};
        for (const [id, groupIds] of Object.entries(map))
          await this.db
            .update(processTemplates)
            .set({ groupIds, updatedAt: new Date() })
            .where(
              and(
                eq(processTemplates.id, id),
                eq(processTemplates.organizationId, orgId),
              ),
            );
        await writeSetupChange(this.db, orgId, who, {
          action: 'chains_moved',
          scope: 'bulk',
          before: after,
          after: before,
          effects: undoOf,
        });
        break;
      }
      case 'chain_copied':
      case 'group_copied': {
        const chainIds =
          c.action === 'chain_copied'
            ? [c.targetId!]
            : ((after.templateIds as string[]) ?? []);
        await this.assertCopiesUntouched(orgId, chainIds);
        const now = new Date();
        if (chainIds.length)
          await this.db
            .update(processTemplates)
            .set({ deletedAt: now, active: false, updatedAt: now })
            .where(
              and(
                eq(processTemplates.organizationId, orgId),
                inArray(processTemplates.id, chainIds),
              ),
            );
        if (c.action === 'group_copied') {
          const checklistIds = (after.checklistIds as string[]) ?? [];
          if (checklistIds.length)
            await this.db
              .update(checklistTemplates)
              .set({ deletedAt: now, active: false, updatedAt: now })
              .where(
                and(
                  eq(checklistTemplates.organizationId, orgId),
                  inArray(checklistTemplates.id, checklistIds),
                ),
              );
          // Children first, so none is moved up under a group being removed.
          for (const id of [...((after.groupIds as string[]) ?? [])].reverse())
            await this.groups.remove(orgId, id).catch(() => undefined);
        }
        await writeSetupChange(this.db, orgId, who, {
          action: c.action,
          scope: c.scope,
          targetId: c.targetId,
          targetName: c.targetName,
          before: after,
          after: null,
          effects: undoOf,
        });
        break;
      }
      default:
        throw new TeError('history.notUndoable');
    }
    await this.db
      .update(processTemplateChanges)
      .set({ undoneAt: new Date() })
      .where(eq(processTemplateChanges.id, c.id));
    return { ok: true };
  }

  /** A copy can go away only while it is off and nothing ever ran in it. */
  private async assertCopiesUntouched(orgId: string, chainIds: string[]) {
    if (!chainIds.length) return;
    const on = await this.db
      .select({ id: processTemplates.id })
      .from(processTemplates)
      .where(
        and(
          inArray(processTemplates.id, chainIds),
          eq(processTemplates.active, true),
          isNull(processTemplates.deletedAt),
        ),
      );
    const [ran] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          inArray(processInstances.templateId, chainIds),
        ),
      );
    if (on.length || (ran?.n ?? 0) > 0) throw new TeError('history.copyInUse');
  }
}
