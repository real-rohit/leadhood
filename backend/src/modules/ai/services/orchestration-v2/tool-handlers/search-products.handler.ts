/**
 * AI orchestration redesign, Phase 4 — Act-loop extraction (see
 * ai-orchestration-redesign/05-act-loop-extraction-plan.md). Mechanical extraction of the
 * `search_products` tool's MAIN DISPATCH BRANCH from `ai-agent.service.ts`.
 *
 * `search_products` was originally deferred as "too entangled" because it's referenced from many
 * places in that file (a pre-loop "photo prematch" path, three post-loop "catalog guard" checks, and
 * an auto-attach-images step). On closer inspection those other places don't call into this handler's
 * logic at all — they only read two pieces of loop-level state this handler produces
 * (`toolsCalled` — populated generically for every tool, not specific to this one — and
 * `searchProductsMatchMode`/`searchProductImages`, which this handler already only WRITES, never
 * reads back mid-computation). So the same "return values, let the caller apply them" pattern used for
 * `park_for_later`'s leadState mutation works here too, and this extraction does NOT need to touch or
 * understand the pre-loop/post-loop code at all — same "treat the rest as an opaque caller
 * responsibility" principle validated on the harder `escalate_to_human` extraction.
 */
import type { Logger } from '@nestjs/common';
import type { ProductsService } from '../../../../products/products.service.js';
import type { InboundCustomerImageRef } from '../../../../products/customer-inbound-media.util.js';
import {
  captionForSentPhoto,
  type ProductMediaSettings,
} from '../../../../products/product-media-settings.util.js';
import {
  buildProductMedia,
  pickProductsForReply,
  varietyKey,
  varietyMatchesQuery,
  varietyName,
  wasSent,
} from '../../../../products/product-share.util.js';
import {
  formatExportPrice,
  stripPriceLines,
  toExportPrice,
  withoutHomePrices,
  type ExportPricingSettings,
} from '../../../../products/export-price.util.js';
import {
  normalizeExcludeList,
  normalizePriceFilter,
} from '../../../../products/product-search-filter.util.js';
import { discoveryV2Port } from '../../../../products/discovery-v2/discovery-v2.port.js';
import type { DiscoveryV2Result } from '../../../../products/discovery-v2/discovery-v2.types.js';
import {
  buildLeadProfile,
  profileValue,
  profileValueForRole,
  type LeadProfile,
} from '../../../../leads/utils/lead-profile.util.js';

/**
 * Product hint keys read on top of the org's material field, each through the lead profile (an
 * alias of material / colour resolves to that field; a key the org keeps separately adds its own).
 */
const PRODUCT_HINT_KEYS = [
  'materialName',
  'property_type',
  'materialInterested',
  'colour',
  'colorPreference',
  'colour_preference',
  'productTypeInterest',
];

const hintText = (v: unknown): string =>
  typeof v === 'string'
    ? v.trim()
    : Array.isArray(v)
      ? v.filter((x) => typeof x === 'string' && x.trim()).join(', ')
      : '';

/** Search hints from what we know about the lead: material first, then other product keys. */
export function productMemoryHints(profile: LeadProfile): string[] {
  const hints = [
    hintText(profileValueForRole(profile, 'material')),
    ...PRODUCT_HINT_KEYS.map((k) => hintText(profileValue(profile, k))),
  ].filter(Boolean);
  return [...new Set(hints)];
}

export interface SearchProductsDeps {
  productsService: Pick<
    ProductsService,
    | 'aiLookup'
    | 'getProductSharingSettings'
    | 'recentlySentMediaUrls'
    | 'countActiveLotsByVariety'
    | 'getVarietyProfiles'
    | 'getCategoryDefinitions'
    | 'recordMissingDemand'
    | 'getSendableKindPhotos'
  >;
  logger: Pick<Logger, 'error'>;
}

