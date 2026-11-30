import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { organizations } from '../../../../core/database/schema/index.js';
import { agentVersions } from '../../../../core/database/schema/learning.js';
import { platformSettings } from '../../../../core/database/schema/platform_settings.js';
import { clearOrgModulesCache } from '../../../../shared/utils/org-modules-gate.util.js';
import { logLearningChange, withOrg } from '../../../learning/learning-db.util.js';
import { textCallCostUsd } from '../../utils/ai-call-cost.util.js';
import { resolveBrainV3Flag } from '../brain-v3-flag.util.js';
import { BrainV3SettingsService } from '../brain-v3-settings.service.js';
import { BRAIN_CONFIG_SETTINGS_KEY } from '../default-providers.js';
import {
  brainSettingsFromDraft,
  diffSetup,
  estimateSetupCostUsd,
  generateSetupDraft,
  type SectionCall,
  type SectionCaller,
  type SetupDraft,
} from './setup-generator.util.js';
import {
  buildSourcesBundle,
  setupSourcesSql,
  type SetupRaw,
} from './setup-sources.util.js';

/** organizations.settings key holding the draft's review data (limits, contacts, rule map, warnings). */
export const SETUP_SETTINGS_KEY = 'chatBrainV3Setup';
/** platform_settings key: what happens to new workspaces after onboarding. */
export const SETUP_PLATFORM_KEY = 'brain_v3_setup';
export const SETUP_OPERATION = 'brain_v3_setup';

export interface SetupPlatformSettings {
  /** Draft the new AI's setup when a workspace finishes onboarding (costs about 25 US cents). */
  autoDraft: boolean;
  /** Also approve it and switch v3 on (mode below) without the owner pressing Go live. */
  autoGoLive: boolean;
  autoGoLiveMode: 'shadow' | 'live';
  autoGoLivePercent: number;
}
export const SETUP_PLATFORM_DEFAULTS: SetupPlatformSettings = {
  autoDraft: true,
  autoGoLive: false,
  autoGoLiveMode: 'shadow',
  autoGoLivePercent: 100,
};

export function resolveSetupPlatform(v: unknown): SetupPlatformSettings {
  const r = (v ?? {}) as Record<string, unknown>;
  const pct = Number(r.autoGoLivePercent);
  return {
    autoDraft: r.autoDraft === undefined ? true : r.autoDraft === true,
    autoGoLive: r.autoGoLive === true,
    autoGoLiveMode: r.autoGoLiveMode === 'live' ? 'live' : 'shadow',
    autoGoLivePercent:
      Number.isInteger(pct) && pct >= 1 && pct <= 100 ? pct : 100,
  };
}

export interface SetupActor {
  userId: string | null;
  role: string;
  /** 'ai' = an AI employee / AI client over MCP; it may draft but never approve. */
  kind?: 'person' | 'ai' | 'system';
  superAdmin?: boolean;
}

export function assertCanSetUp(actor: SetupActor, action: 'draft' | 'approve') {
  if (actor.kind === 'system') return;
  if (!['owner', 'admin', 'super_admin'].includes(String(actor.role || '')) && !actor.superAdmin)
    throw new ForbiddenException('Only an owner or admin can set up the new AI');
  if (action === 'approve' && (actor.kind === 'ai' || !actor.userId))
    throw new ForbiddenException(
      'Only a person can approve the new AI setup or make it live. Open AI settings in Leadhood.',
    );
}

/**
 * Makes the Claude section caller the generator uses: one Messages call per section with a strict
 * `save_section` tool, through AiCoreService (spend cap, org key or platform key, usage log).
 */
export function claudeSectionCaller(
  aiCore: {
    callClaudeMessages: (org: string, op: string, body: Record<string, any>, o?: any) => Promise<any>;
  },
  billingOrgId: string,
  model: string,
): SectionCaller {
  return async (call: SectionCall) => {
    const body = {
      model,
      max_tokens: 12_000,
      system: [{ type: 'text', text: call.system }],
      messages: [
        {
          role: 'user',
          content: `${call.user}\n\nAnswer by calling save_section exactly once.`,
        },
      ],
      tools: [
        {
          name: 'save_section',
          description: `Save the ${call.section} section of the setup.`,
          input_schema: call.schema,
          strict: true,
        },
      ],
      tool_choice: { type: 'auto' },
      output_config: { effort: 'low' },
    };
    const res = await aiCore.callClaudeMessages(billingOrgId, SETUP_OPERATION, body, {
      timeoutMs: 180_000,
      metadata: { setupSection: call.section },
    });
    const content: any[] = res?.data?.content ?? [];
    const tool = content.find((b) => b?.type === 'tool_use' && b?.name === 'save_section');
    let data = tool?.input ?? null;
    if (!data) {
      const text = content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
      const m = text.match(/\{[\s\S]*\}/);
      if (m) data = JSON.parse(m[0]);
    }
    if (!data) throw new Error(`no ${call.section} answer (stop: ${res?.data?.stop_reason ?? 'unknown'})`);
    return {
      data,
      model: res.model,
      costUsd: textCallCostUsd('claude', res.model, res.usage ?? {}),
    };
  };
}

