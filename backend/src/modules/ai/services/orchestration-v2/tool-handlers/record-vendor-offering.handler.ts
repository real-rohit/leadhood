/**
 * `record_vendor_offering` — the collect-mode counterpart of `search_products`
 * (docs/future-plans/vendor-segment-audit-2026-10-12.md §5, Phase 2).
 *
 * For a lead whose customer type runs in collect mode (a vendor / supplier), the model calls this
 * with one item per material the contact offers. The handler writes vendor_profiles +
 * vendor_offerings through VendorsService and returns a short tool message; it never touches the
 * buyer facts (`material`, `city` roles) that drive product search and stage exit criteria — that
 * collision is why vendor material used to show up as "customer wants Dholpur sandstone".
 */
import type { Logger } from '@nestjs/common';
import type { AiOfferingInput, AiVendorContext, VendorsService } from '../../../../vendors/vendors.service.js';

export interface RecordVendorOfferingDeps {
  vendors: Pick<VendorsService, 'recordOfferingsFromAi'> | null | undefined;
  logger?: Pick<Logger, 'warn'>;
}

export interface RecordVendorOfferingContext {
  organizationId: string;
  leadId: string;
  /** Photos / documents the contact sent this turn — attached to the offerings as evidence. */
  inboundMedia?: Array<{ url?: string; storageKey?: string; mediaType?: string }>;
  sourceMessageId?: string | null;
}

export type RecordVendorOfferingResult =
  | { success: true; message: string; recorded: string[]; skipped: string[] }
  | { success: false; error: string };

const MAX_ITEMS = 20;

/** Tool JSON schema the reply loop advertises in collect mode. */
export const RECORD_VENDOR_OFFERING_TOOL = {
  type: 'function' as const,
  function: {
    name: 'record_vendor_offering',
    description:
      'This contact is a SUPPLIER. Record what they SELL — one item per product / variant they name, with whatever details they gave (grade or quality, sizes, other spec, quantity, their rate with unit). Call it the moment a product is named; call again as more details arrive (same name updates the record). Also pass their firm name and city if known. Never use for what a customer wants to BUY.',
    parameters: {
      type: 'object',
      properties: {
        company: { type: 'string', description: "Vendor's firm / company name, if known." },
        city: { type: 'string', description: "Vendor's city, if known." },
        website: { type: 'string', description: 'Website or catalogue link they shared, if any.' },
        vendorKind: {
          type: 'string',
          enum: ['goods', 'service', 'other'],
          description: 'goods = sells products / materials; service = transport, design, marketing, software etc.',
        },
        items: {
          type: 'array',
          description: 'One entry per product or variant offered.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Product / item as they call it, including variant or colour if stated.' },
              grade: { type: 'string', description: 'Quality / grade if stated.' },
              sizes: { type: 'string', description: 'Sizes offered, as stated.' },
              thickness: { type: 'string', description: 'Thickness, gauge, capacity or other dimension spec, if stated.' },
              quantity: { type: 'string', description: 'Available / monthly quantity, as stated.' },
              rate: { type: 'string', description: 'Their rate with unit as stated, e.g. "₹110 per sqft", "$18 per kg", "Rs 400 / box".' },
              notes: { type: 'string', description: 'Any other useful detail (finish, origin, MOQ, lead time).' },
            },
            required: ['name'],
          },
        },
      },
      required: ['items'],
    },
  },
};

export async function executeRecordVendorOffering(
  deps: RecordVendorOfferingDeps,
  ctx: RecordVendorOfferingContext,
  toolArgumentsJson: string | undefined,
): Promise<RecordVendorOfferingResult> {
  if (!deps.vendors) {
    return { success: false, error: 'Vendor records are not available right now; continue the conversation.' };
  }
  let args: any;
  try {
    args = JSON.parse(toolArgumentsJson || '{}');
  } catch {
    return { success: false, error: 'record_vendor_offering arguments were not valid JSON.' };
  }
  const rawItems: unknown[] = Array.isArray(args?.items) ? args.items : args?.name ? [args] : [];
  const items: AiOfferingInput[] = rawItems
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
    .map((i) => ({
      name: String(i.name ?? ''),
      grade: typeof i.grade === 'string' ? i.grade : null,
      sizes: typeof i.sizes === 'string' ? i.sizes : null,
      thickness: typeof i.thickness === 'string' ? i.thickness : null,
      quantity: typeof i.quantity === 'string' || typeof i.quantity === 'number' ? String(i.quantity) : null,
      rate: typeof i.rate === 'string' || typeof i.rate === 'number' ? i.rate : null,
      rateUnit: typeof i.rateUnit === 'string' ? i.rateUnit : null,
      currency: typeof i.currency === 'string' ? i.currency : null,
      notes: typeof i.notes === 'string' ? i.notes : null,
    }))
    .filter((i) => i.name.trim())
    .slice(0, MAX_ITEMS);
  if (!items.length) {
    return { success: false, error: 'record_vendor_offering needs at least one item with a material name.' };
  }

  const vendorCtx: AiVendorContext = {
    company: typeof args.company === 'string' ? args.company : null,
    city: typeof args.city === 'string' ? args.city : null,
    website: typeof args.website === 'string' ? args.website : null,
    vendorKind:
      args.vendorKind === 'service' || args.vendorKind === 'other' || args.vendorKind === 'goods'
        ? args.vendorKind
        : args.vendorKind === 'material'
          ? 'goods'
          : null,
    sourceMessageId: ctx.sourceMessageId ?? null,
    media: (ctx.inboundMedia || [])
      .filter((m) => m.url || m.storageKey)
      .map((m) => ({ url: m.url, storageKey: m.storageKey, mediaType: m.mediaType })),
  };

  try {
    const res = await deps.vendors.recordOfferingsFromAi(ctx.organizationId, ctx.leadId, items, vendorCtx);
    const who = res.company ? ` for ${res.company}` : '';
    const message = res.recorded.length
      ? `Recorded ${res.recorded.length} offering(s)${who}: ${res.recorded.join(', ')}. Do not promise any purchase, rate, meeting or visit — say the purchase team will review.`
      : 'Nothing new to record.';
    return { success: true, message, recorded: res.recorded, skipped: res.skipped };
  } catch (e: any) {
    deps.logger?.warn?.(`record_vendor_offering failed for lead ${ctx.leadId}: ${e?.message || e}`);
    return { success: false, error: e?.message || 'record_vendor_offering failed' };
  }
}
