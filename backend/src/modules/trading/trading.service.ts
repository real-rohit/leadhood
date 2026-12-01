import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  leads,
  organizations,
  vendorProfiles,
  tradeDeals,
  tradeDealItems,
  tradeDealEvents,
  type TradeActor,
  type TradeDealRow,
  type TradeDealItemRow,
  type TradeItemSpec,
  type TradeMediaRef,
  type TradeRequirement,
  type TradeSource,
  type TradeStage,
} from '../../core/database/schema/index.js';
import { canTransition, PAUSE_STAGES } from './trade-state.util.js';
import { resolveTradingSettings } from './trading-settings.util.js';
import type { TradingSettings } from './trading.types.js';

/** customerName / vendorName of a deal from a leadNames() map (null when unknown). */
export function dealSideNames(deal: { customerLeadId?: string | null; chosenVendorLeadId?: string | null }, names: Map<string, string>) {
  return {
    customerName: deal.customerLeadId ? (names.get(deal.customerLeadId) ?? null) : null,
    vendorName: deal.chosenVendorLeadId ? (names.get(deal.chosenVendorLeadId) ?? null) : null,
  };
}

export interface CreateTradeDealInput {
  customerLeadId?: string | null;
  customerConversationId?: string | null;
  enquiryId?: string | null;
  source?: TradeSource;
  requirement?: TradeRequirement;
  ownerUserId?: string | null;
  items?: { photos?: TradeMediaRef[]; materialGuess?: string | null; spec?: TradeItemSpec; qty?: number | null; unit?: string; catalogMatch?: string | null }[];
}

export interface TransitionInput {
  to: TradeStage;
  actor: TradeActor;
  actorUserId?: string | null;
  reason?: string | null;
  data?: Record<string, unknown>;
  /** Extra columns written in the same update (rates, ids). */
  patch?: Partial<typeof tradeDeals.$inferInsert>;
}

/** Roles that see every deal; other members see only deals they own (spec section 20). */
const MANAGER_ROLES = ['owner', 'admin'];

/**
 * Trading desk core: deals, items, stage changes with an audit event, and org trading settings.
 * Sourcing, relay, negotiation, close, fulfilment and control services build on these methods
 * (backend/src/modules/trading/CONTRACT.md).
 */
@Injectable()
export class TradingService {
  private readonly logger = new Logger(TradingService.name);

  constructor(private readonly db: DatabaseService) {}

  // ---------------------------------------------------------------- settings

  async getSettings(orgId: string): Promise<TradingSettings> {
    const [org] = await this.db.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return resolveTradingSettings((org?.settings as Record<string, unknown> | null)?.trading);
  }

