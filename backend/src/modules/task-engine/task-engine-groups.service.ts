import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { opsForms } from '../../core/database/schema/operations.js';
import {
  checklistTemplates,
  processTemplates,
  workGroups,
} from '../../core/database/schema/task_engine.js';
import { groupPaths, makesLoop, sortGroupIds } from './utils/groups.util.js';
import { scopeFor, type GroupScope } from './utils/group-scope.util.js';
import {
  changedKeys,
  writeSetupChange,
  type ChangeWho,
} from './utils/change-log.util.js';
import { TeError } from './i18n/translate.js';

export interface GroupInput {
  name?: string;
  color?: string | null;
  parentId?: string | null;
  sortOrder?: number;
}

type Group = typeof workGroups.$inferSelect;

const COLOR = /^[a-z]{2,16}$/;

/**
 * Owner groups (docs/task-engine-chains-groups-plan.md): the owner's own way of
 * sorting chains and checklists. A group means whatever the owner wants —
 * department, plant, branch, customer. Deleting one never deletes work.
 */
@Injectable()
export class TaskEngineGroupsService {
  constructor(private readonly dbService: DatabaseService) {}

  private get db() {
    return this.dbService.db;
  }

  private async rows(orgId: string): Promise<Group[]> {
    return this.db
      .select()
      .from(workGroups)
      .where(
        and(eq(workGroups.organizationId, orgId), isNull(workGroups.deletedAt)),
      )
      .orderBy(asc(workGroups.sortOrder), asc(workGroups.name));
  }

