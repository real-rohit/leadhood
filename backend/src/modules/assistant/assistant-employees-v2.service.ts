import { DEFAULT_AI_CREDITS } from '../ai/utils/ai-credits.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { DIARY_USD_INR } from '../ai-employees/diary/diary.service.js';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  clearOrgModulesCache,
  orgSettingsCached,
} from '../../shared/utils/org-modules-gate.util.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { AiEmployeesV2FlagService } from '../ai-employees/ai-employees-v2-flag.service.js';
import {
  DECIDING_ACTOR_KINDS,
  PRESETS,
  PROBATION,
  TIER_NAMES,
  TIERS,
  resolveActorKind,
  type ActorKind,
  type GrantMode,
  type HoldDecision,
  type Limits,
  type PolicyActor,
  type PresetName,
  type Tier,
} from '../ai-employees/contracts.js';
import {
  EmployeeBudgetService,
  EMPLOYEE_BUDGET,
} from '../ai-employees/engine/employee-budget.service.js';
import { HoldsService } from '../ai-employees/holds/holds.service.js';
import { JournalService } from '../ai-employees/journal/journal.service.js';
import { MemoryService } from '../ai-employees/memory/memory.service.js';
import { toolTier } from '../ai-employees/policy/tiers.js';
import { PromotionService } from '../ai-employees/promotion/promotion.service.js';
import { OwnerDigestService } from '../ai-employees/diary/owner-digest.service.js';
import { NumberHealthService } from '../ai-employees/send-guard/number-health.service.js';
import {
  DEFAULT_SEND_GUARD_SETTINGS,
  orgDayKey,
  resolveSendGuardSettings,
  type SendGuardSettings,
} from '../ai-employees/send-guard/send-guard-settings.util.js';
import {
  SendGuardCountersService,
  actorCounterId,
} from '../ai-employees/send-guard/send-guard-counters.service.js';
import { resolveOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import {
  ACT_LIKE_ME_LIVE,
  EMPLOYEE_V2_ROLES,
  DEFAULT_V2_PRESET,
  PRESET_GRANTS,
  allowedModes,
  ownerOnlyTier,
  type EmployeeV2Role,
  type PresetRow,
} from '../ai-employees/grants/presets.js';
import { AssistantEmployeeRunnerService } from './assistant-employee-runner.service.js';
import {
  AssistantEmployeesService,
  type EmployeeViewer,
} from './assistant-employees.service.js';

/**
 * AI Employees v2 web + MCP surface (WS5, docs/ai-agent/ai-employees-v2-api.md §2): presets and the
 * grant matrix, hiring into probation, Make live, the journal timeline, budget in rupees, memory, the
 * send guard settings and number health. It only calls the public methods of the v2 services; the
 * gate (WS1) reads the grant rows written here.
 */

/** Same rate the gate uses for "budget reached" texts (policy-gate.service.ts). */
export const INR_PER_USD = DEFAULT_AI_CREDITS.usdInr; // same rate as AI credits
type Row = Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v: unknown) =>
  v instanceof Date || typeof v === 'string' || typeof v === 'number'
    ? new Date(v).toISOString()
    : null;
const num = (v: unknown) => (v == null ? null : Number(v));