export interface SearchProductsContext {
  organizationId: string;
  conversationId: string;
  preferredProductIds: string[];
  inboundCustomerImages: InboundCustomerImageRef[];
  /** Current value of the loop-level `searchProductImages` variable, read-only here. */
  currentSearchProductImages: unknown[];
  /** `toolsCalled.includes('search_products_photo_prematch')`, computed by the caller. */
  photoPrematchCalledThisTurn: boolean;
  /**
   * The lead profile (lead_states.facts + extracted_data + customer_data in the org's Lead Fields).
   * Without one, leadState.extractedData is resolved through the starter dictionary.
   */
  profile?: LeadProfile;
  /**
   * Set when this customer is an export buyer (phone outside the home country, export pricing on):
   * every price in the result is the export price (e.g. FOB USD/sqm) and no home price is shown.
   */
  exportPricing?: ExportPricingSettings | null;
  /** Shadow / eval paths: the search counts as a test (engine v2 only; the old engine reads it from aiLookup's opts). */
  searchSource?: 'ai_chat' | 'test';
}

export type SearchProductsResult =
  | {
      success: true;
      toolResultContent: {
        success: boolean;
        matchMode: string;
        resolvedQuery: string;
        message: string;
        products: unknown[];
        categories?: Array<{ name: string; definition: string; priceRange?: string }>;
      };
      /** Present (and should be assigned by the caller) only when the image set should change. */
      searchProductImages?: unknown[];
      /**
       * Photos of the org's own types (application, on model…) offered this call, by URL. The caller
       * caps them separately from product photos and applies the AI-made caption label.
       */
      kindPhotos: Array<{ url: string; aiGenerated: boolean; caption: string }>;
      kindPhotoSettings: ProductMediaSettings | null;
      searchProductsMatchMode: string;
      /** Customer asked to see products again — don't drop already-sent media this turn. */
      showAgain: boolean;
    }
  | { success: false; toolResultContent: { error: string } };

