import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployees } from '../../../core/database/schema/ai_employees.js';
import { aiEmployeeGrants, aiEmployeeHolds } from '../../../core/database/schema/ai_employees_v2.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { EnginePortsRegistry } from '../engine/engine-ports.js';
import { JournalService } from '../journal/journal.service.js';
import { siteRuleFor } from '../device/site-rules.util.js';
import { pendingApprovalMarkers } from '../../mcp/mcp-call-context.js';
import {
  canDecide,
  HOLD_CREATED_EVENT,
  HOLD_DEFAULTS,
  type HoldCreatedEvent,
  resolveActorKind,
  textRef,
  type HoldDecision,
  type HoldDecisionResult,
  type HoldRequest,
  type HoldsService as HoldsContract,
  type PolicyActor,
  type Tier,
} from '../contracts.js';

/** Self-hold / link flags kept on `preview.params` (see create()). */
export function holdMeta(row: { preview: unknown }): { selfApprove: boolean; supersedesHoldId: string | null } {
  const p = ((row.preview as { params?: Record<string, unknown> } | null)?.params ?? {});
  return { selfApprove: p.selfApprove === true, supersedesHoldId: typeof p.supersedesHoldId === 'string' ? p.supersedesHoldId : null };
}

/**
 * The origin a "for this session" grant covers, or null when it may not: only a T2 browser step,
 * not a commit, with a readable origin that is a normal site (never, guide-only and approve-every-step
 * sites always ask).
 */
export function panelSessionOrigin(hold: { tier: number; tool: string; args: unknown }): string | null {
  const args = (hold.args ?? {}) as Record<string, unknown>;
  if (hold.tier !== 2 || !hold.tool.startsWith('browser_') || args.commit === true || args.submit === true) return null;
  const raw = typeof args.origin === 'string' ? args.origin : '';
  let origin: string;
  try {
    origin = new URL(raw).origin;
  } catch {
    return null;
  }
  const rule = siteRuleFor(origin).rule;
  return rule === 'normal' || rule === 'own_app' ? origin : null;
}

/** Event the run engine listens to: a decided hold resumes its parked run. */
export const HOLD_DECIDED_EVENT = 'ai_employee.hold_decided';
export type HoldDecidedEvent = { organizationId: string; holdId: string; runId: string | null; status: string };

/** Over this many rupees a T5 hold goes to the owner only (plan §3 "Approver"). */
export const OWNER_ONLY_AMOUNT_INR = 10_000;
const BOSS_ROLES = new Set(['owner', 'admin', 'manager']);

/**
 * Who may approve a hold: the employee's bosses (`reportsTo`) whose role can hold the scope, else the
 * owner(s). T5 over ₹10,000, T6 and T7 go to the owner. Never: the employee's sponsor acting as the
 * one who woke the run, the subject of the action, or anyone in `excluded`.
 */
export function approversFor(input: {
  tier: Tier;
  amountInr?: number | null;
  reportsTo: string[];
  members: Array<{ userId: string; role: string }>;
  excluded: string[];
}): string[] {
  const role = new Map(input.members.map((m) => [m.userId, m.role]));
  const owners = input.members.filter((m) => m.role === 'owner').map((m) => m.userId);
  const ownerOnly = input.tier >= 6 || (input.tier === 5 && (input.amountInr ?? 0) > OWNER_ONLY_AMOUNT_INR);
  const bosses = ownerOnly ? [] : input.reportsTo.filter((id) => BOSS_ROLES.has(role.get(id) ?? ''));
  const excluded = new Set(input.excluded);
  const pick = (ids: string[]) => [...new Set(ids)].filter((id) => !excluded.has(id));
  const fromBosses = pick(bosses);
  return fromBosses.length ? fromBosses : pick(owners);
}

/** Can "Always allow like this" cover this hold? Never T4, T6, T7, T8; T3 only for a template. */
export function alwaysAllowable(tier: Tier, args: Record<string, unknown>): boolean {
  if ((HOLD_DEFAULTS.alwaysAllowNeverTiers as readonly number[]).includes(tier)) return false;
  if (tier === 3) return typeof args.templateId === 'string' || typeof args.templateName === 'string';
  return true;
}

export type HoldRow = typeof aiEmployeeHolds.$inferSelect;

/** sha256 of the args with keys sorted, so an edited or changed call is a different hash. */
export function argsHashOf(args: unknown): string {
  const canon = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return createHash('sha256')
    .update(JSON.stringify(canon(args ?? {})))
    .digest('hex');
}