  /** Every group with its path ("Factory › Cutting") and how much work is in it. */
  async list(orgId: string) {
    const [groups, chains, checklists] = await Promise.all([
      this.rows(orgId),
      this.db
        .select({ groupIds: processTemplates.groupIds })
        .from(processTemplates)
        .where(
          and(
            eq(processTemplates.organizationId, orgId),
            isNull(processTemplates.deletedAt),
          ),
        ),
      this.db
        .select({ groupIds: checklistTemplates.groupIds })
        .from(checklistTemplates)
        .where(
          and(
            eq(checklistTemplates.organizationId, orgId),
            isNull(checklistTemplates.deletedAt),
          ),
        ),
    ]);
    const count = (list: { groupIds: string[] }[], id: string) =>
      list.filter((r) => (r.groupIds ?? []).includes(id)).length;
    const paths = groupPaths(groups);
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      color: g.color,
      parentId: g.parentId,
      sortOrder: g.sortOrder,
      path: paths.get(g.id) ?? g.name,
      chains: count(chains, g.id),
      checklists: count(checklists, g.id),
    }));
  }

  /**
   * A group filter (G3): the group with its sub-groups, or "none". Null / empty
   * = no filter; an unknown group is refused.
   */
  async scope(
    orgId: string,
    groupId: string | null | undefined,
  ): Promise<GroupScope | null> {
    if (!groupId) return null;
    const s = scopeFor(await this.rows(orgId), groupId);
    if (!s) throw new TeError('group.notFound', {}, 'notFound');
    return s;
  }

  async create(orgId: string, input: GroupInput, who?: ChangeWho) {
    const groups = await this.rows(orgId);
    const values = this.clean(groups, null, input, true);
    const [row] = await this.db
      .insert(workGroups)
      .values({
        organizationId: orgId,
        name: values.name!,
        color: values.color ?? null,
        parentId: values.parentId ?? null,
        sortOrder:
          values.sortOrder ??
          Math.max(0, ...groups.map((g) => g.sortOrder)) + 10,
      })
      .returning({ id: workGroups.id });
    if (who)
      await writeSetupChange(this.db, orgId, who, {
        action: 'group_created',
        scope: 'group',
        targetId: row.id,
        targetName: values.name!,
        after: { ...values },
      });
    return this.one(orgId, row.id);
  }

  async update(orgId: string, id: string, input: GroupInput, who?: ChangeWho) {
    const groups = await this.rows(orgId);
    const existing = groups.find((g) => g.id === id);
    if (!existing) throw new TeError('group.notFound', {}, 'notFound');
    const values = this.clean(groups, existing, input, false);
    await this.db
      .update(workGroups)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(workGroups.id, id));
    const diff = changedKeys(existing, { ...existing, ...definedOnly(values) }, [
      'name',
      'color',
      'parentId',
      'sortOrder',
    ]);
    if (who && diff)
      await writeSetupChange(this.db, orgId, who, {
        action: 'group_updated',
        scope: 'group',
        targetId: id,
        targetName: values.name ?? existing.name,
        ...diff,
      });
    return this.one(orgId, id);
  }

  /** Soft delete: out of every chain and checklist; sub-groups move up a level. */
  async remove(orgId: string, id: string, who?: ChangeWho) {
    const groups = await this.rows(orgId);
    const existing = groups.find((g) => g.id === id);
    if (!existing) throw new TeError('group.notFound', {}, 'notFound');
    const now = new Date();
    const drop = sql`coalesce((select jsonb_agg(x) from jsonb_array_elements_text(group_ids) x where x <> ${id}), '[]'::jsonb)`;
    const has = sql`group_ids @> ${JSON.stringify([id])}::jsonb`;
    await this.db.transaction(async (tx) => {
      await tx
        .update(workGroups)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(workGroups.id, id));
      await tx
        .update(workGroups)
        .set({ parentId: existing.parentId, updatedAt: now })
        .where(
          and(
            eq(workGroups.organizationId, orgId),
            eq(workGroups.parentId, id),
          ),
        );
      await tx
        .update(processTemplates)
        .set({ groupIds: drop })
        .where(and(eq(processTemplates.organizationId, orgId), has));
      await tx
        .update(checklistTemplates)
        .set({ groupIds: drop })
        .where(and(eq(checklistTemplates.organizationId, orgId), has));
      // G3: forms and delegations can sit in groups too.
      await tx
        .update(opsForms)
        .set({ groupIds: drop })
        .where(and(eq(opsForms.organizationId, orgId), has));
      await tx.execute(sql`
        UPDATE tasks SET metadata = jsonb_set(metadata, '{groupIds}',
          coalesce((select jsonb_agg(x) from jsonb_array_elements_text(metadata->'groupIds') x where x <> ${id}), '[]'::jsonb))
        WHERE organization_id = ${orgId}
          AND jsonb_typeof(metadata->'groupIds') = 'array'
          AND metadata->'groupIds' ? ${id}`);
    });
    if (who)
      await writeSetupChange(this.db, orgId, who, {
        action: 'group_deleted',
        scope: 'group',
        targetId: id,
        targetName: existing.name,
        before: {
          name: existing.name,
          color: existing.color,
          parentId: existing.parentId,
        },
      });
    return { ok: true };
  }

  /** Group ids sent on a chain or checklist: each must be one of the org's groups. */
  async cleanIds(orgId: string, sent: unknown): Promise<string[]> {
    if (!Array.isArray(sent)) throw new TeError('group.idsNotList');
    const groups = await this.rows(orgId);
    const { ids, unknown } = sortGroupIds(
      sent,
      new Set(groups.map((g) => g.id)),
    );
    if (unknown.length)
      throw new TeError('group.unknownIds', { list: unknown.join(', ') });
    return ids;
  }

  private async one(orgId: string, id: string) {
    const all = await this.list(orgId);
    const row = all.find((g) => g.id === id);
    if (!row) throw new TeError('group.notFound', {}, 'notFound');
    return row;
  }

  private clean(
    groups: Group[],
    existing: Group | null,
    input: GroupInput,
    creating: boolean,
  ) {
    const out: Partial<typeof workGroups.$inferInsert> = {};
    if (input.name !== undefined || creating) {
      const name = String(input.name ?? '')
        .trim()
        .replace(/\s+/g, ' ');
      if (!name) throw new TeError('group.nameRequired');
      if (name.length > 80) throw new TeError('group.nameTooLong');
      out.name = name;
    }
    if (input.color !== undefined) {
      const color = input.color ? String(input.color).trim() : '';
      if (color && !COLOR.test(color)) throw new TeError('group.badColor');
      out.color = color || null;
    }
    if (input.parentId !== undefined) {
      const parentId = input.parentId || null;
      if (parentId && !groups.some((g) => g.id === parentId))
        throw new TeError('group.notFound', {}, 'notFound');
      if (existing && makesLoop(groups, existing.id, parentId))
        throw new TeError('group.parentLoop');
      out.parentId = parentId;
    }
    if (input.sortOrder !== undefined) {
      const n = Math.round(Number(input.sortOrder));
      if (!Number.isFinite(n)) throw new TeError('group.badOrder');
      out.sortOrder = n;
    }
    // Two groups side by side with one name would be impossible to tell apart.
    const name = out.name ?? existing?.name;
    const parentId =
      out.parentId !== undefined ? out.parentId : (existing?.parentId ?? null);
    if (
      name &&
      groups.some(
        (g) =>
          g.id !== existing?.id &&
          (g.parentId ?? null) === parentId &&
          g.name.toLowerCase() === name.toLowerCase(),
      )
    )
      throw new TeError('group.nameTaken', { name });
    return out;
  }
}
