import type { LastOutboundTemplateContext } from '../../utils/outbound-template-context.util.js';
import {
  formatExportPrice,
  toExportPrice,
  withoutHomePrices,
  type ExportPricingSettings,
} from '../../../products/export-price.util.js';

export interface ActiveTemplateOffer {
  id: string;
  templateName: string;
  title: string;
  brief: string;
  validUntil: Date | string | null;
  productIds: string[];
}

/** One linked catalog product, as shown to the AI in the offer block. */
export interface OfferProductSummary {
  id: string;
  name: string;
  price: number | null;
  offerPrice: number | null;
  currency: string | null;
  unit: string | null;
  totalSlabs: number | null;
  finish: string | null;
  thickness: string | null;
  imageUrl: string | null;
}

/** Pure mapper from a products row (base_price/unit/currency/images/metadata). */
export function summarizeOfferProduct(row: {
  id: string;
  name: string;
  basePrice?: string | number | null;
  currency?: string | null;
  unit?: string | null;
  images?: unknown;
  metadata?: unknown;
}): OfferProductSummary {
  const meta = (
    row.metadata && typeof row.metadata === 'object' ? row.metadata : {}
  ) as Record<string, any>;
  const num = (v: unknown) =>
    v === null || v === undefined || v === '' || Number.isNaN(Number(v))
      ? null
      : Number(v);
  const images = Array.isArray(row.images) ? row.images : [];
  const firstImage =
    images.find((i) => typeof i === 'string') || images[0]?.url || null;
  const price = num(row.basePrice);
  return {
    id: String(row.id),
    name: row.name,
    price: price && price > 0 ? price : null,
    offerPrice:
      meta.has_offer && num(meta.offer_price) ? num(meta.offer_price) : null,
    currency: row.currency || null,
    unit: row.unit || null,
    totalSlabs: num(meta.total_slabs),
    finish:
      typeof meta.finish === 'string' && meta.finish.trim()
        ? meta.finish.trim()
        : null,
    thickness: meta.thickness ? String(meta.thickness) : null,
    imageUrl: typeof firstImage === 'string' ? firstImage : null,
  };
}

function formatOfferProduct(
  p: OfferProductSummary,
  exportPricing?: ExportPricingSettings | null,
): string {
  const cur = !p.currency || p.currency === 'INR' ? '₹' : `${p.currency} `;
  const per = p.unit ? `/${p.unit}` : '';
  // Export buyer: the same prices as search_products gives him (e.g. "27.86 USD/sqm FOB").
  const money = (v: number) => {
    if (!exportPricing) return `${cur}${v}${per}`;
    const x = toExportPrice(v, exportPricing, p.currency);
    return x === null ? null : formatExportPrice(x, exportPricing);
  };
  const price = p.price !== null ? money(p.price) : null;
  const offer = p.offerPrice !== null ? money(p.offerPrice) : null;
  const parts = [
    price !== null ? `price ${price}` : 'price on request',
    offer !== null ? `offer ${offer}` : null,
    p.totalSlabs !== null ? `${p.totalSlabs} slabs` : null,
    p.thickness ? `thickness ${p.thickness}` : null,
    p.finish,
    p.imageUrl ? `photo: ${p.imageUrl}` : null,
  ].filter(Boolean);
  return `- ${p.name} — ${parts.join(', ')}`;
}

/**
 * `[ACTIVE OFFER]` block for the per-turn part of the main prompt (§10ak). Replaces the old
 * template-trigger process's goal text: the business-written brief is presented as verified,
 * authorized facts, answered first, without qualification detours.
 */
export function buildActiveOfferPromptBlock(
  offer: ActiveTemplateOffer,
  template?: LastOutboundTemplateContext | null,
  products: OfferProductSummary[] = [],
  /** Titles of other broadcasts this customer also received recently (§10bd). */
  otherOffers: string[] = [],
  /** Export buyer: prices in the export currency/unit, and no home-currency figure from the brief. */
  exportPricing?: ExportPricingSettings | null,
): string {
  const productBlock = products.length
    ? `\nPREFERRED PRODUCTS for this offer (share these first when relevant; the full catalog is still available via search_products for anything else):\n${products.map((p) => formatOfferProduct(p, exportPricing)).join('\n')}`
    : '';
  const sent = template?.sentAt
    ? ` (sent ${String(template.sentAt).slice(0, 10)})`
    : '';
  const expiry = offer.validUntil
    ? `\nValid until: ${new Date(offer.validUntil).toISOString().slice(0, 10)}`
    : '';
  const others = otherOffers.length
    ? `\nThe customer also received other broadcasts recently (${otherOffers.join(', ')}); this offer was chosen because it matches what they are talking about.`
    : '';
  return `[ACTIVE OFFER — the customer is replying to the "${offer.templateName}" broadcast${sent}]
Offer: ${offer.title}${expiry}${others}
SCOPE (§10bd): these facts apply ONLY to this offer's product. If the customer is asking about a DIFFERENT product (by name, or one they said they liked), this offer does NOT answer it — call search_products for that product and quote only from its results. Never quote this offer's price for another product.
The facts below are VERIFIED and AUTHORIZED by the business. Quoting them (prices, stock, sizes, slab counts) is NOT fabricating — use them directly, do not run product search for these facts. If the customer asks anything about this offer, answer it FIRST and directly from these facts, before any qualification question. Follow any answering instructions inside the brief.
PRIORITY (§10al): for this reply, the brief's answering instructions OVERRIDE any conflicting general rule in [RULES] — e.g. if the brief says not to ask the name, not to qualify, or to only answer the stock question, do exactly that even if a general rule says to ask the name, qualify, or push a visit. General rules still apply wherever the brief is silent (language, tone, output format, never inventing facts).
${exportPricing ? withoutHomePrices(offer.brief) : offer.brief.trim()}${productBlock}
[END ACTIVE OFFER]`;
}