/**
 * Durable approval cards in Postgres (`ai_employee_holds`): they survive deploys and Redis flushes.
 * `create` is called by the gate; `decide` by the approvals list, the thread's confirm card
 * (`POST /:id/confirm|cancel/:actionId`) and the MCP decision tools.
 */
@Injectable()
export class HoldsService implements HoldsContract {

  private readonly logger = new Logger(HoldsService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly ports?: EnginePortsRegistry,
    @Optional() private readonly journal?: JournalService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The hold row by id in any state (null when there is none). */
  async get(holdId: string): Promise<HoldRow | null> {
    const [row] = await this.db
      .select()
      .from(aiEmployeeHolds)
      .where(eq(aiEmployeeHolds.id, holdId))
      .limit(1);
    return row ?? null;
  }

  /** Pending holds of one run, oldest first (the thread shows them as cards). */
  async pendingForRun(organizationId: string, runId: string): Promise<HoldRow[]> {
    return this.db
      .select()
      .from(aiEmployeeHolds)
      .where(and(eq(aiEmployeeHolds.organizationId, organizationId), eq(aiEmployeeHolds.runId, runId), eq(aiEmployeeHolds.status, 'pending')))
      .orderBy(aiEmployeeHolds.createdAt);
  }

  /** Pending holds past their expiry become `expired` (the reaper calls this). */
  async expireDue(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(aiEmployeeHolds)
      .set({ status: 'expired', updatedAt: now })
      .where(
        and(
          eq(aiEmployeeHolds.status, 'pending'),
          sql`${aiEmployeeHolds.expiresAt} <= ${now.toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: aiEmployeeHolds.id });
    return rows.length;
  }

  /** `approved` → `executed`, true once only. */
  async markExecuted(holdId: string): Promise<boolean> {
    const now = new Date();
    const rows = await this.db
      .update(aiEmployeeHolds)
      .set({ status: 'executed', executedAt: now, updatedAt: now })
      .where(
        and(eq(aiEmployeeHolds.id, holdId), eq(aiEmployeeHolds.status, 'approved')),
      )
      .returning({ id: aiEmployeeHolds.id });
    return rows.length > 0;
  }

  /* ---------- v2 ---------- */

  private async employeeAndMembers(organizationId: string, employeeId: string) {
    const [employee] = await this.db
      .select({ reportsTo: aiEmployees.reportsTo, name: aiEmployees.name, sponsorUserId: aiEmployees.sponsorUserId })
      .from(aiEmployees)
      .where(and(eq(aiEmployees.organizationId, organizationId), eq(aiEmployees.id, employeeId)))
      .limit(1);
    const members = await this.db
      .select({ userId: organizationMemberships.userId, role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, organizationId));
    return { employee, members: members.map((m) => ({ userId: m.userId, role: String(m.role) })) };
  }

  /** A durable approval card (called by the gate for an `ask` or a held call). */
  async create(request: HoldRequest): Promise<{ holdId: string; approverIds: string[]; expiresAt: Date }> {
    const { employee, members } = await this.employeeAndMembers(request.organizationId, request.employeeId);
    const amountInr = Number((request.args as { amountInr?: unknown; total?: unknown }).amountInr ?? (request.args as { total?: unknown }).total) || null;
    const selfApprove = request.selfApprove === true;
    // A caller-chosen list (WS8 self hold: the person in the panel) wins over the rule; the employee
    // itself is never an approver, and for a self hold the person is kept even if excluded elsewhere.
    const approverIds = request.approverIds?.length
      ? [...new Set(request.approverIds)].filter((id) => id !== request.employeeId && (selfApprove || !(request.excludedApproverIds ?? []).includes(id)))
      : approversFor({
          tier: request.tier,
          amountInr,
          reportsTo: (employee?.reportsTo ?? []),
          members,
          excluded: [request.employeeId, ...(request.excludedApproverIds ?? [])],
        });
    const meta = { ...(selfApprove ? { selfApprove: true } : {}), ...(request.supersedesHoldId ? { supersedesHoldId: request.supersedesHoldId } : {}) };
    const hours = request.tier === 3 ? HOLD_DEFAULTS.customerSendExpiryHours : HOLD_DEFAULTS.expiryHours;
    const expiresAt = request.expiresAt ?? new Date(Date.now() + hours * 3600_000);
    const [row] = await this.db
      .insert(aiEmployeeHolds)
      .values({
        organizationId: request.organizationId,
        employeeId: request.employeeId,
        runId: request.runId ?? null,
        stepId: request.stepId ?? null,
        leadId: request.leadId ?? null,
        tool: request.tool,
        tier: request.tier,
        args: request.args,
        argsHash: request.argsHash || argsHashOf(request.args),
        // No column for these (0311 is WS8's): they ride on the card's params, readable by holdMeta().
        preview: Object.keys(meta).length ? { ...request.preview, params: { ...(request.preview.params ?? {}), ...meta } } : request.preview,
        reason: request.reason,
        approverIds,
        excludedApproverIds: selfApprove ? (request.excludedApproverIds ?? []).filter((id) => !approverIds.includes(id)) : (request.excludedApproverIds ?? []),
        expiresAt,
      })
      .returning({ id: aiEmployeeHolds.id });
    if (request.supersedesHoldId) await this.markStale(request.organizationId, request.supersedesHoldId, row.id);
    this.events?.emit(HOLD_CREATED_EVENT, {
      organizationId: request.organizationId,
      holdId: row.id,
      employeeId: request.employeeId,
      runId: request.runId ?? null,
      tool: request.tool,
      approverIds,
      selfApprove,
      supersedesHoldId: request.supersedesHoldId ?? null,
    } satisfies HoldCreatedEvent);
    // A self hold is shown in the side panel, not pushed to the phone.
    if (selfApprove) return { holdId: row.id, approverIds, expiresAt };
    // T3 / T5 are audible; the rest go on the quiet channel.
    const audible = request.tier === 3 || request.tier === 5;
    for (const userId of approverIds) {
      await this.ports
        ?.get()
        ?.push({ organizationId: request.organizationId, userId, audible, employeeId: request.employeeId, holdId: row.id, text: textRef('push.hold_new', { employeeName: employee?.name ?? '', tool: request.tool }) })
        .catch((err) => this.logger.warn(`hold push failed: ${String(err)}`));
    }
    return { holdId: row.id, approverIds, expiresAt };
  }

  /** Only a human (or super admin) on the approver list decides; every AI kind is refused. */
  async decide(holdId: string, actor: PolicyActor, decision: HoldDecision): Promise<HoldDecisionResult> {
    const kind = resolveActorKind(actor);
    const refuse = (refused: HoldDecisionResult['refused'], status = 'pending'): HoldDecisionResult => ({ holdId, status: status as HoldDecisionResult['status'], refused });
    if (!canDecide(kind)) return refuse(textRef('refusal.ai_cannot_decide', { actorKind: kind }));
    const hold = await this.get(holdId);
    if (!hold || hold.organizationId !== actor.organizationId) return refuse(textRef('refusal.not_an_approver'));
    if (hold.status !== 'pending') return refuse(textRef('refusal.hold_already_decided', { status: hold.status }), hold.status);
    if (hold.expiresAt.getTime() <= Date.now()) {
      await this.expireDue();
      return refuse(textRef('refusal.hold_expired'), 'expired');
    }
    const superAdmin = kind === 'super_admin' || !!actor.viaSuperAdmin;
    const approvers = (hold.approverIds ?? []);
    const excluded = new Set([...(hold.excludedApproverIds ?? []), hold.employeeId] as string[]);
    if (!superAdmin && (!approvers.includes(actor.userId) || excluded.has(actor.userId))) return refuse(textRef('refusal.not_an_approver'));
    // A self hold is decided only by that person's own tap (the panel button), never on their behalf.
    if (holdMeta(hold).selfApprove && pendingApprovalMarkers().humanActionBy !== actor.userId) return refuse(textRef('refusal.not_an_approver'));

    const now = new Date();
    const approve = decision.action === 'approve';
    const edited = approve && decision.editedArgs ? decision.editedArgs : null;
    const [won] = await this.db
      .update(aiEmployeeHolds)
      .set({
        status: approve ? 'approved' : 'rejected',
        decidedBy: actor.userId,
        decidedAt: now,
        decisionNote: decision.note?.slice(0, 500) ?? null,
        editedArgs: edited,
        updatedAt: now,
      })
      .where(and(eq(aiEmployeeHolds.id, holdId), eq(aiEmployeeHolds.status, 'pending'), gt(aiEmployeeHolds.expiresAt, now)))
      .returning();
    if (!won) {
      const fresh = await this.get(holdId);
      return refuse(textRef('refusal.hold_already_decided', { status: fresh?.status ?? 'unknown' }), fresh?.status ?? 'pending');
    }

    let grantId: string | null = null;
    const tier = won.tier as Tier;
    if (decision.action === 'approve' && decision.forSession && !edited) {
      const origin = panelSessionOrigin(won);
      const endsAt = new Date(decision.forSession.endsAt);
      if (origin && !Number.isNaN(endsAt.getTime()) && endsAt.getTime() > now.getTime()) {
        const [grant] = await this.db
          .insert(aiEmployeeGrants)
          .values({ organizationId: won.organizationId, employeeId: won.employeeId, tier: 2, tool: null, mode: 'auto', limits: { origins: [origin] }, source: 'panel_session', sourceHoldId: won.id, grantedBy: actor.userId, expiresAt: endsAt })
          .returning({ id: aiEmployeeGrants.id });
        grantId = grant.id;
        await this.db.update(aiEmployeeHolds).set({ grantId }).where(eq(aiEmployeeHolds.id, won.id));
      }
    } else if (approve && decision.alwaysAllow && !edited && alwaysAllowable(tier, won.args)) {
      const args = won.args as Record<string, unknown>;
      const limits =
        tier === 3
          ? { templateIds: [String(args.templateId ?? args.templateName)], ...(won.leadId ? { leadIds: [won.leadId] } : {}) }
          : tier === 5
            ? { amountCeilingInr: Number(args.amountInr ?? args.total) || 0 }
            : { argBounds: args };
      const [grant] = await this.db
        .insert(aiEmployeeGrants)
        .values({
          organizationId: won.organizationId,
          employeeId: won.employeeId,
          tier,
          tool: won.tool,
          mode: 'auto',
          limits,
          source: 'always_allow',
          sourceHoldId: won.id,
          grantedBy: actor.userId,
          expiresAt: new Date(now.getTime() + HOLD_DEFAULTS.alwaysAllowDays * 86_400_000),
        })
        .returning({ id: aiEmployeeGrants.id });
      grantId = grant.id;
      await this.db.update(aiEmployeeHolds).set({ grantId }).where(eq(aiEmployeeHolds.id, won.id));
    }

    await this.journal
      ?.write({
        organizationId: won.organizationId,
        employeeId: won.employeeId,
        kind: 'hold_decision',
        actorKind: kind,
        actorUserId: actor.userId,
        runId: won.runId,
        tool: won.tool,
        tier,
        holdId: won.id,
        grantId,
        leadId: won.leadId,
        argsHash: won.argsHash,
        after: { status: won.status, edited: !!edited, alwaysAllow: !!grantId },
      })
      .catch((err) => this.logger.warn(`journal hold_decision failed: ${String(err)}`));

    this.events?.emit(HOLD_DECIDED_EVENT, { organizationId: won.organizationId, holdId: won.id, runId: won.runId, status: won.status } satisfies HoldDecidedEvent);
    return { holdId, status: won.status as HoldDecisionResult['status'], grantId, resumedRunId: won.runId ?? null };
  }

  /**
   * WS8 §7a: the page target changed after approval, so this hold is closed as `stale` (journaled) and
   * the new linked hold asks again. Works from pending, approved or executed (the step itself never ran
   * a second time: the idem key is the same and the device answers a done key with its result).
   */
  async markStale(organizationId: string, holdId: string, supersededBy: string | null = null): Promise<boolean> {
    const now = new Date();
    const [row] = await this.db
      .update(aiEmployeeHolds)
      .set({ status: 'stale', updatedAt: now })
      .where(and(eq(aiEmployeeHolds.organizationId, organizationId), eq(aiEmployeeHolds.id, holdId), inArray(aiEmployeeHolds.status, ['pending', 'approved', 'executed'])))
      .returning();
    if (!row) return false;
    await this.journal
      ?.write({ organizationId, employeeId: row.employeeId, kind: 'hold_decision', actorKind: 'system', runId: row.runId, tool: row.tool, tier: row.tier as Tier, holdId: row.id, leadId: row.leadId, argsHash: row.argsHash, after: { status: 'stale', supersededBy } })
      .catch((err) => this.logger.warn(`journal stale hold failed: ${String(err)}`));
    return true;
  }

  /** An approved hold that could not run before it expired (device offline): closed, journaled. */
  async expireApproved(holdId: string): Promise<boolean> {
    const now = new Date();
    const [row] = await this.db
      .update(aiEmployeeHolds)
      .set({ status: 'expired', updatedAt: now })
      .where(and(eq(aiEmployeeHolds.id, holdId), eq(aiEmployeeHolds.status, 'approved'), sql`${aiEmployeeHolds.expiresAt} <= ${now.toISOString()}::timestamptz`))
      .returning();
    if (!row) return false;
    await this.journal
      ?.write({ organizationId: row.organizationId, employeeId: row.employeeId, kind: 'hold_expired', actorKind: 'system', runId: row.runId, tool: row.tool, tier: row.tier as Tier, holdId: row.id, leadId: row.leadId, argsHash: row.argsHash, result: textRef('refusal.device_offline') })
      .catch(() => undefined);
    return true;
  }

  /** Pending holds of one employee (Stop all cancels them). */
  async cancelPending(organizationId: string, employeeId?: string): Promise<Array<{ id: string; runId: string | null }>> {
    const now = new Date();
    return this.db
      .update(aiEmployeeHolds)
      .set({ status: 'cancelled', updatedAt: now })
      .where(and(eq(aiEmployeeHolds.organizationId, organizationId), eq(aiEmployeeHolds.status, 'pending'), ...(employeeId ? [eq(aiEmployeeHolds.employeeId, employeeId)] : [])))
      .returning({ id: aiEmployeeHolds.id, runId: aiEmployeeHolds.runId });
  }

  /**
   * Half-time reminder: at half of its life a pending hold pings its approvers again and the owner is
   * added (plan §2 "Pushes"). Returns how many were reminded.
   */
  async remindHalfTime(now = new Date()): Promise<number> {
    const due = await this.db
      .select()
      .from(aiEmployeeHolds)
      .where(
        and(
          eq(aiEmployeeHolds.status, 'pending'),
          isNull(aiEmployeeHolds.remindedAt),
          gt(aiEmployeeHolds.expiresAt, now),
          sql`${aiEmployeeHolds.createdAt} + (${aiEmployeeHolds.expiresAt} - ${aiEmployeeHolds.createdAt}) / 2 <= ${now.toISOString()}::timestamptz`,
        ),
      )
      .limit(200);
    let n = 0;
    for (const hold of due) {
      const { employee, members } = await this.employeeAndMembers(hold.organizationId, hold.employeeId);
      const owners = members.filter((m) => m.role === 'owner').map((m) => m.userId);
      const excluded = new Set([...(hold.excludedApproverIds ?? []), hold.employeeId] as string[]);
      const before = (hold.approverIds ?? []);
      const approverIds = [...new Set([...before, ...owners.filter((id) => !excluded.has(id))])];
      const [claimed] = await this.db
        .update(aiEmployeeHolds)
        .set({ remindedAt: now, approverIds, ...(approverIds.length > before.length ? { escalatedAt: now } : {}), updatedAt: now })
        .where(and(eq(aiEmployeeHolds.id, hold.id), isNull(aiEmployeeHolds.remindedAt)))
        .returning({ id: aiEmployeeHolds.id });
      if (!claimed) continue;
      n++;
      const audible = hold.tier === 3 || hold.tier === 5;
      for (const userId of approverIds) {
        const text = before.includes(userId)
          ? textRef('push.hold_reminder', { employeeName: employee?.name ?? '', count: 1 })
          : textRef('push.hold_escalated', { employeeName: employee?.name ?? '', approverName: '' });
        await this.ports?.get()?.push({ organizationId: hold.organizationId, userId, audible, employeeId: hold.employeeId, holdId: hold.id, text }).catch(() => undefined);
      }
    }
    return n;
  }

  /** Holds that expired just now, with their runs (the reaper resumes those runs). */
  async expireDueWithRuns(now = new Date()): Promise<Array<{ id: string; runId: string | null; organizationId: string }>> {
    return this.db
      .update(aiEmployeeHolds)
      .set({ status: 'expired', updatedAt: now })
      .where(and(eq(aiEmployeeHolds.status, 'pending'), sql`${aiEmployeeHolds.expiresAt} <= ${now.toISOString()}::timestamptz`))
      .returning({ id: aiEmployeeHolds.id, runId: aiEmployeeHolds.runId, organizationId: aiEmployeeHolds.organizationId });
  }

  /** Holds by id (the run engine reads the decision of a parked call). */
  async byIds(ids: string[]): Promise<HoldRow[]> {
    if (!ids.length) return [];
    return this.db.select().from(aiEmployeeHolds).where(inArray(aiEmployeeHolds.id, ids));
  }
}