@Injectable()
export class AssistantEmployeesV2Service {
  constructor(
    private readonly database: DatabaseService,
    private readonly employees: AssistantEmployeesService,
    private readonly runner: AssistantEmployeeRunnerService,
    private readonly flag: AiEmployeesV2FlagService,
    private readonly holds: HoldsService,
    private readonly journal: JournalService,
    private readonly budget: EmployeeBudgetService,
    private readonly memory: MemoryService,
    @Optional() private readonly numberHealth?: NumberHealthService,
    @Optional() private readonly promotion?: PromotionService,
    @Optional() private readonly digestService?: OwnerDigestService,
    @Optional() private readonly sendCounters?: SendGuardCountersService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** Credits per USD of AI cost (0 = unknown). People see AI spend in credits only. */
  private async creditsPerUsd(): Promise<number> {
    try {
      const core = this.moduleRef?.get(AiCoreService, { strict: false });
      return core ? (await core.estimateCredits(1)) || 0 : 0;
    } catch {
      return 0;
    }
  }

  private async rows(q: ReturnType<typeof sql>): Promise<Row[]> {
    return await this.database.db.execute(q);
  }

  private isManager(v: EmployeeViewer) {
    return ['owner', 'admin'].includes(v.role);
  }

  private assertOwner(v: EmployeeViewer, what: string) {
    if (v.role !== 'owner')
      throw new ForbiddenException(`Only the owner can ${what}`);
  }

  async assertOn(orgId: string) {
    if (!(await this.flag.isOn(orgId)))
      throw new ForbiddenException(
        'AI Employees v2 is not switched on for this organization',
      );
  }

  /** The employee, for its owner/admin or one of its bosses. */
  private async forBoss(v: EmployeeViewer, id: string) {
    const e = await this.employees.mustGet(v.organizationId, id);
    if (!this.isManager(v) && !(e.reportsTo ?? []).includes(v.userId))
      throw new ForbiddenException(
        'Only the owner, an admin or its bosses can see this',
      );
    return e;
  }

  private async v2Row(orgId: string, id: string) {
    const [r] = await this.rows(
      sql`SELECT preset, phase, shadow_until, sponsor_user_id, stopped_at, template FROM ai_employees WHERE organization_id = ${orgId} AND id = ${id}::uuid`,
    );
    return r ?? {};
  }

  /* ---------- status ---------- */

  async status(v: EmployeeViewer) {
    const settings = await orgSettingsCached(
      this.database.db,
      v.organizationId,
    ).catch(() => null);
    const on = await this.flag.isOn(v.organizationId);
    return {
      on,
      browserHands: on && isModuleOn(settings, 'browserHands'),
      browserHandsEmployees:
        on && isModuleOn(settings, 'browserHandsEmployees'),
      actLikeMeLive: ACT_LIKE_ME_LIVE,
      inrPerUsd: INR_PER_USD,
      canManage: this.isManager(v),
      isOwner: v.role === 'owner',
    };
  }

  /* ---------- presets, hiring, preview ---------- */

  presets() {
    return {
      presets: PRESETS.map((key) => ({
        key,
        grants: PRESET_GRANTS[key],
        locked: key === 'act_like_me' && !ACT_LIKE_ME_LIVE,
        ownerOnly: key === 'act_like_me',
      })),
      roles: [...EMPLOYEE_V2_ROLES],
      tiers: TIERS.map((tier) => ({
        tier,
        name: TIER_NAMES[tier],
        modes: allowedModes(tier),
        ownerOnly: ownerOnlyTier(tier),
      })),
      shadowDays: PROBATION.shadowDays,
    };
  }

  /**
   * Every create path (REST, MCP create_ai_employee, the agent chat through MCP) lands here: a hire
   * into 7 days of shadow probation, sponsor = the creator, the preset asked for or the most
   * restrictive one (watcher). With the org switch off nothing is hired (no employees run).
   */
  async createEmployee(v: EmployeeViewer, raw: Record<string, unknown>) {
    const asked = typeof raw.preset === 'string' && raw.preset ? raw.preset : null;
    return this.hire(v, { ...raw, preset: asked ?? DEFAULT_V2_PRESET });
  }

  /** Hire into probation: the base row, then preset, sponsor, shadow phase and the preset's grants. */
  async hire(v: EmployeeViewer, raw: Record<string, unknown>) {
    await this.assertOn(v.organizationId);
    const preset = (
      typeof raw.preset === 'string' ? raw.preset : ''
    ) as PresetName;
    if (!PRESETS.includes(preset))
      throw new BadRequestException(
        `preset must be one of ${PRESETS.join(', ')}`,
      );
    this.assertPresetAllowed(v, preset, raw.confirmText);
    const sponsor = await this.sponsorFor(v, raw.sponsorUserId);
    const role = (EMPLOYEE_V2_ROLES as readonly string[]).includes(
      String(raw.role),
    )
      ? (String(raw.role) as EmployeeV2Role)
      : null;
    const rest = Object.fromEntries(
      Object.entries(raw).filter(
        ([k]) =>
          !['role', 'preset', 'sponsorUserId', 'confirmText'].includes(k),
      ),
    );
    const template = role && role !== 'order_desk' ? role : 'blank';
    const created = await this.employees.create(v, {
      ...rest,
      template: rest.template ?? template,
      ...(role === 'order_desk' && !rest.title ? { title: 'Order Desk' } : {}),
    });
    const until = new Date(
      Date.now() + PROBATION.shadowDays * 86_400_000,
    ).toISOString();
    await this.database.db.execute(sql`
      UPDATE ai_employees SET preset = ${preset}, phase = 'shadow', shadow_until = ${until}::timestamptz, sponsor_user_id = ${sponsor}::uuid, updated_at = now()
      WHERE organization_id = ${v.organizationId} AND id = ${created.id}::uuid`);
    await this.writePreset(v, created.id, preset);
    await this.journal
      .write({
        organizationId: v.organizationId,
        employeeId: created.id,
        kind: 'phase_change',
        actorKind: 'human',
        actorUserId: v.userId,
        after: { phase: 'shadow', preset, shadowUntil: until },
      })
      .catch(() => null);
    return {
      ...created,
      ...(await this.v2Summary(v.organizationId, created.id)),
    };
  }

  /**
   * The sponsor's id fills actor.userId on every tool call (the employee acts with their role), so
   * only the owner may make someone else the sponsor, and only an active member.
   */
  private async sponsorFor(v: EmployeeViewer, raw: unknown): Promise<string> {
    const asked = typeof raw === 'string' && UUID.test(raw) ? raw : v.userId;
    if (asked === v.userId) return asked;
    if (v.role !== 'owner')
      throw new ForbiddenException('Only the owner can make someone else the sponsor');
    const [m] = await this.rows(
      sql`SELECT 1 AS ok FROM organization_memberships WHERE organization_id = ${v.organizationId} AND user_id = ${asked}::uuid LIMIT 1`,
    );
    if (!m) throw new BadRequestException('The sponsor must be a member of this organization');
    return asked;
  }

  private assertPresetAllowed(
    v: EmployeeViewer,
    preset: PresetName,
    confirmText: unknown,
  ) {
    if (preset !== 'act_like_me') return;
    if (v.role !== 'owner')
      throw new ForbiddenException('Only the owner can use "Act like me"');
    if (!ACT_LIKE_ME_LIVE)
      throw new ForbiddenException('"Act like me" is not available yet');
    if (
      (typeof confirmText === 'string' ? confirmText : '')
        .trim()
        .toUpperCase() !== 'ACT LIKE ME'
    )
      throw new BadRequestException('Type ACT LIKE ME to confirm');
  }

  async v2Summary(orgId: string, id: string) {
    const r = await this.v2Row(orgId, id);
    return {
      preset: (r.preset as string) ?? null,
      phase: (r.phase as string) ?? 'shadow',
      shadowUntil: iso(r.shadow_until),
      sponsorUserId: (r.sponsor_user_id as string) ?? null,
      stoppedAt: iso(r.stopped_at),
    };
  }

  /** v2 fields for every employee of the org (Settings list), by id. */
  async v2Summaries(v: EmployeeViewer) {
    await this.assertOn(v.organizationId);
    if (!this.isManager(v))
      throw new ForbiddenException(
        'Only the owner or an admin can manage AI employees',
      );
    const rows = await this.rows(sql`
      SELECT e.id, e.preset, e.phase, e.shadow_until, e.sponsor_user_id, e.stopped_at,
        (SELECT count(*)::int FROM ai_employee_holds h WHERE h.employee_id = e.id AND h.status = 'pending') AS pending_holds
      FROM ai_employees e WHERE e.organization_id = ${v.organizationId}`);
    return {
      employees: rows.map((r) => ({
        id: r.id,
        preset: r.preset ?? null,
        phase: r.phase ?? 'shadow',
        shadowUntil: iso(r.shadow_until),
        sponsorUserId: r.sponsor_user_id ?? null,
        stoppedAt: iso(r.stopped_at),
        pendingHolds: Number(r.pending_holds) || 0,
      })),
    };
  }

  /** Last 7 days of the team's own work on the watched members' leads: what this preset would have covered. */
  async preview(
    v: EmployeeViewer,
    raw: { preset?: string; watches?: { userIds?: string[] } },
  ) {
    await this.assertOn(v.organizationId);
    if (!this.isManager(v))
      throw new ForbiddenException(
        'Only the owner or an admin can hire AI employees',
      );
    const preset = PRESETS.includes(raw.preset as PresetName)
      ? (raw.preset as PresetName)
      : 'assistant';
    const userIds = (raw.watches?.userIds ?? []).filter((id) => UUID.test(id));
    const scope = userIds.length
      ? sql`AND l.assigned_user_id IN (${sql.join(
          userIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql``;
    const from = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const [counts] = await this.rows(sql`
      SELECT
        count(*) FILTER (WHERE a.type = 'note_added')::int AS notes,
        count(*) FILTER (WHERE a.type = 'task_created')::int AS tasks,
        count(*) FILTER (WHERE a.type = 'assignment')::int AS reassigns,
        count(*) FILTER (WHERE a.type = 'stage_change')::int AS stage_moves,
        (SELECT count(*)::int FROM lead_followups f JOIN leads l ON l.id = f.lead_id WHERE f.organization_id = ${v.organizationId}
          AND f.created_at >= ${from}::timestamptz AND f.type = 'human_initiated' ${scope}) AS followups
      FROM lead_activities a JOIN leads l ON l.id = a.lead_id
      WHERE a.organization_id = ${v.organizationId} AND a.created_at >= ${from}::timestamptz AND a.performed_by_id IS NOT NULL
        AND COALESCE(a.metadata ->> '_via', '') NOT IN ('assistant', 'ai_employee') ${scope}`);
    const c = {
      notes: Number(counts?.notes) || 0,
      tasks: Number(counts?.tasks) || 0,
      followups: Number(counts?.followups) || 0,
      reassigns: Number(counts?.reassigns) || 0,
      stageMoves: Number(counts?.stage_moves) || 0,
    };
    const covers = {
      notes: preset !== 'watcher',
      tasks: preset !== 'watcher',
      followups: preset !== 'watcher',
      reassigns: preset === 'manager' || preset === 'act_like_me',
      stageMoves: preset === 'manager' || preset === 'act_like_me',
    };
    const wouldDo = (Object.keys(c) as Array<keyof typeof c>).reduce(
      (s, k) => s + (covers[k] ? c[k] : 0),
      0,
    );
    return {
      preset,
      last7Days: c,
      covers,
      wouldDo,
      grants: PRESET_GRANTS[preset],
      shadowDays: PROBATION.shadowDays,
    };
  }

  /* ---------- grants ---------- */

  async grants(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    await this.forBoss(v, id);
    const rows = await this.rows(sql`
      SELECT id, tier, tool, mode, limits, source, source_hold_id, granted_by, expires_at, created_at
      FROM ai_employee_grants WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid
        AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
      ORDER BY tier, tool NULLS FIRST, created_at DESC`);
    const s = await this.v2Summary(v.organizationId, id);
    return {
      preset: s.preset,
      phase: s.phase,
      grants: rows.map((r) => ({
        id: r.id,
        tier: Number(r.tier),
        tool: r.tool ?? null,
        mode: r.mode,
        limits: r.limits ?? {},
        source: r.source,
        sourceHoldId: r.source_hold_id ?? null,
        grantedBy: r.granted_by ?? null,
        expiresAt: iso(r.expires_at),
        createdAt: iso(r.created_at),
      })),
      tiers: this.presets().tiers,
    };
  }

  private async writePreset(v: EmployeeViewer, id: string, preset: PresetName) {
    await this.database.db.execute(sql`
      UPDATE ai_employee_grants SET revoked_at = now(), updated_at = now()
      WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid AND revoked_at IS NULL AND source IN ('preset', 'owner')`);
    for (const g of PRESET_GRANTS[preset])
      await this.insertGrant(v, id, { ...g, source: 'preset' });
  }

  private async insertGrant(
    v: EmployeeViewer,
    id: string,
    g: PresetRow & { source: 'preset' | 'owner' },
  ) {
    await this.database.db.execute(sql`
      INSERT INTO ai_employee_grants (organization_id, employee_id, tier, tool, mode, limits, source, granted_by)
      VALUES (${v.organizationId}, ${id}::uuid, ${g.tier}, ${g.tool ?? null}, ${g.mode}, ${JSON.stringify(g.limits ?? {})}::jsonb, ${g.source}, ${v.userId}::uuid)`);
  }

  /** PUT grants: `preset` resets to the preset's rows; `rows` set one tier (or one tool) each. */
  async updateGrants(
    v: EmployeeViewer,
    id: string,
    body: {
      preset?: string;
      confirmText?: string;
      rows?: Array<{
        tier: number;
        tool?: string | null;
        mode: string;
        limits?: Limits;
      }>;
    },
  ) {
    await this.assertOn(v.organizationId);
    if (!this.isManager(v))
      throw new ForbiddenException(
        'Only the owner or an admin can change powers',
      );
    await this.employees.mustGet(v.organizationId, id);
    const before = await this.grants(v, id);
    if (body.preset) {
      const preset = body.preset as PresetName;
      if (!PRESETS.includes(preset))
        throw new BadRequestException('Unknown preset');
      this.assertPresetAllowed(v, preset, body.confirmText);
      if (
        v.role !== 'owner' &&
        PRESET_GRANTS[preset].some(
          (g) => ownerOnlyTier(g.tier) && g.mode !== 'off',
        )
      )
        throw new ForbiddenException('Only the owner can pick this preset');
      await this.writePreset(v, id, preset);
      await this.database.db.execute(
        sql`UPDATE ai_employees SET preset = ${preset}, updated_at = now() WHERE organization_id = ${v.organizationId} AND id = ${id}::uuid`,
      );
    }
    for (const r of body.rows ?? []) {
      const tier = Number(r.tier) as Tier;
      if (!TIERS.includes(tier))
        throw new BadRequestException(`Unknown tier ${r.tier}`);
      const mode = r.mode as GrantMode;
      if (!allowedModes(tier).includes(mode))
        throw new BadRequestException(`T${tier} cannot be "${mode}"`);
      if (ownerOnlyTier(tier) && v.role !== 'owner')
        throw new ForbiddenException(
          `Only the owner can change T${tier} powers`,
        );
      const tool = r.tool ? String(r.tool) : null;
      if (tool && toolTier(tool) !== tier)
        throw new BadRequestException(`${tool} is not a T${tier} tool`);
      await this.database.db.execute(sql`
        UPDATE ai_employee_grants SET revoked_at = now(), updated_at = now()
        WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid AND revoked_at IS NULL AND tier = ${tier}
          AND source IN ('preset', 'owner') AND ${tool ? sql`tool = ${tool}` : sql`tool IS NULL`}`);
      await this.insertGrant(v, id, {
        tier,
        tool,
        mode,
        limits: sanitizeLimits(r.limits),
        source: 'owner',
      });
    }
    const after = await this.grants(v, id);
    await this.journal
      .write({
        organizationId: v.organizationId,
        employeeId: id,
        kind: 'grant_change',
        actorKind: 'human',
        actorUserId: v.userId,
        before: before.grants.map(slimGrant),
        after: after.grants.map(slimGrant),
      })
      .catch(() => null);
    return after;
  }

  async revokeGrant(v: EmployeeViewer, id: string, grantId: string) {
    await this.assertOn(v.organizationId);
    if (!this.isManager(v))
      throw new ForbiddenException(
        'Only the owner or an admin can change powers',
      );
    if (!UUID.test(grantId)) throw new NotFoundException('Grant not found');
    const [g] = await this.rows(
      sql`SELECT tier FROM ai_employee_grants WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid AND id = ${grantId}::uuid AND revoked_at IS NULL`,
    );
    if (!g) throw new NotFoundException('Grant not found');
    if (ownerOnlyTier(Number(g.tier) as Tier) && v.role !== 'owner')
      throw new ForbiddenException('Only the owner can change this power');
    await this.database.db.execute(
      sql`UPDATE ai_employee_grants SET revoked_at = now(), updated_at = now() WHERE id = ${grantId}::uuid`,
    );
    await this.journal
      .write({
        organizationId: v.organizationId,
        employeeId: id,
        kind: 'grant_change',
        actorKind: 'human',
        actorUserId: v.userId,
        grantId,
        after: { revoked: grantId },
      })
      .catch(() => null);
    return this.grants(v, id);
  }

  /* ---------- holds ---------- */

  /** The Approvals inbox: holds the viewer may decide, with employee, lead, run trigger and recipient count. */
  async listHolds(
    v: EmployeeViewer,
    q: { status?: string | null; employeeId?: string | null },
  ) {
    const { holds } = await this.runner.listHolds(v, q);
    return { holds: await this.enrich(v.organizationId, holds) };
  }

  async getHold(v: EmployeeViewer, holdId: string) {
    await this.assertOn(v.organizationId);
    if (!UUID.test(holdId)) throw new NotFoundException('Hold not found');
    const [h] = await this.rows(sql`
      SELECT id, employee_id, run_id, lead_id, tool, tier, args, edited_args, preview, reason, approver_ids, status, expires_at, created_at, decided_by, decided_at, decision_note
      ,
        (SELECT u.name FROM ai_employees e JOIN users u ON u.id = COALESCE(e.sponsor_user_id, e.created_by) WHERE e.id = ai_employee_holds.employee_id) AS sponsor_name
      FROM ai_employee_holds WHERE organization_id = ${v.organizationId} AND id = ${holdId}::uuid`);
    if (!h) throw new NotFoundException('Hold not found');
    if (
      !this.isManager(v) &&
      !((h.approver_ids as string[]) ?? []).includes(v.userId)
    )
      throw new ForbiddenException('You are not an approver of this hold');
    return { hold: (await this.enrich(v.organizationId, [h]))[0] };
  }

  private async enrich(orgId: string, holds: Row[]) {
    if (!holds.length) return [];
    const ids = (k: string) => [
      ...new Set(
        holds
          .map((h) => h[k])
          .filter((x): x is string => typeof x === 'string' && UUID.test(x)),
      ),
    ];
    const list = (xs: string[]) =>
      sql.join(
        xs.map((x) => sql`${x}::uuid`),
        sql`, `,
      );
    const emp = ids('employee_id');
    const leads = ids('lead_id');
    const runs = ids('run_id');
    const users = [
      ...new Set(
        holds
          .flatMap((h) => [
            h.decided_by,
            ...((h.approver_ids as string[]) ?? []),
          ])
          .filter((x): x is string => typeof x === 'string' && UUID.test(x)),
      ),
    ];
    const [eRows, lRows, rRows, uRows] = await Promise.all([
      emp.length
        ? this.rows(
            sql`SELECT id, name, avatar, sponsor_user_id FROM ai_employees WHERE organization_id = ${orgId} AND id IN (${list(emp)})`,
          )
        : [],
      leads.length
        ? this.rows(
            sql`SELECT id, name, phone FROM leads WHERE organization_id = ${orgId} AND id IN (${list(leads)})`,
          )
        : [],
      runs.length
        ? this.rows(
            sql`SELECT id, trigger, duty_kind, trigger_id, wakeup_id FROM ai_employee_runs WHERE organization_id = ${orgId} AND id IN (${list(runs)})`,
          )
        : [],
      users.length
        ? this.rows(
            sql`SELECT id, coalesce(nullif(trim(name), ''), email) AS name FROM users WHERE id IN (${list(users)})`,
          )
        : [],
    ]);
    const by = (rows: Row[]) => new Map(rows.map((r) => [String(r.id), r]));
    const E = by(eRows as Row[]);
    const L = by(lRows as Row[]);
    const R = by(rRows as Row[]);
    const U = by(uRows as Row[]);
    return holds.map((h) => {
      const args = (h.args ?? {}) as Record<string, unknown>;
      const preview = (h.preview ?? {}) as Record<string, unknown>;
      const e = E.get(String(h.employee_id));
      const l = L.get(String(h.lead_id));
      const r = R.get(String(h.run_id));
      return {
        id: h.id,
        employeeId: h.employee_id,
        employeeName: (e?.name as string) ?? null,
        employeeAvatar: e?.avatar ?? null,
        sponsorName:
          (h.sponsor_name as string) ??
          (e?.sponsor_user_id
            ? ((U.get(e.sponsor_user_id as string)?.name as string) ?? null)
            : null),
        runId: h.run_id ?? null,
        leadId: h.lead_id ?? null,
        leadName: (l?.name as string) ?? null,
        tool: h.tool,
        tier: Number(h.tier),
        args,
        editedArgs: h.edited_args ?? null,
        preview,
        reason: h.reason ?? null,
        recipients: recipientCount(args, preview),
        amountInr: amountOf(args, preview),
        trigger: r
          ? {
              kind: r.trigger as string,
              dutyKind: (r.duty_kind as string) ?? null,
              viaEvent: Boolean(r.trigger_id),
              viaWakeup: Boolean(r.wakeup_id),
            }
          : null,
        browser: browserOf(args, preview),
        approvers: ((h.approver_ids as string[]) ?? []).map((id) => ({
          userId: id,
          name: (U.get(id)?.name as string) ?? null,
        })),
        status: h.status,
        stale:
          h.status === 'stale' ||
          preview.stale === true ||
          h.decision_note === 'stale',
        alwaysAllowable: [1, 2, 3, 5].includes(Number(h.tier)),
        expiresAt: iso(h.expires_at),
        createdAt: iso(h.created_at),
        decidedBy: h.decided_by
          ? {
              userId: h.decided_by,
              name: (U.get(h.decided_by as string)?.name as string) ?? null,
            }
          : null,
        decidedAt: iso(h.decided_at),
        decisionNote: (h.decision_note as string) ?? null,
      };
    });
  }

  /** MCP: only a person (or super admin) decides; any AI kind, and an MCP key, is refused (API doc §1). */
  decidingKind(actor: PolicyActor): ActorKind | null {
    const kind = resolveActorKind(actor);
    return DECIDING_ACTOR_KINDS.includes(kind) ? kind : null;
  }

  async decideBatch(
    v: EmployeeViewer,
    items: Array<{
      holdId: string;
      action: 'approve' | 'reject';
      note?: string;
    }>,
  ) {
    if (!Array.isArray(items) || !items.length || items.length > 50)
      throw new BadRequestException('Send 1 to 50 holds');
    const results = [];
    for (const it of items) {
      const decision: HoldDecision =
        it.action === 'approve'
          ? { action: 'approve', note: it.note }
          : { action: 'reject', note: it.note };
      try {
        const res = await this.runner.decideHold(v, it.holdId, decision);
        results.push({ ...res, holdId: it.holdId });
      } catch (err) {
        results.push({
          holdId: it.holdId,
          error: String((err as Error)?.message ?? err),
        });
      }
    }
    return { results };
  }

  /* ---------- probation ---------- */

  async probation(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    await this.forBoss(v, id);
    const s = await this.v2Summary(v.organizationId, id);
    const [last] = await this.rows(
      sql`SELECT outcome, finished_at FROM ai_employee_runs WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid AND duty_kind = 'probation' ORDER BY started_at DESC LIMIT 1`,
    );
    const [c] = await this.rows(sql`
      SELECT count(*) FILTER (WHERE kind = 'would_do')::int AS would_do,
             count(*) FILTER (WHERE kind = 'deny')::int AS denied,
             count(*) FILTER (WHERE kind = 'manipulation_flag')::int AS flags
      FROM ai_employee_journal WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid AND erased_at IS NULL
        AND created_at >= now() - interval '${sql.raw(String(PROBATION.shadowDays))} days'`);
    return {
      phase: s.phase,
      shadowUntil: s.shadowUntil,
      shadowDays: PROBATION.shadowDays,
      wouldDoSoFar: Number(c?.would_do) || 0,
      deniedSoFar: Number(c?.denied) || 0,
      flagsSoFar: Number(c?.flags) || 0,
      result: last
        ? {
            ...(last.outcome as Record<string, unknown>),
            scoredAt: iso(last.finished_at),
          }
        : null,
    };
  }

  async makeLive(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    this.assertOwner(v, 'make an AI employee live');
    await this.employees.mustGet(v.organizationId, id);
    await this.database.db.execute(
      sql`UPDATE ai_employees SET phase = 'live', shadow_until = NULL, updated_at = now() WHERE organization_id = ${v.organizationId} AND id = ${id}::uuid`,
    );
    await this.journal
      .write({
        organizationId: v.organizationId,
        employeeId: id,
        kind: 'phase_change',
        actorKind: 'human',
        actorUserId: v.userId,
        after: { phase: 'live' },
      })
      .catch(() => null);
    return this.probation(v, id);
  }

  async extendProbation(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    this.assertOwner(v, 'extend probation');
    await this.employees.mustGet(v.organizationId, id);
    await this.database.db.execute(sql`
      UPDATE ai_employees SET phase = 'shadow', shadow_until = GREATEST(coalesce(shadow_until, now()), now()) + interval '${sql.raw(String(PROBATION.shadowDays))} days', updated_at = now()
      WHERE organization_id = ${v.organizationId} AND id = ${id}::uuid`);
    const s = await this.v2Summary(v.organizationId, id);
    await this.journal
      .write({
        organizationId: v.organizationId,
        employeeId: id,
        kind: 'phase_change',
        actorKind: 'human',
        actorUserId: v.userId,
        after: { phase: 'shadow', shadowUntil: s.shadowUntil },
      })
      .catch(() => null);
    return this.probation(v, id);
  }

  /* ---------- journal timeline ---------- */

  async journalList(
    v: EmployeeViewer,
    id: string,
    q: { cursor?: string | null; kind?: string | null; limit?: number },
  ) {
    await this.assertOn(v.organizationId);
    await this.forBoss(v, id);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 50));
    const cursor =
      q.cursor && /^\d+$/.test(q.cursor)
        ? sql`AND j.seq < ${Number(q.cursor)}`
        : sql``;
    const kinds = (q.kind ?? '').split(',').filter((k) => /^[a-z_]+$/.test(k));
    const kindCond = kinds.length
      ? sql`AND j.kind IN (${sql.join(
          kinds.map((k) => sql`${k}`),
          sql`, `,
        )})`
      : sql``;
    const rows = await this.rows(sql`
      SELECT j.id, j.seq, j.kind, j.tool, j.tier, j.run_id, j.hold_id, j.lead_id, l.name AS lead_name, j.actor_kind, j.actor_user_id,
        j.result, j.undo IS NOT NULL AS has_undo, j.created_at,
        (SELECT h.status FROM ai_employee_holds h WHERE h.id = j.hold_id) AS hold_status,
        EXISTS (SELECT 1 FROM ai_employee_journal u WHERE u.organization_id = j.organization_id AND u.employee_id = j.employee_id AND u.kind = 'undo' AND u.after ->> 'rowId' = j.id::text) AS undone
      FROM ai_employee_journal j LEFT JOIN leads l ON l.id = j.lead_id
      WHERE j.organization_id = ${v.organizationId} AND j.employee_id = ${id}::uuid AND j.erased_at IS NULL ${cursor} ${kindCond}
      ORDER BY j.seq DESC LIMIT ${limit}`);
    const undoUntil = Date.now() - 7 * 86_400_000;
    return {
      rows: rows.map((r) => {
        const at = new Date(String(r.created_at)).getTime();
        return {
          id: r.id,
          seq: Number(r.seq),
          kind: r.kind,
          group: timelineGroup(
            String(r.kind),
            (r.hold_status as string) ?? null,
          ),
          tool: r.tool ?? null,
          tier: num(r.tier),
          runId: r.run_id ?? null,
          holdId: r.hold_id ?? null,
          holdStatus: r.hold_status ?? null,
          leadId: r.lead_id ?? null,
          leadName: r.lead_name ?? null,
          actorKind: r.actor_kind,
          result: r.result ?? null,
          undone: Boolean(r.undone),
          undoable:
            r.kind === 'write' &&
            Boolean(r.has_undo) &&
            !r.undone &&
            at > undoUntil,
          createdAt: iso(r.created_at),
        };
      }),
      nextCursor:
        rows.length === limit ? String(rows[rows.length - 1].seq) : null,
    };
  }

  /* ---------- runs ---------- */

  async run(v: EmployeeViewer, runId: string) {
    await this.assertOn(v.organizationId);
    if (!UUID.test(runId)) throw new NotFoundException('Run not found');
    const [run] = await this.rows(
      sql`SELECT id, employee_id, duty_kind, trigger, status, cost_usd, started_at, finished_at, outcome, error, steps_used, tokens_used, profile, tainted_at FROM ai_employee_runs WHERE organization_id = ${v.organizationId} AND id = ${runId}::uuid`,
    );
    if (!run) throw new NotFoundException('Run not found');
    await this.forBoss(v, String(run.employee_id));
    const steps = await this.rows(
      sql`SELECT step_no, call_idx, tool, tier, status, error, hold_id, claimed_at, finished_at FROM ai_employee_run_steps WHERE run_id = ${runId}::uuid ORDER BY step_no, call_idx`,
    );
    return {
      run: {
        id: run.id,
        employeeId: run.employee_id,
        dutyKind: run.duty_kind,
        trigger: run.trigger,
        status: run.status,
        costUsd: Number(run.cost_usd) || 0,
        startedAt: iso(run.started_at),
        finishedAt: iso(run.finished_at),
        outcome: run.outcome ?? {},
        error: run.error ?? null,
        stepsUsed: Number(run.steps_used) || 0,
        tokensUsed: Number(run.tokens_used) || 0,
        tainted: Boolean(run.tainted_at),
      },
      steps: steps.map((s) => ({
        stepNo: Number(s.step_no),
        callIdx: Number(s.call_idx),
        tool: s.tool,
        tier: Number(s.tier),
        status: s.status,
        error: s.error ?? null,
        holdId: s.hold_id ?? null,
        claimedAt: iso(s.claimed_at),
        finishedAt: iso(s.finished_at),
      })),
    };
  }

  /* ---------- budget (rupees) ---------- */

  async getBudget(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    const e = await this.forBoss(v, id);
    const limitUsd = this.budget.limitOf(e);
    const spentUsd = await this.budget.spentToday(v.organizationId, id);
    const [week] = await this.rows(
      sql`SELECT COALESCE(sum(cost_estimate::numeric), 0)::float AS usd FROM ai_usage_logs WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid AND created_at >= now() - interval '7 days'`,
    );
    const guard = await this.sendGuard(v, true);
    const sentToday = await this.sentToday(v.organizationId, id);
    const inr = (usd: number) => Math.round(usd * INR_PER_USD * 100) / 100;
    const rate = await this.creditsPerUsd();
    const credits = (usd: number) => (rate > 0 ? Math.round(usd * rate * 100) / 100 : null);
    return {
      limitUsd,
      // What people see (credits); null when the rate is unknown.
      limitCredits: credits(limitUsd),
      spentTodayCredits: credits(spentUsd),
      spentWeekCredits: credits(Number(week?.usd) || 0),
      maxCredits: credits(EMPLOYEE_BUDGET.maxDailyUsd),
      creditsPerUsd: rate,
      spentTodayUsd: spentUsd,
      spentWeekUsd: Number(week?.usd) || 0,
      limitInr: inr(limitUsd),
      spentTodayInr: inr(spentUsd),
      spentWeekInr: inr(Number(week?.usd) || 0),
      maxInr: inr(EMPLOYEE_BUDGET.maxDailyUsd),
      maxDailyUsd: EMPLOYEE_BUDGET.maxDailyUsd,
      inrPerUsd: INR_PER_USD,
      quietHours: guard.settings.quietHours,
      perEmployeePerDay: guard.settings.perEmployeePerDay,
      perEmployeePerDayEvolution: guard.settings.perEmployeePerDayEvolution,
      sentToday,
    };
  }

  /** Customer messages this employee sent today: the send guard's own per-employee counter (its daily cap). */
  private async sentToday(organizationId: string, employeeId: string): Promise<number> {
    if (!this.sendCounters) return 0;
    try {
      const [org] = await this.rows(sql`SELECT settings FROM organizations WHERE id = ${organizationId}`);
      const timeZone = resolveOrgTimezone((org?.settings as Record<string, any>) ?? {});
      const day = orgDayKey(new Date(), timeZone);
      return await this.sendCounters.get(organizationId, day, timeZone, {
        kind: 'actor',
        id: actorCounterId({ actorKind: 'employee', employeeId }),
      });
    } catch {
      return 0;
    }
  }

  /** PATCH budget (owner): the employee's daily rupees; quiet hours and the Evolution cap are org send guard settings. */
  async updateBudget(
    v: EmployeeViewer,
    id: string,
    body: {
      dailyBudgetInr?: number;
      /** Same budget in USD (MCP sends credits, turned into USD on the MCP edge); wins over rupees. */
      dailyBudgetUsd?: number;
      quietHours?: { from: string; to: string };
      perEmployeePerDayEvolution?: number;
    },
  ) {
    await this.assertOn(v.organizationId);
    this.assertOwner(v, 'change an AI employee budget');
    if (body.dailyBudgetUsd != null || body.dailyBudgetInr != null) {
      const usd = Math.max(
        0,
        Math.min(
          EMPLOYEE_BUDGET.maxDailyUsd,
          body.dailyBudgetUsd != null
            ? Number(body.dailyBudgetUsd)
            : Number(body.dailyBudgetInr) / INR_PER_USD,
        ),
      );
      if (!Number.isFinite(usd))
        throw new BadRequestException('dailyBudgetInr must be a number');
      await this.employees.update(v, id, {
        dailyBudgetUsd: Math.round(usd * 10000) / 10000,
      });
    }
    const guardPatch: Partial<SendGuardSettings> = {};
    if (body.quietHours) guardPatch.quietHours = body.quietHours;
    if (body.perEmployeePerDayEvolution != null)
      guardPatch.perEmployeePerDayEvolution = body.perEmployeePerDayEvolution;
    if (Object.keys(guardPatch).length)
      await this.updateSendGuard(v, guardPatch);
    return this.getBudget(v, id);
  }

  /* ---------- memory ---------- */

  async listMemory(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    await this.forBoss(v, id);
    const rows = await this.memory.list(v.organizationId, id, null);
    return { memory: rows };
  }

  private memoryActor(v: EmployeeViewer) {
    if (!this.isManager(v))
      throw new ForbiddenException(
        'Only the owner or an admin can change memory',
      );
    return {
      kind: 'human' as const,
      userId: v.userId,
      isOwner: v.role === 'owner',
    };
  }

  async updateMemory(v: EmployeeViewer, memoryId: string, text: string) {
    await this.assertOn(v.organizationId);
    if (!text?.trim()) throw new BadRequestException('text is required');
    const row = await this.memory.update(
      v.organizationId,
      memoryId,
      text.trim().slice(0, 4000),
      this.memoryActor(v),
    );
    if (!row) throw new NotFoundException('Memory not found');
    return row;
  }

  async deleteMemory(v: EmployeeViewer, memoryId: string) {
    await this.assertOn(v.organizationId);
    return {
      ok: await this.memory.remove(
        v.organizationId,
        memoryId,
        this.memoryActor(v),
      ),
    };
  }

  async memoryVersions(v: EmployeeViewer, memoryId: string) {
    await this.assertOn(v.organizationId);
    this.memoryActor(v);
    return { versions: await this.memory.versions(v.organizationId, memoryId) };
  }

  async restoreMemory(v: EmployeeViewer, memoryId: string, version: number) {
    await this.assertOn(v.organizationId);
    const row = await this.memory.restore(
      v.organizationId,
      memoryId,
      Number(version),
      this.memoryActor(v),
    );
    if (!row) throw new NotFoundException('Memory version not found');
    return row;
  }

  async trustMemory(v: EmployeeViewer, memoryId: string) {
    await this.assertOn(v.organizationId);
    this.assertOwner(v, 'trust a memory');
    const row = await this.memory.trust(v.organizationId, memoryId, {
      kind: 'human',
      userId: v.userId,
    });
    if (!row) throw new NotFoundException('Memory not found');
    return row;
  }

  /* ---------- P3: promotions, weekly sample, daily digest, subscription stats ---------- */

  async promotions(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    await this.forBoss(v, id);
    const rows = ((await this.promotion?.listPromotions(
      v.organizationId,
      id,
    )) ?? []) as Row[];
    return {
      promotions: rows.map((r) => {
        const o = (r.outcome ?? {}) as Record<string, unknown>;
        return {
          id: r.id,
          tool: (o.tool as string) ?? null,
          tier: num(o.tier),
          toMode: (o.toMode as string) ?? 'auto',
          approved: Number(o.approved) || 0,
          total: Number(o.total) || 0,
          status: (o.status as string) ?? 'open',
          createdAt: iso(r.started_at),
        };
      }),
    };
  }

  async decidePromotion(v: EmployeeViewer, offerId: string, accept: boolean) {
    await this.assertOn(v.organizationId);
    this.assertOwner(v, 'accept a promotion');
    if (!UUID.test(offerId) || !this.promotion)
      throw new NotFoundException('Promotion not found');
    return this.promotion.decidePromotion(v.organizationId, offerId, accept, {
      kind: 'human',
      userId: v.userId,
      isOwner: true,
    });
  }

  /** The latest weekly sample: up to 5 Auto actions to mark right or wrong ("wrong" counts as an undo). */
  async weeklySample(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    await this.forBoss(v, id);
    const [run] = await this.rows(
      sql`SELECT id, outcome, started_at FROM ai_employee_runs WHERE organization_id = ${v.organizationId} AND employee_id = ${id}::uuid AND duty_kind = 'weekly_sample' ORDER BY started_at DESC LIMIT 1`,
    );
    const ids = (
      ((run?.outcome as Record<string, unknown>)?.rowIds as string[]) ?? []
    ).filter((x) => UUID.test(x));
    if (!run || !ids.length)
      return { sampleId: null, createdAt: null, rows: [] };
    const rows = await this.rows(sql`
      SELECT j.id, j.tool, j.tier, j.lead_id, l.name AS lead_name, j.created_at,
        EXISTS (SELECT 1 FROM ai_employee_journal u WHERE u.organization_id = j.organization_id AND u.employee_id = j.employee_id AND u.kind = 'undo' AND u.after ->> 'weeklySampleWrong' = j.id::text) AS marked_wrong
      FROM ai_employee_journal j LEFT JOIN leads l ON l.id = j.lead_id
      WHERE j.organization_id = ${v.organizationId} AND j.id IN (${sql.join(
        ids.map((x) => sql`${x}::uuid`),
        sql`, `,
      )})
      ORDER BY j.created_at DESC`);
    return {
      sampleId: run.id,
      createdAt: iso(run.started_at),
      rows: rows.map((r) => ({
        id: r.id,
        tool: r.tool ?? null,
        tier: num(r.tier),
        leadId: r.lead_id ?? null,
        leadName: r.lead_name ?? null,
        createdAt: iso(r.created_at),
        markedWrong: Boolean(r.marked_wrong),
      })),
    };
  }

  async reviewSample(
    v: EmployeeViewer,
    rowId: string,
    verdict: 'right' | 'wrong',
  ) {
    await this.assertOn(v.organizationId);
    if (!UUID.test(rowId) || !this.promotion)
      throw new NotFoundException('Action not found');
    const [row] = await this.rows(
      sql`SELECT employee_id FROM ai_employee_journal WHERE organization_id = ${v.organizationId} AND id = ${rowId}::uuid`,
    );
    if (!row) throw new NotFoundException('Action not found');
    await this.forBoss(v, row.employee_id as string);
    return this.promotion.reviewSample(v.organizationId, rowId, verdict, {
      kind: 'human',
      userId: v.userId,
    });
  }

  /** The owner's daily report (system-built from each diary), for an org day (default yesterday). */
  async dailyDigest(v: EmployeeViewer, date?: string | null) {
    await this.assertOn(v.organizationId);
    if (!this.isManager(v))
      throw new ForbiddenException(
        'Only the owner or an admin can read the daily report',
      );
    if (!this.digestService)
      throw new NotFoundException('The daily report is not available');
    const digest = await this.digestService.build(v.organizationId, {
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
      send: false,
    });
    // Spend in credits next to the rupee figure (people see credits only; the diary's rupees are USD × DIARY_USD_INR).
    const rate = await this.creditsPerUsd();
    const credits = (inrValue: number) => (rate > 0 ? Math.round((inrValue / DIARY_USD_INR) * rate * 100) / 100 : null);
    return {
      ...digest,
      lines: digest.lines.map((l) => ({ ...l, spentCredits: credits(l.spentInr) })),
      totals: { ...digest.totals, spentCredits: credits(digest.totals.spentInr) },
    };
  }

  /** Per subscription: last fired, runs today and cost today (WS3 lists the subscriptions themselves). */
  async subscriptionStats(v: EmployeeViewer, id: string) {
    await this.assertOn(v.organizationId);
    await this.forBoss(v, id);
    const rows = await this.rows(sql`
      SELECT t.subscription_id,
        max(t.fired_at) AS last_fired_at,
        count(DISTINCT r.id) FILTER (WHERE r.started_at >= date_trunc('day', now())) ::int AS runs_today,
        COALESCE((SELECT sum(u.cost_estimate::numeric) FROM ai_usage_logs u JOIN ai_employee_runs r2 ON r2.id = u.run_id
          JOIN ai_employee_triggers t2 ON t2.id = r2.trigger_id
          WHERE t2.subscription_id = t.subscription_id AND u.created_at >= date_trunc('day', now())), 0)::float AS cost_today_usd
      FROM ai_employee_triggers t LEFT JOIN ai_employee_runs r ON r.trigger_id = t.id
      WHERE t.organization_id = ${v.organizationId} AND t.employee_id = ${id}::uuid AND t.subscription_id IS NOT NULL
      GROUP BY t.subscription_id`);
    const inr = (usd: number) => Math.round(usd * INR_PER_USD * 100) / 100;
    const rate = await this.creditsPerUsd();
    return {
      stats: Object.fromEntries(
        rows.map((r) => [
          String(r.subscription_id),
          {
            lastFiredAt: iso(r.last_fired_at),
            runsToday: Number(r.runs_today) || 0,
            costTodayInr: inr(Number(r.cost_today_usd) || 0),
            costTodayCredits: rate > 0 ? Math.round((Number(r.cost_today_usd) || 0) * rate * 100) / 100 : null,
          },
        ]),
      ),
    };
  }

  /* ---------- send guard + number health (org) ---------- */

  async sendGuard(v: EmployeeViewer, skipFlag = false) {
    if (!skipFlag) await this.assertOn(v.organizationId);
    const [org] = await this.rows(
      sql`SELECT settings FROM organizations WHERE id = ${v.organizationId}`,
    );
    return {
      settings: resolveSendGuardSettings(
        (org?.settings as Record<string, unknown>) ?? {},
      ),
      defaults: DEFAULT_SEND_GUARD_SETTINGS,
    };
  }

  /** Owner. Only the fields sent change (merged over the saved object, then validated by the resolver). */
  async updateSendGuard(v: EmployeeViewer, patch: Partial<SendGuardSettings>) {
    await this.assertOn(v.organizationId);
    this.assertOwner(v, 'change the AI send guard');
    const [org] = await this.rows(
      sql`SELECT settings FROM organizations WHERE id = ${v.organizationId}`,
    );
    const saved = (((org?.settings as Record<string, unknown>) ?? {})
      .aiSendGuard ?? {}) as Record<string, unknown>;
    const defined = Object.fromEntries(
      Object.entries(patch ?? {}).filter(
        ([k, val]) => val !== undefined && k in DEFAULT_SEND_GUARD_SETTINGS,
      ),
    );
    const next = resolveSendGuardSettings({
      aiSendGuard: { ...saved, ...defined },
    });
    await this.database.db.execute(
      sql`UPDATE organizations SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{aiSendGuard}', ${JSON.stringify(next)}::jsonb, true), updated_at = now() WHERE id = ${v.organizationId}`,
    );
    clearOrgModulesCache(v.organizationId);
    return this.sendGuard(v);
  }