export async function executeSearchProducts(
  deps: SearchProductsDeps,
  ctx: SearchProductsContext,
  toolArgumentsJson: string,
  leadState: any,
): Promise<SearchProductsResult> {
  try {
    const args = JSON.parse(toolArgumentsJson);

    const memoryHints = productMemoryHints(
      ctx.profile ??
        buildLeadProfile({
          extractedData: (leadState?.extractedData || {}) as Record<string, unknown>,
        }),
    );

    // product-discovery #1–4: settings from Settings → Product sharing.
    const settings = await deps.productsService.getProductSharingSettings(ctx.organizationId);
    const showAgain = args.showAgain === true;
    const alreadySent =
      settings.skipAlreadySent && !showAgain
        ? await deps.productsService.recentlySentMediaUrls(
            ctx.conversationId,
            settings.resendAfterDays,
          )
        : new Set<string>();

    // Budget ask ("under 150", "usse kam range") and varieties the customer turned down.
    // Export buyer: prices are quoted converted (e.g. USD/sqm), so a number from the chat is not a
    // catalog price — only "cheapest first" applies.
    const price = ctx.exportPricing
      ? normalizePriceFilter({ cheapest: args.cheapest })
      : normalizePriceFilter(args);
    const exclude = normalizeExcludeList(args.exclude);

    // Discovery engine v2 (D3), only for orgs with Product Discovery → Engine v2 switched on.
    const v2 = discoveryV2Port.get();
    const v2Route = v2
      ? await v2.routing(ctx.organizationId).catch(() => ({ useV2: false, fallBack: true }))
      : null;
    // A photo with no search words stays on the old photo search unless D4 (photo / voice / video)
    // reads photos for this org; text requests and photos with words go to v2.
    const photoOnly =
      ctx.inboundCustomerImages.length > 0 &&
      !String(args.query || '').trim() &&
      !(v2 && v2Route?.useV2 && (await v2.photosByMedia?.(ctx.organizationId).catch(() => false)));
    if (v2 && v2Route?.useV2 && !photoOnly) {
      try {
        const r = await v2.search({
          organizationId: ctx.organizationId,
          conversationId: ctx.conversationId,
          query: args.query || '',
          category: args.category || '',
          color: args.color || '',
          preferredProductIds: ctx.preferredProductIds,
          memoryHints,
          price: price ?? null,
          exclude,
          customerImages: ctx.inboundCustomerImages,
          source: ctx.searchSource ?? 'ai_chat',
        });
        return await searchProductsV2Result(deps, ctx, args, r, settings, alreadySent, showAgain);
      } catch (e: any) {
        deps.logger.error(`Product search v2 failed: ${e?.message || e}`);
        if (!v2Route.fallBack)
          return { success: false, toolResultContent: { error: 'Failed to search products' } };
      }
    }

    // Ask for the whole candidate pool, then choose varieties / unseen lots here.
    const result = await deps.productsService.aiLookup(
      ctx.organizationId,
      ctx.conversationId,
      args.query || '',
      args.category || '',
      args.color || '',
      ctx.preferredProductIds,
      memoryHints,
      ctx.inboundCustomerImages,
      // The pool is larger than one reply so products this chat already saw can be skipped.
      { limit: 20, ...(price ? { price } : {}), ...(exclude.length ? { exclude } : {}) },
    );

    // Customer named one variety and we have it → show its lots, not other stones.
    const askedName = (result.resolvedQuery || args.query || '').trim();
    const exactVarieties = new Set(
      result.matchMode === 'exact'
        ? result.items
            .filter((p: any) => varietyMatchesQuery(p.name, askedName))
            .map((p: any) => varietyKey(p.name))
        : [],
    );
    const focusVariety =
      exactVarieties.size === 1
        ? varietyName(
            result.items.find((p: any) => exactVarieties.has(varietyKey(p.name)))?.name,
          )
        : null;
    const picked = pickProductsForReply(result.items, settings, {
      alreadySent: showAgain ? new Set<string>() : alreadySent,
      focusVariety,
    });
    const pickedNames = picked.map((p: any) => p.name);
    const [lotCounts, profiles, categories, kindMedia] = await Promise.all([
      deps.productsService.countActiveLotsByVariety(ctx.organizationId, pickedNames),
      deps.productsService.getVarietyProfiles(ctx.organizationId, pickedNames),
      deps.productsService.getCategoryDefinitions(
        ctx.organizationId,
        picked.map((p: any) => p.categoryName).filter(Boolean),
      ),
      deps.productsService
        .getSendableKindPhotos(
          ctx.organizationId,
          picked.map((p: any) => p.id).filter((id: unknown) => typeof id === 'string'),
        )
        .catch((e: any) => {
          deps.logger.error(`getSendableKindPhotos failed: ${e?.message || e}`);
          return null;
        }),
    ]);
    // Application / on-model… photos: offered per product, sent only when the customer asks to see it in use.
    const kindPhotos: Array<{ url: string; aiGenerated: boolean; caption: string }> = [];
    const inUseFor = (p: any) => {
      const list = (kindMedia?.byProduct.get(p.id) || []).filter(
        (m) => showAgain || !wasSent(alreadySent, m.url),
      );
      if (!list.length) return undefined;
      return list.slice(0, 6).map((m) => {
        const caption = captionForSentPhoto(
          m.caption || `${p.name} — ${m.tags[0] || m.kindLabel.toLowerCase()}`,
          m.aiGenerated,
          kindMedia!.settings,
        );
        kindPhotos.push({ url: m.url, aiGenerated: m.aiGenerated, caption });
        return {
          url: m.url,
          type: m.kindLabel,
          ...(m.tags.length ? { scenes: m.tags } : {}),
          caption,
          ...(m.aiGenerated ? { aiGenerated: true } : {}),
        };
      });
    };

    const exportPricing = ctx.exportPricing ?? null;
    const priceFields = (p: any) => {
      if (exportPricing) {
        const v = toExportPrice(p.basePrice, exportPricing, p.currency);
        return v === null
          ? { basePrice: 'Price on Request', unit: exportPricing.unit, currency: exportPricing.currency }
          : {
              basePrice: v.toFixed(2),
              unit: exportPricing.unit,
              currency: exportPricing.currency,
              priceTerm: exportPricing.term,
              price: formatExportPrice(v, exportPricing),
            };
      }
      return {
        basePrice:
          !p.basePrice || p.basePrice === '0' || Number(p.basePrice) === 0
            ? 'Price on Request'
            : p.basePrice,
        unit: p.unit,
        currency: p.currency,
      };
    };
    const simplifiedProducts = picked.map((p: any, idx: number) => ({
      id: p.id,
      name: p.name,
      // Export buyer: the description's home-price line ("Price: ₹185") must not reach the reply.
      description: exportPricing ? stripPriceLines(p.description) : p.description,
      categoryName: p.categoryName,
      ...priceFields(p),
      rank: p.matchRank ?? idx + 1,
      matchDistance:
        typeof p.matchDistance === 'number'
          ? Number(p.matchDistance.toFixed(4))
          : undefined,
      images: p.images?.slice(0, settings.maxPhotosPerProduct) || [],
      videos: settings.sendVideos ? p.videos?.slice(0, settings.maxVideosPerProduct) || [] : [],
      lotsInStock: lotCounts.get(varietyKey(p.name)) || 1,
      // product-discovery #6: how the stone looks / where it suits — use it to describe the stone.
      look: profiles.get(varietyKey(p.name))?.description || undefined,
      tags: profiles.get(varietyKey(p.name))?.tags?.length
        ? profiles.get(varietyKey(p.name))!.tags
        : undefined,
      alreadySentToCustomer:
        alreadySent.size > 0 &&
        [...(p.images || []), ...(p.videos || [])].length > 0 &&
        [...(p.images || []), ...(p.videos || [])].every((u: any) =>
          wasSent(alreadySent, typeof u === 'string' ? u : String(u?.url || '')),
        ),
      isPreferred: !!p.isPreferred,
      ...(p.overBudget ? { overBudget: true } : {}),
      ...(typeof p.visualScore === 'number' ? { photoMatchOutOf10: p.visualScore } : {}),
      inUsePhotos: inUseFor(p),
    }));

    const fromSearch = buildProductMedia(picked, settings, alreadySent);
    // Keep photo-prematch media unless this search itself returned distance-ranked visual
    // hits (don't let a "marble" keyword search wipe them) — or found the product the customer
    // named / asked within a budget: then the photos must be of what the reply talks about.
    // Named = the AI's own query this turn (namedMatch), not matchMode 'exact', which a lead memory
    // hint can also earn (an Alaska ad lead's photo of Statuario must keep the Statuario matches).
    const searchIsVisualRanked = simplifiedProducts.some(
      (p: any) => typeof p.matchDistance === 'number',
    );
    const searchIsNamedOrBudget = result.namedMatch === true || !!price;
    let searchProductImages: unknown[] | undefined;
    if (
      fromSearch.length > 0 &&
      (ctx.currentSearchProductImages.length === 0 ||
        searchIsVisualRanked ||
        searchIsNamedOrBudget ||
        !ctx.photoPrematchCalledThisTurn)
    ) {
      searchProductImages = fromSearch;
    }

    const matchMode = result.matchMode || 'exact';
    const resolvedQuery = result.resolvedQuery || args.query || '';
    // product-discovery #8: named product we don't have → "asked for but not in catalog" report.
    if (args.query && matchMode !== 'exact') {
      await deps.productsService
        .recordMissingDemand(ctx.organizationId, ctx.conversationId || null, String(args.query), matchMode)
        .catch((e: any) => deps.logger.error(`recordMissingDemand failed: ${e?.message || e}`));
    }
    const n = simplifiedProducts.length;
    const matchHint = result.discoveryHint
      ? `${result.discoveryHint} Present in array order (best first).`
      : matchMode === 'exact'
        ? `EXACT match — we HAVE "${focusVariety || resolvedQuery}" (${n} shown). Confirm it is available and present it; do not call it an alternative. Present in array order (best first).`
        : matchMode === 'similar'
          ? `SIMILAR options for "${resolvedQuery}" (${n}). Array is sorted best→worst match (rank 1 first). Tell customer these are close alternatives — do NOT say you have nothing.`
          : matchMode === 'empty'
            ? `No catalog match for "${resolvedQuery || args.query || 'this request'}". Do NOT invent products. Do NOT attach unrelated product images. Say you will confirm live stock with the team OR ask one short clarifying question about the exact product name.`
            : `Soft suggestions only (${n}). Label clearly as suggestions.`;
    const mediaHint = settings.sendVideos
      ? `Attach up to ${settings.maxPhotosPerProduct} photo(s) and ${settings.maxVideosPerProduct} video(s) per product from its images/videos, URLs in top-level "images" (never inside message text), best match first.`
      : `Attach up to ${settings.maxPhotosPerProduct} photo(s) per product, URLs in top-level "images" (never inside message text), best match first. No videos.`;
    const lotsHint = simplifiedProducts.some((p) => p.lotsInStock > 1)
      ? ' lotsInStock = how many lots of that stone we have; you may mention it ("we have 11 lots of Statuario").'
      : '';
    const kindSettings = kindMedia?.settings;
    const disclosure =
      kindSettings?.aiGeneratedDisclosure === 'caption_and_message'
        ? ` For a photo with aiGenerated=true, also say in your message that it is a ${kindSettings.aiGeneratedLabel.toLowerCase()} (made with AI), not a photo of a real installation.`
        : kindSettings?.aiGeneratedDisclosure === 'caption'
          ? ' Use the given caption for each photo as is.'
          : '';
    const inUseHint =
      kindPhotos.length && kindSettings
        ? ` inUsePhotos show a product in use (${[...new Set(kindSettings.kinds.map((k) => k.label))].join(', ')}). Attach them (top-level "images", with their caption) only when the customer asks how it looks installed / in use / in a room or names a scene — pick the photo whose scenes match — at most ${kindSettings.maxPhotosPerReply} per reply.${disclosure}`
        : '';
    const exportHint = exportPricing
      ? ` EXPORT BUYER: every basePrice above is already the ${exportPricing.term} price in ${exportPricing.currency} per ${exportPricing.unit} — quote exactly that number as "<price> ${exportPricing.currency}/${exportPricing.unit} ${exportPricing.term}" (field "price"). Never quote ₹/INR or per sqft, never convert or recalculate, and never put a ₹ price in a photo caption. "Price on Request" = no number.`
      : '';
    const priceHint = price
      ? result.discoveryHint
        ? ` Quote each product's own basePrice and unit.${simplifiedProducts.some((p) => p.overBudget) ? ' overBudget=true means it costs more than the budget: never say it fits.' : ''}`
        : ` BUDGET: only products priced${price.minPrice !== undefined ? ` from ${price.minPrice}` : ''}${price.maxPrice !== undefined ? ` up to ${price.maxPrice}` : ''}${price.cheapest ? ', cheapest first' : ''} (any category unless one was set). Quote each product's own basePrice and unit.${n === 0 ? ' Nothing fits this budget — say so and offer the nearest option or ask what budget works.' : ''}`
      : '';
    const sentHint = simplifiedProducts.some((p) => p.alreadySentToCustomer)
      ? ' Products with alreadySentToCustomer=true were shared earlier — refer to them, do not attach them again (call again with showAgain=true only if the customer asks to see them again).'
      : '';

    return {
      success: true,
      toolResultContent: {
        success: matchMode !== 'empty',
        matchMode,
        resolvedQuery,
        message: `${matchHint} ${mediaHint}${priceHint}${lotsHint}${sentHint}${inUseHint}${exportHint}`,
        products: simplifiedProducts,
        // product-discovery #7: what each category means (owner/AI definition), when set. An export
        // buyer does not get the owner's home-currency price ranges.
        ...(categories.length
          ? {
              categories: exportPricing
                ? categories.map(({ priceRange: _drop, ...c }) => ({
                    ...c,
                    definition: withoutHomePrices(c.definition),
                  }))
                : categories,
            }
          : {}),
      },
      searchProductImages,
      searchProductsMatchMode: matchMode,
      showAgain,
      kindPhotos,
      kindPhotoSettings: kindSettings ?? null,
    };
  } catch (e: any) {
    deps.logger.error(`Failed to search products: ${e.message}`);
    return { success: false, toolResultContent: { error: 'Failed to search products' } };
  }
}

