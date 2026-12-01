import { Inject, Injectable, forwardRef } from '@nestjs/common';
import { ProductsService } from '../../../products/products.service.js';
import type { InboundCustomerImageRef } from '../../../products/customer-inbound-media.util.js';
import type {
  DiscoveryCase,
  DiscoveryEngine,
  EngineOutput,
} from '../discovery-eval.types.js';

/** File name of a cached customer photo (same rule as scripts/ai-eval/discovery/golden/lib/media.mjs). */
export function mediaFileName(storageKey: string): string {
  return storageKey.replace(/[^\w.-]+/g, '_');
}

/** Engine match mode → answer type. exact = "we have it"; similar = labelled closest / similar; empty = nothing. */
export function answerFromMatchMode(mode: string): EngineOutput['answer'] {
  if (mode === 'exact') return 'match';
  if (mode === 'empty') return 'none';
  return 'partial';
}

/** The search arguments of a case, as today's search tool receives them (same mapping as test_product_search). */
export function todayLookupArgs(c: DiscoveryCase) {
  const a = c.searchArgs || { query: '' };
  const price =
    a.price && (a.price.maxPrice || a.price.minPrice || a.price.cheapest)
      ? {
          ...(a.price.maxPrice ? { maxPrice: Number(a.price.maxPrice) } : {}),
          ...(a.price.minPrice ? { minPrice: Number(a.price.minPrice) } : {}),
          ...(a.price.cheapest ? { cheapest: true } : {}),
        }
      : null;
  return {
    query: String(a.query || '').slice(0, 200),
    category: String(a.category || '').slice(0, 120),
    color: String(a.color || '').slice(0, 60),
    memoryHints: (a.memoryHints || []).map(String).slice(0, 6),
    exclude: (a.exclude || []).map(String).slice(0, 20),
    price,
  };
}

/**
 * Today's discovery engine, called exactly like `test_product_search` (ProductsService.aiLookup,
 * limit 12, source "test", nothing sent), with the arguments today's chat brain passed in prod.
 * A customer photo is passed by storage key; on a local run against a copied catalog the photos
 * are served from a local folder and AI_EVAL_MEDIA_URL gives its address (the CLI sets it).
 */
@Injectable()
export class TodayDiscoveryEngine implements DiscoveryEngine {
  readonly id = 'today';
  readonly label = "Today's engine (smart search, as live)";
  /** Query embedding + the occasional spelling read; photo cases cost about 6x (image vector + vision check). */
  readonly estimatedUsdPerCase = 0.0006;

  constructor(
    @Inject(forwardRef(() => ProductsService))
    private readonly products: ProductsService,
  ) {}

  photoRef(c: DiscoveryCase): InboundCustomerImageRef[] {
    const p = c.request.photo;
    if (!p?.storageKey) return [];
    const mimeType = p.mimeType || 'image/jpeg';
    // Local runs: the photos are served from a folder (see the CLI); prod passes the storage key.
    const base = process.env.AI_EVAL_MEDIA_URL;
    if (base)
      return [
        {
          url: `${base.replace(/\/$/, '')}/${mediaFileName(p.storageKey)}`,
          mimeType,
        },
      ];
    return [{ storageKey: p.storageKey, mimeType }];
  }

  async search(
    organizationId: string,
    c: DiscoveryCase,
  ): Promise<EngineOutput> {
    const a = todayLookupArgs(c);
    const images = this.photoRef(c);
    const t0 = Date.now();
    const res = await this.products.aiLookup(
      organizationId,
      '',
      a.query,
      a.category,
      a.color,
      [],
      a.memoryHints,
      images,
      {
        limit: 12,
        ...(a.price ? { price: a.price } : {}),
        exclude: a.exclude,
        source: 'test',
      },
    );
    return {
      answer: answerFromMatchMode(res.matchMode),
      productIds: (res.items || []).map((p: any) => String(p.id)),
      outcome: res.explain?.outcome ?? res.matchMode,
      latencyMs: Date.now() - t0,
      costUsd: this.estimatedUsdPerCase * (images.length ? 6 : 1),
    };
  }
}