/**
 * F5: "set up the new AI" for any workspace. Reads the workspace's own data, drafts briefing / handbook /
 * facts / hard-limit summary / team contacts (one model call per section, the org's key or the platform
 * key it already uses), saves them as a DRAFT agent version + review data in settings.chatBrainV3Setup,
 * lets the owner edit, and approves it (live agent version + settings.chatBrainV3Brain). Mode and share
 * of chats stay in the chat brain v3 settings (BrainV3SettingsService), reused by Go live.
 */
@Injectable()
export class BrainV3SetupService {
  private readonly logger = new Logger(BrainV3SetupService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    private readonly brainSettings: BrainV3SettingsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async readRaw(organizationId: string): Promise<SetupRaw> {
    const res: any = await this.db.execute(sql.raw(setupSourcesSql(organizationId)));
    const rows = Array.isArray(res) ? res : (res?.rows ?? []);
    const first = rows[0];
    const v = first ? (first.json_build_object ?? Object.values(first)[0]) : null;
    if (!v) throw new NotFoundException('Organization not found');
    return typeof v === 'string' ? JSON.parse(v) : v;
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

  private async patchSettings(organizationId: string, key: string, value: unknown) {
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), ${`{${key}}`}::text[], ${JSON.stringify(value)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
  }

  async platform(): Promise<SetupPlatformSettings> {
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, SETUP_PLATFORM_KEY))
      .limit(1);
    return resolveSetupPlatform(row?.value);
  }