  async numbers(v: EmployeeViewer) {
    await this.assertOn(v.organizationId);
    if (!this.isManager(v))
      throw new ForbiddenException(
        'Only the owner or an admin can see number health',
      );
    const rows = (await this.numberHealth?.numbers(v.organizationId)) ?? [];
    return {
      numbers: rows.map((n) => {
        const pause: { at?: string; reason?: string } | null = objOf<{
          at?: string;
          reason?: string;
        }>(n.metadata?.aiSendPause);
        return {
          id: n.id,
          name: n.name,
          phoneNumber: n.phoneNumber,
          provider: n.provider,
          status: n.status,
          purpose: n.purpose,
          paused: Boolean(pause),
          pausedAt: pause?.at ?? null,
          pauseReason: pause?.reason ?? null,
        };
      }),
    };
  }

  async resumeNumber(v: EmployeeViewer, instanceId: string) {
    await this.assertOn(v.organizationId);
    this.assertOwner(v, 'resume a paused number');
    if (!UUID.test(instanceId)) throw new NotFoundException('Number not found');
    return {
      ok:
        (await this.numberHealth?.resume(v.organizationId, instanceId)) ??
        false,
    };
  }
}

function sanitizeLimits(l: unknown): Limits {
  const src = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
  const out: Limits = {};
  for (const k of [
    'perDay',
    'perRun',
    'perLead',
    'rowCap',
    'recipientCap',
    'amountCeilingInr',
    'discountCeilingPct',
  ] as const) {
    const n = Number(src[k]);
    if (src[k] != null && src[k] !== '' && Number.isFinite(n) && n >= 0)
      out[k] = Math.round(n);
  }
  const scope = src.scope as { leads?: string } | undefined;
  if (scope?.leads === 'all' || scope?.leads === 'watched')
    out.scope = { leads: scope.leads };
  return out;
}

