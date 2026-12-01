import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { templateOffers } from '../../../../core/database/schema/template_offers.js';
import { whatsappOutboundTemplateSends } from '../../../../core/database/schema/whatsapp_outbound_template_sends.js';
import {
  messages,
  conversations,
} from '../../../../core/database/schema/conversations.js';
import { whatsappInstances } from '../../../../core/database/schema/whatsapp.js';
import {
  buildLastOutboundTemplateContext,
  type LastOutboundTemplateContext,
} from '../../utils/outbound-template-context.util.js';
import { products } from '../../../../core/database/schema/products.js';
import {
  summarizeOfferProduct,
  type ActiveTemplateOffer,
  type OfferProductSummary,
} from './template-offer-prompt.util.js';
import {
  pickOfferForTurn,
  type OfferCandidate,
  type OfferPickReason,
} from './offer-match.util.js';

/** A customer message for offer matching (newest first, current turn included). */
export interface CustomerMessageForOffer {
  content: string | null | undefined;
  at: Date | string | null | undefined;
}

type RepliedTemplate = {
  whatsappInstanceId: string;
  lastOutboundTemplate: LastOutboundTemplateContext;
  explicitReply?: boolean;
};

/** Most templates a customer can have in the reply window that we consider for one turn. */
const MAX_OFFER_CANDIDATES = 5;

/** The AI Sandbox's dummy WhatsApp instance (playground.controller.ts `playground_instance_<org>`). */
export const isSandboxProviderInstance = (
  providerInstanceId: string | null | undefined,
) =>
  !!providerInstanceId && providerInstanceId.startsWith('playground_instance_');

/** How long after a template send a reply still counts as a reply to it (same as the old resolver). */
export const TEMPLATE_REPLY_WINDOW_DAYS = 14;

export function isWithinReplyWindow(
  template: LastOutboundTemplateContext | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!template?.templateName || !template.sentAt) return false;
  const sent = new Date(template.sentAt).getTime();
  return (
    Number.isFinite(sent) &&
    sent <= now.getTime() &&
    now.getTime() - sent <= TEMPLATE_REPLY_WINDOW_DAYS * 86_400_000
  );
}

export interface TemplateOfferInput {
  templateName: string;
  title: string;
  brief: string;
  whatsappInstanceId?: string | null;
  productIds?: string[];
  isActive?: boolean;
  validUntil?: string | Date | null;
}

/**
 * Template offers (§10ak) — replaces template-trigger processes in the new architecture. The
 * "which template is this customer replying to" lookup is the same one
 * TemplateTriggerResolverService uses (reply-context message ids first, then the last send to
 * this number within 14 days); the difference is what it maps to: an offer brief, not a process.
 */
@Injectable()
export class TemplateOffersService {
  private readonly logger = new Logger(TemplateOffersService.name);

  constructor(private readonly db: DatabaseService) {}

