import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { tradeApprovals, tradeDeals, type TradeApprovalRow, type TradeApprovalStatus } from '../../../core/database/schema/index.js';
import { TradingService, dealSideNames } from '../trading.service.js';
import { APPROVAL_TRIGGERS, type TradeApprovalTrigger } from './approval-triggers.util.js';
import { approvalMessage, parseApprovalReply, type ApprovalDecision } from './approval-reply.util.js';
import { TradeAlertsService } from './trade-alerts.service.js';
import { TRADE_ACTIONS_PORT, type TradeActionsPort } from './trade-send.port.js';

export interface RequestApprovalInput {
  trigger: TradeApprovalTrigger | string;
  /** One line the owner reads; "Deal #N · " is added when missing. */
  contextLine: string;
  /** What runs on OK: { kind, ... } (CONTRACT payload kinds). A numeric `rate` allows "counter <n>". */
  payload: Record<string, unknown>;
}

export interface DecideInput {
  decision: ApprovalDecision;
  counter?: number | null;
  userId: string;
  via: 'web' | 'whatsapp' | 'mcp';
  note?: string | null;
}

export interface ApprovalContext {
  decision: ApprovalDecision;
  counter?: number | null;
  userId: string;
}

/** Runs an approved payload. `rate` in the payload is already replaced by the counter. */
export type ApprovalExecutor = (orgId: string, approval: TradeApprovalRow, payload: Record<string, unknown>, ctx: ApprovalContext) => Promise<unknown>;

const A_KINDS = ['send_customer_quote', 'send_counter', 'send_rfq', 'relay_answer', 'send_trade_message', 'blocked_send'] as const;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * Trade approvals (spec section 15): one row per question to the owner, a one-line WhatsApp to the
 * approvers, OK / NO / counter from WhatsApp or the web, the approved payload executed, and expiry
 * after settings.sla.approvalMinutes. B's own payload kinds (close_deal, accept_vendor_rate, send_po,
 * qc_override) register an executor; A's kinds run through TRADE_ACTIONS_PORT.
 */
@Injectable()
export class TradeApprovalsService {
  private readonly logger = new Logger(TradeApprovalsService.name);
  private readonly executors = new Map<string, ApprovalExecutor>();

  constructor(
    private readonly db: DatabaseService,
    private readonly trading: TradingService,
    private readonly alerts: TradeAlertsService,
    @Optional() @Inject(TRADE_ACTIONS_PORT) private readonly actions?: TradeActionsPort,
  ) {}

  registerExecutor(kind: string, fn: ApprovalExecutor) {
    this.executors.set(kind, fn);
  }

  async request(orgId: string, dealId: string, input: RequestApprovalInput): Promise<TradeApprovalRow> {
    const trigger = String(input.trigger ?? '').trim();
    if (!APPROVAL_TRIGGERS.includes(trigger as TradeApprovalTrigger)) throw new BadRequestException('Unknown approval trigger.');
    const kind = str(input.payload?.kind);
    if (!kind) throw new BadRequestException('Approval payload needs a kind.');
    const deal = await this.trading.getDealRow(orgId, dealId);
    // The same question already waits: do not message the owner twice.
    const [open] = await this.db.db
      .select()
      .from(tradeApprovals)
      .where(
        and(
          eq(tradeApprovals.organizationId, orgId),
          eq(tradeApprovals.dealId, dealId),
          eq(tradeApprovals.status, 'pending'),
          eq(tradeApprovals.trigger, trigger),
          sql`${tradeApprovals.payload}->>'kind' = ${kind}`,
        ),
      )
      .limit(1);
    if (open) return open;
    const raw = String(input.contextLine ?? '').trim().slice(0, 600) || trigger;
    const contextLine = /^deal\s*#\d+/i.test(raw) ? raw : `Deal #${deal.dealNo} · ${raw}`;
    const [row] = await this.db.db
      .insert(tradeApprovals)
      .values({ organizationId: orgId, dealId, trigger, contextLine, payload: input.payload ?? {}, status: 'pending' })
      .returning();
    await this.trading.logEvent(orgId, dealId, { kind: 'approval', actor: 'bot', reason: contextLine, data: { approvalId: row.id, trigger, payloadKind: kind, status: 'pending' } });
    const text = approvalMessage(contextLine, { allowCounter: num(input.payload?.rate) !== null });
    const approvers = await this.alerts.approvers(orgId);
    await this.alerts.notify(orgId, approvers, 'Trading approval needed', text, { dealId, approvalId: row.id });
    return row;
  }

