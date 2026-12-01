import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { TradingService } from '../trading/trading.service.js';
import { TradeApprovalsService } from '../trading/control/trade-approvals.service.js';
import { TradeControlService } from '../trading/control/trade-control.service.js';
import { APPROVAL_TRIGGERS } from '../trading/control/approval-triggers.util.js';
import { dealPnl } from '../trading/control/deal-pnl.util.js';
import { parseTradingOpsPatch } from '../trading/control/trading-ops.util.js';
import { TradeCloseService } from '../trading/close/trade-close.service.js';
import { SHIPMENT_ACTIONS, TradeFulfilmentService, type ShipmentAction } from '../trading/fulfilment/trade-fulfilment.service.js';
import { TradeKnowledgeService, type KnowledgeInput } from '../trading/knowledge/trade-knowledge.service.js';
import { stripApproval } from '../trading/knowledge/trade-knowledge.controller.js';
import { MCP_TRADING_CLOSE_TOOLS } from './mcp-trading-close.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_TRADING_CLOSE_TOOLS.map((t) => t.name));
const MANAGERS = ['owner', 'admin'];

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Trading desk part B over MCP: same services and permission (manage leads) as /trading/* routes. */
@Injectable()
export class McpTradingCloseExecutor {
  constructor(
    private readonly trading: TradingService,
    private readonly approvals: TradeApprovalsService,
    private readonly control: TradeControlService,
    private readonly close: TradeCloseService,
    private readonly fulfilment: TradeFulfilmentService,
    private readonly knowledge: TradeKnowledgeService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private need(args: Record<string, unknown>, key: string): string {
    const v = str(args[key]);
    if (!v) throw new BadRequestException('A required field is missing.');
    return v;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_LEADS)) {
      throw new ForbiddenException('The trading desk needs the leads permission.');
    }
    const org = actor.organizationId;
    const viewer = { userId: actor.userId, role: actor.role };
    const dryRun = args.dryRun === true;
    const deal = async () => {
      const id = this.need(args, 'dealId');
      await this.trading.getDealRow(org, id, viewer);
      return id;
    };