  /**
   * @param knownTemplate the conversation's `runtimeContext.lastOutboundTemplate` (set by the
   * outbound-template inbox mirror and by the playground's template simulation). Used only when no
   * outbound send row matches, and only if it was sent within the same reply window.
   * @param customerMessages newest first, current turn included — used to pick the offer for the
   * product the customer is talking about when they received several broadcasts (§10bd).
   */
  async resolveActiveOfferForTurn(
    organizationId: string,
    conversationId: string,
    providerInstanceId: string,
    now: Date = new Date(),
    knownTemplate?: LastOutboundTemplateContext | null,
    customerMessages: CustomerMessageForOffer[] = [],
  ): Promise<{
    offer: ActiveTemplateOffer;
    lastOutboundTemplate: LastOutboundTemplateContext;
    reason: OfferPickReason;
    matchedWord?: string;
    otherOffers: string[];
  } | null> {
    try {
      const sandbox = isSandboxProviderInstance(providerInstanceId);
      let templates = await this.resolveRepliedTemplates(
        organizationId,
        conversationId,
        providerInstanceId,
        now,
      );
      if (!templates.length && isWithinReplyWindow(knownTemplate, now)) {
        const [instance] = await this.db.db
          .select({ id: whatsappInstances.id })
          .from(whatsappInstances)
          .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
          .limit(1);
        if (instance)
          templates = [
            { whatsappInstanceId: instance.id, lastOutboundTemplate: knownTemplate! },
          ];
      }
      if (!templates.length) return null;
      // Keep the richer context (template body) we already hold for the same template.
      if (knownTemplate?.templateName && isWithinReplyWindow(knownTemplate, now)) {
        templates = templates.map((t) =>
          t.lastOutboundTemplate.templateName === knownTemplate.templateName &&
          !t.lastOutboundTemplate.bodyText
            ? { ...t, lastOutboundTemplate: { ...knownTemplate, sentAt: t.lastOutboundTemplate.sentAt || knownTemplate.sentAt } }
            : t,
        );
      }

      // The sandbox has its own dummy number, so a number-specific offer would never match there;
      // test it anyway — sandbox messages never reach a customer.
      const candidates: OfferCandidate<{
        offer: ActiveTemplateOffer;
        template: RepliedTemplate;
      }>[] = [];
      for (const t of templates) {
        const offer = await this.findActiveOffer(
          organizationId,
          t.whatsappInstanceId,
          t.lastOutboundTemplate.templateName,
          now,
          sandbox,
        );
        if (!offer) continue;
        candidates.push({
          value: { offer, template: t },
          templateName: offer.templateName,
          title: offer.title,
          explicitReply: !!t.explicitReply,
        });
      }
      if (!candidates.length) return null;
      if (candidates.length > 1) {
        const names = await this.productNames(
          organizationId,
          candidates.flatMap((c) => c.value.offer.productIds),
        );
        for (const c of candidates)
          c.productNames = c.value.offer.productIds
            .map((id) => names.get(id))
            .filter((n): n is string => !!n);
      }

      // Only what the customer said AFTER the latest broadcast counts — an old "breccia" message
      // must not override a newer Lasa White broadcast the customer is now replying to.
      const latestSent = Date.parse(
        String(templates[0].lastOutboundTemplate.sentAt || ''),
      );
      const mentions = customerMessages
        .filter(
          (m, i) =>
            i === 0 ||
            !Number.isFinite(latestSent) ||
            (m.at ? Date.parse(String(m.at instanceof Date ? m.at.toISOString() : m.at)) >= latestSent : false),
        )
        .map((m) => m.content || '');

      const pick = pickOfferForTurn(candidates, mentions);
      if (!pick) return null;
      const { offer, template } = pick.picked.value;
      return {
        offer,
        lastOutboundTemplate: template.lastOutboundTemplate,
        reason: pick.reason,
        matchedWord: pick.matchedWord,
        otherOffers: candidates
          .filter((c) => c !== pick.picked)
          .map((c) => c.value.offer.title),
      };
    } catch (err: any) {
      // Never block a customer reply over offer lookup.
      this.logger.warn(
        `Template offer lookup failed for ${conversationId}: ${err?.message || err}`,
      );
      return null;
    }
  }