  async list(orgId: string, q: { status?: string; dealId?: string; limit?: number } = {}) {
    const where = [eq(tradeApprovals.organizationId, orgId)];
    if (q.status) where.push(inArray(tradeApprovals.status, q.status.split(',').map((s) => s.trim()) as TradeApprovalStatus[]));
    if (q.dealId) where.push(eq(tradeApprovals.dealId, q.dealId));
    const rows = await this.db.db
      .select({
        approval: tradeApprovals,
        dealNo: tradeDeals.dealNo,
        stage: tradeDeals.stage,
        customerLeadId: tradeDeals.customerLeadId,
        chosenVendorLeadId: tradeDeals.chosenVendorLeadId,
      })
      .from(tradeApprovals)
      .innerJoin(tradeDeals, eq(tradeDeals.id, tradeApprovals.dealId))
      .where(and(...where))
      .orderBy(desc(tradeApprovals.createdAt))
      .limit(Math.min(Math.max(Number(q.limit) || 50, 1), 200));
    // Both sides' names (internal list: the trader may see both; the screen labels each side).
    const names = await this.trading.leadNames(orgId, rows.flatMap((r) => [r.customerLeadId, r.chosenVendorLeadId]));
    return rows.map((r) => ({
      ...r.approval,
      dealNo: r.dealNo,
      dealStage: r.stage,
      ...dealSideNames(r, names),
    }));
  }

  /** Owner, admin or a configured approver. */
  private async canDecide(orgId: string, userId: string): Promise<boolean> {
    const [approvers, managers] = await Promise.all([this.alerts.approvers(orgId), this.alerts.managers(orgId, true)]);
    return approvers.includes(userId) || managers.includes(userId);
  }

  async decide(orgId: string, approvalId: string, input: DecideInput) {
    const [row] = await this.db.db.select().from(tradeApprovals).where(and(eq(tradeApprovals.id, approvalId), eq(tradeApprovals.organizationId, orgId))).limit(1);
    if (!row) throw new NotFoundException('Approval not found.');
    if (row.status !== 'pending') throw new BadRequestException('This approval is already decided.');
    if (!(await this.canDecide(orgId, input.userId))) throw new ForbiddenException('Only an owner, admin or trading approver can decide this.');
    const decision = input.decision;
    if (!['approve', 'reject', 'counter'].includes(decision)) throw new BadRequestException('Decision must be approve, reject or counter.');
    let counter: number | null = null;
    if (decision === 'counter') {
      counter = num(input.counter);
      if (!counter || counter <= 0) throw new BadRequestException('Give the counter rate.');
      if (num(row.payload?.rate) === null) throw new BadRequestException('This approval has no rate to counter. Reply OK or NO.');
    }
    const status: TradeApprovalStatus = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'countered';
    const [updated] = await this.db.db
      .update(tradeApprovals)
      .set({
        status,
        counterValue: counter !== null ? String(counter) : null,
        decidedById: input.userId,
        decidedVia: input.via,
        decidedAt: new Date(),
        decisionNote: str(input.note)?.slice(0, 1000) ?? null,
      })
      .where(and(eq(tradeApprovals.id, row.id), eq(tradeApprovals.status, 'pending')))
      .returning();
    if (!updated) throw new BadRequestException('This approval is already decided.');
    await this.trading.logEvent(orgId, row.dealId, {
      kind: 'approval',
      actor: 'human',
      actorUserId: input.userId,
      reason: `${status} via ${input.via}`,
      data: { approvalId: row.id, trigger: row.trigger, status, counter },
    });
    let executed: { ok: boolean; result?: unknown; error?: string } | null = null;
    if (decision !== 'reject') executed = await this.execute(orgId, updated, { decision, counter, userId: input.userId });
    return { approval: updated, executed };
  }