/**
 * search_products result from discovery engine v2 (D3): an explicit answer type, a handful of lots
 * with their full facts, price and stock, and each lot's own photos. Photos go to the reply only for
 * the lots in the result (nothing for "nothing fits"), each captioned with its lot's name, so a
 * photo of a product the reply does not name is never attached by the old "first hit" rule either.
 */
export async function searchProductsV2Result(
  deps: SearchProductsDeps,
  ctx: SearchProductsContext,
  args: Record<string, any>,
  r: DiscoveryV2Result,
  settings: Awaited<ReturnType<SearchProductsDeps['productsService']['getProductSharingSettings']>>,
  alreadySent: Set<string>,
  showAgain: boolean,
): Promise<SearchProductsResult> {
  const exportPricing = ctx.exportPricing ?? null;
  const sent = showAgain ? new Set<string>() : alreadySent;
  const priceOf = (l: DiscoveryV2Result['lots'][number]) => {
    if (exportPricing) {
      const v = l.price.amount === null ? null : toExportPrice(String(l.price.amount), exportPricing, l.price.currency ?? undefined);
      return v === null
        ? { basePrice: 'Price on Request', unit: exportPricing.unit, currency: exportPricing.currency }
        : { basePrice: v.toFixed(2), unit: exportPricing.unit, currency: exportPricing.currency, priceTerm: exportPricing.term, price: formatExportPrice(v, exportPricing) };
    }
    return { basePrice: l.price.onRequest || l.price.amount === null ? 'Price on Request' : String(l.price.amount), unit: l.price.unit, currency: l.price.currency };
  };
  const products = r.lots.map((l, i) => {
    const media = [...l.photos, ...l.videos].map((m) => m.url);
    return {
      id: l.productId,
      name: l.name,
      categoryName: l.categoryName,
      rank: i + 1,
      verdict: l.verdict,
      ...(l.difference ? { difference: l.difference } : {}),
      confidence: l.confidence,
      attributes: l.attributes,
      ...priceOf(l),
      inStock: l.stock.inStock,
      ...(l.stock.quantity !== null ? { stockQuantity: l.stock.quantity } : {}),
      lotsInStock: l.stock.lotsOfVariety,
      description: exportPricing ? stripPriceLines(l.description ?? '') : l.description ?? undefined,
      images: l.photos.map((p) => p.url),
      videos: l.videos.map((p) => p.url),
      alreadySentToCustomer: sent.size > 0 && media.length > 0 && media.every((u) => wasSent(sent, u)),
    };
  });
  const searchProductImages = buildProductMedia(
    r.lots.map((l) => ({ name: l.name, images: l.photos.map((p) => p.url), videos: l.videos.map((p) => p.url) })),
    settings,
    sent,
  );
  const matchMode =
    r.answerType === 'exact_match'
      ? 'exact'
      : r.answerType === 'fits_with_difference' || (r.answerType === 'not_stocked' && r.lots.length)
        ? 'similar'
        : 'empty';
  if (args.query && matchMode !== 'exact' && ctx.searchSource !== 'test') {
    await deps.productsService
      .recordMissingDemand(ctx.organizationId, ctx.conversationId || null, String(args.query), matchMode)
      .catch((e: any) => deps.logger.error(`recordMissingDemand failed: ${e?.message || e}`));
  }
  const exportHint = exportPricing
    ? ` EXPORT BUYER: every basePrice is already the ${exportPricing.term} price in ${exportPricing.currency} per ${exportPricing.unit}; quote exactly that and never a home-currency price.`
    : '';
  const sentHint = products.some((p) => p.alreadySentToCustomer)
    ? ' Lots with alreadySentToCustomer=true were shared earlier: refer to them, do not attach them again.'
    : '';
  return {
    success: true,
    toolResultContent: {
      success: r.answerType !== 'nothing_fits',
      matchMode,
      resolvedQuery: r.askedFor || args.query || '',
      message: `${r.guidance}${sentHint}${exportHint}`,
      products,
      engine: 'v2',
      answerType: r.answerType,
      requirement: r.requirement,
      ...(r.notStocked.length ? { notStocked: r.notStocked.map((n) => ({ name: n.name, ...n.parts })) } : {}),
      ...(r.question ? { question: r.question } : {}),
      ...(r.blockedBy.length ? { blockedBy: r.blockedBy } : {}),
      ...(r.relaxations.length ? { relaxations: r.relaxations.map((x) => x.label) } : {}),
    } as any,
    // Always set: with nothing to show, earlier photos (e.g. a photo prematch) must not be attached.
    searchProductImages,
    searchProductsMatchMode: matchMode,
    showAgain,
    kindPhotos: [],
    kindPhotoSettings: null,
  };
}
