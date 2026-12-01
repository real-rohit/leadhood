import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { policies } from '../../core/database/schema/policies.js';
import { organizations } from '../../core/database/schema/index.js';
import {
  agentVersions,
  playbookItems,
} from '../../core/database/schema/learning.js';
import {
  DEFAULT_BRAIN_EFFORT,
  DEFAULT_BRAIN_MODEL,
  type LearningActor,
  type LearningActorKind,
} from './contracts.js';
import { logLearningChange, withOrg } from './learning-db.util.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { isOwnerOrAdmin } from './learning-rules.util.js';
import { toVersionView } from './learning-views.util.js';

export type VersionRollout = 'live' | 'shadow' | number;

/** Per-version brain text that has no agent_versions column (F5). */
export interface VersionExtras {
  hardPolicySummary?: string;
  teamContacts?: Array<{ name: string; phone: string; role?: string }>;
}
export const VERSION_EXTRAS_KEY = 'chatBrainV3VersionExtras';
const BRAIN_SETTINGS_KEY = 'chatBrainV3Brain';

/** Extras of this version, else of the nearest parent that has them (pure). */
export function extrasFor(
  map: Record<string, VersionExtras> | null | undefined,
  versionId: string,
  parentOf: (id: string) => string | null | undefined,
): VersionExtras | null {
  const seen = new Set<string>();
  for (let id: string | null | undefined = versionId; id && !seen.has(id); id = parentOf(id)) {
    seen.add(id);
    if (map?.[id]) return map[id];
  }
  return null;
}

/**
 * Keep settings.chatBrainV3Brain (the brain's fallback config and the place the hard-limit summary and
 * team contacts are read from) in step with the live version. Called inside the transaction of every
 * pointer move. No live version or an empty briefing: nothing changes.
 */
