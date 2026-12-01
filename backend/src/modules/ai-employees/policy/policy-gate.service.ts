import { DEFAULT_AI_CREDITS } from '../../ai/utils/ai-credits.util.js';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  aiEmployeeGrants,
  aiEmployeeHolds,
  aiEmployeeRuns,
  aiEmployeeRunSteps,
  aiEmployees,
  workTeams,
} from '../../../core/database/schema/index.js';
import { currentMcpCallContext } from '../../mcp/mcp-call-context.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import { isModuleOn, orgModule } from '../../admin/org-modules.registry.js';
import {
  browserToolAllowedOnSite,
  siteRuleFor,
} from '../device/site-rules.util.js';
import { AiEmployeesV2FlagService } from '../ai-employees-v2-flag.service.js';
import {
  HOLD_DEFAULTS,
  POLICY_ALLOW,
  isPageTaintTool,
  policyDeny,
  policyHold,
  resolveActorKind,
  stepIdemKey,
  stricterMode,
  textRef,
  type EmployeeActorInfo,
  type GrantMode,
  type JournalKind,
  type Limits,
  type McpCallContext,
  type PolicyActor,
  type PolicyDecision,
  type PolicyGate,
  type ActorKind,
  type CustomerSendResult,
  type DeviceChannel,
  type HoldRequest,
  type JournalEntry,
  type PolicyJournalFields,
  type TextRef,
  type Tier,
} from '../contracts.js';
import { DeviceChannelService } from '../device/device-channel.service.js';
import { HoldsService } from '../holds/holds.service.js';
import { argsHashOf } from '../journal/journal-chain.util.js';
import {
  discountsOf,
  t5AmountOf,
  t5AutoCheck,
  type NegotiationAuthority,
} from './money-ceiling.util.js';
import {
  alwaysAllowCovers,
  hasFreeText,
  scalarText,
} from './grant-bounds.util.js';
import { JournalService } from '../journal/journal.service.js';
import { CustomerSendGuardService } from '../send-guard/customer-send-guard.service.js';
import { isSendGuardTool } from '../send-guard/send-guard-recipients.util.js';
import {
  isBrowserTool,
  isPageCommit,
  originOf,
  recipientsOf,
  rowCountOf,
  sendChannelOf,
  tierBump,
  toolTierInfo,
  type ToolTierInfo,
} from './tiers.js';

/** Rows one bulk call of an employee may touch when its grant sets no rowCap (plan §3 T2). */
export const DEFAULT_EMPLOYEE_ROW_CAP = 25;
/** What one AI-cost tool call is assumed to spend before it runs (USD). */
export const AI_COST_ESTIMATE_USD = 0.005;
/** Budget lines are shown in rupees (₹17 = $0.20, plan §8). */
const INR_PER_USD = DEFAULT_AI_CREDITS.usdInr; // same rate as AI credits
/** P5: a proforma or quote may run on Auto within authority and ≤ ₹5,000 (money-ceiling.util.ts). */
export const T5_AUTO_LIVE = true;
/** P5: a T3 promotion grant runs customer sends on Auto (still held in a tainted run). */
export const T3_PROMOTION_AUTO_LIVE = true;
/**
 * Tools a customer-woken run may call without naming a lead (Rule of Two, plan §4): catalogue,
 * template, authority and stock reads, and its own wake-ups. Everything else must name the waking
 * lead (or its conversation).
 */
export const LEAD_FREE_TOOLS: ReadonlySet<string> = new Set([
  'search_products',
  'get_product',
  'list_categories',
  'get_category',
  'list_catalogs',
  'get_catalog',
  'list_marketing_materials',
  'list_whatsapp_templates',
  'get_whatsapp_template_options',
  'get_negotiation_authority',
  'list_pricing_rules',
  'get_business_identity',
  'search_blocks',
  'list_ops_stock_items',
  'get_free_stock',
  'schedule_my_wakeup',
  'cancel_my_wakeup',
  'list_my_wakeups',
]);
/**
 * Tools an employee may at most Suggest, whatever its grant says (owner decision 2026-11-11): a rule
 * proposal is a draft card for the owner; approving / rejecting / rolling back stays T8.
 */
export const SUGGEST_ONLY_TOOLS: ReadonlySet<string> = new Set(['create_ai_rule_review']);
/**
 * T1 tools denied in a customer-woken or tainted run (Rule of Two): customer text must never write
 * the bot's mistake log, which feeds rule proposals. Owner decision 2026-11-11 (they moved T8 → T1).
 */
export const CLEAN_RUN_ONLY_TOOLS: ReadonlySet<string> = new Set(['log_ai_mistake', 'update_ai_mistake']);
/** A lead whose chat the AI bot answered (same predicate as ai-log-inspect AI_REPLY_WHERE). */
const BOT_REPLY_EXISTS = (leadIdSql: ReturnType<typeof sql>) => sql`EXISTS (
  SELECT 1 FROM leads bl JOIN messages bm ON bm.conversation_id = bl.conversation_id
  WHERE bl.id = ${leadIdSql} AND bm.organization_id = bl.organization_id AND bm.sender_type = 'user' AND bm.is_internal = false
    AND bm.deleted_at IS NULL AND bm.metadata->>'sentBy' = 'system_agent' LIMIT 1)`;

/** AI Employees may use browser_* only after P4 (plan "Browser hands"; WS8 §1). */
export const BROWSER_EMPLOYEES_READY = false;
/** Employee template of the hidden per-person employee that runs side-panel tasks (WS8 §7). */
export const BROWSER_PANEL_TEMPLATE = 'browser_panel';
/** Org module that turns the browser bridge, the panel and the browser_* tools on (WS8 §1). */
export const BROWSER_HANDS_MODULE = 'browserHands';

/** `organizations.settings.browserHands` fields the gate reads (WS8 §11). */
type BrowserHandsSettings = {
  enabled?: boolean;
  blockedOrigins?: string[];
  guideOnlyOrigins?: string[];
  approveEveryStepOrigins?: string[];
};

/** Hold options the extension branch passes (WS4 R3 adds them to HoldRequest). */
type HoldOptions = {
  approverIds?: string[];
  selfApprove?: true;
  excludedApproverIds?: string[];
  expiresAt?: Date;
  preview?: TextRef;
};

/**
 * A call's origin: `args.origin`, else the origin of `args.url`. `browser_open_tab` opens
 * `args.url` (the executor never reads its `origin`), so only the url counts there: an extra
 * `origin` arg must not decide the site rules, the tainted-run check or the journal.
 */
export function browserOriginOf(
  args: Record<string, unknown>,
  tool?: string,
): string | null {
  if (tool === 'browser_open_tab') return originOf(args.url);
  return originOf(args.origin) ?? originOf(args.url);
}

/** Host match of an org list entry ("developers.facebook.com" also covers its subdomains). */
function hostListed(
  origin: string | null,
  list: string[] | undefined,
): boolean {
  if (!origin || !list?.length) return false;
  const host = siteRuleFor(origin).host;
  return list.some((raw) => {
    const entry = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
    return !!entry && (host === entry || host.endsWith(`.${entry}`));
  });
}

