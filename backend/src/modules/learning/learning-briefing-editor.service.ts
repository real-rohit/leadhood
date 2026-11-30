import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { agentVersions } from '../../core/database/schema/learning.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import type { LearningActor } from './contracts.js';
import { logLearningChange, withOrg } from './learning-db.util.js';
import {
  BRIEFING_EDIT_LIMITS,
  approxTokens,
  brainTextDiff,
  brainTextWarnings,
  normaliseBrainText,
  pickTestScenarios,
  type BrainText,
} from './learning-briefing.util.js';
import { isOwner, isOwnerOrAdmin } from './learning-rules.util.js';
import { LearningSettingsService } from './learning-settings.service.js';
import {
  extrasFor,
  LearningVersionsService,
  VERSION_EXTRAS_KEY,
} from './learning-versions.service.js';

export type BriefingSaveMode = 'draft' | 'shadow' | 'live';

export interface BriefingSaveInput extends Partial<BrainText> {
  changeSummary: string;
  mode: BriefingSaveMode;
  /** Live only: share of chats (1–100); the rest stays on the version it replaces. */
  rolloutPercent?: number;
}

const BRAIN_KEY = 'chatBrainV3Brain';

/**
 * F5 round 2: the owner edits the brain's text directly (briefing, handbook, facts, hard-limit summary,
 * team contacts). Every save is a NEW agent version through the learning core (author = that person,
 * change summary required), never an in-place overwrite; rollback, rollout and history come with it.
 * A workspace whose config is only settings.chatBrainV3Brain gets version 1 from it on the first save.
 * Making a version live follows the learning settings: tier 2 needs the owner unless the owner lets
 * admins approve (`tier2Approvers = owner_admin`); otherwise admins save drafts.
 */
@Injectable()
export class LearningBriefingEditorService {
  constructor(
    private readonly database: DatabaseService,
    private readonly versions: LearningVersionsService,
    private readonly settings: LearningSettingsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  async canGoLive(actor: LearningActor): Promise<boolean> {
    if (actor.kind === 'ai' || !actor.userId) return false;
    if (isOwner(actor.role) || actor.role === 'super_admin') return true;
    if (!isOwnerOrAdmin(actor.role)) return false;
    return (await this.settings.get(actor.organizationId)).tier2Approvers === 'owner_admin';
  }

  private assertCanEdit(actor: LearningActor) {
    if (!isOwnerOrAdmin(actor.role) && actor.role !== 'super_admin')
      throw new ForbiddenException("Only the owner or an admin can edit the AI's briefing and handbook");
  }

  private async orgSettings(organizationId: string): Promise<Record<string, any>> {
    const [o] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!o) throw new NotFoundException('Organization not found');
    return (o.settings ?? {}) as Record<string, any>;
  }

  /** Text of one version (its extras, else the nearest parent's, else the saved brain setting). */
  textOf(row: any, settings: Record<string, any>, all: Array<{ id: string; parentVersionId: string | null }>): BrainText {
    const parents = new Map(all.map((r) => [r.id, r.parentVersionId]));
    const extras = extrasFor(settings[VERSION_EXTRAS_KEY], row.id, (id) => parents.get(id) ?? null);
    const brain = settings[BRAIN_KEY] ?? {};
    return {
      briefing: String(row.briefing ?? ''),
      handbook: (row.handbook ?? []).map((t: any) => ({ topic: String(t.topic), title: String(t.title ?? t.topic), body: String(t.body ?? '') })),
      businessFacts: (row.businessFacts ?? []).map((f: any) => ({ key: String(f.key), value: String(f.value) })),
      hardPolicySummary: String(extras?.hardPolicySummary ?? brain.hardPolicySummary ?? ''),
      teamContacts: (extras?.teamContacts ?? brain.teamContacts ?? []).map((c: any) => ({ name: String(c.name ?? ''), phone: String(c.phone), ...(c.role ? { role: String(c.role) } : {}) })),
    };
  }

