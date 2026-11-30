import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  platformTemplateAssignments,
  platformTemplates,
  platformTemplateVersions,
} from '../../core/database/schema/platform_templates.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { PlatformAccessLogService } from './platform-access-log.service.js';
import {
  templateArea,
  templateAreas,
  type ResolvedTemplateArea,
} from './template-areas.js';
import {
  bestObject,
  currentValues,
  detectOverrides,
  extractCreatedId,
  findRecord,
  nextApplied,
  planPush,
  sanitizePayload,
  unknownFields,
  type PushPlan,
  type TemplateMode,
} from './template-plan.util.js';

type Obj = Record<string, unknown>;

/**
 * Runs one MCP tool in one org as the Super Admin and returns its data (throws on a tool error).
 * Bound to McpExecutorService in PlatformControlModule; a fake in the specs.
 */
export interface TemplateToolRunner {
  run(organizationId: string, userId: string, tool: string, args: Obj): Promise<unknown>;
}
export const TEMPLATE_TOOL_RUNNER = Symbol('TEMPLATE_TOOL_RUNNER');

export type PushTarget = { organizationIds?: string[]; all?: boolean };

export type OrgPushResult = {
  organizationId: string;
  organizationName?: string;
  op: PushPlan['op'] | 'skip';
  /** What the org had before this push (null = it had nothing from this template): undo goes back to it. */
  fromVersion: number | null;
  fromMode: TemplateMode | null;
  changes: string[];
  kept: string[];
  mode: TemplateMode;
  version: number;
  ok: boolean;
  error?: string;
};

/** The org's state before a push (undo target). A failed or detached row counts as nothing. */
function before(existing: { version: number; mode: string; status: string } | null | undefined) {
  const had = existing && existing.status === 'active';
  return {
    fromVersion: had ? existing!.version : null,
    fromMode: had ? ((existing!.mode === 'linked' ? 'linked' : 'copy') as TemplateMode) : null,
  };
}