type EmployeeRow = typeof aiEmployees.$inferSelect;
type GrantRow = typeof aiEmployeeGrants.$inferSelect;

type Ctx = {
  actor: PolicyActor;
  employee: EmployeeActorInfo;
  row: EmployeeRow;
  tool: string;
  args: Record<string, unknown>;
  info: ToolTierInfo;
  tier: Tier;
  argsHash: string;
  leadId: string | null;
  call: McpCallContext | null;
};

/**
 * The one policy gate every MCP tool call passes (`McpExecutorService.call()`, right after the scope
 * check). Plan §4 "Gate":
 *
 *   stopped / paused / shadow → tier (deny unknown and T8) → tierBump → row scope → grant →
 *   limits and budget estimate → profile / taint → CustomerSendGuard (T3 / T4) → step claim
 *
 * Every outcome is journaled (T0 reads to the read log). Only actors of kind `ai_employee` are gated
 * here: everyone else returns at the first line, so the gate costs them nothing. Employee calls
 * need the `aiEmployeesV2` switch (fails closed) and fail closed on any error.
 *
 * Nested calls (a tool calling `executor.call()` inside another call) inherit the outer step's claim
 * and are journaled as its child row; one with a higher tier than the outer step is denied.
 */
/** Kinds whose sends the P0 `agentSendGuard` switch covers (plan §4 "Covers"; MCP keys per D13). */
const AGENT_SEND_GUARD_KINDS: readonly ActorKind[] = [
  'assistant',
  'webmcp',
  'dashboard',
  'mcp_key',
];

/**
 * The refusal in a guard result for a call the gate cannot rewrite: a deny or hold, a switched
 * number (the call would still go from the unusable one) or a template fallback (the call would
 * still send its free text). Null when the call may go as it is.
 */
export function sendGuardRefusal(r: CustomerSendResult): TextRef | null {
  if (r.outcome !== 'allow') return r.reason;
  const switched = r.notes?.find((n) => n.kind === 'diary.number_switched');
  if (switched)
    return textRef('refusal.number_unhealthy', {
      number: String(switched.params?.number ?? ''),
    });
  if (r.useTemplate) return textRef('refusal.window_closed', { leadName: '' });
  return null;
}