  private fromSettings(settings: Record<string, any>): BrainText | null {
    const b = settings[BRAIN_KEY];
    if (!b || !String(b.briefing ?? '').trim()) return null;
    return {
      briefing: String(b.briefing),
      handbook: (b.handbook ?? []).map((t: any) => ({ topic: String(t.topic), title: String(t.title ?? t.topic), body: String(t.body ?? '') })),
      businessFacts: [],
      hardPolicySummary: String(b.hardPolicySummary ?? ''),
      teamContacts: (b.teamContacts ?? []).map((c: any) => ({ name: String(c.name ?? ''), phone: String(c.phone), ...(c.role ? { role: String(c.role) } : {}) })),
    };
  }

  private async ownPhones(organizationId: string): Promise<string[]> {
    const res: any = await this.db.execute(
      sql`select phone_number from whatsapp_instances where organization_id = ${organizationId} and phone_number is not null`,
    );
    const rows = Array.isArray(res) ? res : (res?.rows ?? []);
    return rows.map((r: any) => String(r.phone_number));
  }

  private async rows(organizationId: string) {
    return withOrg<any[]>(this.db, organizationId, (tx) =>
      tx
        .select()
        .from(agentVersions)
        .where(eq(agentVersions.organizationId, organizationId))
        .orderBy(desc(agentVersions.versionNo)),
    );
  }

  /** The editor: live text, a waiting draft / shadow version with its diff, history with names, rights. */
  async get(actor: LearningActor) {
    const org = actor.organizationId;
    const settings = await this.orgSettings(org);
    const rows = await this.rows(org);
    const live = rows.find((r) => r.status === 'live') ?? null;
    const liveText = live ? this.textOf(live, settings, rows) : this.fromSettings(settings);
    const pendingRow = rows.find((r) => (r.status === 'draft' || r.status === 'shadow') && (!live || r.versionNo > live.versionNo)) ?? null;
    const pendingText = pendingRow ? this.textOf(pendingRow, settings, rows) : null;
    const ids = [...new Set(rows.flatMap((r) => [r.authorId, r.approverId]).filter(Boolean))] as string[];
    const names = new Map<string, string>();
    if (ids.length) {
      const res: any = await this.db.execute(
        sql`select id, name from users where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`,
      );
      for (const u of Array.isArray(res) ? res : (res?.rows ?? [])) names.set(u.id, u.name);
    }
    return {
      source: live ? 'version' : liveText ? 'settings' : 'none',
      live: live && liveText ? { versionId: live.id, versionNo: live.versionNo, rolloutPercent: live.rolloutPercent, ...liveText } : liveText ? { versionId: null, versionNo: 0, rolloutPercent: 100, ...liveText } : null,
      pending: pendingRow && pendingText
        ? {
            versionId: pendingRow.id,
            versionNo: pendingRow.versionNo,
            status: pendingRow.status,
            changeSummary: pendingRow.changeSummary,
            evaluationId: pendingRow.evaluationId,
            ...pendingText,
            diff: liveText ? brainTextDiff(liveText, pendingText) : null,
          }
        : null,
      history: rows.slice(0, 30).map((r) => ({
        versionId: r.id,
        versionNo: r.versionNo,
        status: r.status,
        rolloutPercent: r.rolloutPercent,
        changeSummary: r.changeSummary,
        authorKind: r.authorKind,
        authorName: r.authorId ? (names.get(r.authorId) ?? null) : null,
        approverName: r.approverId ? (names.get(r.approverId) ?? null) : null,
        evaluationId: r.evaluationId,
        evalScore: r.evalScore == null ? null : Number(r.evalScore),
        createdAt: r.createdAt,
        wentLiveAt: r.wentLiveAt,
      })),
      limits: { ...BRIEFING_EDIT_LIMITS, liveBriefingTokens: approxTokens(liveText?.briefing ?? '') },
      canEdit: isOwnerOrAdmin(actor.role) || actor.role === 'super_admin',
      canGoLive: await this.canGoLive(actor),
    };
  }

  /** Checks a change without saving: cleaned text, warnings, diff. */
  async preview(actor: LearningActor, input: Partial<BrainText>) {
    this.assertCanEdit(actor);
    const base = await this.baseText(actor.organizationId);
    const after = normaliseBrainText(input, base);
    return {
      warnings: brainTextWarnings(base, after, await this.ownPhones(actor.organizationId)),
      diff: brainTextDiff(base, after),
      briefingTokens: approxTokens(after.briefing),
    };
  }