  async updatePlatform(actor: SetupActor, patch: Partial<SetupPlatformSettings>) {
    if (!actor.superAdmin)
      throw new ForbiddenException('Only a Leadhood super admin can change this platform setting');
    const next = resolveSetupPlatform({ ...(await this.platform()), ...definedKeys(patch) });
    await this.db
      .insert(platformSettings)
      .values({ key: SETUP_PLATFORM_KEY, value: next as any, updatedBy: actor.userId })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: next as any, updatedBy: actor.userId, updatedAt: new Date() },
      });
    return next;
  }

  private async versions(organizationId: string) {
    return withOrg<any[]>(this.db, organizationId, (tx) =>
      tx
        .select({
          id: agentVersions.id,
          versionNo: agentVersions.versionNo,
          status: agentVersions.status,
          briefing: agentVersions.briefing,
          handbook: agentVersions.handbook,
          businessFacts: agentVersions.businessFacts,
          createdAt: agentVersions.createdAt,
        })
        .from(agentVersions)
        .where(eq(agentVersions.organizationId, organizationId)),
    );
  }

  /** What the AI settings card shows: the draft (if any), what runs today, the estimate. */
  async status(organizationId: string) {
    const settings = await this.orgSettings(organizationId);
    const meta = (settings[SETUP_SETTINGS_KEY] ?? null) as Record<string, any> | null;
    const vs = await this.versions(organizationId);
    const live = vs.find((v) => v.status === 'live') ?? null;
    const draftRow = meta?.draftVersionId ? vs.find((v) => v.id === meta.draftVersionId) : null;
    const brain = (settings[BRAIN_CONFIG_SETTINGS_KEY] ?? {}) as Record<string, any>;
    const current = live
      ? { briefing: live.briefing, handbook: live.handbook, businessFacts: live.businessFacts }
      : brain.briefing
        ? { briefing: brain.briefing, handbook: brain.handbook ?? [], businessFacts: [] }
        : null;
    let estimateUsd: number | null = null;
    try {
      estimateUsd = estimateSetupCostUsd(buildSourcesBundle(await this.readRaw(organizationId)));
    } catch {
      estimateUsd = null;
    }
    const flag = resolveBrainV3Flag(settings.chatBrainV3);
    return {
      purpose: meta?.purpose ?? null,
      running: this.running.has(organizationId),
      estimateUsd,
      live: live ? { versionId: live.id, versionNo: live.versionNo } : null,
      seeded: Boolean(String(brain.briefing ?? '').trim()),
      mode: flag.mode,
      rolloutPercent: flag.rolloutPercent,
      draft:
        meta && draftRow && draftRow.status === 'draft'
          ? {
              versionId: draftRow.id,
              versionNo: draftRow.versionNo,
              createdAt: meta.createdAt,
              briefing: draftRow.briefing,
              handbook: draftRow.handbook,
              facts: meta.facts ?? [],
              rejectedFacts: meta.rejectedFacts ?? [],
              limits: meta.limits ?? [],
              teamContacts: meta.teamContacts ?? [],
              ruleMap: meta.ruleMap ?? [],
              warnings: meta.warnings ?? [],
              sourceCount: meta.sourceCount ?? 0,
              costUsd: meta.costUsd ?? 0,
              model: meta.model ?? '',
              diff: diffSetup(current, {
                briefing: draftRow.briefing,
                handbook: draftRow.handbook,
                businessFacts: draftRow.businessFacts,
              }),
            }
          : null,
      lastApproved: meta?.approvedAt
        ? { at: meta.approvedAt, by: meta.approvedBy ?? null, versionId: meta.approvedVersionId ?? null }
        : null,
    };
  }

  private async caller(organizationId: string): Promise<SectionCaller> {
    const { AiCoreService } = await import('../../services/ai-core.service.js');
    const aiCore = this.moduleRef.get(AiCoreService, { strict: false });
    const flag = resolveBrainV3Flag((await this.orgSettings(organizationId)).chatBrainV3);
    return claudeSectionCaller(aiCore, organizationId, flag.model);
  }

  /** Drafts a new setup (replaces an earlier unapproved draft). Spends about 25 US cents. */
  async draft(organizationId: string, actor: SetupActor, opts: { caller?: SectionCaller } = {}) {
    assertCanSetUp(actor, 'draft');
    if (this.running.has(organizationId))
      throw new ConflictException('A setup draft is already being made for this workspace');
    this.running.add(organizationId);
    try {
      const bundle = buildSourcesBundle(await this.readRaw(organizationId));
      const draft = await generateSetupDraft(bundle, opts.caller ?? (await this.caller(organizationId)));
      await this.saveDraft(organizationId, actor, draft);
      return this.status(organizationId);
    } finally {
      this.running.delete(organizationId);
    }
  }

  /** Saves a generated draft as a `draft` agent version (an earlier unapproved draft is replaced). */
  async saveDraft(organizationId: string, actor: SetupActor, draft: SetupDraft) {
    if (draft.organizationId !== organizationId)
      throw new BadRequestException('This draft belongs to another workspace');
    const settings = await this.orgSettings(organizationId);
    const old = settings[SETUP_SETTINGS_KEY]?.draftVersionId as string | undefined;
    const confirmed = draft.facts.filter((f) => !f.needsOwnerCheck).map((f) => ({ key: f.key, value: f.value }));
    const flag = resolveBrainV3Flag(settings.chatBrainV3);
    const row = await withOrg<any>(this.db, organizationId, async (tx) => {
      if (old)
        await tx
          .delete(agentVersions)
          .where(
            and(
              eq(agentVersions.organizationId, organizationId),
              eq(agentVersions.id, old),
              eq(agentVersions.status, 'draft'),
            ),
          );
      const [{ n }] = await tx
        .select({ n: sql<number>`coalesce(max(${agentVersions.versionNo}), 0)::int` })
        .from(agentVersions)
        .where(eq(agentVersions.organizationId, organizationId));
      const [r] = await tx
        .insert(agentVersions)
        .values({
          organizationId,
          versionNo: Number(n) + 1,
          status: 'draft',
          briefing: draft.briefing.text,
          handbook: draft.handbook.map((t) => ({ topic: t.topic, title: t.title, body: t.body })),
          businessFacts: confirmed,
          model: flag.model,
          effort: flag.effort,
          rolloutPercent: 100,
          authorKind: actor.kind === 'system' ? 'system' : 'ai',
          authorId: actor.userId,
          changeSummary: `New AI setup draft (${draft.purpose}): ${draft.handbook.length} handbook topics, ${confirmed.length} facts, ${draft.limits.length} limits, ${draft.warnings.length} warnings`,
        })
        .returning({ id: agentVersions.id });
      return r;
    });
    await this.patchSettings(organizationId, SETUP_SETTINGS_KEY, {
      draftVersionId: row.id,
      status: 'draft',
      purpose: draft.purpose,
      createdAt: draft.createdAt,
      createdBy: actor.userId,
      facts: draft.facts,
      rejectedFacts: draft.rejectedFacts,
      limits: draft.limits,
      teamContacts: draft.teamContacts,
      ruleMap: draft.ruleMap,
      warnings: draft.warnings,
      sourceCount: draft.sourceCount,
      costUsd: draft.costUsd,
      model: draft.model,
    });
    return row.id as string;
  }

  /** The owner edits the draft's briefing / handbook before approving. */
  async editDraft(
    organizationId: string,
    actor: SetupActor,
    patch: { briefing?: string; handbook?: Array<{ topic: string; title: string; body: string }> },
  ) {
    assertCanSetUp(actor, 'draft');
    const meta = (await this.orgSettings(organizationId))[SETUP_SETTINGS_KEY];
    if (!meta?.draftVersionId) throw new NotFoundException('There is no draft to edit. Press Draft my setup first.');
    const set: Record<string, unknown> = {};
    if (typeof patch.briefing === 'string') {
      const b = patch.briefing.trim();
      if (b.length < 200 || b.length > 12_000)
        throw new BadRequestException('The briefing must be 200 to 12,000 characters');
      set.briefing = b;
    }
    if (Array.isArray(patch.handbook)) {
      if (patch.handbook.length > 30) throw new BadRequestException('At most 30 handbook topics');
      const seen = new Set<string>();
      const topics = patch.handbook.map((t) => ({
        topic: String(t?.topic ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40),
        title: String(t?.title ?? '').trim().slice(0, 120),
        body: String(t?.body ?? '').trim().slice(0, 4000),
      }));
      for (const t of topics) {
        if (!t.topic || !t.body || seen.has(t.topic))
          throw new BadRequestException('Every handbook topic needs its own name and a text');
        seen.add(t.topic);
      }
      set.handbook = topics;
    }
    if (!Object.keys(set).length) throw new BadRequestException('Send at least one setting');
    const n = await withOrg<number>(this.db, organizationId, async (tx) => {
      const rows = await tx
        .update(agentVersions)
        .set(set)
        .where(
          and(
            eq(agentVersions.organizationId, organizationId),
            eq(agentVersions.id, meta.draftVersionId),
            eq(agentVersions.status, 'draft'),
          ),
        )
        .returning({ id: agentVersions.id });
      return rows.length;
    });
    if (!n) throw new NotFoundException('There is no draft to edit. Press Draft my setup first.');
    return this.status(organizationId);
  }

  /**
   * Approve the draft: it becomes the live agent version (the live one is retired; refused unless
   * `replace`) and settings.chatBrainV3Brain is written from it. The previous brain setting and live
   * version id are kept in settings.chatBrainV3Setup.previous (undo = rollback_agent_version + restore).
   */
  async approve(organizationId: string, actor: SetupActor, opts: { replace?: boolean } = {}) {
    assertCanSetUp(actor, 'approve');
    const settings = await this.orgSettings(organizationId);
    const meta = settings[SETUP_SETTINGS_KEY] as Record<string, any> | undefined;
    if (!meta?.draftVersionId) throw new NotFoundException('There is no draft to approve. Press Draft my setup first.');
    const now = new Date();
    const result = await withOrg<{ id: string; previousLiveId: string | null; d: any }>(this.db, organizationId, async (tx) => {
      const [d] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, organizationId),
            eq(agentVersions.id, meta.draftVersionId),
            eq(agentVersions.status, 'draft'),
          ),
        )
        .limit(1);
      if (!d) throw new NotFoundException('There is no draft to approve. Press Draft my setup first.');
      if (!String(d.briefing ?? '').trim()) throw new BadRequestException('The draft has no briefing. Write it first.');
      const [live] = await tx
        .select({ id: agentVersions.id })
        .from(agentVersions)
        .where(and(eq(agentVersions.organizationId, organizationId), eq(agentVersions.status, 'live')))
        .limit(1);
      if (live && !opts.replace)
        throw new ConflictException('This workspace already has a live AI version. Choose replace to swap it.');
      if (live)
        await tx
          .update(agentVersions)
          .set({ status: 'retired', retiredAt: now })
          .where(and(eq(agentVersions.organizationId, organizationId), eq(agentVersions.id, live.id)));
      await tx
        .update(agentVersions)
        .set({
          status: 'live',
          rolloutPercent: 100,
          fallbackVersionId: null,
          parentVersionId: live?.id ?? null,
          approverId: actor.userId,
          wentLiveAt: now,
        })
        .where(and(eq(agentVersions.organizationId, organizationId), eq(agentVersions.id, d.id)));
      return { id: d.id, previousLiveId: live?.id ?? null, d };
    });
    const d = result.d;
    const brain = brainSettingsFromDraft(
      { briefing: d.briefing, handbook: d.handbook, limits: meta.limits ?? [], teamContacts: meta.teamContacts ?? [] },
      `f5-setup:${result.id}`,
    );
    await this.patchSettings(organizationId, BRAIN_CONFIG_SETTINGS_KEY, { ...brain, seededAt: now.toISOString() });
    await this.patchSettings(organizationId, SETUP_SETTINGS_KEY, {
      ...meta,
      draftVersionId: null,
      status: 'approved',
      approvedAt: now.toISOString(),
      approvedBy: actor.userId,
      approvedVersionId: result.id,
      previous: {
        brain: settings[BRAIN_CONFIG_SETTINGS_KEY] ?? null,
        liveVersionId: result.previousLiveId,
      },
    });
    await logLearningChange(
      this.db,
      { organizationId, userId: actor.userId, kind: actor.kind === 'ai' ? 'ai' : 'owner', role: actor.role } as any,
      {
        action: 'setup_approved',
        resource: 'agent_version',
        resourceId: result.id,
        details: { replaced: result.previousLiveId },
        agentVersionId: result.id,
      },
    );
    return { versionId: result.id, replaced: result.previousLiveId };
  }

  /**
   * Go live: approve the draft when one is waiting, then set chat brain v3's mode and share of chats
   * with the same rules as Settings → AI → Chat brain v3.
   */
  async goLive(
    organizationId: string,
    actor: SetupActor,
    opts: { mode: 'shadow' | 'live'; rolloutPercent: number; replace?: boolean },
  ) {
    assertCanSetUp(actor, 'approve');
    if (opts.mode !== 'shadow' && opts.mode !== 'live')
      throw new BadRequestException('Mode must be off, shadow or live');
    const meta = (await this.orgSettings(organizationId))[SETUP_SETTINGS_KEY];
    let approved: { versionId: string; replaced: string | null } | null = null;
    if (meta?.draftVersionId) approved = await this.approve(organizationId, actor, { replace: opts.replace });
    const settings = await this.orgSettings(organizationId);
    if (!String(settings[BRAIN_CONFIG_SETTINGS_KEY]?.briefing ?? '').trim())
      throw new BadRequestException('There is no approved setup yet. Press Draft my setup first.');
    const v3 = await this.brainSettings.update(organizationId, actor.role === 'super_admin' ? 'owner' : actor.role, {
      mode: opts.mode,
      rolloutPercent: opts.rolloutPercent,
    });
    return { approved, settings: v3 };
  }

  /** New workspaces: draft after onboarding (platform setting, default on); live only if the platform says so. */
  @OnEvent('onboarding.org.completed', { async: true })
  async onOnboarded(evt: { organizationId?: string }) {
    const org = evt?.organizationId;
    if (!org) return;
    try {
      const platform = await this.platform();
      if (!platform.autoDraft) return;
      const settings = await this.orgSettings(org);
      if (settings[SETUP_SETTINGS_KEY] || String(settings[BRAIN_CONFIG_SETTINGS_KEY]?.briefing ?? '').trim()) return;
      if ((await this.versions(org)).length) return;
      const system: SetupActor = { userId: null, role: 'owner', kind: 'system' };
      await this.draft(org, system);
      if (platform.autoGoLive) {
        await this.approveAsPlatform(org);
        await this.brainSettings.update(org, 'owner', {
          mode: platform.autoGoLiveMode,
          rolloutPercent: platform.autoGoLivePercent,
        });
      }
      this.logger.log(`New AI setup drafted for ${org}${platform.autoGoLive ? ` (${platform.autoGoLiveMode})` : ''}`);
    } catch (e: any) {
      this.logger.warn(`New AI setup draft for ${org} failed: ${e?.message || e}`);
    }
  }

  /** Platform default "go live without the owner" (super admin setting): approve as the platform. */
  private async approveAsPlatform(org: string) {
    const meta = (await this.orgSettings(org))[SETUP_SETTINGS_KEY];
    if (!meta?.draftVersionId) return;
    return this.approve(org, { userId: null, role: 'owner', kind: 'system' });
  }
}

function definedKeys<T extends Record<string, any>>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o ?? {})) if (v !== undefined) (out as any)[k] = v;
  return out;
}