const slimGrant = (g: {
  tier: number;
  tool: unknown;
  mode: unknown;
  limits: unknown;
}) => ({ tier: g.tier, tool: g.tool, mode: g.mode, limits: g.limits });

/** Timeline buckets: done · held · blocked (a policy refusal) · denied (a person said no) · would do (shadow). */
export function timelineGroup(
  kind: string,
  holdStatus: string | null,
): 'done' | 'held' | 'blocked' | 'denied' | 'would_do' | 'other' {
  if (kind === 'write') return 'done';
  if (kind === 'would_do' || kind === 'suggest') return 'would_do';
  if (kind === 'deny') return 'blocked';
  if (kind === 'hold')
    return holdStatus === 'rejected'
      ? 'denied'
      : holdStatus === 'executed' || holdStatus === 'approved'
        ? 'done'
        : 'held';
  if (kind === 'hold_decision')
    return holdStatus === 'rejected' ? 'denied' : 'other';
  return 'other';
}

function recipientCount(
  args: Record<string, unknown>,
  preview: Record<string, unknown>,
): number {
  if (typeof preview.recipients === 'number') return preview.recipients;
  if (Array.isArray(preview.recipients)) return preview.recipients.length;
  for (const k of ['leadIds', 'recipients', 'phones', 'to', 'conversationIds'])
    if (Array.isArray(args[k])) return (args[k] as unknown[]).length;
  return args.leadId || args.conversationId || args.phone || args.to ? 1 : 0;
}