    switch (name) {
      case 'reconfirm_vendor': {
        const id = await deal();
        const reply = args.vendorReply && typeof args.vendorReply === 'object' ? (args.vendorReply as Record<string, unknown>) : null;
        if (reply) {
          if (dryRun) return { dryRun: true, wouldRecord: { confirmed: reply.confirmed !== false, rate: num(reply.rate), stockQty: num(reply.stockQty) } };
          return this.close.onReconfirmReply(org, id, { confirmed: reply.confirmed !== false, rate: num(reply.rate), stockQty: num(reply.stockQty), actorUserId: actor.userId });
        }
        return this.close.reconfirmVendor(org, id, { dryRun });
      }
      case 'close_deal':
        return this.close.closeDeal(org, await deal(), { dryRun });
      case 'request_trade_approval': {
        const id = await deal();
        const trigger = this.need(args, 'trigger');
        if (!(APPROVAL_TRIGGERS as readonly string[]).includes(trigger)) throw new BadRequestException('Unknown approval trigger.');
        const payload = args.payload && typeof args.payload === 'object' ? (args.payload as Record<string, unknown>) : {};
        if (dryRun) return { dryRun: true, wouldAsk: { dealId: id, trigger, contextLine: str(args.contextLine) ?? '', payload } };
        return this.approvals.request(org, id, { trigger, contextLine: str(args.contextLine) ?? '', payload });
      }
      case 'decide_trade_approval': {
        const approvalId = this.need(args, 'approvalId');
        const decision = this.need(args, 'decision') as 'approve' | 'reject' | 'counter';
        if (dryRun) {
          const [row] = (await this.approvals.list(org, { status: 'pending,approved,rejected,countered,expired', limit: 200 })).filter((a) => a.id === approvalId);
          if (!row) throw new BadRequestException('Approval not found.');
          return { dryRun: true, approval: row, wouldDecide: decision, counter: num(args.counter) };
        }
        return this.approvals.decide(org, approvalId, { decision, counter: num(args.counter), note: str(args.note) ?? null, userId: actor.userId, via: 'mcp' });
      }
      case 'list_trade_approvals': {
        if (str(args.dealId)) await this.trading.getDealRow(org, str(args.dealId)!, viewer);
        const rows = await this.approvals.list(org, { status: str(args.status) ?? 'pending', dealId: str(args.dealId), limit: Number(args.limit) || 50 });
        if (MANAGERS.includes(actor.role)) return rows;
        const own = new Set((await this.trading.listDeals(org, { limit: 200 }, viewer)).items.map((d) => d.id));
        return rows.filter((r) => own.has(r.dealId));
      }
      case 'get_trader_today':
        return this.control.today(org, viewer);
      case 'get_deal_pnl': {
        const out: Record<string, unknown> = {};
        if (str(args.dealId)) {
          const row = await this.trading.getDealRow(org, str(args.dealId)!, viewer);
          out.deal = dealPnl({ dealNo: row.dealNo, qty: row.qty, customerRate: row.customerRate, vendorRate: row.vendorRate, freightRate: row.freightRate, otherCostRate: row.otherCostRate, messageCost: row.messageCost });
        } else {
          Object.assign(out, await this.control.pnl(org, { from: str(args.from), to: str(args.to) }, viewer));
        }
        if (args.vendorScorecard === true || args.autonomySuggestions === true) {
          if (!MANAGERS.includes(actor.role)) throw new ForbiddenException('Vendor scorecards and autonomy suggestions are for the owner or an admin.');
          if (args.vendorScorecard === true) out.vendorScorecards = await this.control.vendorScorecards(org);
          if (args.autonomySuggestions === true) out.autonomySuggestions = await this.control.promotionSuggestions(org);
        }
        return out;
      }
      case 'get_trading_ops_settings':
        return this.control.getOps(org);
      case 'update_trading_ops_settings': {
        if (!MANAGERS.includes(actor.role) || !hasEffectivePermission(actor.role, actor.grantedPermissions, Permission.MANAGE_SETTINGS)) {
          throw new ForbiddenException('Only an owner or admin can change trading settings.');
        }
        const { dryRun: _d, ...patch } = args;
        if (dryRun) return { dryRun: true, current: await this.control.getOps(org), wouldSave: parseTradingOpsPatch(patch) };
        return this.control.updateOps(org, patch);
      }
      case 'get_rate_index': {
        const material = str(args.material);
        const out: Record<string, unknown> = await this.knowledge.rateIndex(org, { material, city: str(args.city) });
        if (material && str(args.question)) out.lookup = await this.knowledge.lookup(org, material, str(args.question)!);
        return out;
      }
      case 'upsert_material_knowledge': {
        const material = this.need(args, 'material');
        const input = stripApproval(
          {
            material,
            aliases: args.aliases as string[] | undefined,
            category: args.category as string | undefined,
            usage: args.usage as string | undefined,
            thicknessOptions: args.thicknessOptions as string[] | undefined,
            finishes: args.finishes as string[] | undefined,
            pros: args.pros as string | undefined,
            cons: args.cons as string | undefined,
            care: args.care as string | undefined,
            faq: args.faq as KnowledgeInput['faq'],
            approved: typeof args.approved === 'boolean' ? args.approved : undefined,
          },
          actor.role,
        );
        if (dryRun) return { dryRun: true, wouldSave: input };
        const row = await this.knowledge.upsert(org, input);
        if (typeof args.faqIndex === 'number') {
          if (!MANAGERS.includes(actor.role)) throw new ForbiddenException('Only the owner or an admin can approve Stone Gyaan answers.');
          return this.knowledge.setFaqApproved(org, row.id, args.faqIndex, args.faqApproved !== false);
        }
        return row;
      }
      case 'update_trade_shipment': {
        const id = await deal();
        const action = this.need(args, 'action');
        if (action === 'complaint') {
          if (dryRun) return { dryRun: true, wouldLog: { description: str(args.description), fault: str(args.fault) ?? 'unknown' } };
          return this.fulfilment.complaint(org, id, {
            description: str(args.description) ?? null,
            photos: Array.isArray(args.photos) ? (args.photos as never[]).slice(0, 20) : [],
            fault: str(args.fault) ?? null,
            claimAmount: num(args.claimAmount),
            notifyCustomer: args.notifyCustomer === true,
          });
        }
        if (!(SHIPMENT_ACTIONS as readonly string[]).includes(action)) throw new BadRequestException('Unknown shipment action.');
        // Actions without their own dry run only describe what they would do.
        if (dryRun && !['request_qc', 'qc_photos', 'transport_rfq', 'dispatch'].includes(action)) return { dryRun: true, action, args };
        return this.fulfilment.update(org, id, action as ShipmentAction, args, actor.userId);
      }
    }
    throw new BadRequestException('Unknown trading tool.');
  }
}