  /** Run the payload of an approved / countered approval. Never throws: the outcome is logged. */
  private async execute(orgId: string, approval: TradeApprovalRow, ctx: ApprovalContext): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    const payload: Record<string, unknown> = { ...(approval.payload ?? {}) };
    if (ctx.counter) payload.rate = ctx.counter;
    const kind = String(payload.kind ?? '');
    try {
      const own = this.executors.get(kind);
      let result: unknown;
      if (own) result = await own(orgId, approval, payload, ctx);
      else if ((A_KINDS as readonly string[]).includes(kind)) result = await this.runActionsPort(orgId, approval, payload);
      else throw new Error(`no executor for payload kind ${kind}`);
      await this.trading.logEvent(orgId, approval.dealId, { kind: 'approval', actor: 'bot', reason: 'Approved action done', data: { approvalId: approval.id, payloadKind: kind } });
      return { ok: true, result };
    } catch (e) {
      const error = (e as Error).message || 'failed';
      this.logger.warn(`approval ${approval.id} (${kind}) not executed: ${error}`);
      await this.trading.logEvent(orgId, approval.dealId, { kind: 'approval', actor: 'bot', reason: 'Approved, but the action did not run', data: { approvalId: approval.id, payloadKind: kind, error } });
      return { ok: false, error };
    }
  }

  private async runActionsPort(orgId: string, approval: TradeApprovalRow, p: Record<string, unknown>): Promise<unknown> {
    const a = this.actions;
    const approvalId = approval.id;
    const kind = String(p.kind);
    const missing = async () => {
      await this.trading.logEvent(orgId, approval.dealId, { kind: 'draft', actor: 'bot', reason: 'Approved: waiting for the sourcing / negotiation part to send it.', data: { approvalId, payload: p } });
      return { pending: true };
    };
    switch (kind) {
      case 'send_customer_quote':
        return a?.sendCustomerQuote ? a.sendCustomerQuote(orgId, approval.dealId, { quoteId: str(p.quoteId), rate: num(p.rate), dryRun: false, approvalId }) : missing();
      case 'send_counter': {
        const rate = num(p.rate);
        if (!rate) throw new Error('counter payload has no rate');
        return a?.sendCounter
          ? a.sendCounter(orgId, approval.dealId, { side: p.side === 'vendor' ? 'vendor' : 'customer', rate, vendorLeadId: str(p.vendorLeadId), approvalId })
          : missing();
      }
      case 'send_rfq': {
        const itemId = str(p.dealItemId);
        if (!itemId) throw new Error('rfq payload has no dealItemId');
        const ids = Array.isArray(p.vendorLeadIds) ? (p.vendorLeadIds as unknown[]).filter((x): x is string => typeof x === 'string') : undefined;
        return a?.sendRfq ? a.sendRfq(orgId, itemId, { vendorLeadIds: ids, topN: num(p.topN) ?? undefined, dryRun: false, approvalId }) : missing();
      }
      case 'relay_answer': {
        const threadId = str(p.threadId);
        if (!threadId) throw new Error('relay payload has no threadId');
        return a?.relayAnswer ? a.relayAnswer(orgId, threadId, { answer: str(p.answer), approvalId }) : missing();
      }
      case 'send_trade_message': {
        const send = p.send && typeof p.send === 'object' ? (p.send as Record<string, unknown>) : null;
        if (!send) throw new Error('trade message payload has no send');
        return a?.sendTradeMessage ? a.sendTradeMessage(orgId, send) : missing();
      }
      case 'blocked_send':
        return { info: true };
    }
    return missing();
  }

  /**
   * An approver replied on WhatsApp. Picks the approval by "#<dealNo>" in the reply or the quoted
   * message, else the newest pending one. `handled: false` = not an approval reply (normal flow goes on).
   */
  async fromReply(orgId: string, input: { fromPhone: string; text: string; quotedText?: string | null }): Promise<{ handled: boolean; approvalId?: string; status?: string; message?: string }> {
    const parsed = parseApprovalReply(input.text, input.quotedText);
    if (!parsed) return { handled: false };
    const userId = await this.alerts.approverByPhone(orgId, input.fromPhone);
    if (!userId) return { handled: false };
    const where = [eq(tradeApprovals.organizationId, orgId), eq(tradeApprovals.status, 'pending')];
    if (parsed.dealNo) where.push(eq(tradeDeals.dealNo, parsed.dealNo));
    const pending = await this.db.db
      .select({ id: tradeApprovals.id, dealNo: tradeDeals.dealNo })
      .from(tradeApprovals)
      .innerJoin(tradeDeals, eq(tradeDeals.id, tradeApprovals.dealId))
      .where(and(...where))
      .orderBy(desc(tradeApprovals.createdAt))
      .limit(5);
    if (!pending.length) return { handled: false };
    // Several deals waiting and no "#N": only the newest is decided; the reply says which.
    const target = pending[0];
    try {
      const res = await this.decide(orgId, target.id, { decision: parsed.decision, counter: parsed.counter ?? null, userId, via: 'whatsapp' });
      const others = pending.length > 1 && !parsed.dealNo ? ` ${pending.length - 1} more waiting: reply with #<deal> to pick one.` : '';
      const message = `Deal #${target.dealNo}: ${res.approval.status}${res.executed && !res.executed.ok ? ' (action not done, see the deal)' : ''}.${others}`;
      await this.alerts.notify(orgId, [userId], 'Trading approval', message, { approvalId: target.id });
      return { handled: true, approvalId: target.id, status: res.approval.status, message };
    } catch (e) {
      return { handled: true, approvalId: target.id, message: (e as Error).message };
    }
  }

  /** Pending approvals older than settings.sla.approvalMinutes → expired; approvers are told. */
  async expireDue(now = new Date()): Promise<number> {
    const orgs = (await this.db.db.selectDistinct({ orgId: tradeApprovals.organizationId }).from(tradeApprovals).where(eq(tradeApprovals.status, 'pending'))).map((r) => r.orgId);
    let total = 0;
    for (const orgId of orgs) {
      try {
        const settings = await this.trading.getSettings(orgId);
        const cutoff = new Date(now.getTime() - settings.sla.approvalMinutes * 60_000);
        const expired = await this.db.db
          .update(tradeApprovals)
          .set({ status: 'expired', decidedAt: now, decidedVia: 'system' })
          .where(and(eq(tradeApprovals.organizationId, orgId), eq(tradeApprovals.status, 'pending'), lt(tradeApprovals.createdAt, cutoff)))
          .returning();
        if (!expired.length) continue;
        total += expired.length;
        for (const a of expired) {
          await this.trading.logEvent(orgId, a.dealId, { kind: 'approval', actor: 'system', reason: 'Approval expired without an answer', data: { approvalId: a.id, trigger: a.trigger, status: 'expired' } });
        }
        const approvers = await this.alerts.approvers(orgId, settings);
        const lines = expired.map((a) => a.contextLine.split(' · ')[0]).join(', ');
        await this.alerts.notify(orgId, approvers, 'Trading approvals expired', `No answer in time, nothing was sent: ${lines}. Open the trading desk to act on them.`, { expired: expired.map((a) => a.id) });
      } catch (e) {
        this.logger.warn(`approval expiry for org ${orgId} failed: ${(e as Error).message}`);
      }
    }
    return total;
  }
}