  private async productNames(
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (!unique.length) return new Map();
    const rows = await this.db.db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, unique),
        ),
      );
    return new Map(rows.map((r) => [String(r.id), r.name]));
  }

  async findActiveOffer(
    organizationId: string,
    whatsappInstanceId: string | null,
    templateName: string,
    now: Date = new Date(),
    anyNumber = false,
  ): Promise<ActiveTemplateOffer | null> {
    const rows = await this.db.db
      .select()
      .from(templateOffers)
      .where(
        and(
          eq(templateOffers.organizationId, organizationId),
          eq(templateOffers.templateName, templateName),
          eq(templateOffers.isActive, true),
        ),
      );
    const live = rows.filter(
      (r) =>
        (!r.validUntil || new Date(r.validUntil) > now) &&
        (anyNumber ||
          r.whatsappInstanceId === null ||
          r.whatsappInstanceId === whatsappInstanceId),
    );
    // A number-specific offer beats the org-wide one.
    const best = live.find((r) => r.whatsappInstanceId !== null) || live[0];
    return best
      ? {
          id: best.id,
          templateName: best.templateName,
          title: best.title,
          brief: best.brief,
          validUntil: best.validUntil,
          productIds: Array.isArray(best.productIds)
            ? best.productIds.map(String)
            : [],
        }
      : null;
  }

  /** Linked products that still exist and are active, in the offer's own order. */
  async loadOfferProducts(
    organizationId: string,
    productIds: string[],
  ): Promise<OfferProductSummary[]> {
    if (!productIds.length) return [];
    const rows = await this.db.db
      .select({
        id: products.id,
        name: products.name,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        images: products.images,
        metadata: products.metadata,
        isActive: products.isActive,
        deletedAt: products.deletedAt,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, productIds),
        ),
      );
    const byId = new Map(
      rows
        .filter((r) => r.isActive && !r.deletedAt)
        .map((r) => [String(r.id), r]),
    );
    return productIds
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((r) => summarizeOfferProduct(r as any));
  }

  /**
   * Templates this customer received within the reply window, newest first (distinct names). A
   * WhatsApp reply-to on a template message puts that template first, marked explicitReply. The
   * sandbox has no send rows — its simulated templates are system messages in the conversation.
   */
  async resolveRepliedTemplates(
    organizationId: string,
    conversationId: string,
    providerInstanceId: string,
    now: Date = new Date(),
  ): Promise<RepliedTemplate[]> {
    const [instance] = await this.db.db
      .select({ id: whatsappInstances.id })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
      .limit(1);
    if (!instance) return [];

    const since = new Date(now.getTime() - TEMPLATE_REPLY_WINDOW_DAYS * 86_400_000);
    type Send = typeof whatsappOutboundTemplateSends.$inferSelect;
    const toCtx = (send: Send) =>
      buildLastOutboundTemplateContext({
        templateName: send.templateName!,
        templateLanguage: send.templateLanguage ?? null,
        raw: send.raw,
        sentAt: send.sentAt,
        providerMessageId: send.providerMessageId,
      });
    const out: RepliedTemplate[] = [];
    const seen = new Set<string>();
    const add = (t: RepliedTemplate) => {
      const name = t.lastOutboundTemplate.templateName;
      if (!name || seen.has(name) || out.length >= MAX_OFFER_CANDIDATES) return;
      seen.add(name);
      out.push(t);
    };

    const recent = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(5);
    for (const msg of recent) {
      const meta = (msg.metadata as Record<string, unknown>) || {};
      const ids = Array.isArray(meta.replyContextMessageIds)
        ? (meta.replyContextMessageIds as string[]).filter(Boolean)
        : meta.parentMessageId
          ? [String(meta.parentMessageId)]
          : [];
      if (ids.length === 0) continue;
      const [matched] = await this.db.db
        .select()
        .from(whatsappOutboundTemplateSends)
        .where(
          and(
            eq(whatsappOutboundTemplateSends.organizationId, organizationId),
            inArray(whatsappOutboundTemplateSends.providerMessageId, ids),
          ),
        )
        .limit(1);
      if (matched?.templateName) {
        add({
          whatsappInstanceId: instance.id,
          lastOutboundTemplate: toCtx(matched),
          explicitReply: true,
        });
        break;
      }
    }

    const [conv] = await this.db.db
      .select({ customerPhone: conversations.customerPhone })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (conv?.customerPhone) {
      const sends = await this.db.db
        .select()
        .from(whatsappOutboundTemplateSends)
        .where(
          and(
            eq(whatsappOutboundTemplateSends.organizationId, organizationId),
            eq(whatsappOutboundTemplateSends.whatsappInstanceId, instance.id),
            eq(whatsappOutboundTemplateSends.customerPhone, conv.customerPhone),
            gte(whatsappOutboundTemplateSends.sentAt, since),
          ),
        )
        .orderBy(desc(whatsappOutboundTemplateSends.sentAt))
        .limit(20);
      for (const send of sends) {
        if (send.templateName)
          add({ whatsappInstanceId: instance.id, lastOutboundTemplate: toCtx(send) });
      }
    }

    if (isSandboxProviderInstance(providerInstanceId)) {
      const simulated = await this.db.db
        .select({ metadata: messages.metadata, createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'system'),
            gte(messages.createdAt, since),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(20);
      for (const m of simulated) {
        const meta = (m.metadata as Record<string, any>) || {};
        if (!meta.playgroundSimulatedTemplate || !meta.templateName) continue;
        add({
          whatsappInstanceId: instance.id,
          lastOutboundTemplate: buildLastOutboundTemplateContext({
            templateName: String(meta.templateName),
            templateLanguage: null,
            raw: null,
            sentAt: m.createdAt,
            providerMessageId: null,
          }),
        });
      }
    }
    return out;
  }

  // ---- CRUD (dashboard + API) ----  // ---- CRUD (dashboard + API) ----

  /** Offers with their linked products' names (for the dashboard picker); missing ones flagged. */
  async list(organizationId: string) {
    const rows = await this.db.db
      .select()
      .from(templateOffers)
      .where(eq(templateOffers.organizationId, organizationId))
      .orderBy(desc(templateOffers.updatedAt));
    const ids = [
      ...new Set(
        rows.flatMap((r) =>
          Array.isArray(r.productIds) ? r.productIds.map(String) : [],
        ),
      ),
    ];
    const prods = ids.length
      ? await this.db.db
          .select({
            id: products.id,
            name: products.name,
            isActive: products.isActive,
            deletedAt: products.deletedAt,
          })
          .from(products)
          .where(
            and(
              eq(products.organizationId, organizationId),
              inArray(products.id, ids),
            ),
          )
      : [];
    const byId = new Map(prods.map((p) => [String(p.id), p]));
    return rows.map((r) => ({
      ...r,
      products: (Array.isArray(r.productIds)
        ? r.productIds.map(String)
        : []
      ).map((id) => {
        const p = byId.get(id);
        return {
          id,
          name: p?.name ?? '(deleted product)',
          available: !!p && p.isActive && !p.deletedAt,
        };
      }),
    }));
  }

  async create(organizationId: string, input: TemplateOfferInput) {
    const [row] = await this.db.db
      .insert(templateOffers)
      .values({ organizationId, ...this.normalize(input) } as any)
      .returning();
    return row;
  }

  async update(
    organizationId: string,
    id: string,
    patch: Partial<TemplateOfferInput>,
  ) {
    const [row] = await this.db.db
      .update(templateOffers)
      .set({ ...this.normalize(patch), updatedAt: new Date() } as any)
      .where(
        and(
          eq(templateOffers.id, id),
          eq(templateOffers.organizationId, organizationId),
        ),
      )
      .returning();
    if (!row) throw new NotFoundException('Template offer not found');
    return row;
  }

  async remove(organizationId: string, id: string) {
    const [row] = await this.db.db
      .delete(templateOffers)
      .where(
        and(
          eq(templateOffers.id, id),
          eq(templateOffers.organizationId, organizationId),
        ),
      )
      .returning({ id: templateOffers.id });
    if (!row) throw new NotFoundException('Template offer not found');
    return { deleted: true };
  }

  private normalize(input: Partial<TemplateOfferInput>) {
    const out: Record<string, unknown> = {};
    if (input.templateName !== undefined)
      out.templateName = input.templateName.trim();
    if (input.title !== undefined) out.title = input.title.trim();
    if (input.brief !== undefined) out.brief = input.brief.trim();
    if (input.whatsappInstanceId !== undefined)
      out.whatsappInstanceId = input.whatsappInstanceId || null;
    if (input.productIds !== undefined) out.productIds = input.productIds;
    if (input.isActive !== undefined) out.isActive = input.isActive;
    if (input.validUntil !== undefined)
      out.validUntil = input.validUntil ? new Date(input.validUntil) : null;
    return out;
  }
}
