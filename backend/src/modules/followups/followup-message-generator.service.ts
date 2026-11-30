import {
  Injectable,
  Logger,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import { organizations } from '../../core/database/schema/organizations.js';
import { FollowupRuleGuardService } from './followup-rule-guard.service.js';
import { resolveFollowupPolicy } from './utils/resolve-followup-policy.util.js';
import { mediaMatchKey } from '../products/product-share.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { messages } from '../../core/database/schema/conversations.js';
import {
  leads,
  leadStages,
  leadStates,
  type AiMemory,
} from '../../core/database/schema/leads.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { ProductsService } from '../products/products.service.js';
import { FollowupCampaignsService } from './followup-campaigns.service.js';
import {
  collectProductImagesForOutbound,
  type AiReplyImage,
} from '../ai/utils/normalize-ai-reply.util.js';
import {
  buildFollowupInterestHints,
  enrichFollowupMessageWithProducts,
  excludeAlreadySharedProducts,
  pickNextUnsharedProduct,
  pickRotatedProducts,
} from './utils/followup-product-suggest.util.js';
import { LeadFieldsService } from '../leads/lead-fields/lead-fields.service.js';
import { MarketingMaterialsService } from '../marketing-materials/marketing-materials.service.js';
import type { MarketingMaterialCandidate } from '../marketing-materials/marketing-materials.util.js';
import { productMediaListToUrls } from '../../infrastructure/storage/product-media-key.util.js';
import {
  followupStepHint,
  unansweredOutboundTexts,
} from './utils/followup-silence.util.js';
import {
  buildLeadProfile,
  profileFields,
  profileIndex,
  type LeadProfile,
} from '../leads/utils/lead-profile.util.js';

export const DEFAULT_FOLLOWUP_NUDGE =
  'Hi! Just checking in — did you have any questions I can help with?';

/** One product (and one media item) per follow-up — rotate vs previously shared. */
const FOLLOWUP_PRODUCT_LIMIT = 1;
const FOLLOWUP_IMAGE_LIMIT = 1;

export type FollowupProductSuggestion = {
  products: Array<{ id: string; name: string }>;
  images: AiReplyImage[];
  /** 'discussed' = the stone this chat was already about (follow-up-fix 2026-10-05). */
  matchMode: 'exact' | 'similar' | 'fallback' | 'empty' | 'discussed';
  /** Where the product came from — tells the message writer how to talk about it. */
  source?: 'discussed' | 'campaign' | 'similar';
  interestQuery: string;
  /** True when every prior shared id was exhausted and the exclusion list should reset. */
  resetSharedProductIds?: boolean;
};

export function isGenericPlannedMessage(
  message: string | null | undefined,
): boolean {
  if (!message?.trim()) return true;
  return message.trim() === DEFAULT_FOLLOWUP_NUDGE;
}

function buildMemoryContext(memory: Partial<AiMemory> | null | undefined) {
  if (!memory) return {};

  const context = { ...memory } as Record<string, unknown>;
  delete context.next_action;
  delete context.next_action_delay_minutes;
  delete context.planned_message;
  delete context.budget;
  delete context.estimated_value;
  delete context.timeline;
  return context;
}

@Injectable()
export class FollowupMessageGeneratorService {
  private readonly logger = new Logger(FollowupMessageGeneratorService.name);

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => ProductsService))
    private readonly productsService: ProductsService,
    @Optional()
    @Inject(forwardRef(() => FollowupCampaignsService))
    private readonly campaignsService?: FollowupCampaignsService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional()
    @Inject(forwardRef(() => MarketingMaterialsService))
    private readonly marketingMaterials?: MarketingMaterialsService,
    @Optional()
    @Inject(forwardRef(() => FollowupRuleGuardService))
    private readonly ruleGuard?: FollowupRuleGuardService,
  ) {}

  /**
   * Library items this chat never received, best match for `queryText` first.
   * Empty when the org has no active marketing materials.
   */
  async loadMarketingCandidates(
    organizationId: string,
    conversationId: string,
    queryText: string,
  ): Promise<MarketingMaterialCandidate[]> {
    if (!this.marketingMaterials) return [];
    try {
      const sentMediaKeys = await this.productsService.recentlySentMediaUrls(
        conversationId,
        365,
      );
      return await this.marketingMaterials.findCandidates(organizationId, {
        queryText,
        sentMediaKeys,
      });
    } catch (err: any) {
      this.logger.warn(
        `Marketing materials lookup failed for org ${organizationId}: ${err?.message}`,
      );
      return [];
    }
  }

  async getMarketingMaterial(
    organizationId: string,
    id: string,
  ): Promise<MarketingMaterialCandidate | null> {
    if (!this.marketingMaterials) return null;
    return this.marketingMaterials
      .getCandidate(organizationId, id)
      .catch((err: Error) => {
        this.logger.warn(
          `Marketing material ${id} lookup failed: ${err.message}`,
        );
        return null;
      });
  }

  async recordMarketingSent(organizationId: string, ids: string[]) {
    await this.marketingMaterials
      ?.recordSent(organizationId, ids)
      .catch((err: Error) =>
        this.logger.warn(`Marketing send count update failed: ${err.message}`),
      );
  }

  /** The lead profile in the org's Lead Fields (default dictionary when the service is absent). */
  private async profileFor(
    organizationId: string,
    lead:
      | {
          name?: string | null;
          email?: string | null;
          phone?: string | null;
          company?: string | null;
          aiMemory?: unknown;
          customerData?: unknown;
        }
      | undefined,
    state: { facts?: unknown; extractedData?: unknown } | undefined,
  ): Promise<LeadProfile> {
    const index = this.leadFields
      ? await this.leadFields.index(organizationId)
      : undefined;
    return buildLeadProfile({
      facts: state?.facts as Record<string, unknown> | null,
      extractedData: state?.extractedData as Record<string, unknown> | null,
      customerData: lead?.customerData as Record<string, unknown> | null,
      aiMemory: lead?.aiMemory as Record<string, unknown> | null,
      record: lead,
      index,
    });
  }

  /**
   * Always try to pick products for a follow-up:
   * 1) similar / exact via interest (aiLookup)
   * 2) marketing fallback — any active catalog items with images
   */
  async buildFollowupProductSuggestion(
    organizationId: string,
    leadId: string,
    conversationId: string,
    options?: { campaignId?: string | null },
  ): Promise<FollowupProductSuggestion> {
    const empty: FollowupProductSuggestion = {
      products: [],
      images: [],
      matchMode: 'empty',
      interestQuery: '',
      resetSharedProductIds: false,
    };

    try {
      const [leadRow] = await this.db.db
        .select({
          aiMemory: leads.aiMemory,
          customerData: leads.customerData,
        })
        .from(leads)
        .where(eq(leads.id, leadId))
        .limit(1);

      const [stateRow] = await this.db.db
        .select({
          facts: leadStates.facts,
          extractedData: leadStates.extractedData,
          runtimeContext: leadStates.runtimeContext,
        })
        .from(leadStates)
        .where(eq(leadStates.leadId, leadId))
        .limit(1);

      const memory =
        (leadRow?.aiMemory as Record<string, unknown> | null) || {};
      const hints = buildFollowupInterestHints(
        await this.profileFor(organizationId, leadRow, stateRow),
        memory,
      );
      const followupCount = Number(memory.followup_count) || 0;

      // follow-up-fix 2026-10-05: products in follow-ups follow the org setting.
      const policy = await this.loadPolicy(organizationId);
      if (policy.productMode === 'off') return empty;
      const customerActive =
        policy.campaignSkipActiveDays > 0 &&
        (await this.customerWroteWithinDays(
          conversationId,
          policy.campaignSkipActiveDays,
        ));
      const alreadySharedIds = Array.isArray(memory.followup_shared_product_ids)
        ? (memory.followup_shared_product_ids as string[])
        : [];

      if (this.campaignsService) {
        const campaign = await this.campaignsService.resolveCampaignForLead(
          organizationId,
          leadId,
          options?.campaignId,
        );
        // A customer in an active conversation is not pushed new campaign stones.
        if (campaign && !customerActive) {
          const campaignItems =
            await this.campaignsService.resolveCampaignProducts(
              organizationId,
              campaign,
            );
          const { items: sliced, resetShared } = pickNextUnsharedProduct(
            campaignItems,
            alreadySharedIds,
            `${campaign.id}:${leadId}`,
          );
          const images = collectProductImagesForOutbound(
            sliced,
            FOLLOWUP_IMAGE_LIMIT,
          );
          const picked = sliced
            .map((p: any) => ({
              id: String(p.id),
              name: String(p.name || '').trim(),
            }))
            .filter((p) => p.id && p.name);
          this.logger.log(
            `[FollowupProducts] lead=${leadId} mode=campaign campaign=${campaign.id} products=${picked.map((p) => p.name).join(', ') || '(none)'} images=${images.length}`,
          );
          return {
            products: picked,
            images,
            matchMode: picked.length > 0 ? 'exact' : 'empty',
            interestQuery: `campaign:${campaign.name}`,
            resetSharedProductIds: resetShared,
            source: 'campaign',
          };
        }
      }

      if (policy.productMode === 'discussed') {
        return this.discussedProductSuggestion(organizationId, conversationId);
      }

      const preferredFromRuntime = Array.isArray(
        (stateRow?.runtimeContext as any)?.preferredProductIds,
      )
        ? ((stateRow.runtimeContext as any).preferredProductIds as string[])
        : [];

      let items: any[] = [];
      let matchMode: FollowupProductSuggestion['matchMode'] = 'empty';

      if (hints.query.trim() || preferredFromRuntime.length > 0) {
        const lookup = await this.productsService.aiLookup(
          organizationId,
          conversationId,
          hints.query || hints.memoryHints[0] || 'marble',
          hints.categoryName,
          hints.color,
          preferredFromRuntime,
          hints.memoryHints,
        );
        items = lookup.items || [];
        if (items.length > 0) {
          matchMode = lookup.matchMode === 'exact' ? 'exact' : 'similar';
        }
      }

      // Marketing fallback — share catalog lots that have photos and/or videos
      if (items.length === 0) {
        const catalog = await this.productsService.findAll(organizationId, {
          isActive: true,
          limit: 20,
          page: 1,
        });
        const hasMediaUrl = (entry: unknown) =>
          (typeof entry === 'string' && entry.trim().length > 0) ||
          (entry &&
            typeof entry === 'object' &&
            typeof (entry as { url?: unknown }).url === 'string' &&
            String((entry as { url: string }).url).trim().length > 0);
        const withMedia = (catalog.items || []).filter((p: any) => {
          const imgs = Array.isArray(p.images) ? p.images : [];
          const vids = Array.isArray(p.videos) ? p.videos : [];
          return imgs.some(hasMediaUrl) || vids.some(hasMediaUrl);
        });
        items = withMedia.length > 0 ? withMedia : catalog.items || [];
        if (items.length > 0) matchMode = 'fallback';
      }

      // Never re-pitch the same product on the next follow-up; rotate one at a time.
      let { items: eligible, resetShared } = excludeAlreadySharedProducts(
        items,
        alreadySharedIds,
      );

      // If interest lookup only returned already-shared SKUs, widen to catalog
      // so we can still send a different product this turn.
      if (eligible.length === 0 && alreadySharedIds.length > 0) {
        const catalog = await this.productsService.findAll(organizationId, {
          isActive: true,
          limit: 20,
          page: 1,
        });
        const catalogItems = catalog.items || [];
        const widened = excludeAlreadySharedProducts(
          catalogItems,
          alreadySharedIds,
        );
        if (widened.items.length > 0) {
          eligible = widened.items;
          resetShared = false;
          matchMode = 'fallback';
        } else if (catalogItems.length > 0 || items.length > 0) {
          // Entire known pool already shared — cycle from the start.
          eligible = catalogItems.length > 0 ? catalogItems : items;
          resetShared = true;
          if (eligible.length > 0) matchMode = 'fallback';
        }
      }

      const sliced = pickRotatedProducts(
        eligible,
        FOLLOWUP_PRODUCT_LIMIT,
        followupCount,
      );
      const images = collectProductImagesForOutbound(
        sliced,
        FOLLOWUP_IMAGE_LIMIT,
      );
      const products = sliced
        .map((p: any) => ({
          id: String(p.id),
          name: String(p.name || '').trim(),
        }))
        .filter((p) => p.id && p.name);

      this.logger.log(
        `[FollowupProducts] lead=${leadId} mode=${matchMode} query="${hints.query}" products=${products.map((p) => p.name).join(', ') || '(none)'} images=${images.length} excluded=${alreadySharedIds.length} resetShared=${resetShared}`,
      );

      return {
        products,
        images,
        matchMode,
        interestQuery: hints.query,
        resetSharedProductIds: resetShared,
        source: 'similar',
      };
    } catch (err: any) {
      this.logger.warn(
        `Failed to build follow-up product suggestion for lead ${leadId}: ${err.message}`,
      );
      return empty;
    }
  }

  enrichMessageWithSuggestion(
    message: string,
    suggestion: FollowupProductSuggestion,
  ): string {
    return enrichFollowupMessageWithProducts(
      message,
      suggestion.products.map((p) => p.name),
      suggestion.source === 'discussed' ? 'discussed' : 'new',
    );
  }

  /** Org follow-up policy (own method so tests can stub it). */
  async loadPolicy(organizationId: string) {
    const [orgRow] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveFollowupPolicy(orgRow?.settings as Record<string, unknown>);
  }

  private async customerWroteWithinDays(
    conversationId: string,
    days: number,
  ): Promise<boolean> {
    if (!conversationId) return false;
    const rows = (await this.db.db.execute(sql`
      SELECT 1 FROM messages
      WHERE conversation_id = ${conversationId} AND sender_type = 'customer' AND is_internal = false
        AND deleted_at IS NULL AND created_at > now() - make_interval(days => ${Math.ceil(days)})
      LIMIT 1`)) as unknown as unknown[];
    return rows.length > 0;
  }

  /**
   * follow-up-fix 2026-10-05: the stone this chat was about — the product whose photo / video we sent
   * most recently here. Mentioned by name; its photo is re-sent only if this chat never got it.
   * Nothing discussed → no product (a plain check-in, never a random stone).
   */
  private async discussedProductSuggestion(
    organizationId: string,
    conversationId: string,
  ): Promise<FollowupProductSuggestion> {
    const none: FollowupProductSuggestion = {
      products: [],
      images: [],
      matchMode: 'empty',
      interestQuery: 'discussed',
      source: 'discussed',
    };
    if (!conversationId) return none;
    const rows = (await this.db.db.execute(sql`
      WITH sent AS (
        SELECT m.created_at,
          regexp_replace(coalesce(img->>'key', img->>'url', ''), '^https?://[^/]+/', '') AS ref
        FROM messages m,
          jsonb_array_elements(
            CASE WHEN m.content LIKE '{%' AND pg_input_is_valid(m.content, 'jsonb') AND jsonb_typeof(m.content::jsonb->'images') = 'array' THEN m.content::jsonb->'images' ELSE '[]'::jsonb END
          ) img
        WHERE m.conversation_id = ${conversationId} AND m.sender_type = 'user' AND m.is_internal = false
        ORDER BY m.created_at DESC
        LIMIT 80
      )
      SELECT p.id, p.name, p.images, max(s.created_at) AS last_at
      FROM sent s
      JOIN products p ON p.organization_id = ${organizationId} AND p.deleted_at IS NULL AND p.is_active = true
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(coalesce(p.images, '[]'::jsonb) || coalesce(p.videos, '[]'::jsonb)) u
          WHERE regexp_replace(u, '^https?://[^/]+/', '') = s.ref
        )
      WHERE s.ref <> ''
      GROUP BY p.id, p.name, p.images
      ORDER BY last_at DESC
      LIMIT 1`)) as unknown as Array<{
      id: string;
      name: string;
      images: string[] | null;
    }>;
    const top = rows[0];
    if (!top) return none;
    const sent = await this.productsService
      .recentlySentMediaUrls(conversationId, 365)
      .catch(() => new Set<string>());
    const unsentPhoto = (productMediaListToUrls(top.images) || []).find(
      (u) =>
        typeof u === 'string' &&
        !/\.(mp4|mov|webm|m4v)(\?|#|$)/i.test(u) &&
        !sent.has(mediaMatchKey(u)),
    );
    return {
      products: [{ id: String(top.id), name: String(top.name || '').trim() }],
      images: unsentPhoto
        ? [{ url: unsentPhoto, caption: String(top.name || '').trim() }]
        : [],
      matchMode: 'discussed',
      interestQuery: 'discussed',
      source: 'discussed',
    };
  }

  async generatePlannedMessage(
    organizationId: string,
    leadId: string,
    conversationId: string,
  ): Promise<string> {
    try {
      const [leadRow] = await this.db.db
        .select({
          name: leads.name,
          email: leads.email,
          phone: leads.phone,
          company: leads.company,
          aiMemory: leads.aiMemory,
          customerData: leads.customerData,
          stageName: leadStages.name,
        })
        .from(leads)
        .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
        .where(eq(leads.id, leadId))
        .limit(1);

      const [stateRow] = await this.db.db
        .select({
          facts: leadStates.facts,
          extractedData: leadStates.extractedData,
          preferredLanguage: leadStates.preferredLanguage,
        })
        .from(leadStates)
        .where(eq(leadStates.leadId, leadId))
        .limit(1);

      const recentMessages = await this.db.db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(desc(messages.createdAt))
        .limit(10);

      const memoryContext = buildMemoryContext(leadRow?.aiMemory);
      const followupCount = Number(leadRow?.aiMemory?.followup_count) || 0;
      const profile = await this.profileFor(organizationId, leadRow, stateRow);
      // What we know, in the org's Lead Fields. Name is in LEAD above; phone / email are not
      // needed to write the message. A declined answer stays so the AI does not ask it again.
      const index = profileIndex(profile);
      const knownLines = profileFields(profile)
        .filter((f) => {
          const storage = index.field(f.key)?.storage;
          return (
            storage !== 'name' && storage !== 'phone' && storage !== 'email'
          );
        })
        .map((f) => `- ${f.label}: ${f.display}`);
      const hasContext =
        recentMessages.length > 0 ||
        Object.keys(memoryContext).length > 0 ||
        knownLines.length > 0;

      if (!hasContext) {
        return DEFAULT_FOLLOWUP_NUDGE;
      }

      recentMessages.reverse();
      const chatHistoryText =
        recentMessages.length > 0
          ? recentMessages
              .filter((m) => !m.isInternal)
              .map((m) => `${m.senderType.toUpperCase()}: ${m.content}`)
              .join('\n')
          : '(No recent messages — use lead memory only)';

      const interest = buildFollowupInterestHints(
        profile,
        leadRow?.aiMemory || {},
      );

      const schema = {
        type: 'object',
        properties: {
          planned_message: {
            type: 'string',
            description:
              'A short, friendly, customer-facing WhatsApp follow-up message. Write in the same language the customer is using. Must sound natural and helpful — NOT like an internal instruction. Do NOT include "Reason:", internal notes, or agent jargon.',
          },
        },
        required: ['planned_message'],
        additionalProperties: false,
      };

      const unanswered = unansweredOutboundTexts(
        recentMessages.map((m) => ({
          senderType: m.senderType,
          content: m.content,
          isInternal: m.isInternal,
        })),
      );

      const systemPrompt = `You are an expert sales follow-up writer drafting the next automated follow-up for a customer who went silent.
Use the lead memory, what is known about the lead, and the recent chat history together — the same quality bar as a good human salesperson.

WHY CUSTOMERS GO SILENT: the last messages asked them for effort (questions, "what would you like to know?") and gave nothing new. A follow-up that repeats the same ask gets "seen" and ignored again.

CRITICAL RULES:
- Output ONLY the customer-facing WhatsApp message in planned_message.
- Give something NEW and useful in every follow-up, tied to what the customer told us (their need, problem, product, city): one concrete benefit, a short example / result, a ready offer (sample, quote, demo, visit, price), or the next easy step. Never send a message that only "checks in".
- NEVER repeat a question or wording from "OUR UNANSWERED MESSAGES". If they ignored a question, do not ask it again in other words; move forward with a different angle.
- Never ask for something already known (see KNOWN ABOUT THE LEAD / LEAD MEMORY / chat).
- End with at most ONE question, and make it effortless: yes/no or a choice of two (e.g. "Shall I send it?", "Today 4 pm or tomorrow 11 am?"). No open questions like "What would you like to know?".
- Reference specific products, locations, commitments or handoffs from memory when available.
- Only mention photos / options when the chat is about physical products (photos are attached separately); never promise "sample photos" for a software or service.
- THIS FOLLOW-UP: ${followupStepHint(unanswered.length)}
- The team does not send follow-ups by hand: this message must do the whole job on its own.
- If this is follow-up #${followupCount + 1}, do not say "just following up" / "checking in again"; open with the value instead.
- Do NOT mention internal details, schemas, instructions, follow-up counts, or "Reason:".
- Do NOT share phone numbers you do not have.
- Keep it under 2 sentences. Do not use emojis.
- Language: write the way the customer writes. If the customer (or our earlier personal messages to them) used Hinglish / Hindi, write in Hinglish (Roman script) even if the preferred language says English.
${(await this.ruleGuard?.promptBlock(organizationId)) || ''}`;

      const prompt = `LEAD:
- Name: ${leadRow?.name || 'Unknown'}
- Stage: ${leadRow?.stageName || 'Unknown'}
- Prior follow-ups sent: ${followupCount}
- Preferred language: ${stateRow?.preferredLanguage || 'unknown'}
- Product interest (for suggestions): ${interest.query || 'unknown'}

LEAD MEMORY:
${JSON.stringify(memoryContext, null, 2)}

KNOWN ABOUT THE LEAD:
${knownLines.join('\n') || '(nothing saved yet)'}

RECENT CHAT HISTORY:
${chatHistoryText}

OUR UNANSWERED MESSAGES (sent after the customer's last reply; do not repeat these questions or this wording):
${unanswered.map((t) => `- ${t.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n') || '(none)'}

Draft the planned_message for the next automated follow-up.`;

      const result = await this.aiCore.generateStructured<{
        planned_message: string;
      }>(
        organizationId,
        'followup_generation',
        prompt,
        schema,
        systemPrompt,
        'high',
      );

      if (result?.planned_message?.trim()) {
        return result.planned_message.trim();
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to generate enriched follow-up message: ${err.message}. Falling back to default nudge.`,
      );
    }

    return DEFAULT_FOLLOWUP_NUDGE;
  }
}