  /** Merge a partial update into `organizations.settings.trading` (nested objects merge one level). Secrets never pass here. */
  async updateSettings(orgId: string, patch: Record<string, unknown>): Promise<TradingSettings> {
    const [org] = await this.db.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org) throw new NotFoundException('Organization not found.');
    const settings = (org.settings ?? {}) as Record<string, unknown>;
    const current = (settings.trading ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...current };
    for (const [k, v] of Object.entries(patch ?? {})) {
      if (k === 'razorpay') continue; // keys go through the payments service (secrets are encrypted there)
      const cur = current[k];
      next[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...(cur as object), ...(v as object) } : v;
    }
    const resolved = resolveTradingSettings(next);
    const { razorpay: _rp, ...toStore } = resolved;
    await this.db.db
      .update(organizations)
      .set({ settings: { ...settings, trading: { ...toStore, razorpay: current.razorpay ?? {} } } as any, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return this.getSettings(orgId);
  }

  // ---------------------------------------------------------------- deals

  async createDeal(orgId: string, input: CreateTradeDealInput, actor: TradeActor = 'bot', actorUserId: string | null = null) {
    const settings = await this.getSettings(orgId);
    return this.db.db.transaction(async (tx) => {
      // Per-org deal number; the advisory lock keeps two creates from taking the same number.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'trade_deal_no:' + orgId}))`);
      const [{ next }] = (await tx
        .select({ next: sql<number>`coalesce(max(${tradeDeals.dealNo}), 0) + 1` })
        .from(tradeDeals)
        .where(eq(tradeDeals.organizationId, orgId))) as { next: number }[];
      const [deal] = await tx
        .insert(tradeDeals)
        .values({
          organizationId: orgId,
          dealNo: Number(next),
          customerLeadId: input.customerLeadId ?? null,
          customerConversationId: input.customerConversationId ?? null,
          enquiryId: input.enquiryId ?? null,
          source: input.source ?? 'chat',
          requirement: input.requirement ?? {},
          stage: 'NEW',
          autonomy: settings.autonomy,
          ownerUserId: input.ownerUserId ?? actorUserId ?? null,
          unit: input.requirement?.unit || 'sqft',
          qty: input.requirement?.qty != null ? String(input.requirement.qty) : null,
        })
        .returning();
      const items = input.items?.length ? input.items : [{}];
      const itemRows = await tx
        .insert(tradeDealItems)
        .values(
          items.map((it) => ({
            organizationId: orgId,
            dealId: deal.id,
            photos: it.photos ?? [],
            materialGuess: it.materialGuess ?? input.requirement?.material ?? null,
            spec: it.spec ?? {},
            qty: it.qty != null ? String(it.qty) : input.requirement?.qty != null ? String(input.requirement.qty) : null,
            unit: it.unit || input.requirement?.unit || 'sqft',
            catalogMatch: it.catalogMatch ?? null,
          })),
        )
        .returning();
      await tx.insert(tradeDealEvents).values({ organizationId: orgId, dealId: deal.id, kind: 'stage_change', toStage: 'NEW', actor, actorUserId, reason: 'Deal created' });
      return { ...deal, items: itemRows };
    });
  }

  /** Throws NotFound unless the deal is in the org (and, for non-managers, owned by the user). */
  async getDealRow(orgId: string, dealId: string, viewer?: { userId: string; role: string }): Promise<TradeDealRow> {
    const [deal] = await this.db.db.select().from(tradeDeals).where(and(eq(tradeDeals.id, dealId), eq(tradeDeals.organizationId, orgId))).limit(1);
    if (!deal) throw new NotFoundException('Deal not found.');
    if (viewer && !MANAGER_ROLES.includes(viewer.role) && deal.ownerUserId !== viewer.userId) throw new ForbiddenException('You can only open your own deals.');
    return deal;
  }

  async getDeal(orgId: string, dealId: string, viewer?: { userId: string; role: string }) {
    const deal = await this.getDealRow(orgId, dealId, viewer);
    const [items, events, names] = await Promise.all([
      this.db.db.select().from(tradeDealItems).where(eq(tradeDealItems.dealId, deal.id)).orderBy(tradeDealItems.createdAt),
      this.db.db.select().from(tradeDealEvents).where(eq(tradeDealEvents.dealId, deal.id)).orderBy(desc(tradeDealEvents.at)).limit(200),
      this.leadNames(orgId, [deal.customerLeadId, deal.chosenVendorLeadId]),
    ]);
    return { ...deal, ...dealSideNames(deal, names), items, events };
  }

  /**
   * Display names of leads (internal screens only: the trader sees both sides). A vendor's
   * company / contact name wins over the lead name. Unknown or deleted leads are left out.
   */
  async leadNames(orgId: string, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const want = [...new Set(ids.filter((x): x is string => !!x))];
    const out = new Map<string, string>();
    if (!want.length) return out;
    const rows = await this.db.db
      .select({
        id: leads.id,
        name: sql<string | null>`coalesce(nullif(${vendorProfiles.company}, ''), nullif(${vendorProfiles.contactName}, ''), nullif(${leads.name}, ''), nullif(${leads.company}, ''))`,
      })
      .from(leads)
      .leftJoin(vendorProfiles, and(eq(vendorProfiles.leadId, leads.id), eq(vendorProfiles.organizationId, orgId)))
      .where(and(eq(leads.organizationId, orgId), inArray(leads.id, want)));
    for (const r of rows) if (r.name && !out.has(r.id)) out.set(r.id, r.name);
    return out;
  }

  /** Deals with `customerName` / `vendorName` joined in. */
  async withSideNames<T extends { customerLeadId?: string | null; chosenVendorLeadId?: string | null }>(orgId: string, rows: T[]) {
    const names = await this.leadNames(orgId, rows.flatMap((r) => [r.customerLeadId, r.chosenVendorLeadId]));
    return rows.map((r) => ({ ...r, ...dealSideNames(r, names) }));
  }

  async listDeals(
    orgId: string,
    q: { stage?: string; ownerUserId?: string; from?: string; to?: string; limit?: number; offset?: number },
    viewer?: { userId: string; role: string },
  ) {
    const where: SQL[] = [eq(tradeDeals.organizationId, orgId)];
    if (q.stage) where.push(inArray(tradeDeals.stage, q.stage.split(',').map((s) => s.trim()) as TradeStage[]));
    if (viewer && !MANAGER_ROLES.includes(viewer.role)) where.push(eq(tradeDeals.ownerUserId, viewer.userId));
    else if (q.ownerUserId) where.push(eq(tradeDeals.ownerUserId, q.ownerUserId));
    if (q.from) where.push(sql`${tradeDeals.createdAt} >= ${new Date(q.from)}`);
    if (q.to) where.push(sql`${tradeDeals.createdAt} < ${new Date(q.to)}`);
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const offset = Math.max(Number(q.offset) || 0, 0);
    const rows = await this.db.db.select().from(tradeDeals).where(and(...where)).orderBy(desc(tradeDeals.updatedAt)).limit(limit).offset(offset);
    return { items: await this.withSideNames(orgId, rows), limit, offset };
  }

  async listItems(orgId: string, dealId: string): Promise<TradeDealItemRow[]> {
    return this.db.db.select().from(tradeDealItems).where(and(eq(tradeDealItems.dealId, dealId), eq(tradeDealItems.organizationId, orgId)));
  }

  /**
   * Move a deal to another stage (validated by the state machine) and log it. Pausing stores the
   * stage to resume to. Throws BadRequest with the reason when the move is not allowed.
   */
  async transition(orgId: string, dealId: string, input: TransitionInput): Promise<TradeDealRow> {
    const deal = await this.getDealRow(orgId, dealId);
    const check = canTransition(deal.stage, input.to, { resumeStage: deal.resumeStage, byHuman: input.actor === 'human' });
    if (!check.ok) throw new BadRequestException(check.reason ?? 'This stage change is not allowed.');
    const pausing = PAUSE_STAGES.includes(input.to);
    const resuming = PAUSE_STAGES.includes(deal.stage) && !pausing;
    const [updated] = await this.db.db
      .update(tradeDeals)
      .set({
        ...(input.patch ?? {}),
        stage: input.to,
        resumeStage: pausing ? (PAUSE_STAGES.includes(deal.stage) ? deal.resumeStage : deal.stage) : resuming ? null : deal.resumeStage,
        ...(input.to === 'LOST' && input.reason ? { lostReason: input.reason } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(tradeDeals.id, deal.id), eq(tradeDeals.stage, deal.stage)))
      .returning();
    if (!updated) throw new BadRequestException('The deal changed at the same time. Try again.');
    await this.logEvent(orgId, deal.id, {
      kind: 'stage_change',
      fromStage: deal.stage,
      toStage: input.to,
      actor: input.actor,
      actorUserId: input.actorUserId ?? null,
      reason: input.reason ?? null,
      data: input.data ?? {},
    });
    return updated;
  }

  /** Write columns on a deal without a stage change (rates, chosen quote, totals). */
  async patchDeal(orgId: string, dealId: string, patch: Partial<typeof tradeDeals.$inferInsert>): Promise<TradeDealRow> {
    const [row] = await this.db.db
      .update(tradeDeals)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(tradeDeals.id, dealId), eq(tradeDeals.organizationId, orgId)))
      .returning();
    if (!row) throw new NotFoundException('Deal not found.');
    return row;
  }

  async logEvent(
    orgId: string,
    dealId: string,
    e: { kind: string; fromStage?: TradeStage | null; toStage?: TradeStage | null; actor?: TradeActor; actorUserId?: string | null; reason?: string | null; data?: Record<string, unknown> },
  ): Promise<void> {
    try {
      await this.db.db.insert(tradeDealEvents).values({
        organizationId: orgId,
        dealId,
        kind: e.kind,
        fromStage: e.fromStage ?? null,
        toStage: e.toStage ?? null,
        actor: e.actor ?? 'bot',
        actorUserId: e.actorUserId ?? null,
        reason: e.reason ?? null,
        data: e.data ?? {},
      });
    } catch (err) {
      this.logger.warn(`trade event not logged for ${dealId}: ${(err as Error).message}`);
    }
  }
}