@Injectable()
export class PlatformTemplatesService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(TEMPLATE_TOOL_RUNNER) private readonly runner: TemplateToolRunner,
    @Optional() private readonly accessLog?: PlatformAccessLogService,
  ) {}

  // ---------------------------------------------------------------- areas

  areas() {
    return templateAreas().map((a) => ({
      key: a.key,
      label: a.label,
      group: a.group,
      kind: a.kind,
      fields: a.fields,
      tools: { create: a.create ?? null, update: a.update, read: a.get ?? a.list ?? null },
    }));
  }

  private area(key: string): ResolvedTemplateArea {
    const a = templateArea(key);
    if (!a) throw new BadRequestException('Unknown template area.');
    return a;
  }

  // ---------------------------------------------------------------- library

  async list(opts: { area?: string; includeArchived?: boolean } = {}) {
    const where = [];
    if (opts.area) where.push(eq(platformTemplates.area, opts.area));
    if (!opts.includeArchived) where.push(isNull(platformTemplates.archivedAt));
    const rows = await this.db.db
      .select()
      .from(platformTemplates)
      .where(where.length ? and(...where) : undefined)
      .orderBy(asc(platformTemplates.area), asc(platformTemplates.name));
    if (!rows.length) return { templates: [] };
    const usage = await this.db.db
      .select({
        templateId: platformTemplateAssignments.templateId,
        version: platformTemplateAssignments.version,
        mode: platformTemplateAssignments.mode,
        status: platformTemplateAssignments.status,
        n: sql<number>`count(*)::int`,
      })
      .from(platformTemplateAssignments)
      .where(inArray(platformTemplateAssignments.templateId, rows.map((r) => r.id)))
      .groupBy(
        platformTemplateAssignments.templateId,
        platformTemplateAssignments.version,
        platformTemplateAssignments.mode,
        platformTemplateAssignments.status,
      );
    return {
      templates: rows.map((t) => {
        const mine = usage.filter((u) => u.templateId === t.id);
        const count = (f: (u: (typeof mine)[number]) => boolean) =>
          mine.filter(f).reduce((s, u) => s + Number(u.n), 0);
        return {
          ...t,
          areaLabel: templateArea(t.area)?.label ?? t.area,
          tenants: count(() => true),
          linked: count((u) => u.mode === 'linked' && u.status === 'active'),
          behind: count((u) => u.status === 'active' && u.version !== t.currentVersion),
          failed: count((u) => u.status === 'failed'),
        };
      }),
    };
  }

  async get(templateId: string) {
    const [t] = await this.db.db
      .select()
      .from(platformTemplates)
      .where(eq(platformTemplates.id, templateId))
      .limit(1);
    if (!t) throw new NotFoundException('Template not found.');
    const versions = await this.db.db
      .select()
      .from(platformTemplateVersions)
      .where(eq(platformTemplateVersions.templateId, templateId))
      .orderBy(desc(platformTemplateVersions.version));
    const assignments = await this.db.db
      .select({
        id: platformTemplateAssignments.id,
        organizationId: platformTemplateAssignments.organizationId,
        organizationName: organizationNameSql,
        mode: platformTemplateAssignments.mode,
        version: platformTemplateAssignments.version,
        targetId: platformTemplateAssignments.targetId,
        overrides: platformTemplateAssignments.overrides,
        status: platformTemplateAssignments.status,
        error: platformTemplateAssignments.error,
        lastAppliedAt: platformTemplateAssignments.lastAppliedAt,
      })
      .from(platformTemplateAssignments)
      .innerJoin(organizations, eq(organizations.id, platformTemplateAssignments.organizationId))
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(eq(platformTemplateAssignments.templateId, templateId))
      .orderBy(organizationNameSql);
    const area = templateArea(t.area);
    return {
      template: { ...t, areaLabel: area?.label ?? t.area, kind: area?.kind ?? 'item' },
      fields: area?.fields ?? [],
      versions,
      assignments,
    };
  }

  private async version(templateId: string, version: number) {
    const [v] = await this.db.db
      .select()
      .from(platformTemplateVersions)
      .where(
        and(
          eq(platformTemplateVersions.templateId, templateId),
          eq(platformTemplateVersions.version, version),
        ),
      )
      .limit(1);
    if (!v) throw new NotFoundException('Template version not found.');
    return v;
  }

  /** Create a template (version 1) or save a new version of one (it becomes current). */
  async save(
    userId: string,
    input: {
      templateId?: string;
      area?: string;
      name?: string;
      description?: string | null;
      payload: unknown;
      note?: string | null;
    },
  ) {
    if (input.templateId) {
      const [t] = await this.db.db
        .select()
        .from(platformTemplates)
        .where(eq(platformTemplates.id, input.templateId))
        .limit(1);
      if (!t) throw new NotFoundException('Template not found.');
      const area = this.area(t.area);
      const payload = sanitizePayload(area, input.payload);
      if (!Object.keys(payload).length)
        throw new BadRequestException('The template has no fields this area knows.');
      const [{ max }] = await this.db.db
        .select({ max: sql<number>`coalesce(max(${platformTemplateVersions.version}), 0)::int` })
        .from(platformTemplateVersions)
        .where(eq(platformTemplateVersions.templateId, t.id));
      const next = Number(max) + 1;
      await this.db.db.insert(platformTemplateVersions).values({
        templateId: t.id,
        version: next,
        payload,
        note: input.note ?? null,
        createdBy: userId,
      });
      await this.db.db
        .update(platformTemplates)
        .set({
          currentVersion: next,
          updatedAt: new Date(),
          ...(input.name ? { name: input.name.slice(0, 160) } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
        })
        .where(eq(platformTemplates.id, t.id));
      return { templateId: t.id, version: next, ignoredFields: unknownFields(area, input.payload) };
    }
    const area = this.area(String(input.area || ''));
    const name = String(input.name || '').trim();
    if (!name) throw new BadRequestException('Give the template a name.');
    const payload = sanitizePayload(area, input.payload);
    if (!Object.keys(payload).length)
      throw new BadRequestException('The template has no fields this area knows.');
    const [t] = await this.db.db
      .insert(platformTemplates)
      .values({
        area: area.key,
        name: name.slice(0, 160),
        description: input.description ?? null,
        currentVersion: 1,
        createdBy: userId,
      })
      .returning();
    await this.db.db.insert(platformTemplateVersions).values({
      templateId: t.id,
      version: 1,
      payload,
      note: input.note ?? null,
      createdBy: userId,
    });
    return { templateId: t.id, version: 1, ignoredFields: unknownFields(area, input.payload) };
  }

  async archive(templateId: string, archived = true) {
    await this.db.db
      .update(platformTemplates)
      .set({ archivedAt: archived ? new Date() : null, updatedAt: new Date() })
      .where(eq(platformTemplates.id, templateId));
    return { ok: true };
  }

  /** Read a record / the settings of an org and keep its template fields (to start a template from it). */
  async capture(
    userId: string,
    input: { area: string; organizationId: string; targetId?: string },
  ) {
    const area = this.area(input.area);
    const record = await this.readCurrent(area, input.organizationId, userId, input.targetId ?? null);
    if (!record) throw new NotFoundException('Nothing to copy in that organization.');
    return { area: area.key, payload: sanitizePayload(area, record) };
  }

  // ---------------------------------------------------------------- reading an org

  private async readCurrent(
    area: ResolvedTemplateArea,
    organizationId: string,
    userId: string,
    targetId: string | null,
  ): Promise<Obj | null> {
    if (area.kind === 'settings') {
      if (!area.get) return null;
      const data = await this.runner.run(organizationId, userId, area.get, {});
      return bestObject(data, area.fields);
    }
    if (!targetId) return null;
    if (area.get && area.getIdArg) {
      try {
        const data = await this.runner.run(organizationId, userId, area.get, {
          [area.getIdArg]: targetId,
        });
        return findRecord(data, targetId) ?? bestObject(data, area.fields);
      } catch {
        return null; // gone (deleted in the org): the next push makes it again
      }
    }
    if (area.list) {
      const data = await this.runner.run(organizationId, userId, area.list, {});
      return findRecord(data, targetId);
    }
    return null;
  }

  // ---------------------------------------------------------------- push / preview

  private async targetOrgs(target: PushTarget) {
    const base = this.db.db
      .select({ id: organizations.id, name: organizationNameSql })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id));
    if (target.all) return base.where(isNull(organizations.deletedAt));
    const ids = [...new Set((target.organizationIds ?? []).filter(Boolean))];
    if (!ids.length) throw new BadRequestException('Pick at least one organization.');
    return base.where(and(inArray(organizations.id, ids), isNull(organizations.deletedAt)));
  }

  private async assignment(templateId: string, organizationId: string) {
    const [a] = await this.db.db
      .select()
      .from(platformTemplateAssignments)
      .where(
        and(
          eq(platformTemplateAssignments.templateId, templateId),
          eq(platformTemplateAssignments.organizationId, organizationId),
        ),
      )
      .limit(1);
    return a ?? null;
  }

  /** The plan for one org, read-only. */
  private async planFor(
    area: ResolvedTemplateArea,
    templateId: string,
    organizationId: string,
    userId: string,
    payload: Obj,
    mode: TemplateMode,
    force: boolean,
  ) {
    const existing = await this.assignment(templateId, organizationId);
    const targetId = area.kind === 'item' ? existing?.targetId ?? null : null;
    const record = await this.readCurrent(area, organizationId, userId, targetId);
    const hasTarget = area.kind === 'settings' || !!record;
    const current = currentValues(record, Object.keys(payload));
    const plan = planPush({
      kind: area.kind,
      payload,
      hasTarget,
      // A copy re-push and a first push replace everything; a linked update keeps overrides.
      applied:
        existing && existing.status !== 'detached' && mode === 'linked' && existing.mode === 'linked'
          ? (existing.appliedPayload as Obj)
          : undefined,
      current,
      force,
    });
    return { existing, plan, targetId: hasTarget ? targetId : null };
  }

  async preview(
    userId: string,
    templateId: string,
    input: PushTarget & { mode?: TemplateMode; version?: number; force?: boolean },
  ) {
    const { t, area, version, payload } = await this.loadForPush(templateId, input.version);
    const mode: TemplateMode = input.mode === 'linked' ? 'linked' : 'copy';
    const orgs = await this.targetOrgs(input);
    const results: OrgPushResult[] = [];
    for (const org of orgs) {
      try {
        const { plan, existing } = await this.planFor(area, t.id, org.id, userId, payload, mode, !!input.force);
        results.push({
          organizationId: org.id,
          organizationName: org.name,
          ...before(existing),
          op: plan.op,
          changes: plan.changes,
          kept: plan.kept,
          mode,
          version,
          ok: true,
        });
      } catch (err: any) {
        results.push({
          organizationId: org.id,
          organizationName: org.name,
          fromVersion: null,
          fromMode: null,
          op: 'skip',
          changes: [],
          kept: [],
          mode,
          version,
          ok: false,
          error: err?.message || 'Could not read the organization.',
        });
      }
    }
    return { templateId: t.id, area: area.key, version, mode, payload, results };
  }

  private async loadForPush(templateId: string, version?: number) {
    const [t] = await this.db.db
      .select()
      .from(platformTemplates)
      .where(eq(platformTemplates.id, templateId))
      .limit(1);
    if (!t) throw new NotFoundException('Template not found.');
    if (t.archivedAt) throw new BadRequestException('This template is archived.');
    const area = this.area(t.area);
    const v = await this.version(t.id, version ?? t.currentVersion);
    return { t, area, version: v.version, payload: sanitizePayload(area, v.payload) };
  }

  /** Apply a template version to one, many or all orgs. Each org on its own: one failure stops nothing. */
  async push(
    userId: string,
    templateId: string,
    input: PushTarget & { mode?: TemplateMode; version?: number; force?: boolean },
  ) {
    const { t, area, version, payload } = await this.loadForPush(templateId, input.version);
    const mode: TemplateMode = input.mode === 'linked' ? 'linked' : 'copy';
    const orgs = await this.targetOrgs(input);
    const results: OrgPushResult[] = [];
    for (const org of orgs) {
      results.push(
        await this.applyOne(userId, t, area, org, payload, version, mode, !!input.force),
      );
    }
    return {
      templateId: t.id,
      version,
      mode,
      applied: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  }

  private async applyOne(
    userId: string,
    t: typeof platformTemplates.$inferSelect,
    area: ResolvedTemplateArea,
    org: { id: string; name: string },
    payload: Obj,
    version: number,
    mode: TemplateMode,
    force: boolean,
  ): Promise<OrgPushResult> {
    let plan: PushPlan | null = null;
    let existing: typeof platformTemplateAssignments.$inferSelect | null = null;
    try {
      const p = await this.planFor(area, t.id, org.id, userId, payload, mode, force);
      plan = p.plan;
      existing = p.existing;
      let targetId = p.targetId;
      const confirm = (tool: string) => (area.confirmTools.includes(tool) ? { confirm: true } : {});
      if (plan.op === 'create') {
        const data = await this.runner.run(org.id, userId, area.create!, {
          ...plan.args,
          ...confirm(area.create!),
        });
        targetId = extractCreatedId(data);
      } else if (Object.keys(plan.args).length) {
        await this.runner.run(org.id, userId, area.update, {
          ...plan.args,
          ...(area.updateIdArg && targetId ? { [area.updateIdArg]: targetId } : {}),
          ...confirm(area.update),
        });
      }
      const applied = nextApplied(plan, existing?.appliedPayload as Obj | undefined);
      const values = {
        mode,
        version,
        targetId,
        appliedPayload: applied,
        overrides: plan.kept,
        status: 'active',
        error: null,
        appliedBy: userId,
        lastAppliedAt: new Date(),
      };
      if (existing) {
        await this.db.db
          .update(platformTemplateAssignments)
          .set(values)
          .where(eq(platformTemplateAssignments.id, existing.id));
      } else {
        await this.db.db
          .insert(platformTemplateAssignments)
          .values({ templateId: t.id, organizationId: org.id, ...values });
      }
      await this.accessLog?.record({
        organizationId: org.id,
        actorUserId: userId,
        channel: 'template',
        action: existing ? 'template.update' : 'template.push',
        metadata: {
          templateId: t.id,
          templateName: t.name,
          area: area.key,
          areaLabel: area.label,
          version,
          mode,
          op: plan.op,
          changes: plan.changes,
          kept: plan.kept,
        },
      });
      return {
        organizationId: org.id,
        organizationName: org.name,
        ...before(existing),
        op: plan.op,
        changes: plan.changes,
        kept: plan.kept,
        mode,
        version,
        ok: true,
      };
    } catch (err: any) {
      const message = String(err?.message || 'Push failed').slice(0, 500);
      if (existing) {
        await this.db.db
          .update(platformTemplateAssignments)
          .set({ status: 'failed', error: message })
          .where(eq(platformTemplateAssignments.id, existing.id));
      } else {
        await this.db.db
          .insert(platformTemplateAssignments)
          .values({
            templateId: t.id,
            organizationId: org.id,
            mode,
            version,
            status: 'failed',
            error: message,
            appliedBy: userId,
          })
          .onConflictDoNothing();
      }
      await this.accessLog?.record({
        organizationId: org.id,
        actorUserId: userId,
        channel: 'template',
        action: 'template.push',
        success: false,
        metadata: { templateId: t.id, templateName: t.name, area: area.key, version, error: message },
      });
      return {
        organizationId: org.id,
        organizationName: org.name,
        ...before(existing),
        op: plan?.op ?? 'skip',
        changes: [],
        kept: [],
        mode,
        version,
        ok: false,
        error: message,
      };
    }
  }

  /** Bring every linked tenant to the template's current version (after a save or a roll back). */
  async syncLinked(userId: string, templateId: string, opts: { dryRun?: boolean; version?: number } = {}) {
    const linked = await this.db.db
      .select({ organizationId: platformTemplateAssignments.organizationId })
      .from(platformTemplateAssignments)
      .where(
        and(
          eq(platformTemplateAssignments.templateId, templateId),
          eq(platformTemplateAssignments.mode, 'linked'),
          inArray(platformTemplateAssignments.status, ['active', 'failed']),
        ),
      );
    if (!linked.length) return { templateId, dryRun: !!opts.dryRun, applied: 0, failed: 0, results: [] };
    const input = {
      organizationIds: linked.map((l) => l.organizationId),
      mode: 'linked' as const,
      version: opts.version,
    };
    if (opts.dryRun) {
      const p = await this.preview(userId, templateId, input);
      return { templateId, dryRun: true, applied: 0, failed: 0, results: p.results };
    }
    return { dryRun: false, ...(await this.push(userId, templateId, input)) };
  }

  /** Point the template back at an older version and re-sync the linked tenants. */
  async rollback(userId: string, templateId: string, version: number, opts: { dryRun?: boolean } = {}) {
    await this.version(templateId, version);
    if (opts.dryRun) {
      // What going back would do in each linked tenant; nothing is written.
      const sync = await this.syncLinked(userId, templateId, { dryRun: true, version });
      return { templateId, currentVersion: version, dryRun: true, sync };
    }
    await this.db.db
      .update(platformTemplates)
      .set({ currentVersion: version, updatedAt: new Date() })
      .where(eq(platformTemplates.id, templateId));
    const sync = await this.syncLinked(userId, templateId);
    return { templateId, currentVersion: version, sync };
  }

  /** Stop following the template in one org (the org keeps what it has). */
  async detach(userId: string, assignmentId: string) {
    const [a] = await this.db.db
      .update(platformTemplateAssignments)
      .set({ mode: 'copy', status: 'detached' })
      .where(eq(platformTemplateAssignments.id, assignmentId))
      .returning();
    if (!a) throw new NotFoundException('Assignment not found.');
    await this.accessLog?.record({
      organizationId: a.organizationId,
      actorUserId: userId,
      channel: 'template',
      action: 'template.detach',
      metadata: { templateId: a.templateId },
    });
    return { ok: true };
  }

  /** Re-read one org and store which fields it changed since the last push. */
  async refreshOverrides(userId: string, assignmentId: string) {
    const [a] = await this.db.db
      .select()
      .from(platformTemplateAssignments)
      .where(eq(platformTemplateAssignments.id, assignmentId))
      .limit(1);
    if (!a) throw new NotFoundException('Assignment not found.');
    const [t] = await this.db.db
      .select({ area: platformTemplates.area })
      .from(platformTemplates)
      .where(eq(platformTemplates.id, a.templateId))
      .limit(1);
    const area = this.area(t.area);
    const applied = (a.appliedPayload || {}) as Obj;
    const record = await this.readCurrent(area, a.organizationId, userId, a.targetId);
    const overrides = record ? detectOverrides(applied, currentValues(record, Object.keys(applied))) : [];
    await this.db.db
      .update(platformTemplateAssignments)
      .set({ overrides })
      .where(eq(platformTemplateAssignments.id, a.id));
    return { assignmentId: a.id, overrides, missing: !record };
  }

  /** Which templates (and versions) an org uses (tenant detail in Platform Control). */
  async forOrg(organizationId: string) {
    return this.db.db
      .select({
        assignmentId: platformTemplateAssignments.id,
        templateId: platformTemplates.id,
        name: platformTemplates.name,
        area: platformTemplates.area,
        currentVersion: platformTemplates.currentVersion,
        version: platformTemplateAssignments.version,
        mode: platformTemplateAssignments.mode,
        status: platformTemplateAssignments.status,
        overrides: platformTemplateAssignments.overrides,
        lastAppliedAt: platformTemplateAssignments.lastAppliedAt,
      })
      .from(platformTemplateAssignments)
      .innerJoin(platformTemplates, eq(platformTemplates.id, platformTemplateAssignments.templateId))
      .where(eq(platformTemplateAssignments.organizationId, organizationId))
      .orderBy(asc(platformTemplates.area), asc(platformTemplates.name));
  }
}
