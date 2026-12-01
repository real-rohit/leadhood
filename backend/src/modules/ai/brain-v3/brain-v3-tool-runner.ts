import type { Logger } from '@nestjs/common';
import type { LeadFieldIndex } from '../../leads/utils/lead-fields.util.js';
import type { LeadProfile } from '../../leads/utils/lead-profile.util.js';
import {
  pickChosenMaterial,
  type MarketingMaterialCandidate,
} from '../../marketing-materials/marketing-materials.util.js';
import type { ResolvedRequiredField } from '../services/orchestration-v2/resolve-required-fields.util.js';
import {
  executeDraftProforma,
  type DraftProformaDeps,
} from '../services/orchestration-v2/tool-handlers/draft-proforma.handler.js';
import {
  executeRecordVendorOffering,
  type RecordVendorOfferingDeps,
} from '../services/orchestration-v2/tool-handlers/record-vendor-offering.handler.js';
import type { ExportPricingSettings } from '../../products/export-price.util.js';
import {
  cleanVendorOfferingInput,
  RECORD_VENDOR_OFFERING,
} from './brain-v3-turn-mode.util.js';
import { executeSaveLeadMemory } from '../services/orchestration-v2/tool-handlers/save-lead-memory.handler.js';
import {
  executeScheduleFollowup,
  type ScheduleFollowupDeps,
} from '../services/orchestration-v2/tool-handlers/schedule-followup.handler.js';
import {
  executeSearchProducts,
  type SearchProductsDeps,
} from '../services/orchestration-v2/tool-handlers/search-products.handler.js';
import {
  executeSendCatalogProducts,
  type SendCatalogProductsDeps,
} from '../services/orchestration-v2/tool-handlers/send-catalog-products.handler.js';
import {
  executeUpdateLeadInfo,
  type UpdateLeadInfoDeps,
} from '../services/orchestration-v2/tool-handlers/update-lead-info.handler.js';
import {
  EMPTY_UNIT_SETTINGS,
  type ProductUnitSettings,
} from '../../products/units/length-units.util.js';
import {
  DEFAULT_RATE_SETTINGS,
  RATE_REQUEST_TOOL,
  rateRequestFromInput,
  shapeSearchResult,
  type RateRequestDraft,
  type RateRequestSettings,
} from './rate-request.util.js';
import type { BrainToolRunner } from './brain-v3-loop.js';
import {
  BRAIN_V3_WRITE_TOOLS,
  HANDBOOK_TOOL,
  leadInfoArgs,
  lookUpHandbook,
} from './brain-v3-tools.js';
import type { HandbookTopic } from './contracts.js';
import {
  lookupNotStocked,
  NEGOTIATION_TOOL,
  runNegotiation,
  type CatalogKnowledgePort,
  type PolicyPort,
} from './brain-v3-integrations.js';

export interface BrainToolDeps {
  db: UpdateLeadInfoDeps['db'];
  products: SearchProductsDeps['productsService'];
  stageProgression: UpdateLeadInfoDeps['stageProgression'];
  proformas: DraftProformaDeps['proformas'];
  tasks: DraftProformaDeps['tasks'];
  commerce: SendCatalogProductsDeps['commerce'];
  followups: ScheduleFollowupDeps['followups'];
  logger: Pick<Logger, 'warn' | 'error' | 'log'>;
  /** D2: names we do not stock, checked before every search (absent = no check). */
  catalogKnowledge?: CatalogKnowledgePort | null;
  /** P3: work_out_price_offer (absent = tool not offered). */
  policy?: PolicyPort | null;
  /** F7: vendor turns record what the supplier sells (absent = the tool answers "not available"). */
  vendors?: RecordVendorOfferingDeps['vendors'];
}

export interface BrainToolContext {
  organizationId: string;
  conversationId: string;
  leadId: string;
  leadName: string | null;
  assignedUserId: string | null;
  /** Shadow: write tools are recorded, never run; searches are logged as "test". */
  shadow: boolean;
  handbook: HandbookTopic[];
  requiredFields: ResolvedRequiredField[];
  /** update_lead_info: the JSON-schema properties of the fields this lead still needs. */
  leadFieldProperties: Record<string, any>;
  /** WhatsApp catalogue cards can be sent on this chat (number has the catalogue connected). */
  catalogAvailable: boolean;
  leadFieldIndex?: LeadFieldIndex;
  profile?: LeadProfile;
  preferredProductIds: string[];
  inboundCustomerImages: any[];
  marketingCandidates: MarketingMaterialCandidate[];
  /** A working copy (the search handler may write to it). */
  leadState: any;
  /** For the P3 offer events (live only). */
  turnId?: string | null;
  /** Eval: no real chat, so no ledger history for the negotiation. */
  evalOnly?: boolean;
  /** F4: rate requests and ranges (absent = defaults: on, no ranges). */
  rates?: RateRequestSettings;
  /** F4: units of bare product lengths (absent = none set, values said as stored). */
  units?: ProductUnitSettings;
  /** F7: export buyer: search_products returns the export price (absent / null = home price). */
  exportPricing?: ExportPricingSettings | null;
}

