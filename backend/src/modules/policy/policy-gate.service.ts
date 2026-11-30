import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversationEvents } from '../../core/database/schema/index.js';
import { LedgerService } from '../ledger/ledger.service.js';
import type { LedgerEventInput } from '../ledger/contracts.js';
import type {
  CheckOfferInput,
  CheckOfferResult,
  CheckReplyInput,
  CheckReplyResult,
  NextOfferInput,
  NextOfferResult,
  PolicyCallContext,
  PolicyGate,
  PolicySnapshot,
} from './contracts.js';
import { buildHandoverSummary } from './handover-summary.util.js';
import {
  decideNextOffer,
  lowestAllowedPrice,
  type NegotiationHistoryItem,
  type NegotiationTerms,
} from './negotiation-engine.js';
import {
  floorPriceFor,
  policyPromptSummary,
  resolveEffectivePolicy,
  type ActivePolicyRow,
  type EffectivePolicy,
  type LegacyPolicyValues,
} from './policy-resolve.util.js';
import type { PolicyScope } from './policy-values.util.js';
import { PolicyService } from './policy.service.js';
import { checkReplyAgainstPolicy } from './reply-check.util.js';

/** Engine terms from an effective policy and one list price. */
export function termsFor(
  p: EffectivePolicy,
  listPrice: number,
): NegotiationTerms {
  const v = p.values;
  return {
    listPrice,
    limitPercent: v.discount_limit.maxPercent,
    floorPrice: floorPriceFor(v, listPrice),
    steps: v.concession_schedule.steps,
    fullLimitNeedsTrade: v.concession_schedule.fullLimitNeedsTrade,
    pushesPastLimit: v.handover_conditions.pushesPastLimit,
    belowFloorAsk: v.handover_conditions.belowFloorAsk,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The enforcing gate (chat brain v3 P3). Called by brain v3 (P4) with mode "enforce"; never by the old reply
 * path, which keeps sales-guards.util.ts unchanged. Writes ledger events for every offer, counter-offer,
 * block and hand-over (only while the org's ledger is on; LedgerService decides).
 */
@Injectable()
export class PolicyGateService implements PolicyGate {
  private readonly logger = new Logger(PolicyGateService.name);

  constructor(
    private readonly store: PolicyService,
    private readonly database: DatabaseService,
    @Optional() private readonly ledger?: LedgerService,
  ) {}

  private async load(
    organizationId: string,
  ): Promise<{ rows: ActivePolicyRow[]; legacy: LegacyPolicyValues }> {
    const [rows, legacy] = await Promise.all([
      this.store.activeRows(organizationId),
      this.store.legacy(organizationId),
    ]);
    return { rows, legacy };
  }

  async snapshot(
    organizationId: string,
    scope?: PolicyScope | null,
  ): Promise<PolicySnapshot> {
    const { rows, legacy } = await this.load(organizationId);
    const eff = resolveEffectivePolicy(rows, legacy, scope);
    return { ...eff, promptSummary: policyPromptSummary(eff) };
  }

  async checkReply(input: CheckReplyInput): Promise<CheckReplyResult> {
    const { rows, legacy } = await this.load(input.organizationId);
    // Callers often know only the product: its category (and the lead's customer type) are read here,
    // so a category or customer-type limit applies to the product under discussion.
    const [families, customerType] = await Promise.all([
      this.store
        .familiesFor(
          input.organizationId,
          (input.products || [])
            .filter((p) => p && p.productId && !p.productFamily)
            .map((p) => p.productId),
        )
        .catch(() => new Map<string, string>()),
      input.customerType
        ? Promise.resolve(input.customerType)
        : this.store
            .customerTypeOfLead(input.organizationId, input.leadId)
            .catch(() => null),
    ]);
    const org = resolveEffectivePolicy(rows, legacy, { customerType });
    const allowed = (input.products || [])
      .filter((p) => p && p.name && Number(p.listPrice) > 0)
      .map((p) => {
        const eff = resolveEffectivePolicy(rows, legacy, {
          productId: p.productId,
          productFamily:
            p.productFamily ?? (p.productId ? families.get(p.productId) : null),
          customerType,
        });
        const listPrice = Number(p.listPrice);
        const t = termsFor(eff, listPrice);
        return {
          name: p.name,
          listPrice,
          lowestAllowed: lowestAllowedPrice(t),
          limitPercent: t.limitPercent,
          floorPrice: t.floorPrice == null ? null : round2(t.floorPrice),
        };
      });
    const hits = checkReplyAgainstPolicy({
      reply: input.reply,
      products: allowed,
      limitPercent: org.values.discount_limit.maxPercent,
      promisesNotAllowed: org.values.promises_not_allowed.items,
      dataNotShared: org.values.data_not_shared.items,
    });
    const verdict = hits.length && input.mode === 'enforce' ? 'block' : 'pass';
    for (const [i, h] of hits.entries())
      await this.event(
        input,
        'guard_hit',
        'system',
        {
          guard: 'policy',
          check: h.check,
          mode: input.mode,
          blocked: verdict === 'block',
          product: h.product ?? null,
          quoted: h.quoted ?? null,
          lowestAllowed: h.lowestAllowed ?? null,
          percent: h.percent ?? null,
          limitPercent: h.limitPercent ?? null,
        },
        input.turnId ? `policy_hit:${input.turnId}:${i}` : null,
      );
    return { verdict, mode: input.mode, hits, allowed };
  }

  async checkOffer(input: CheckOfferInput): Promise<CheckOfferResult> {
    const eff = await this.store.effective(input.organizationId, {
      productId: input.productId,
      productFamily: input.productFamily,
      customerType: input.customerType,
      leadId: input.leadId,
    });
    const t = termsFor(eff, Number(input.listPrice));
    const lowest = lowestAllowedPrice(t);
    const price = Number(input.price);
    let reason: string | null = null;
    if (!(Number(input.listPrice) > 0))
      reason = 'There is no list price, so no offer can be checked';
    else if (!Number.isFinite(price) || price <= 0)
      reason = 'The offer has no price';
    else if (price < lowest - 1e-9)
      reason = `The offer ${price} is below the lowest allowed price ${lowest}`;
    const verdict = reason && input.mode === 'enforce' ? 'block' : 'pass';
    if (reason)
      await this.event(
        input,
        'guard_hit',
        'system',
        {
          guard: 'policy',
          check: 'offer_below_allowed',
          mode: input.mode,
          blocked: verdict === 'block',
          productId: input.productId ?? null,
          listPrice: Number(input.listPrice) || null,
          quoted: Number.isFinite(price) ? price : null,
          lowestAllowed: lowest,
        },
        input.turnId ? `policy_offer_hit:${input.turnId}:${price}` : null,
      );
    return {
      verdict,
      mode: input.mode,
      lowestAllowed: lowest,
      limitPercent: t.limitPercent,
      floorPrice: t.floorPrice == null ? null : round2(t.floorPrice),
      reason,
    };
  }

  async nextOffer(input: NextOfferInput): Promise<NextOfferResult> {
    const eff = await this.store.effective(input.organizationId, {
      productId: input.productId,
      productFamily: input.productFamily,
      customerType: input.customerType,
      leadId: input.leadId,
    });
    const listPrice = Number(input.listPrice);
    const historyFrom: 'caller' | 'ledger' = input.history
      ? 'caller'
      : 'ledger';
    const history =
      input.history ??
      (await this.ledgerHistory(
        input.organizationId,
        input.leadId,
        input.productId,
        input.productName,
      ));
    const decision = decideNextOffer(
      termsFor(eff, listPrice),
      history,
      input.ask || {},
    );
    const handover =
      decision.action === 'hand_over'
        ? buildHandoverSummary({
            productName: input.productName,
            listPrice,
            currencySymbol: input.currencySymbol,
            unit: input.unit,
            history,
            decision,
          })
        : null;

    if (input.record !== false) {
      const turn = input.turnId ?? null;
      // Explicit, increasing times so the deal memory reads counter → offer in order.
      const t0 = Date.now();
      const product = {
        productId: input.productId ?? null,
        productName: input.productName ?? null,
        listPrice,
      };
      await this.event(
        input,
        'counter_offer',
        'customer',
        {
          ...product,
          askPrice: decision.askPrice,
          askPercent: input.ask?.percent ?? null,
          tradeOffered: input.ask?.tradeOffered === true,
          askNumber: decision.askNumber,
          pastLimit: decision.pastLimit,
        },
        turn ? `counter_offer:${turn}` : null,
        new Date(t0),
      );
      if (decision.action === 'offer' || decision.action === 'accept') {
        await this.event(
          input,
          'offer',
          'ai',
          {
            ...product,
            price: decision.price,
            percentOff: decision.percentOff,
            action: decision.action,
            reason: decision.reason,
            needsTrade: decision.needsTrade,
          },
          turn ? `offer:${turn}` : null,
          new Date(t0 + 1),
        );
      }
      if (decision.action === 'hand_over') {
        await this.event(
          input,
          'handoff',
          'ai',
          {
            source: 'policy',
            reason: decision.reason,
            ...product,
            askPrice: decision.askPrice,
            standingPrice: decision.standingPrice,
            lowestAllowed: decision.lowestAllowed,
            gapToLowest: handover?.gapToLowest ?? null,
            pushesPastLimit: decision.pushesPastLimit,
          },
          turn ? `policy_handoff:${turn}` : null,
          new Date(t0 + 1),
        );
      }
    }
    return { ...decision, handover, historyFrom };
  }

  /**
   * Deal memory from the ledger: this lead's offer / counter_offer events for the same product (by id, else by
   * name), oldest first. Empty when the org's ledger is off (nothing is written then): callers pass `history`.
   */
  async ledgerHistory(
    organizationId: string,
    leadId: string | null | undefined,
    productId?: string | null,
    productName?: string | null,
  ): Promise<NegotiationHistoryItem[]> {
    if (!leadId) return [];
    const rows = await this.database.db
      .select({
        type: conversationEvents.eventType,
        payload: conversationEvents.payload,
      })
      .from(conversationEvents)
      .where(
        and(
          eq(conversationEvents.organizationId, organizationId),
          eq(conversationEvents.leadId, leadId),
          inArray(conversationEvents.eventType, ['offer', 'counter_offer']),
        ),
      )
      .orderBy(asc(conversationEvents.createdAt))
      .limit(500);
    const name = productName ? productName.trim().toLowerCase() : null;
    return rows
      .filter((r) => {
        const p = (r.payload || {}) as Record<string, unknown>;
        if (productId) return p.productId === productId;
        if (name)
          return (
            (typeof p.productName === 'string' ? p.productName : '')
              .trim()
              .toLowerCase() === name
          );
        return true;
      })
      .map((r) => {
        const p = (r.payload || {}) as Record<string, unknown>;
        const price = Number(r.type === 'offer' ? p.price : p.askPrice);
        return {
          kind: r.type as 'offer' | 'counter_offer',
          price: Number.isFinite(price) && price > 0 ? price : null,
          pastLimit: p.pastLimit === true,
        };
      });
  }

  /** LedgerService.append never throws; new types are written only while the org's ledger is on. */
  private async event(
    ctx: PolicyCallContext,
    type: LedgerEventInput['type'],
    actorKind: LedgerEventInput['actorKind'],
    payload: Record<string, unknown>,
    dedupeKey: string | null,
    at?: Date,
  ) {
    if (!this.ledger) return;
    try {
      await this.ledger.append({
        organizationId: ctx.organizationId,
        type,
        leadId: ctx.leadId ?? null,
        conversationId: ctx.conversationId ?? null,
        turnId: ctx.turnId ?? null,
        channel: ctx.channel ?? null,
        actorKind,
        payload,
        dedupeKey,
        at: at ?? null,
      });
    } catch (err) {
      this.logger.warn(
        `policy ledger ${type}: ${String((err as Error)?.message || err)}`,
      );
    }
  }
}