export async function syncBrainSettingsTx(tx: any, organizationId: string) {
  const [live] = await tx
    .select()
    .from(agentVersions)
    .where(and(eq(agentVersions.organizationId, organizationId), eq(agentVersions.status, 'live')))
    .limit(1);
  if (!live || !String(live.briefing ?? '').trim()) return;
  const [org] = await tx
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const settings = (org?.settings ?? {}) as Record<string, any>;
  const parents = new Map<string, string | null>();
  if (settings[VERSION_EXTRAS_KEY]) {
    const rows = await tx
      .select({ id: agentVersions.id, parent: agentVersions.parentVersionId })
      .from(agentVersions)
      .where(eq(agentVersions.organizationId, organizationId));
    for (const r of rows) parents.set(r.id, r.parent);
  }
  const extras = extrasFor(settings[VERSION_EXTRAS_KEY], live.id, (id) => parents.get(id));
  const brain = {
    ...(settings[BRAIN_SETTINGS_KEY] ?? {}),
    briefing: live.briefing,
    handbook: (live.handbook ?? []).map((t: any) => ({ topic: t.topic, title: t.title ?? t.topic, body: t.body })),
    ...(extras?.hardPolicySummary !== undefined ? { hardPolicySummary: extras.hardPolicySummary } : {}),
    ...(extras?.teamContacts !== undefined ? { teamContacts: extras.teamContacts } : {}),
    source: 'agent_version',
    versionId: `agent_version:${live.id}`,
  };
  await tx
    .update(organizations)
    .set({
      settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{chatBrainV3Brain}', ${JSON.stringify(brain)}::text::jsonb)`,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, organizationId));
}

/** Store one version's extras (inside the caller's transaction). */
export async function saveVersionExtrasTx(tx: any, organizationId: string, versionId: string, extras: VersionExtras) {
  await tx
    .update(organizations)
    .set({
      settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{chatBrainV3VersionExtras}',
        coalesce(${organizations.settings}->'chatBrainV3VersionExtras', '{}'::jsonb) || jsonb_build_object(${versionId}::text, ${JSON.stringify(extras)}::text::jsonb))`,
    })
    .where(eq(organizations.id, organizationId));
}

export interface VersionChange {
  authorKind: LearningActorKind;
  authorId: string | null;
  approverId?: string | null;
  candidateId?: string | null;
  changeSummary: string;
  addItemIds?: string[];
  removeItemIds?: string[];
  addFacts?: Array<{ key: string; value: string }>;
  /**
   * Replace the policy version list. Default: the active version of every active policy in the policy
   * store (P3) at the moment the snapshot is made.
   */
  policyVersionIds?: string[];
  briefing?: string;
  handbook?: Array<{ topic: string; title: string; body: string }>;
  businessFacts?: Array<{ key: string; value: string }>;
  model?: string;
  effort?: string;
  /**
   * F5: the hard-limit summary and team contacts this version gives the brain (kept per version in
   * settings.chatBrainV3VersionExtras; agent_versions has no column for them). Omitted = inherited.
   */
  extras?: VersionExtras;
  /** 'live' = 100 %; a number = that share of conversations, the rest on the version it replaces. */
  rollout: VersionRollout;
  evaluationId?: string | null;
  evalScore?: number | null;
}

/** A person (owner / admin) may move the live pointer; an AI never. */
function assertCanMovePointer(actor: LearningActor) {
  if (actor.kind === 'ai' || !actor.userId)
    throw new ForbiddenException(
      'Only a person can approve, reject or roll back what the AI learns. Open AI training in Leadhood.',
    );
  if (!isOwnerOrAdmin(actor.role))
    throw new ForbiddenException(
      'Only the owner or an admin can change which AI version is live',
    );
}

/**
 * agent_versions: every approved change makes a new full snapshot (briefing, handbook, facts, example and
 * active item ids, policy version ids, model, effort). One live pointer per org (unique index); a
 * partial rollout keeps the replaced version as `fallback_version_id` for the other conversations.
 * Rollback = move the pointer to an earlier version. Every move is in audit_logs and the ledger.
 */
@Injectable()
export class LearningVersionsService {
  constructor(private readonly database: DatabaseService) {}

  /** Make the next version inside the caller's transaction (already scoped by withOrg). */
  async createVersionTx(
    tx: any,
    organizationId: string,
    change: VersionChange,
  ) {
    const [live] = await tx
      .select()
      .from(agentVersions)
      .where(
        and(
          eq(agentVersions.organizationId, organizationId),
          eq(agentVersions.status, 'live'),
        ),
      )
      .limit(1);
    const base = live ?? null;
    const remove = new Set(change.removeItemIds ?? []);
    const active = [
      ...new Set([
        ...(base?.activeItemIds ?? []).filter((id: string) => !remove.has(id)),
        ...(change.addItemIds ?? []),
      ]),
    ];
    const examples = active.length
      ? (
          await tx
            .select({ id: playbookItems.id })
            .from(playbookItems)
            .where(
              and(
                eq(playbookItems.organizationId, organizationId),
                inArray(playbookItems.id, active),
                eq(playbookItems.kind, 'example_chat'),
              ),
            )
        ).map((r: any) => r.id)
      : [];
    let facts = change.businessFacts ?? base?.businessFacts ?? [];
    if (change.addFacts?.length) {
      const byKey = new Map<string, { key: string; value: string }>(
        facts.map((f: any) => [f.key, f]),
      );
      for (const f of change.addFacts) byKey.set(f.key, f);
      facts = [...byKey.values()];
    }
    const [{ n }] = await tx
      .select({
        n: sql<number>`coalesce(max(${agentVersions.versionNo}), 0)::int`,
      })
      .from(agentVersions)
      .where(eq(agentVersions.organizationId, organizationId));

    const shadow = change.rollout === 'shadow';
    let percent = shadow
      ? 100
      : change.rollout === 'live'
        ? 100
        : Math.round(Number(change.rollout));
    if (!Number.isFinite(percent) || percent < 1 || percent > 100)
      throw new BadRequestException('Rollout must be from 1 to 100 percent');
    let fallback: string | null = null;
    if (!shadow && base && percent < 100) {
      fallback =
        base.rolloutPercent >= 100
          ? base.id
          : (base.fallbackVersionId ?? base.id);
    }
    if (!shadow && !base) percent = 100;

    const now = new Date();
    if (shadow) {
      await tx
        .update(agentVersions)
        .set({ status: 'retired', retiredAt: now })
        .where(
          and(
            eq(agentVersions.organizationId, organizationId),
            eq(agentVersions.status, 'shadow'),
          ),
        );
    } else if (base) {
      await tx
        .update(agentVersions)
        .set({ status: 'retired', retiredAt: now })
        .where(
          and(
            eq(agentVersions.organizationId, organizationId),
            eq(agentVersions.id, base.id),
          ),
        );
    }
    const [row] = await tx
      .insert(agentVersions)
      .values({
        organizationId,
        versionNo: n + 1,
        status: shadow ? 'shadow' : 'live',
        briefing: change.briefing ?? base?.briefing ?? '',
        handbook: change.handbook ?? base?.handbook ?? [],
        businessFacts: facts,
        exampleItemIds: examples,
        activeItemIds: active,
        policyVersionIds:
          change.policyVersionIds ??
          (await activePolicyVersionIds(tx, organizationId)),
        model: change.model ?? base?.model ?? DEFAULT_BRAIN_MODEL,
        effort: change.effort ?? base?.effort ?? DEFAULT_BRAIN_EFFORT,
        parentVersionId: base?.id ?? null,
        fallbackVersionId: shadow ? null : fallback,
        rolloutPercent: percent,
        changeSummary: change.changeSummary.slice(0, 1000),
        changeCandidateId: change.candidateId ?? null,
        authorKind: change.authorKind,
        authorId: change.authorId,
        approverId: change.approverId ?? null,
        evaluationId: change.evaluationId ?? null,
        evalScore: change.evalScore == null ? null : String(change.evalScore),
        wentLiveAt: shadow ? null : now,
      })
      .returning();
    if (change.extras) await saveVersionExtrasTx(tx, organizationId, row.id, change.extras);
    if (!shadow) await syncBrainSettingsTx(tx, organizationId);
    return row;
  }

  /**
   * F5: a DRAFT snapshot (status draft, not served) for the owner to test and make live later. Same
   * inheritance as createVersionTx; the live pointer does not move.
   */
  async createDraftTx(tx: any, organizationId: string, change: Omit<VersionChange, 'rollout'>) {
    const [live] = await tx
      .select()
      .from(agentVersions)
      .where(and(eq(agentVersions.organizationId, organizationId), eq(agentVersions.status, 'live')))
      .limit(1);
    const [{ n }] = await tx
      .select({ n: sql<number>`coalesce(max(${agentVersions.versionNo}), 0)::int` })
      .from(agentVersions)
      .where(eq(agentVersions.organizationId, organizationId));
    const [row] = await tx
      .insert(agentVersions)
      .values({
        organizationId,
        versionNo: n + 1,
        status: 'draft',
        briefing: change.briefing ?? live?.briefing ?? '',
        handbook: change.handbook ?? live?.handbook ?? [],
        businessFacts: change.businessFacts ?? live?.businessFacts ?? [],
        exampleItemIds: live?.exampleItemIds ?? [],
        activeItemIds: live?.activeItemIds ?? [],
        policyVersionIds: change.policyVersionIds ?? (await activePolicyVersionIds(tx, organizationId)),
        model: change.model ?? live?.model ?? DEFAULT_BRAIN_MODEL,
        effort: change.effort ?? live?.effort ?? DEFAULT_BRAIN_EFFORT,
        parentVersionId: live?.id ?? null,
        rolloutPercent: 100,
        changeSummary: change.changeSummary.slice(0, 1000),
        changeCandidateId: change.candidateId ?? null,
        authorKind: change.authorKind,
        authorId: change.authorId,
      })
      .returning();
    if (change.extras) await saveVersionExtrasTx(tx, organizationId, row.id, change.extras);
    return row;
  }

  async list(organizationId: string, limit = 50) {
    return withOrg<any[]>(this.database.db, organizationId, async (tx) => {
      const rows = await tx
        .select()
        .from(agentVersions)
        .where(eq(agentVersions.organizationId, organizationId))
        .orderBy(desc(agentVersions.versionNo))
        .limit(Math.min(Math.max(1, limit), 200));
      return rows.map(toVersionView);
    });
  }

  async get(organizationId: string, id: string) {
    return withOrg(this.database.db, organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, organizationId),
            eq(agentVersions.id, id),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundException('AI version not found');
      return {
        ...toVersionView(row),
        briefing: row.briefing,
        handbook: row.handbook,
        businessFacts: row.businessFacts,
        activeItemIds: row.activeItemIds,
        exampleItemIds: row.exampleItemIds,
      };
    });
  }

  /** Move the live pointer back to an earlier version. The current live one is retired. */
  async rollback(
    actor: LearningActor,
    toVersionId: string,
    reason?: string | null,
  ) {
    assertCanMovePointer(actor);
    const org = actor.organizationId;
    const result = await withOrg(this.database.db, org, async (tx) => {
      const [target] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.id, toVersionId),
          ),
        )
        .limit(1);
      if (!target) throw new NotFoundException('AI version not found');
      const [live] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.status, 'live'),
          ),
        )
        .limit(1);
      if (live?.id === target.id)
        throw new BadRequestException('This version is already live');
      if (live && target.versionNo > live.versionNo)
        throw new BadRequestException(
          'Roll back moves to an earlier version. Use rollout for a newer one.',
        );
      const now = new Date();
      if (live)
        await tx
          .update(agentVersions)
          .set({ status: 'retired', retiredAt: now })
          .where(
            and(
              eq(agentVersions.organizationId, org),
              eq(agentVersions.id, live.id),
            ),
          );
      const [row] = await tx
        .update(agentVersions)
        .set({
          status: 'live',
          rolloutPercent: 100,
          fallbackVersionId: null,
          wentLiveAt: now,
          retiredAt: null,
        })
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.id, target.id),
          ),
        )
        .returning();
      await syncBrainSettingsTx(tx, org);
      return {
        from: live ? { ...live, status: 'retired', retiredAt: now } : null,
        to: row,
      };
    });
    clearOrgModulesCache(org);
    await logLearningChange(this.database.db, actor, {
      action: 'version_rollback',
      resource: 'agent_version',
      resourceId: result.to.id,
      agentVersionId: result.to.id,
      details: {
        fromVersionId: result.from?.id ?? null,
        fromVersionNo: result.from?.versionNo ?? null,
        toVersionNo: result.to.versionNo,
        reason: reason ?? null,
      },
    });
    return {
      from: result.from ? toVersionView(result.from) : null,
      to: toVersionView(result.to),
    };
  }

  /** Change the share of conversations on the live version (100 = all; the fallback is then dropped). */
  async setRollout(actor: LearningActor, percent: number) {
    assertCanMovePointer(actor);
    const p = Math.round(Number(percent));
    if (!Number.isFinite(p) || p < 1 || p > 100)
      throw new BadRequestException('Rollout must be from 1 to 100 percent');
    const org = actor.organizationId;
    const row = await withOrg(this.database.db, org, async (tx) => {
      const [live] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.status, 'live'),
          ),
        )
        .limit(1);
      if (!live) throw new NotFoundException('No AI version is live yet');
      if (p < 100 && !live.fallbackVersionId)
        throw new BadRequestException(
          'There is no earlier version to keep for the other conversations',
        );
      const [u] = await tx
        .update(agentVersions)
        .set({
          rolloutPercent: p,
          fallbackVersionId: p >= 100 ? null : live.fallbackVersionId,
        })
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.id, live.id),
          ),
        )
        .returning();
      return u;
    });
    await logLearningChange(this.database.db, actor, {
      action: 'version_rollout',
      resource: 'agent_version',
      resourceId: row.id,
      agentVersionId: row.id,
      details: { versionNo: row.versionNo, rolloutPercent: p },
    });
    return toVersionView(row);
  }

  /** Make the shadow version live (at `percent`, the rest on the current live version). */
  async promoteShadow(actor: LearningActor, versionId: string, percent = 100) {
    assertCanMovePointer(actor);
    const org = actor.organizationId;
    const row = await withOrg(this.database.db, org, async (tx) => {
      const [shadow] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.id, versionId),
            inArray(agentVersions.status, ['shadow', 'draft']),
          ),
        )
        .limit(1);
      if (!shadow) throw new NotFoundException('This version is not in shadow');
      const [live] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.status, 'live'),
          ),
        )
        .limit(1);
      const p = live ? Math.round(Number(percent)) : 100;
      if (!Number.isFinite(p) || p < 1 || p > 100)
        throw new BadRequestException('Rollout must be from 1 to 100 percent');
      const now = new Date();
      if (live)
        await tx
          .update(agentVersions)
          .set({ status: 'retired', retiredAt: now })
          .where(
            and(
              eq(agentVersions.organizationId, org),
              eq(agentVersions.id, live.id),
            ),
          );
      const fallback =
        live && p < 100
          ? live.rolloutPercent >= 100
            ? live.id
            : (live.fallbackVersionId ?? live.id)
          : null;
      const [u] = await tx
        .update(agentVersions)
        .set({
          status: 'live',
          rolloutPercent: p,
          fallbackVersionId: fallback,
          wentLiveAt: now,
        })
        .where(
          and(
            eq(agentVersions.organizationId, org),
            eq(agentVersions.id, shadow.id),
          ),
        )
        .returning();
      await syncBrainSettingsTx(tx, org);
      return u;
    });
    clearOrgModulesCache(org);
    await logLearningChange(this.database.db, actor, {
      action: 'version_promoted',
      resource: 'agent_version',
      resourceId: row.id,
      agentVersionId: row.id,
      details: { versionNo: row.versionNo, rolloutPercent: row.rolloutPercent },
    });
    return toVersionView(row);
  }

  /**
   * A new snapshot after the sales limits changed in the policy store (P3): carries the given policy
   * version ids, or (null) the store's active ones now. Live at once; the limit itself was set in the
   * policy store by an authorized person. Every other snapshot also reads the store's active ids.
   */
  async attachPolicyVersions(
    actor: LearningActor,
    policyVersionIds: string[] | null,
    summary: string,
  ) {
    assertCanMovePointer(actor);
    const org = actor.organizationId;
    const row = await withOrg(this.database.db, org, (tx) =>
      this.createVersionTx(tx, org, {
        authorKind: actor.kind,
        authorId: actor.userId,
        approverId: actor.userId,
        changeSummary: summary || 'Policy limits updated',
        policyVersionIds: policyVersionIds
          ? [...new Set(policyVersionIds.map(String))]
          : undefined,
        rollout: 'live',
      }),
    );
    await logLearningChange(this.database.db, actor, {
      action: 'version_created',
      resource: 'agent_version',
      resourceId: row.id,
      agentVersionId: row.id,
      details: { versionNo: row.versionNo, reason: 'policy_versions' },
    });
    return toVersionView(row);
  }
}

/** The policy store's live limits (P3 `policies.active_version_id`), sorted for a stable snapshot. */
export async function activePolicyVersionIds(
  tx: any,
  organizationId: string,
): Promise<string[]> {
  const rows = await tx
    .select({ id: policies.activeVersionId })
    .from(policies)
    .where(
      and(
        eq(policies.organizationId, organizationId),
        eq(policies.isActive, true),
        isNotNull(policies.activeVersionId),
      ),
    )
    .orderBy(asc(policies.activeVersionId));
  return rows.map((r: any) => String(r.id));
}