  private async baseText(org: string): Promise<BrainText> {
    const settings = await this.orgSettings(org);
    const rows = await this.rows(org);
    const live = rows.find((r) => r.status === 'live');
    const t = live ? this.textOf(live, settings, rows) : this.fromSettings(settings);
    if (!t) throw new BadRequestException('There is no AI setup to edit yet. Draft the new AI setup first.');
    return t;
  }

  /** Save = a new agent version (draft, shadow or live). Never edits a version in place. */
  async save(actor: LearningActor, input: BriefingSaveInput) {
    this.assertCanEdit(actor);
    const org = actor.organizationId;
    const summary = String(input.changeSummary ?? '').trim();
    if (summary.length < BRIEFING_EDIT_LIMITS.summaryMin)
      throw new BadRequestException('Write in a few words what you changed');
    const mode = input.mode;
    if (!['draft', 'shadow', 'live'].includes(mode)) throw new BadRequestException('Save as a draft, shadow or live');
    if (mode !== 'draft' && !(await this.canGoLive(actor)))
      throw new ForbiddenException('Only the owner can make this change live. Save it as a draft for the owner.');
    const settings = await this.orgSettings(org);
    const rowsBefore = await this.rows(org);
    const liveBefore = rowsBefore.find((r) => r.status === 'live');
    const base = liveBefore ? this.textOf(liveBefore, settings, rowsBefore) : this.fromSettings(settings);
    if (!base) throw new BadRequestException('There is no AI setup to edit yet. Draft the new AI setup first.');
    const after = normaliseBrainText(input, base);
    const diff = brainTextDiff(base, after);
    if (
      !diff.briefingChanged && !diff.limitsChanged && !diff.contactsChanged &&
      !diff.handbook.added.length && !diff.handbook.removed.length && !diff.handbook.changed.length &&
      !diff.facts.added.length && !diff.facts.removed.length && !diff.facts.changed.length &&
      JSON.stringify(base.handbook.map((t) => t.topic)) === JSON.stringify(after.handbook.map((t) => t.topic)) &&
      JSON.stringify(base.handbook.map((t) => t.title)) === JSON.stringify(after.handbook.map((t) => t.title))
    )
      throw new BadRequestException('Nothing changed');
    const warnings = brainTextWarnings(base, after, await this.ownPhones(org));
    const kind = actor.kind === 'owner' || isOwner(actor.role) ? 'owner' : actor.kind === 'ai' ? 'ai' : 'staff';
    const row = await withOrg<any>(this.db, org, async (tx) => {
      if (!liveBefore) {
        // Version 1 from the saved setup (the same as the planner did for Stone eXpert).
        await this.versions.createVersionTx(tx, org, {
          authorKind: 'system',
          authorId: null,
          changeSummary: 'Version 1 from the saved AI setup',
          briefing: base.briefing,
          handbook: base.handbook,
          businessFacts: base.businessFacts,
          extras: { hardPolicySummary: base.hardPolicySummary, teamContacts: base.teamContacts },
          rollout: 'live',
        });
      }
      const change = {
        authorKind: kind as any,
        authorId: actor.userId,
        approverId: mode === 'draft' ? null : actor.userId,
        changeSummary: summary,
        briefing: after.briefing,
        handbook: after.handbook,
        businessFacts: after.businessFacts,
        extras: { hardPolicySummary: after.hardPolicySummary, teamContacts: after.teamContacts },
      };
      if (mode === 'draft') return this.versions.createDraftTx(tx, org, change);
      const pct = Math.round(Number(input.rolloutPercent ?? 100));
      return this.versions.createVersionTx(tx, org, {
        ...change,
        rollout: mode === 'shadow' ? 'shadow' : pct >= 100 ? 'live' : pct,
      });
    });
    clearOrgModulesCache(org);
    await logLearningChange(this.db, actor, {
      action: 'briefing_edited',
      resource: 'agent_version',
      resourceId: row.id,
      agentVersionId: row.id,
      details: { versionNo: row.versionNo, mode, summary, warnings: warnings.length },
    });
    return { versionId: row.id, versionNo: row.versionNo, status: row.status, warnings, diff };
  }