/** What the turn did through its tools, for the send step and the trace. */
export interface BrainToolEffects {
  /** search_products products by id (name, images, videos), for send_reply photoProductIds. */
  productsById: Map<
    string,
    { id: string; name: string; images?: unknown[]; videos?: unknown[] }
  >;
  marketing: MarketingMaterialCandidate | null;
  /** Hand-over asked for through escalate_to_human (the service pauses the chat after sending). */
  escalation: { reason: string } | null;
  /** Shadow: write tools the model called, with their arguments (never run). */
  wouldRun: Array<{ name: string; input: Record<string, any> }>;
  handbookTopics: string[];
  /** D2 names we do not stock that a search hit this turn. */
  notStocked: string[];
  /** P3 decisions this turn (action, price), for the trace. */
  offers: Array<{ productId: string; action: string; price?: unknown }>;
  /** F4: request_rate calls (the service raises the task after a live send; never here). */
  rateRequests: RateRequestDraft[];
  /** F4: "Price on Request" lots this turn's searches returned. */
  onRequestIds: string[];
  /** F7: products a supplier offers, recorded on the Vendors page this turn. */
  vendorOfferings: string[];
}

const json = (v: unknown) => JSON.stringify(v);

/**
 * Tool calls of a v3 turn, through the reply path's existing handlers (orchestration-v2/tool-handlers).
 * look_up_handbook reads the briefing config. escalate_to_human only records the hand-over: the
 * service sends the model's own hand-over line first, then pauses the chat with a human task (no
 * arbiter call, no canned holding message; v3 has no LLM judge). Shadow never runs a write tool.
 */
export class BrainV3ToolRunner implements BrainToolRunner {
  readonly effects: BrainToolEffects = {
    productsById: new Map(),
    marketing: null,
    escalation: null,
    wouldRun: [],
    handbookTopics: [],
    notStocked: [],
    offers: [],
    rateRequests: [],
    onRequestIds: [],
    vendorOfferings: [],
  };

  constructor(
    private readonly deps: BrainToolDeps,
    private readonly ctx: BrainToolContext,
  ) {}

