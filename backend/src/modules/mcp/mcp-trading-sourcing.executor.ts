import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tradeDealItems, tradeVendorQuotes, type TradeNegotiationSide, type TradeRequirement } from '../../core/database/schema/index.js';
import { Permission, hasEffectivePermission } from '../../core/auth/rbac/permissions.js';
import { TradingService } from '../trading/trading.service.js';
import { resolveTradingSettings } from '../trading/trading-settings.util.js';
import { TradeSourcingService } from '../trading/sourcing/trade-sourcing.service.js';
import { TradePricingService } from '../trading/pricing/trade-pricing.service.js';
import { TradeRelayService } from '../trading/relay/trade-relay.service.js';
import { TradeNegotiationService } from '../trading/negotiation/trade-negotiation.service.js';
import { MCP_TRADING_SOURCING_TOOLS } from './mcp-trading-sourcing.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_TRADING_SOURCING_TOOLS.map((t) => t.name));
const INVALID_ID: Record<string, string> = {
  dealId: 'This deal id is not valid.',
  dealItemId: 'This item id is not valid.',
  quoteId: 'This quote id is not valid.',
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(args: Record<string, unknown>, key: string): string {
  const v = typeof args[key] === 'string' ? (args[key] as string).trim() : '';
  if (!UUID.test(v)) throw new BadRequestException(INVALID_ID[key] ?? 'This id is not valid.');
  return v;
}
const optId = (args: Record<string, unknown>, key: string): string | null => (typeof args[key] === 'string' && UUID.test(String(args[key]).trim()) ? String(args[key]).trim() : null);
const str = (args: Record<string, unknown>, key: string): string | undefined => (typeof args[key] === 'string' && (args[key] as string).trim() ? (args[key] as string).trim() : undefined);
const numArg = (args: Record<string, unknown>, key: string): number | undefined => {
  const n = Number(args[key]);
  return args[key] != null && Number.isFinite(n) ? n : undefined;
};

/** Trading desk part A over MCP: same services and deal visibility as the web Trading screens. */
@Injectable()
export class McpTradingSourcingExecutor {
  constructor(
    private readonly db: DatabaseService,
    private readonly trading: TradingService,
    private readonly sourcing: TradeSourcingService,
    private readonly pricing: TradePricingService,
    private readonly relay: TradeRelayService,
    private readonly negotiation: TradeNegotiationService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  private viewer(actor: McpActor) {
    return { userId: actor.userId, role: actor.role };
  }

  private assert(actor: McpActor, p: Permission) {
    if (!hasEffectivePermission(actor.role, actor.grantedPermissions, p)) throw new ForbiddenException('You do not have permission to do this.');
  }

  private async itemDealId(org: string, dealItemId: string, actor: McpActor): Promise<string> {
    const [it] = await this.db.db.select({ dealId: tradeDealItems.dealId }).from(tradeDealItems).where(and(eq(tradeDealItems.id, dealItemId), eq(tradeDealItems.organizationId, org))).limit(1);
    if (!it) throw new NotFoundException('Deal item not found.');
    await this.trading.getDealRow(org, it.dealId, this.viewer(actor));
    return it.dealId;
  }

  private async quoteDealId(org: string, quoteId: string, actor: McpActor): Promise<string> {
    const [q] = await this.db.db.select({ dealId: tradeVendorQuotes.dealId }).from(tradeVendorQuotes).where(and(eq(tradeVendorQuotes.id, quoteId), eq(tradeVendorQuotes.organizationId, org))).limit(1);
    if (!q) throw new NotFoundException('Quote not found.');
    await this.trading.getDealRow(org, q.dealId, this.viewer(actor));
    return q.dealId;
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const dryRun = args.dryRun === true;
    if (name === 'update_trading_settings') this.assert(actor, Permission.MANAGE_SETTINGS);
    else this.assert(actor, Permission.MANAGE_LEADS);
    switch (name) {
      case 'create_trade_deal': {
        const conversationId = optId(args, 'conversationId');
        const messageId = optId(args, 'messageId');
        if (conversationId && messageId) {
          if (dryRun) return { dryRun: true, wouldStartFrom: { conversationId, messageId } };
          return this.sourcing.startFromMessage(org, conversationId, messageId, { actorUserId: actor.userId });
        }
        const requirement: TradeRequirement = {
          material: str(args, 'material'),
          size: str(args, 'size'),
          thickness: str(args, 'thickness'),
          finish: str(args, 'finish'),
          qty: numArg(args, 'qty'),
          unit: str(args, 'unit') ?? 'sqft',
          city: str(args, 'city'),
        };
        if (!requirement.material) throw new BadRequestException('material is required');
        const input = { customerLeadId: optId(args, 'customerLeadId'), source: 'manual' as const, requirement };
        if (dryRun) return { dryRun: true, deal: input };
        return this.trading.createDeal(org, input, 'human', actor.userId);
      }
      case 'get_trade_deal':
        return this.trading.getDeal(org, id(args, 'dealId'), this.viewer(actor));
      case 'list_trade_deals':
        return this.trading.listDeals(
          org,
          { stage: str(args, 'stage'), ownerUserId: str(args, 'ownerUserId'), from: str(args, 'from'), to: str(args, 'to'), limit: numArg(args, 'limit'), offset: numArg(args, 'offset') },
          this.viewer(actor),
        );
      case 'rank_vendors_for_item': {
        const itemId = id(args, 'dealItemId');
        await this.itemDealId(org, itemId, actor);
        return this.sourcing.rankVendors(org, itemId);
      }
      case 'send_rfq': {
        const itemId = id(args, 'dealItemId');
        await this.itemDealId(org, itemId, actor);
        const vendorLeadIds = Array.isArray(args.vendorLeadIds) ? (args.vendorLeadIds as unknown[]).filter((v): v is string => typeof v === 'string' && UUID.test(v)) : undefined;
        return this.sourcing.sendRfq(org, itemId, { vendorLeadIds, topN: numArg(args, 'topN'), dryRun });
      }
      case 'list_vendor_quotes': {
        const dealId = id(args, 'dealId');
        await this.trading.getDealRow(org, dealId, this.viewer(actor));
        return this.sourcing.listQuotes(org, dealId);
      }
      case 'pick_quote': {
        const quoteId = id(args, 'quoteId');
        const dealId = await this.quoteDealId(org, quoteId, actor);
        if (dryRun) return { dryRun: true, quote: (await this.sourcing.listQuotes(org, dealId)).find((q) => q.quoteId === quoteId) ?? null };
        return this.sourcing.pickQuote(org, quoteId, { actor: 'human', userId: actor.userId });
      }
      case 'calculate_landed_cost': {
        const quoteId = id(args, 'quoteId');
        await this.quoteDealId(org, quoteId, actor);
        return this.pricing.landedCost(org, quoteId);
      }
      case 'send_customer_quote': {
        const dealId = id(args, 'dealId');
        await this.trading.getDealRow(org, dealId, this.viewer(actor));
        return this.pricing.sendCustomerQuote(org, dealId, { quoteId: optId(args, 'quoteId'), rate: numArg(args, 'rate') ?? null, dryRun, actorUserId: actor.userId });
      }
      case 'relay_question': {
        const dealId = id(args, 'dealId');
        await this.trading.getDealRow(org, dealId, this.viewer(actor));
        const q = str(args, 'question');
        if (!q) throw new BadRequestException('question is required');
        return this.relay.ask(org, dealId, q, null, { dryRun });
      }
      case 'list_relay_threads': {
        const dealId = id(args, 'dealId');
        await this.trading.getDealRow(org, dealId, this.viewer(actor));
        return this.relay.list(org, dealId);
      }
      case 'negotiate': {
        const dealId = id(args, 'dealId');
        await this.trading.getDealRow(org, dealId, this.viewer(actor));
        const side: TradeNegotiationSide = args.side === 'vendor' ? 'vendor' : 'customer';
        const offer = numArg(args, 'offer');
        if (!offer || offer <= 0) throw new BadRequestException('offer must be a positive number');
        return this.negotiation.onOffer(org, dealId, { side, offer, dryRun, actorUserId: actor.userId });
      }
      case 'get_trading_settings':
        return this.trading.getSettings(org);
      case 'update_trading_settings': {
        const patch = args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch) ? (args.patch as Record<string, unknown>) : null;
        if (!patch) throw new BadRequestException('patch must be an object');
        if (dryRun) {
          const current = (await this.trading.getSettings(org)) as unknown as Record<string, unknown>;
          const next: Record<string, unknown> = { ...current };
          for (const [k, v] of Object.entries(patch)) {
            if (k === 'razorpay') continue;
            const cur = current[k];
            next[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...(cur as object), ...(v as object) } : v;
          }
          return { dryRun: true, settings: resolveTradingSettings(next) };
        }
        return this.trading.updateSettings(org, patch);
      }
      default:
        throw new BadRequestException('Unknown trading tool');
    }
  }
}
