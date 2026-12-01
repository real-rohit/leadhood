import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsForms,
  type OpsFormAudience,
} from '../../core/database/schema/operations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  processTemplates,
  type ProcessEntryPoint,
} from '../../core/database/schema/task_engine.js';
import {
  audienceWith,
  buildEntryPointViews,
  outsideFormAudience,
  type EntryPointView,
} from './utils/entry-points.util.js';

/** One configured entry point as the owner sees it, with why it may not be active. */
export interface EntryPointSetup extends ProcessEntryPoint {
  formName: string | null;
  active: boolean;
  /** Why it is not active (chain off, form missing / not published, people kept out). */
  problems: string[];
  /** People / roles the form's audience keeps out, so the button will not show for them. */
  needsAudience: { roles: string[]; userIds: string[] } | null;
  /** The form audience that would let them in; null when it cannot hold them. */
  canAddToAudience: OpsFormAudience | null;
}

/** The "Shuru karo" buttons on the Tasks page: owner-set per chain (entry-points plan). */
@Injectable()
export class TaskEngineEntryPointsService {
  constructor(private readonly dbService: DatabaseService) {}

  async forUser(
    orgId: string,
    userId: string,
    role: string | null,
  ): Promise<EntryPointView[]> {
    const db = this.dbService.db;
    const chains = (
      await db
        .select({
          id: processTemplates.id,
          entryPoints: processTemplates.entryPoints,
        })
        .from(processTemplates)
        .where(
          and(
            eq(processTemplates.organizationId, orgId),
            eq(processTemplates.active, true),
          ),
        )
    ).filter((c) => (c.entryPoints ?? []).length);
    if (!chains.length) return [];
    const formIds = [
      ...new Set(chains.flatMap((c) => c.entryPoints.map((e) => e.formId))),
    ];
    const forms = await db
      .select({
        id: opsForms.id,
        name: opsForms.name,
        status: opsForms.status,
        audience: opsForms.audience,
      })
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          isNull(opsForms.deletedAt),
          inArray(opsForms.id, formIds),
        ),
      );
    return buildEntryPointViews(chains, forms, role, userId);
  }

  /** The owner view of a chain's entry points, each with what stops it from working. */
  async describe(
    orgId: string,
    template: { active: boolean; entryPoints: ProcessEntryPoint[] },
  ): Promise<(EntryPointSetup & { formId: string })[]> {
    const list = template.entryPoints ?? [];
    if (!list.length) return [];
    const db = this.dbService.db;
    const [forms, members] = await Promise.all([
      db
        .select({
          id: opsForms.id,
          name: opsForms.name,
          status: opsForms.status,
          audience: opsForms.audience,
        })
        .from(opsForms)
        .where(
          and(
            eq(opsForms.organizationId, orgId),
            isNull(opsForms.deletedAt),
            inArray(
              opsForms.id,
              list.map((e) => e.formId),
            ),
          ),
        ),
      db
        .select({
          id: organizationMemberships.userId,
          role: organizationMemberships.role,
        })
        .from(organizationMemberships)
        .where(eq(organizationMemberships.organizationId, orgId)),
    ]);
    return list.map((e) => {
      const form = forms.find((f) => f.id === e.formId);
      const problems: string[] = [];
      if (!template.active) problems.push('The chain is switched off');
      if (!form) problems.push('The form no longer exists');
      else if (form.status !== 'published')
        problems.push('The form is not published');
      const out = form
        ? outsideFormAudience(
            e,
            form.audience,
            members.map((m) => ({ id: m.id, role: String(m.role) })),
          )
        : { roles: [], userIds: [] };
      const needs = out.roles.length || out.userIds.length ? out : null;
      if (needs)
        problems.push(
          "Some people are not in the form's audience, so the button does not show for them",
        );
      return {
        ...e,
        formName: form?.name ?? null,
        active: problems.length === 0,
        problems,
        needsAudience: needs,
        canAddToAudience:
          needs && form ? audienceWith(form.audience, needs) : null,
      };
    });
  }
}