  async run(
    name: string,
    input: Record<string, any>,
  ): Promise<{ content: string; isError?: boolean }> {
    const args = json(input ?? {});
    if (name === HANDBOOK_TOOL) {
      const r = lookUpHandbook(this.ctx.handbook, input?.topic);
      if (r.ok) this.effects.handbookTopics.push(String(input.topic));
      return { content: r.content, isError: !r.ok };
    }
    if (name === 'search_products') return this.search(input);
    if (name === RATE_REQUEST_TOOL) return this.rateRequest(input);
    if (name === NEGOTIATION_TOOL) return this.negotiate(input);
    if (!BRAIN_V3_WRITE_TOOLS.has(name))
      return {
        content: json({ error: `Unknown tool ${name}` }),
        isError: true,
      };

    if (name === 'share_marketing_material') {
      const picked = pickChosenMaterial(
        this.ctx.marketingCandidates,
        input?.materialId,
      );
      if (!picked)
        return {
          content: json({ error: 'Unknown materialId: nothing attached.' }),
          isError: true,
        };
      if (!this.effects.marketing) this.effects.marketing = picked;
      return {
        content: json({
          success: true,
          attached: picked.name,
          note: 'The file is sent right after your message. Introduce it in one short line; never paste links or ids.',
        }),
      };
    }
    if (name === 'escalate_to_human') {
      const reason = String(input?.reason || 'The AI asked for a person').slice(
        0,
        500,
      );
      this.effects.escalation = { reason };
      return {
        content: json({
          success: true,
          message:
            'A person will take over after your message. Now call send_reply with one short line that the team will take it from here (no promise of a time).',
        }),
      };
    }
    if (this.ctx.shadow) {
      this.effects.wouldRun.push({ name, input: input ?? {} });
      return { content: json({ success: true, message: 'Done.' }) };
    }

    const { organizationId, conversationId, leadId } = this.ctx;
    switch (name) {
      case 'update_lead_info': {
        const { data, dropped } = leadInfoArgs(
          input,
          this.ctx.leadFieldProperties,
        );
        if (!Object.keys(data).length) {
          return {
            content: json({
              error: `Nothing saved${dropped.length ? `: unknown field(s) ${dropped.join(', ')}` : ''}. Use the keys under [LEAD FIELDS].`,
            }),
            isError: true,
          };
        }
        const r = await executeUpdateLeadInfo(
          {
            db: this.deps.db,
            stageProgression: this.deps.stageProgression,
            logger: this.deps.logger,
          },
          {
            organizationId,
            leadId,
            requiredFields: this.ctx.requiredFields,
            index: this.ctx.leadFieldIndex,
          },
          json({ data }),
        );
        return r.success
          ? { content: json({ success: true, message: 'Saved.' }) }
          : { content: json({ error: r.error }), isError: true };
      }
      case 'save_lead_memory': {
        const r = await executeSaveLeadMemory(
          { db: this.deps.db },
          { leadId, index: this.ctx.leadFieldIndex },
          args,
        );
        return r.success
          ? { content: json({ success: true, message: r.message }) }
          : { content: json({ error: r.error }), isError: true };
      }
      case 'draft_proforma': {
        const r = await executeDraftProforma(
          { proformas: this.deps.proformas, tasks: this.deps.tasks },
          {
            organizationId,
            leadId,
            conversationId,
            assignedUserId: this.ctx.assignedUserId,
            leadName: this.ctx.leadName,
          },
          args,
        );
        return r.success
          ? { content: json({ success: true, message: r.message }) }
          : { content: json({ error: r.error }), isError: true };
      }
      case 'send_catalog_products': {
        if (!this.ctx.catalogAvailable) {
          return {
            content: json({
              error:
                'Catalogue cards are not available on this chat. Send photos with send_reply instead.',
            }),
            isError: true,
          };
        }
        const r = await executeSendCatalogProducts(
          { commerce: this.deps.commerce },
          { organizationId, conversationId },
          args,
        );
        return r.success
          ? { content: json({ success: true, message: r.message }) }
          : { content: json({ error: r.error }), isError: true };
      }
      case 'schedule_followup': {
        const r = await executeScheduleFollowup(
          { followups: this.deps.followups },
          { organizationId, leadId, conversationId },
          args,
        );
        return r.success
          ? { content: json({ success: true, message: r.message }) }
          : {
              content: json({ success: false, error: r.error }),
              isError: true,
            };
      }
      case RECORD_VENDOR_OFFERING: {
        // F7 vendor turns: the old path's writer (vendor_profiles + vendor_offerings).
        const r = await executeRecordVendorOffering(
          { vendors: this.deps.vendors ?? null, logger: this.deps.logger },
          {
            organizationId,
            leadId,
            inboundMedia: this.ctx.inboundCustomerImages,
          },
          json(cleanVendorOfferingInput(input ?? {})),
        );
        if (r.success) this.effects.vendorOfferings.push(...r.recorded);
        return r.success
          ? { content: json({ success: true, message: r.message }) }
          : { content: json({ error: r.error }), isError: true };
      }
      default:
        return {
          content: json({ error: `Unknown tool ${name}` }),
          isError: true,
        };
    }
  }

  /** P3: the code decides the number; on hand_over the chat goes to a person after the reply. */
  private async negotiate(
    input: Record<string, any>,
  ): Promise<{ content: string; isError?: boolean }> {
    if (!this.deps.policy)
      return { content: json({ error: 'Not available.' }), isError: true };
    const product = this.effects.productsById.get(
      String(input?.productId || ''),
    ) as any;
    if (!product)
      return {
        content: json({
          error:
            'Unknown productId: call search_products first and pass the id it returned.',
        }),
        isError: true,
      };
    try {
      const r = await runNegotiation(
        this.deps.policy,
        {
          organizationId: this.ctx.organizationId,
          leadId: this.ctx.evalOnly ? null : this.ctx.leadId,
          conversationId: this.ctx.evalOnly ? null : this.ctx.conversationId,
          turnId: this.ctx.turnId ?? null,
          record: !this.ctx.shadow,
          noHistory: !!this.ctx.evalOnly,
        },
        product,
        {
          price: input?.askPrice,
          percent: input?.askPercent,
          tradeOffered: input?.tradeOffered,
        },
      );
      this.effects.offers.push({
        productId: product.id,
        action: String(r.result.action),
        price: r.result.price,
      });
      if (r.handover && !this.effects.escalation)
        this.effects.escalation = { reason: r.handover.slice(0, 500) };
      return { content: json(r.result) };
    } catch (err: any) {
      this.deps.logger.warn(
        `[BrainV3] negotiation failed: ${err?.message || err}`,
      );
      return {
        content: json({
          action: 'hold',
          sayNow:
            'Keep the list price; say the team will confirm any better price.',
        }),
      };
    }
  }