@Injectable()
export class PolicyGateService implements PolicyGate {
  private readonly logger = new Logger(PolicyGateService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly flag: AiEmployeesV2FlagService,
    private readonly journal: JournalService,
    private readonly holds: HoldsService,
    private readonly sendGuard: CustomerSendGuardService,
    @Optional() private readonly device?: DeviceChannelService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The device bridge through its contract (the optional methods come with WS8's real service). */
  private get deviceChannel(): DeviceChannel | undefined {
    return this.device;
  }

  async check(
    actor: PolicyActor,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<PolicyDecision> {
    const kind = resolveActorKind(actor);
    if (kind === 'extension')
      return this.checkExtensionSafe(actor, tool, args || {});
    if (kind !== 'ai_employee')
      return this.guardAgentSend(actor, kind, tool, args || {});
    const employee = actor.employee;
    if (!employee?.id) return policyDeny(textRef('refusal.sponsor_missing'));
    try {
      if (!(await this.flag.isOn(actor.organizationId))) {
        return policyDeny(
          textRef('locked.module_off', { module: 'aiEmployeesV2' }),
        );
      }
      return await this.checkEmployee(actor, employee, tool, args || {});
    } catch (err) {
      this.logger.warn(
        `AI employee ${employee.id} gate failed on ${tool}: ${(err as Error)?.message}`,
      );
      return policyDeny(textRef('refusal.policy_error', { tool }));
    }
  }

  /**
   * P0 (plan §6): customer sends by the Agent, WebMCP, dashboards and MCP keys pass the send
   * guard when the org's `agentSendGuard` switch is on (the guard reads the switch). These kinds
   * have no approvals inbox yet, so a guard hold is returned as a refusal the person can act on.
   */
  private async guardAgentSend(
    actor: PolicyActor,
    kind: ActorKind,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<PolicyDecision> {
    if (!AGENT_SEND_GUARD_KINDS.includes(kind) || !isSendGuardTool(tool))
      return POLICY_ALLOW;
    try {
      const result = await this.sendGuard.checkTool(
        {
          organizationId: actor.organizationId,
          actorKind: kind,
          userId: actor.userId,
          employeeId: null,
          approvedHoldId: currentMcpCallContext()?.approvedHoldId ?? null,
        },
        tool,
        args,
      );
      const refusal = sendGuardRefusal(result);
      return refusal ? policyDeny(refusal) : POLICY_ALLOW;
    } catch (err) {
      this.logger.warn(
        `send guard failed on ${tool} (${kind}): ${(err as Error)?.message}`,
      );
      return POLICY_ALLOW;
    }
  }

  /** Kind `extension` (a person's side-panel task, WS8 §7), failing closed on any error. */
  private async checkExtensionSafe(
    actor: PolicyActor,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<PolicyDecision> {
    const employee = actor.employee;
    // Panel steps only run inside a v2 run of the person's panel employee.
    if (!employee?.id) return policyDeny(textRef('refusal.sponsor_missing'));
    try {
      if (!(await this.flag.isOn(actor.organizationId)))
        return policyDeny(
          textRef('locked.module_off', { module: 'aiEmployeesV2' }),
        );
      const settings = await orgSettingsCached(
        this.db,
        actor.organizationId,
      ).catch(() => null);
      const bh = (settings?.browserHands ?? {}) as BrowserHandsSettings;
      // An unregistered module key counts as on in isModuleOn: require the key itself (fails closed).
      if (
        !settings ||
        !orgModule(BROWSER_HANDS_MODULE) ||
        !isModuleOn(settings, BROWSER_HANDS_MODULE) ||
        bh.enabled !== true
      )
        return policyDeny(
          textRef('locked.module_off', { module: BROWSER_HANDS_MODULE }),
        );
      return await this.checkExtension(actor, employee, tool, args, bh);
    } catch (err) {
      this.logger.warn(
        `Panel ${employee.id} gate failed on ${tool}: ${(err as Error)?.message}`,
      );
      return policyDeny(textRef('refusal.policy_error', { tool }));
    }
  }

  /**
   * WS8 §7 "Gate behaviour for kind extension": T8 deny; never-touch site deny; guide-only site
   * denies acting tools; T0 allow; T1-T4 run on a live panel_session grant (tier <= 2, no commit,
   * listed origin, not approve-every-step) or become a self hold for the person (normal v2
   * hold expiry); T5-T7 are an owner hold; a tainted run gets no bulk and no T3-T7; T3/T4 sends pass
   * the send guard. The Agent pool budget is checked by the run engine (R4), not here.
   */
  private async checkExtension(
    actor: PolicyActor,
    employee: EmployeeActorInfo,
    tool: string,
    args: Record<string, unknown>,
    bh: BrowserHandsSettings,
  ): Promise<PolicyDecision> {
    const [row] = await this.db
      .select()
      .from(aiEmployees)
      .where(
        and(
          eq(aiEmployees.id, employee.id),
          eq(aiEmployees.organizationId, actor.organizationId),
        ),
      )
      .limit(1);
    if (!row) return policyDeny(textRef('refusal.out_of_scope'));
    const info = toolTierInfo(tool);
    const base = {
      actor,
      employee,
      row,
      tool,
      args,
      argsHash: argsHashOf(args),
      leadId: typeof args.leadId === 'string' ? args.leadId : null,
      call: currentMcpCallContext(),
    };
    if (row.stoppedAt || row.archivedAt || row.deletedAt)
      return this.deny(base, null, textRef('refusal.stopped'));
    if (row.status === 'paused')
      return this.deny(base, null, textRef('refusal.paused'));
    // Only the person's own panel employee, acting as that person.
    if (
      row.template !== BROWSER_PANEL_TEMPLATE ||
      row.sponsorUserId !== actor.userId
    )
      return this.deny(base, null, textRef('refusal.sponsor_missing'));

    if (!info)
      return this.deny(base, null, textRef('refusal.untiered_tool', { tool }));
    if (info.tier === 8)
      return this.deny(base, 8, textRef('refusal.never_tool', { tool }));

    // ── nested call: inherits the outer step ──
    const parent = base.call?.nested ? base.call.parentStep : undefined;
    if (parent) {
      const c: Ctx = { ...base, info, tier: info.tier };
      if (info.tier > parent.tier)
        return this.deny(
          c,
          info.tier,
          textRef('refusal.nested_higher_tier', { tool }),
        );
      await this.record(c, info.tier === 0 ? 'read' : 'write', null, null, {
        _parentStep: parent,
      });
      return { outcome: 'allow', journal: this.fields(c) };
    }

    const bump = tierBump(tool, args, info.tier);
    const c: Ctx = { ...base, info, tier: bump.tier };

    // ── site rules (browser_* only) ──
    const browser = isBrowserTool(tool);
    const origin = browser ? browserOriginOf(args, tool) : null;
    let mustAsk = false;
    if (browser) {
      const site = browserToolAllowedOnSite(tool, origin ?? '', {
        blockedOrigins: bh.blockedOrigins,
        guideOnlyOrigins: bh.guideOnlyOrigins,
      });
      if (!site.allowed)
        return this.deny(
          c,
          c.tier,
          site.reason === 'guide_only'
            ? textRef('refusal.guide_only_site', { origin: origin ?? '' })
            : textRef('refusal.blocked_origin', { origin: origin ?? '' }),
        );
      mustAsk =
        site.mustAsk ||
        (c.tier > 0 && hostListed(origin, bh.approveEveryStepOrigins));
    }

    // ── an approved hold being executed: same args, send guard again ──
    const approvedHoldId = base.call?.approvedHoldId;
    if (approvedHoldId && (await this.holdMatches(c, approvedHoldId))) {
      const guard = await this.guardSend(c, null, approvedHoldId);
      if (guard) return guard;
      return this.allow(c, null, approvedHoldId);
    }

    // ── taint: no bulk and no T3-T7 after page or customer text ──
    const tainted = await this.isTainted(employee);
    if (tainted && (info.bulk || (c.tier >= 3 && c.tier <= 7)))
      return this.deny(c, c.tier, textRef('refusal.tainted_run', { tool }));
    // A tainted run may not open a site a page (or the model) came up with.
    if (
      tainted &&
      tool === 'browser_open_tab' &&
      !(origin && (await this.openableOrigins(actor, employee)).has(origin))
    )
      return this.deny(c, c.tier, textRef('refusal.tainted_run', { tool }));

    if (c.tier === 0 && !mustAsk) return this.allow(c, null, null);

    // T3/T4 never run here without an approval (self or owner hold): do not count yet.
    const guard = await this.guardSend(c, null, null, false);
    if (guard) return guard;

    const screenshotId =
      typeof args.screenshotId === 'string' ? args.screenshotId : undefined;

    // ── T5-T7: the normal approvers (the owner path); the person only if they are the owner ──
    if (c.tier >= 5) {
      const reason =
        c.tier === 7
          ? textRef('hold.control_setting', { tool })
          : c.tier === 6
            ? textRef('hold.destructive', { tool })
            : info.spend
              ? textRef('hold.real_spend', { amountInr: 0 })
              : textRef('hold.ask_mode', { tool });
      return this.hold(c, null, reason, {
        excludedApproverIds: actor.role === 'owner' ? [] : [actor.userId],
        preview: this.previewOf(reason, screenshotId),
      });
    }

    // ── T1-T4: a live panel_session grant, else a self hold for the person ──
    const commit = isPageCommit(tool, args);
    if (c.tier <= 2 && !commit && !mustAsk && origin) {
      const grant = await this.grantFor(
        employee.id,
        actor.organizationId,
        tool,
        c.tier,
      );
      const origins = (grant?.limits as Limits | undefined)?.origins ?? [];
      if (
        grant?.source === 'panel_session' &&
        grant.mode === 'auto' &&
        origins.includes(origin)
      )
        return this.allow(c, grant.id, null);
    }
    const reason = commit
      ? textRef('hold.page_submit', {
          origin: origin ?? '',
          action: typeof args.action === 'string' ? args.action : 'submit',
        })
      : mustAsk || browser
        ? textRef('hold.unlisted_origin', { origin: origin ?? '' })
        : bump.tier > info.tier
          ? (bump.reason ?? textRef('hold.ask_mode', { tool }))
          : textRef('hold.ask_mode', { tool });
    return this.hold(c, null, reason, {
      approverIds: [actor.userId],
      selfApprove: true,
      excludedApproverIds: [],
      preview: this.previewOf(reason, screenshotId),
    });
  }

  /** `after._browser` of a browser_* row: device, site and the screenshot's key + hash (R2). */
  private async browserJournalOf(
    actor: PolicyActor,
    args: Record<string, unknown>,
    tool?: string,
  ): Promise<NonNullable<JournalEntry['browser']>> {
    const deviceId = await Promise.resolve(
      this.deviceChannel?.deviceIdFor?.(actor.organizationId, actor.userId),
    ).catch(() => null);
    const screenshotId =
      typeof args.screenshotId === 'string' ? args.screenshotId : null;
    const screenshot = screenshotId
      ? await Promise.resolve(
          this.deviceChannel?.screenshotRef?.(screenshotId),
        ).catch(() => null)
      : null;
    return {
      deviceId: deviceId ?? '',
      origin: browserOriginOf(args, tool) ?? '',
      ...(screenshot ? { screenshot } : {}),
    };
  }

  /**
   * Sites a tainted run may still open (R2): its live panel_session / grant origins and the
   * session's start origin (`ai_employee_runs.checkpoint.startOrigin`, set when the task starts).
   */
  private async openableOrigins(
    actor: PolicyActor,
    employee: EmployeeActorInfo,
  ): Promise<Set<string>> {
    const out = new Set<string>();
    const grants = await this.db
      .select({ limits: aiEmployeeGrants.limits })
      .from(aiEmployeeGrants)
      .where(
        and(
          eq(aiEmployeeGrants.organizationId, actor.organizationId),
          eq(aiEmployeeGrants.employeeId, employee.id),
          isNull(aiEmployeeGrants.revokedAt),
          sql`(${aiEmployeeGrants.expiresAt} IS NULL OR ${aiEmployeeGrants.expiresAt} > now())`,
        ),
      );
    for (const g of grants)
      for (const o of (g.limits as Limits | null)?.origins ?? [])
        if (originOf(o)) out.add(originOf(o)!);
    if (employee.runId) {
      const [run] = await this.db
        .select({ checkpoint: aiEmployeeRuns.checkpoint })
        .from(aiEmployeeRuns)
        .where(eq(aiEmployeeRuns.id, employee.runId))
        .limit(1);
      const start = originOf(run?.checkpoint?.startOrigin);
      if (start) out.add(start);
    }
    return out;
  }

  /** The hold card text, with the probe screenshot when the step has one. */
  private previewOf(reason: TextRef, screenshotId?: string): TextRef {
    return screenshotId
      ? textRef(reason.kind, { ...(reason.params ?? {}), screenshotId })
      : reason;
  }

  private async checkEmployee(
    actor: PolicyActor,
    employee: EmployeeActorInfo,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<PolicyDecision> {
    const [row] = await this.db
      .select()
      .from(aiEmployees)
      .where(
        and(
          eq(aiEmployees.id, employee.id),
          eq(aiEmployees.organizationId, actor.organizationId),
        ),
      )
      .limit(1);
    if (!row) return policyDeny(textRef('refusal.out_of_scope'));

    const info = toolTierInfo(tool);
    const argsHash = argsHashOf(args);
    const leadId = typeof args.leadId === 'string' ? args.leadId : null;
    const base = {
      actor,
      employee,
      row,
      tool,
      args,
      argsHash,
      leadId,
      call: currentMcpCallContext(),
    };

    // ── stopped / paused / gone ──
    if (row.stoppedAt || row.archivedAt || row.deletedAt)
      return this.deny(base, null, textRef('refusal.stopped'));
    if (row.status === 'paused')
      return this.deny(base, null, textRef('refusal.paused'));
    // Only shadow and live exist; any other stored value fails closed.
    if (row.phase !== 'shadow' && row.phase !== 'live')
      return this.deny(
        base,
        null,
        textRef('locked.phase_not_live', { phase: String(row.phase) }),
      );
    if (row.sponsorUserId && row.sponsorUserId !== actor.userId)
      return this.deny(base, null, textRef('refusal.sponsor_missing'));
    // "Act like me" is the owner's own preset: it stops working the moment the sponsor is not
    // the owner (T7 stays Ask and T8 denied below, as for every preset).
    if (row.preset === 'act_like_me' && !(await this.sponsorIsOwner(row)))
      return this.deny(base, null, textRef('locked.owner_only'));

    // ── tier: unknown and T8 are denied ──
    if (!info)
      return this.deny(base, null, textRef('refusal.untiered_tool', { tool }));
    if (info.tier === 8)
      return this.deny(base, 8, textRef('refusal.never_tool', { tool }));
    // Browser hands reach AI Employees only after P4 (and the browserHandsEmployees switch).
    if (isBrowserTool(tool) && !BROWSER_EMPLOYEES_READY)
      return this.deny(
        base,
        info.tier,
        textRef('locked.browser_employees_off'),
      );

    // ── nested call: inherits the outer step ──
    const parent = base.call?.nested ? base.call.parentStep : undefined;
    if (parent) {
      if (info.tier > parent.tier) {
        return this.deny(
          { ...base, info, tier: info.tier },
          info.tier,
          textRef('refusal.nested_higher_tier', { tool }),
        );
      }
      const c: Ctx = { ...base, info, tier: info.tier };
      await this.record(c, info.tier === 0 ? 'read' : 'write', null, null, {
        _parentStep: parent,
      });
      return { outcome: 'allow', journal: this.fields(c) };
    }

    // ── tierBump (only ever raises) ──
    const bump = tierBump(tool, args, info.tier);
    const c: Ctx = { ...base, info, tier: bump.tier };

    // ── bot-chat scope reads only: an employee with watches.aiBotChats never sends (T3 / T4) ──
    if (row.watches?.aiBotChats && (c.tier === 3 || c.tier === 4))
      return this.deny(c, c.tier, textRef('refusal.out_of_scope'));
    // ── mistake log: never from a customer-woken or tainted run ──
    if (CLEAN_RUN_ONLY_TOOLS.has(tool) && (await this.isTainted(employee)))
      return this.deny(c, c.tier, textRef('refusal.tainted_run', { tool }));

    // ── an approved hold being executed: re-check args and the send guard, run under the grant ──
    const approvedHoldId = base.call?.approvedHoldId;
    if (approvedHoldId && (await this.holdMatches(c, approvedHoldId))) {
      const guard = await this.guardSend(c, null, approvedHoldId);
      if (guard) return guard;
      return this.allow(c, null, approvedHoldId);
    }

    // ── shadow (probation): T1+ is recorded as "would do", nothing runs ──
    const shadow =
      row.phase === 'shadow' ||
      (row.shadowUntil != null && row.shadowUntil.getTime() > Date.now());
    if (shadow && c.tier > 0) {
      await this.record(c, 'would_do', null, null);
      return policyDeny(textRef('diary.would_do', { tool }), {
        ...this.fields(c),
        shadow: true,
      });
    }

    // ── profile / taint (Rule of Two) ──
    const tainted = await this.isTainted(employee);
    if (tainted && (info.bulk || (c.tier >= 4 && c.tier <= 7))) {
      return this.deny(c, c.tier, textRef('refusal.tainted_run', { tool }));
    }
    // A run a customer woke reads and writes only that customer's lead (Rule of Two).
    if (await this.outsideWakingLead(c)) {
      return this.deny(c, c.tier, textRef('refusal.out_of_scope'));
    }

    // ── grant ──
    const grant = await this.grantFor(
      employee.id,
      actor.organizationId,
      tool,
      c.tier,
      args,
    );
    const limits = (grant?.limits ?? {}) as Limits;
    let mode: GrantMode = (grant?.mode as GrantMode) || 'off';
    if (mode === 'off')
      return this.deny(
        c,
        c.tier,
        textRef('refusal.no_grant', { tool, tier: c.tier }),
      );

    // Forced holds: T6 per call, T7 owner-only and never remembered, T4 at most Ask, T5 until P5,
    // exports and real spend always, a tainted run's customer send, a page commit, an unlisted site.
    let holdReason: TextRef | null =
      bump.tier > info.tier ? (bump.reason ?? null) : null;
    const force = (reason: TextRef) => {
      mode = stricterMode(mode, 'ask');
      holdReason = holdReason ?? reason;
    };
    if (c.tier === 7) force(textRef('hold.control_setting', { tool }));
    if (c.tier === 6) force(textRef('hold.destructive', { tool }));
    if (c.tier === 4) force(textRef('hold.ask_mode', { tool }));
    // P5 money: Auto only for a proforma or quote within authority and ≤ ₹5,000; spend is Ask.
    if (c.tier === 5 && mode === 'auto') {
      const refusal = !T5_AUTO_LIVE
        ? textRef('hold.ask_mode', { tool })
        : t5AutoCheck({
            tool,
            spend: info.spend,
            amountInr: t5AmountOf(args, await this.storedProformaTotal(c)),
            discounts: discountsOf(args),
            limits,
            authority: await this.negotiationAuthority(actor.organizationId),
          });
      if (refusal) force(refusal);
    } else if (c.tier === 5 && info.spend) {
      force(textRef('hold.real_spend', { amountInr: 0 }));
    }
    if (info.ask) force(textRef('hold.ask_mode', { tool }));
    if (tainted && c.tier === 3) force(textRef('hold.tainted_run', { tool }));
    // P4: a customer 1:1 send is Ask. Auto only for create_followup (D3, its own daily cap), an
    // "always allow" template send inside its bounds, or (P5) a promotion grant.
    if (c.tier === 3 && mode === 'auto') {
      const autoOk =
        (tool === 'create_followup' && !tainted) ||
        grant?.source === 'always_allow' ||
        (grant?.source === 'promotion' && T3_PROMOTION_AUTO_LIVE);
      if (!autoOk)
        force(
          hasFreeText(args)
            ? textRef('hold.free_text', { leadName: '' })
            : textRef('hold.customer_send', {
                leadName: '',
                channel: sendChannelOf(tool),
              }),
        );
    }
    if (bump.tier > info.tier)
      force(bump.reason ?? textRef('hold.ask_mode', { tool }));
    if (isBrowserTool(tool)) {
      const origin = originOf(args.url) ?? originOf(args.origin);
      if (isPageCommit(tool, args))
        force(
          textRef('hold.page_submit', {
            origin: origin ?? '',
            action: typeof args.action === 'string' ? args.action : 'submit',
          }),
        );
      if (c.tier >= 2 && (!origin || !(limits.origins ?? []).includes(origin)))
        force(textRef('hold.unlisted_origin', { origin: origin ?? '' }));
    }

    // ── row scope: a lead outside the people it looks after ──
    const outside = await this.leadsOutsideScope(c, limits);
    if (outside) {
      if (c.tier === 0) return this.deny(c, 0, textRef('refusal.out_of_scope'));
      force(textRef('hold.out_of_scope_lead', { leadName: '' }));
    }

    // A rule proposal is a draft for the owner, never run by the employee itself.
    if (SUGGEST_ONLY_TOOLS.has(tool)) mode = stricterMode(mode, 'suggest');
    // A thread chat: the person who asked is right there, so a Suggest call skips the diary card and
    // is its "Do it" step at once, a durable hold in their thread. Rule proposals stay drafts.
    else if (mode === 'suggest' && (await this.isChatRun(c.employee.runId))) mode = 'ask';
    if (mode === 'suggest') {
      await this.record(c, 'suggest', grant?.id ?? null, null);
      return policyDeny(
        textRef('diary.suggested', { tool }),
        this.fields(c, grant?.id),
      );
    }

    // ── limits and budget (Auto only: a hold is checked again when it runs) ──
    if (mode === 'auto') {
      const over = await this.overLimit(c, grant, limits);
      if (over) return this.deny(c, c.tier, over, grant?.id);
    }
    if (info.aiCost) {
      const over = await this.overBudget(c);
      if (over) return this.deny(c, c.tier, over, grant?.id);
    }

    // ── customer send guard (T3 / T4) ──
    const guard = await this.guardSend(
      c,
      grant?.id ?? null,
      null,
      mode !== 'ask',
    );
    if (guard) return guard;

    if (mode === 'ask') {
      return this.hold(
        c,
        grant?.id ?? null,
        holdReason ?? textRef('hold.ask_mode', { tool }),
        c.tier === 3 || c.tier === 4
          ? { preview: await this.sendPreview(c) }
          : {},
      );
    }
    return this.allow(c, grant?.id ?? null, null);
  }

  /** The run answers a message someone wrote in the employee's thread. */
  private async isChatRun(runId: string | null | undefined): Promise<boolean> {
    if (!runId) return false;
    const [run] = await this.db
      .select({ trigger: aiEmployeeRuns.trigger })
      .from(aiEmployeeRuns)
      .where(eq(aiEmployeeRuns.id, runId))
      .limit(1);
    return run?.trigger === 'chat';
  }

  // ───────────────────────────── outcomes ─────────────────────────────

  private fields(
    c: Pick<Ctx, 'argsHash' | 'leadId'> & { tier?: Tier; info?: ToolTierInfo },
    grantId?: string | null,
    holdId?: string | null,
  ): PolicyJournalFields {
    return {
      tier: c.tier,
      baseTier: c.info?.tier,
      grantId: grantId ?? null,
      holdId: holdId ?? null,
      leadId: c.leadId,
      argsHash: c.argsHash,
    };
  }

  private async allow(
    c: Ctx,
    grantId: string | null,
    holdId: string | null,
  ): Promise<PolicyDecision> {
    const claim = await this.claimStep(c, 'claimed', null, holdId);
    if (claim === 'duplicate') {
      return this.deny(
        c,
        c.tier,
        textRef('refusal.duplicate_step', { tool: c.tool }),
        grantId,
      );
    }
    if (c.info.taints || isPageTaintTool(c.tool))
      await this.markTainted(c.employee);
    // An action that cannot be journaled does not run.
    await this.record(c, c.tier === 0 ? 'read' : 'write', grantId, holdId);
    return { outcome: 'allow', journal: this.fields(c, grantId, holdId) };
  }

  private async deny(
    c: Omit<Ctx, 'info' | 'tier'> & { info?: ToolTierInfo; tier?: Tier },
    tier: Tier | null,
    reason: TextRef,
    grantId?: string | null,
  ): Promise<PolicyDecision> {
    await this.record(
      { ...c, tier: tier ?? undefined },
      'deny',
      grantId ?? null,
      null,
      undefined,
      reason,
    ).catch((err) =>
      this.logger.warn(`Journal deny failed: ${(err as Error)?.message}`),
    );
    return policyDeny(
      reason,
      this.fields({ ...c, tier: tier ?? undefined }, grantId),
    );
  }

  private async hold(
    c: Ctx,
    grantId: string | null,
    reason: TextRef,
    opts: HoldOptions = {},
  ): Promise<PolicyDecision> {
    let holdId: string | undefined;
    try {
      const request: HoldRequest & HoldOptions = {
        organizationId: c.actor.organizationId,
        employeeId: c.employee.id,
        runId: c.employee.runId || null,
        leadId: c.leadId,
        tool: c.tool,
        tier: c.tier,
        args: c.args,
        argsHash: c.argsHash,
        preview: opts.preview ?? textRef('hold.ask_mode', { tool: c.tool }),
        reason,
        excludedApproverIds:
          opts.excludedApproverIds ??
          [c.call?.humanActionBy].filter((x): x is string => !!x),
        ...(opts.approverIds ? { approverIds: opts.approverIds } : {}),
        ...(opts.selfApprove ? { selfApprove: true as const } : {}),
        expiresAt:
          opts.expiresAt ??
          new Date(
            Date.now() +
              (c.tier === 3
                ? HOLD_DEFAULTS.customerSendExpiryHours
                : HOLD_DEFAULTS.expiryHours) *
                3600_000,
          ),
      };
      const created = await this.holds.create(request);
      holdId = created.holdId;
    } catch (err) {
      // Holds are WS4: until they are built the call is still parked (never run), just without a card.
      this.logger.warn(
        `AI employee hold not created for ${c.tool}: ${(err as Error)?.message}`,
      );
    }
    await this.claimStep(c, 'held', holdId ?? null).catch(() => undefined);
    await this.record(
      c,
      'hold',
      grantId,
      holdId ?? null,
      undefined,
      reason,
    ).catch((err) =>
      this.logger.warn(`Journal hold failed: ${(err as Error)?.message}`),
    );
    return policyHold(reason, holdId, this.fields(c, grantId, holdId));
  }

  /** Writes, denies, holds go to the chained journal; reads to the read log. */
  private async record(
    c: Omit<Ctx, 'info' | 'tier'> & { info?: ToolTierInfo; tier?: Tier },
    kind: JournalKind | 'read',
    grantId: string | null,
    holdId: string | null,
    after?: Record<string, unknown>,
    result?: TextRef,
  ): Promise<void> {
    if (kind === 'read') {
      await this.journal.logRead({
        organizationId: c.actor.organizationId,
        employeeId: c.employee.id,
        tool: c.tool,
        runId: c.employee.runId || null,
        stepNo: c.employee.stepNo ?? null,
        leadId: c.leadId,
        argsHash: c.argsHash,
      });
      return;
    }
    await this.journal.write({
      organizationId: c.actor.organizationId,
      employeeId: c.employee.id,
      kind,
      actorKind:
        resolveActorKind(c.actor) === 'extension' ? 'extension' : 'ai_employee',
      actorUserId: c.actor.userId,
      runId: c.employee.runId || null,
      stepNo: c.employee.stepNo ?? null,
      tool: c.tool,
      tier: c.tier ?? null,
      grantId,
      holdId,
      leadId: c.leadId,
      argsHash: c.argsHash,
      after: after ?? null,
      result: result ?? null,
      ...(isBrowserTool(c.tool)
        ? { browser: await this.browserJournalOf(c.actor, c.args, c.tool) }
        : {}),
    });
  }

  // ───────────────────────────── lookups ─────────────────────────────

  /** A tool row wins over its tier row; revoked and expired grants do not count. */
  private async grantFor(
    employeeId: string,
    organizationId: string,
    tool: string,
    tier: Tier,
    args: Record<string, unknown> = {},
  ): Promise<GrantRow | null> {
    const rows = await this.db
      .select()
      .from(aiEmployeeGrants)
      .where(
        and(
          eq(aiEmployeeGrants.organizationId, organizationId),
          eq(aiEmployeeGrants.employeeId, employeeId),
          eq(aiEmployeeGrants.tier, tier),
          isNull(aiEmployeeGrants.revokedAt),
          sql`(${aiEmployeeGrants.expiresAt} IS NULL OR ${aiEmployeeGrants.expiresAt} > now())`,
          sql`(${aiEmployeeGrants.tool} IS NULL OR ${aiEmployeeGrants.tool} = ${tool})`,
        ),
      );
    // T7 is never remembered: an "always allow" or promotion grant does not count there. An
    // "always allow" grant counts only for a call inside its bounds (grant-bounds.util.ts); a wider
    // call falls back to the tier's normal grant.
    const usable = rows.filter((g) => {
      if (
        tier === 7 &&
        (g.source === 'always_allow' || g.source === 'promotion')
      )
        return false;
      if (g.source === 'always_allow')
        return alwaysAllowCovers(g.limits ?? {}, tier, args);
      return true;
    });
    return (
      usable.find((g) => g.tool === tool) ??
      usable.find((g) => g.tool == null) ??
      null
    );
  }

  /** The hold was flipped to executed for this employee, with these exact args, a moment ago. */
  private async holdMatches(c: Ctx, holdId: string): Promise<boolean> {
    const [hold] = await this.db
      .select({
        argsHash: aiEmployeeHolds.argsHash,
        editedArgs: aiEmployeeHolds.editedArgs,
        status: aiEmployeeHolds.status,
        tool: aiEmployeeHolds.tool,
        executedAt: aiEmployeeHolds.executedAt,
      })
      .from(aiEmployeeHolds)
      .where(
        and(
          eq(aiEmployeeHolds.id, holdId),
          eq(aiEmployeeHolds.organizationId, c.actor.organizationId),
          eq(aiEmployeeHolds.employeeId, c.employee.id),
        ),
      )
      .limit(1);
    if (!hold || hold.status !== 'executed' || hold.tool !== c.tool)
      return false;
    if (
      !hold.executedAt ||
      Date.now() - hold.executedAt.getTime() > 10 * 60_000
    )
      return false;
    const expected = hold.editedArgs
      ? argsHashOf(hold.editedArgs)
      : hold.argsHash;
    return expected === c.argsHash;
  }

  /**
   * The hold card of a customer send (P4): who gets it, on which channel, and the exact text (or
   * the template), so the approver sees what will leave.
   */
  private async sendPreview(c: Ctx): Promise<TextRef> {
    const leadIds = await this.leadsNamedBy(c);
    let leadName = '';
    if (leadIds.length) {
      const [lead] = (await this.db.execute(
        sql`SELECT name FROM leads WHERE organization_id = ${c.actor.organizationId} AND id = ${leadIds[0]}::uuid LIMIT 1`,
      )) as unknown as Array<{ name: string | null }>;
      leadName = lead?.name ?? '';
    }
    const text = (
      [
        'content',
        'text',
        'message',
        'body',
        'plannedMessage',
        'subject',
      ] as const
    )
      .map((k) => c.args[k])
      .find((v): v is string => typeof v === 'string' && v.trim() !== '');
    const template = c.args.templateId ?? c.args.templateName;
    return textRef('hold.customer_send', {
      leadName,
      channel: sendChannelOf(c.tool),
      recipients: Math.max(leadIds.length, recipientsOf(c.args).length),
      ...(text ? { text: text.slice(0, 1000) } : {}),
      ...(scalarText(template) != null
        ? { templateId: scalarText(template)! }
        : {}),
    });
  }

  /** Lead ids a call names: leadId, leadIds, and the leads of conversationId(s). */
  private async leadsNamedBy(
    c: Pick<Ctx, 'actor' | 'args'>,
  ): Promise<string[]> {
    const ids = new Set<string>();
    const add = (v: unknown) => {
      for (const x of Array.isArray(v) ? v : [v])
        if (typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)) ids.add(x);
    };
    add(c.args.leadId);
    add(c.args.leadIds);
    const convs = [
      ...(Array.isArray(c.args.conversationIds) ? c.args.conversationIds : []),
      c.args.conversationId,
    ].filter(
      (x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x),
    );
    if (convs.length) {
      const list = sql.join(
        convs.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
      const rows = (await this.db.execute(
        sql`SELECT id FROM leads WHERE organization_id = ${c.actor.organizationId} AND deleted_at IS NULL AND conversation_id IN (${list})`,
      )) as unknown as Array<{ id: string }>;
      for (const r of rows) ids.add(String(r.id));
      // A conversation with no lead still counts as "something else".
      if (!rows.length) ids.add(`conversation:${convs[0]}`);
    }
    return [...ids];
  }

  /**
   * Rule of Two (plan §4): a customer-woken run is limited to the lead that woke it. A call that
   * names another lead (or conversation) is outside; a call that names none is outside unless it
   * is a lead-free tool (catalogue, templates, authority, stock, its own wake-ups).
   */
  private async outsideWakingLead(c: Ctx): Promise<boolean> {
    const run = await this.runFacts(c.employee);
    if (!run.customerWoken) return false;
    const named = await this.leadsNamedBy(c);
    if (!named.length) return !LEAD_FREE_TOOLS.has(c.tool);
    if (!run.leadId) return true;
    return named.some((id) => id !== run.leadId);
  }

  /** The org's negotiation authority (negotiation_rules), or null when none is set. */
  private async negotiationAuthority(
    organizationId: string,
  ): Promise<NegotiationAuthority | null> {
    const [rule] = (await this.db.execute(
      sql`SELECT max_discount_percent AS "maxDiscountPercent", auto_approval_discount_percent AS "autoApprovalDiscountPercent", approval_required_amount AS "approvalRequiredAmount" FROM negotiation_rules WHERE organization_id = ${organizationId} LIMIT 1`,
    )) as unknown as NegotiationAuthority[];
    return rule ?? null;
  }

  /** The saved grand total of the proforma an update / generate call is about. */
  private async storedProformaTotal(c: Ctx): Promise<number | null> {
    const id = c.args.proformaId;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [row] = (await this.db.execute(
      sql`SELECT grand_total FROM proforma_invoices WHERE organization_id = ${c.actor.organizationId} AND id = ${id}::uuid LIMIT 1`,
    )) as unknown as Array<{ grand_total: string | null }>;
    const n = Number(row?.grand_total);
    return row && Number.isFinite(n) ? n : null;
  }

  /** Is the employee's sponsor the org's owner right now (membership role)? */
  private async sponsorIsOwner(row: EmployeeRow): Promise<boolean> {
    if (!row.sponsorUserId) return false;
    const [m] = (await this.db.execute(
      sql`SELECT role FROM organization_memberships WHERE organization_id = ${row.organizationId} AND user_id = ${row.sponsorUserId} LIMIT 1`,
    )) as unknown as Array<{ role: string }>;
    return m?.role === 'owner';
  }

  /** Profile, taint and the waking lead of the run this call belongs to. */
  private async runFacts(employee: EmployeeActorInfo): Promise<{
    customerWoken: boolean;
    tainted: boolean;
    leadId: string | null;
  }> {
    let customerWoken = employee.profile === 'customer_woken';
    let tainted = customerWoken;
    let leadId: string | null = null;
    if (employee.runId) {
      const [run] = await this.db
        .select({
          profile: aiEmployeeRuns.profile,
          taintedAt: aiEmployeeRuns.taintedAt,
          checkpoint: aiEmployeeRuns.checkpoint,
        })
        .from(aiEmployeeRuns)
        .where(eq(aiEmployeeRuns.id, employee.runId))
        .limit(1);
      if (run) {
        customerWoken = customerWoken || run.profile === 'customer_woken';
        tainted = tainted || customerWoken || run.taintedAt != null;
        const cp = run.checkpoint;
        leadId = typeof cp?.leadId === 'string' ? cp.leadId : null;
      }
    }
    return { customerWoken, tainted, leadId };
  }

  private async isTainted(employee: EmployeeActorInfo): Promise<boolean> {
    if (employee.profile === 'customer_woken') return true;
    if (!employee.runId) return false;
    const [run] = await this.db
      .select({
        profile: aiEmployeeRuns.profile,
        taintedAt: aiEmployeeRuns.taintedAt,
      })
      .from(aiEmployeeRuns)
      .where(eq(aiEmployeeRuns.id, employee.runId))
      .limit(1);
    return !!run && (run.profile === 'customer_woken' || run.taintedAt != null);
  }

  private async markTainted(employee: EmployeeActorInfo): Promise<void> {
    if (!employee.runId) return;
    await this.db
      .update(aiEmployeeRuns)
      .set({ taintedAt: sql`coalesce(${aiEmployeeRuns.taintedAt}, now())` })
      .where(eq(aiEmployeeRuns.id, employee.runId));
  }

  /** Leads named in the args whose owner is not one of the people the employee looks after. */
  private async leadsOutsideScope(c: Ctx, limits: Limits): Promise<boolean> {
    if (limits.scope?.leads === 'all') return false;
    const ids = [
      ...(c.leadId ? [c.leadId] : []),
      ...(Array.isArray(c.args.leadIds) ? c.args.leadIds.map(String) : []),
    ].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (!ids.length) return false;
    if (
      limits.leadIds?.length &&
      ids.every((id) => limits.leadIds!.includes(id))
    )
      return false;
    const watched = new Set<string>([
      ...(c.row.watches?.userIds ?? []),
      ...(limits.scope?.userIds ?? []),
    ]);
    const teamIds = [
      ...(c.row.watches?.teamIds ?? []),
      ...(limits.scope?.teamIds ?? []),
    ];
    if (teamIds.length) {
      const teams = await this.db
        .select({ memberUserIds: workTeams.memberUserIds })
        .from(workTeams)
        .where(
          and(
            eq(workTeams.organizationId, c.actor.organizationId),
            inArray(workTeams.id, teamIds),
          ),
        );
      for (const t of teams)
        for (const id of (t.memberUserIds as string[] | null) ?? [])
          watched.add(String(id));
    }
    const idList = sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    // watches.aiBotChats: a READ of a lead whose chat the AI bot answered is in scope org-wide.
    const botReads = c.tier === 0 && c.row.watches?.aiBotChats === true;
    const owners = (await this.db.execute(
      sql`SELECT l.id, l.assigned_user_id, ${botReads ? sql`${BOT_REPLY_EXISTS(sql`l.id`)}` : sql`false`} AS bot_chat
        FROM leads l WHERE l.organization_id = ${c.actor.organizationId} AND l.id IN (${idList})`,
    )) as unknown as Array<{ id: string; assigned_user_id: string | null; bot_chat: boolean | null }>;
    if (owners.length < new Set(ids).size) return true;
    return owners.some(
      (o) =>
        !(botReads && o.bot_chat === true) &&
        (!o.assigned_user_id || !watched.has(String(o.assigned_user_id))),
    );
  }

  /** perDay / perRun / perLead / rowCap / recipientCap, counted from the journal. */
  private async overLimit(
    c: Ctx,
    grant: GrantRow | null,
    limits: Limits,
  ): Promise<TextRef | null> {
    const rows = rowCountOf(c.args);
    const rowCap =
      limits.rowCap ?? (c.info.bulk ? DEFAULT_EMPLOYEE_ROW_CAP : undefined);
    if (rowCap != null && rows > rowCap)
      return textRef('refusal.row_cap', { rows, limit: rowCap });
    const recipients = recipientsOf(c.args).length;
    if (limits.recipientCap != null && recipients > limits.recipientCap)
      return textRef('refusal.row_cap', {
        rows: recipients,
        limit: limits.recipientCap,
      });
    if (
      limits.perDay == null &&
      limits.perRun == null &&
      limits.perLead == null
    )
      return null;
    // A tool grant counts that tool; a tier grant counts every write of that tier.
    const which = grant?.tool ? sql`tool = ${c.tool}` : sql`tier = ${c.tier}`;
    const [counts] = (await this.db.execute(sql`
      SELECT
        count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS day,
        count(*) FILTER (WHERE run_id = ${c.employee.runId || null}::uuid)::int AS run,
        count(*) FILTER (WHERE lead_id = ${c.leadId}::uuid AND created_at > now() - interval '24 hours')::int AS lead
      FROM ai_employee_journal
      WHERE organization_id = ${c.actor.organizationId} AND employee_id = ${c.employee.id}
        AND kind = 'write' AND ${which} AND created_at > now() - interval '7 days'
    `)) as unknown as Array<{ day: number; run: number; lead: number }>;
    if (limits.perDay != null && (counts?.day ?? 0) >= limits.perDay)
      return textRef('refusal.daily_cap', {
        cap: c.tool,
        limit: limits.perDay,
      });
    if (
      limits.perRun != null &&
      c.employee.runId &&
      (counts?.run ?? 0) >= limits.perRun
    )
      return textRef('refusal.run_cap', { cap: c.tool, limit: limits.perRun });
    if (
      limits.perLead != null &&
      c.leadId &&
      (counts?.lead ?? 0) >= limits.perLead
    )
      return textRef('refusal.lead_cap', {
        leadName: '',
        limit: limits.perLead,
      });
    return null;
  }

  /** Today's spend (usage logs stamped with this employee) plus this call's estimate vs. the budget. */
  private async overBudget(c: Ctx): Promise<TextRef | null> {
    const budget = Number(c.row.dailyBudgetUsd ?? 0.2);
    const [spent] = (await this.db.execute(sql`
      SELECT coalesce(sum(cost_usd), 0)::float AS usd FROM ai_usage_logs
      WHERE employee_id = ${c.employee.id} AND created_at > now() - interval '24 hours'
    `)) as unknown as Array<{ usd: number }>;
    if ((spent?.usd ?? 0) + AI_COST_ESTIMATE_USD > budget)
      return textRef('refusal.budget', {
        limitInr: Math.round(budget * INR_PER_USD),
      });
    return null;
  }

  /** T3 / T4: one voice per customer (WS2's CustomerSendGuard). */
  /**
   * `count`: the call runs now (allow, or an approved hold executing), so the guard counts it and
   * claims a one-time intro. A call that is about to become a hold passes false: it is counted
   * when the approved hold executes, never twice (WS7 eval: approved intro refused).
   */
  private async guardSend(
    c: Ctx,
    grantId: string | null,
    approvedHoldId: string | null,
    count = true,
  ): Promise<PolicyDecision | null> {
    if (c.tier !== 3 && c.tier !== 4) return null;
    const text = [
      c.args.content,
      c.args.text,
      c.args.message,
      c.args.body,
      c.args.plannedMessage,
    ].find((v) => typeof v === 'string');
    const result = await this.sendGuard.check(
      {
        organizationId: c.actor.organizationId,
        actorKind:
          resolveActorKind(c.actor) === 'extension'
            ? 'extension'
            : 'ai_employee',
        userId: c.actor.userId,
        employeeId: c.employee.id,
        runId: c.employee.runId || null,
        tool: c.tool,
        channel: sendChannelOf(c.tool),
        recipients: recipientsOf(c.args),
        text: text ?? null,
        templateId:
          typeof c.args.templateId === 'string' ? c.args.templateId : null,
        instanceId:
          typeof c.args.instanceId === 'string' ? c.args.instanceId : null,
        tainted: await this.isTainted(c.employee),
        approvedHoldId,
      },
      { count },
    );
    if (result.outcome === 'deny')
      return this.deny(c, c.tier, result.reason, grantId);
    if (result.outcome === 'hold') {
      // Already approved by a person: the guard's hold means the world changed (window closed…).
      if (approvedHoldId) return this.deny(c, c.tier, result.reason, grantId);
      return this.hold(c, grantId, result.reason);
    }
    // The call goes with the args it has: a switched number or template fallback is a refusal.
    const refusal = sendGuardRefusal(result);
    if (refusal) return this.deny(c, c.tier, refusal, grantId);
    return null;
  }

  /**
   * Claims `runId:stepNo:callIdx` (plan §4 "Each step"). A claim that already exists is a re-sent
   * call: a T0 read may run again, anything else is refused (the run engine decides what happened).
   */
  /**
   * Claims `runId:stepNo:callIdx` once. The one second claim allowed: the approved hold of that very
   * step (its row says `held` with that hold id) takes the row over, once (a conditional UPDATE).
   */
  private async claimStep(
    c: Ctx,
    status: 'claimed' | 'held',
    holdId: string | null,
    approvedHoldId: string | null = null,
  ): Promise<'ok' | 'duplicate'> {
    const e = c.employee;
    if (!e.runId) return 'ok';
    const callIdx = e.callIdx ?? 0;
    const inserted = await this.db
      .insert(aiEmployeeRunSteps)
      .values({
        organizationId: c.actor.organizationId,
        employeeId: e.id,
        runId: e.runId,
        stepNo: e.stepNo,
        callIdx,
        idemKey: stepIdemKey(e.runId, e.stepNo, callIdx),
        tool: c.tool,
        tier: c.tier,
        args: c.args,
        argsHash: c.argsHash,
        status,
        holdId,
      })
      .onConflictDoNothing({ target: aiEmployeeRunSteps.idemKey })
      .returning({ id: aiEmployeeRunSteps.id });
    if (inserted.length) return 'ok';
    if (approvedHoldId) {
      const taken = await this.db
        .update(aiEmployeeRunSteps)
        .set({ status: 'claimed', claimedAt: new Date() })
        .where(
          and(
            eq(aiEmployeeRunSteps.idemKey, stepIdemKey(e.runId, e.stepNo, callIdx)),
            eq(aiEmployeeRunSteps.status, 'held'),
            eq(aiEmployeeRunSteps.holdId, approvedHoldId),
          ),
        )
        .returning({ id: aiEmployeeRunSteps.id });
      if (taken.length) return 'ok';
    }
    return c.tier === 0 ? 'ok' : 'duplicate';
  }
}