function amountOf(
  args: Record<string, unknown>,
  preview: Record<string, unknown>,
): number | null {
  for (const src of [preview, args])
    for (const k of [
      'amountInr',
      'amount',
      'total',
      'grandTotal',
      'price',
      'budget',
    ]) {
      const n = Number(src[k]);
      if (src[k] != null && Number.isFinite(n) && n > 0) return n;
    }
  return null;
}

/** A plain object of the given shape, or null. */
function objOf<T>(v: unknown): T | null {
  return v && typeof v === 'object' ? (v as T) : null;
}

function browserOf(
  args: Record<string, unknown>,
  preview: Record<string, unknown>,
) {
  const b: { origin?: string; screenshotId?: string; action?: string } | null =
    objOf<{ origin?: string; screenshotId?: string; action?: string }>(
      preview.browser ?? preview._browser,
    );
  const screenshotId = (b?.screenshotId ??
    args.screenshotId ??
    preview.screenshotId ??
    null) as string | null;
  const origin = (b?.origin ??
    args.origin ??
    (typeof args.url === 'string' ? safeOrigin(args.url) : null)) as
    string | null;
  if (!screenshotId && !origin) return null;
  return { origin, screenshotId, action: b?.action ?? null };
}

function safeOrigin(u: string): string | null {
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
}