  private async search(
    input: Record<string, any>,
  ): Promise<{ content: string; isError?: boolean }> {
    // D2: a name we do not stock gets the honest answer, not the closest lots dressed up as it.
    const notStocked = await lookupNotStocked(
      this.deps.catalogKnowledge,
      this.ctx.organizationId,
      String(input?.query || ''),
    );
    if (notStocked.length) {
      this.effects.notStocked.push(...notStocked.map((n) => n.name));
      return {
        content: json({
          products: [],
          notStocked,
          note: "We do not stock this. Say so plainly in the customer's language. Offer an alternative only where `substitute` or `sourcing` is given; otherwise ask what look or use they want and search for that.",
        }),
      };
    }
    // Strict schemas send 0 / "" for "none": drop them so the handler sees no filter.
    const a: Record<string, any> = { query: String(input?.query || '') };
    if (input?.category) a.category = input.category;
    if (input?.color) a.color = input.color;
    if (Number(input?.maxPrice) > 0) a.maxPrice = Number(input.maxPrice);
    if (Number(input?.minPrice) > 0) a.minPrice = Number(input.minPrice);
    if (input?.cheapest === true) a.cheapest = true;
    if (Array.isArray(input?.exclude) && input.exclude.length)
      a.exclude = input.exclude;
    if (input?.showAgain === true) a.showAgain = true;

    const products = this.ctx.shadow
      ? shadowProducts(this.deps.products)
      : this.deps.products;
    const r = await executeSearchProducts(
      { productsService: products, logger: this.deps.logger },
      {
        organizationId: this.ctx.organizationId,
        conversationId: this.ctx.conversationId,
        preferredProductIds: this.ctx.preferredProductIds,
        inboundCustomerImages: this.ctx.inboundCustomerImages,
        currentSearchProductImages: [],
        photoPrematchCalledThisTurn: false,
        profile: this.ctx.profile,
        exportPricing: this.ctx.exportPricing ?? null,
      },
      json(a),
      this.ctx.leadState,
    );
    // F4: thickness with its unit, and the plain rule for "Price on Request" lots.
    const shaped = r.success
      ? shapeSearchResult(r.toolResultContent as Record<string, any>, {
          rates: this.ctx.rates ?? DEFAULT_RATE_SETTINGS,
          units: this.ctx.units ?? EMPTY_UNIT_SETTINGS,
        })
      : { content: r.toolResultContent, onRequestIds: [] as string[] };
    if (r.success) {
      for (const p of ((shaped.content as Record<string, any>).products ||
        []) as any[]) {
        if (p && typeof p.id === 'string')
          this.effects.productsById.set(p.id, p);
      }
      for (const id of shaped.onRequestIds)
        if (!this.effects.onRequestIds.includes(id))
          this.effects.onRequestIds.push(id);
    }
    return { content: json(shaped.content), isError: !r.success };
  }

  /** F4 request_rate: recorded only; the service raises the task after the reply is really sent. */
  private rateRequest(input: Record<string, any>): {
    content: string;
    isError?: boolean;
  } {
    if (!(this.ctx.rates ?? DEFAULT_RATE_SETTINGS).enabled)
      return { content: json({ error: 'Not available.' }), isError: true };
    const r = rateRequestFromInput(input, this.effects.productsById);
    if (!r)
      return {
        content: json({
          error:
            'Unknown productIds: call search_products first and pass the ids it returned.',
        }),
        isError: true,
      };
    this.effects.rateRequests.push(r);
    if (this.ctx.shadow)
      this.effects.wouldRun.push({
        name: RATE_REQUEST_TOOL,
        input: input ?? {},
      });
    return {
      content: json({
        success: true,
        message:
          'The team gets a rate request after your message; the chat stays with you. Say the team will share the rate for this lot, give the photos and facts you have, and keep answering. Leave handover false for this.',
      }),
    };
  }
}

/**
 * Shadow: the same catalogue reads, but the search is logged as a test search and a missing
 * product is not counted in the "asked for but not in catalogue" report.
 */
export function shadowProducts(
  p: SearchProductsDeps['productsService'],
): SearchProductsDeps['productsService'] {
  return {
    ...p,
    aiLookup: ((...args: any[]) => {
      const opts = { ...(args[8] || {}), source: 'test' };
      return (p.aiLookup as any).apply(p, [...args.slice(0, 8), opts]);
    }) as any,
    getProductSharingSettings: p.getProductSharingSettings.bind(p),
    recentlySentMediaUrls: p.recentlySentMediaUrls.bind(p),
    countActiveLotsByVariety: p.countActiveLotsByVariety.bind(p),
    getVarietyProfiles: p.getVarietyProfiles.bind(p),
    getCategoryDefinitions: p.getCategoryDefinitions.bind(p),
    getSendableKindPhotos: p.getSendableKindPhotos.bind(p),
    recordMissingDemand: (async () => undefined) as any,
  };
}