  /** Make a draft / shadow version live at a share of chats (the rest stays on today's version). */
  async goLive(actor: LearningActor, versionId: string, percent = 100) {
    if (!(await this.canGoLive(actor)))
      throw new ForbiddenException('Only the owner can make this change live. Save it as a draft for the owner.');
    return this.versions.promoteShadow(actor, versionId, percent);
  }

  /** One tap back to an earlier version (the settings copy follows). */
  async rollback(actor: LearningActor, toVersionId: string, reason?: string | null) {
    return this.versions.rollback(actor, toVersionId, reason ?? null);
  }

  /**
   * "Test this version": golden scenarios that touch the changed topics, filled up with a fixed sample,
   * drafted by brain v3 with THIS version's text (not served to anyone) and graded by P0. Cost estimate
   * first (estimateOnly), hard cap = budgetUsd (also the eval service's own run / day caps).
   */
  async test(
    actor: LearningActor,
    versionId: string,
    opts: { limit?: number; budgetUsd: number; estimateOnly?: boolean },
  ) {
    this.assertCanEdit(actor);
    const org = actor.organizationId;
    const settings = await this.orgSettings(org);
    const rows = await this.rows(org);
    const row = rows.find((r) => r.id === versionId);
    if (!row) throw new NotFoundException('AI version not found');
    const text = this.textOf(row, settings, rows);
    const live = rows.find((r) => r.status === 'live');
    const liveText = live ? this.textOf(live, settings, rows) : this.fromSettings(settings);
    const d = liveText ? brainTextDiff(liveText, text) : null;
    const changed = text.handbook.filter((t) => !d || d.handbook.added.includes(t.topic) || d.handbook.changed.includes(t.topic));

    const { loadGoldenSet } = await import('../ai-eval/core/golden-set.js');
    const { AiEvalService } = await import('../ai-eval/ai-eval.service.js');
    const { BrainV3Service } = await import('../ai/brain-v3/brain-v3.service.js');
    const { BrainV3EvalReplyPath } = await import('../ai/brain-v3/brain-v3.eval-path.js');
    const { brainConfigFromVersion } = await import('../ai/brain-v3/brain-v3-integrations.js');
    const v3c = await import('../ai/brain-v3/contracts.js');
    const evals = this.moduleRef.get(AiEvalService, { strict: false });
    const brain = this.moduleRef.get(BrainV3Service, { strict: false });
    const provider = this.moduleRef.get<any>(v3c.BRAIN_CONFIG_PROVIDER, { strict: false });
    if (!evals || !brain || !provider) throw new BadRequestException('AI tests are not available on this server');

    const limit = Math.max(4, Math.min(40, Math.round(opts.limit ?? 12)));
    const { picked, touching } = pickTestScenarios(loadGoldenSet().scenarios, changed, limit);
    const base = await provider.load(org);
    const config = {
      ...brainConfigFromVersion(
        { versionId: row.id, versionNo: row.versionNo, briefing: text.briefing, handbook: text.handbook, businessFacts: text.businessFacts, examples: [] } as any,
        base,
      ),
      hardPolicySummary: text.hardPolicySummary || base.hardPolicySummary,
      teamContacts: text.teamContacts,
    };
    const path = new BrainV3EvalReplyPath(brain, provider, config);
    const input = {
      replyPath: 'brain_v3',
      scenarioIds: picked.map((s) => s.id),
      repeats: 1,
      budgetUsd: Math.max(0.5, Math.min(25, Number(opts.budgetUsd) || 0)),
      note: `Test of AI version ${row.versionNo} (${touching} scenarios touch the changed text)`,
    };
    const estimate = evals.estimate(org, input, { path });
    if (opts.estimateOnly) return { estimate, scenarios: picked.length, touching };
    const run = await evals.start(org, { userId: actor.userId, role: actor.role, via: 'web' }, input, { path });
    await withOrg(this.db, org, (tx) =>
      tx
        .update(agentVersions)
        .set({ evaluationId: run.id })
        .where(and(eq(agentVersions.organizationId, org), eq(agentVersions.id, row.id))),
    );
    return { runId: run.id, estimate: run.estimate, scenarios: picked.length, touching };
  }
}
