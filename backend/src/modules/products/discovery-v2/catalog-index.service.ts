import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { resolveDiscoveryV2Settings } from './discovery-v2-settings.util.js';
import { DiscoveryV2Repository } from './discovery-v2.repository.js';

/** What the brain puts in its cached prompt for a small catalog. */
export interface CatalogIndexForPrompt {
  /** Off in settings, or the catalog does not fit the cap: text is ''. */
  enabled: boolean;
  /** Ready to paste, wrapped in <catalog_index> … </catalog_index>. */
  text: string;
  lots: number;
  /** Lots without a truth card (shown as name | category | price only). */
  lotsWithoutCard: number;
  tokens: number;
  maxTokens: number;
  /** The whole catalog did not fit: text is '' and the brain must rely on search_products. */
  overCap: boolean;
  /** Changes whenever a lot or card changes; a prompt cache keyed by it stays valid until then. */
  version: string;
  reason?: 'off' | 'over_cap' | 'empty';
}

/** Interface for other packages (P6 / brain v3): inject CatalogIndexService or reach it by ModuleRef. */
export interface CatalogIndexProvider {
  getForPrompt(
    organizationId: string,
    opts?: { force?: boolean },
  ): Promise<CatalogIndexForPrompt>;
}

const CACHE_MS = 5 * 60_000;
/** Tokens are counted as characters / 4 (close enough for the cap; the model counts exactly). */
export const approxTokens = (s: string) => Math.ceil(s.length / 4);

export function indexLineFallback(r: {
  name: string;
  categoryName: string | null;
  basePrice: string | null;
}): string {
  const price =
    r.basePrice && Number(r.basePrice) > 0
      ? `${Number(r.basePrice)}`
      : 'price on request';
  return [r.name, r.categoryName || '', price].filter(Boolean).join(' | ');
}

/**
 * Catalog index (D3): one compact line per live lot, from the truth card's index line (D1) or, for a
 * lot without a card, name | category | price. With a size cap: a catalog over the cap gets no index
 * (never a silent half catalog). Cached per org until a lot changes.
 */
@Injectable()
export class CatalogIndexService implements CatalogIndexProvider {
  private readonly cache = new Map<
    string,
    { at: number; value: CatalogIndexForPrompt }
  >();

  constructor(private readonly repo: DiscoveryV2Repository) {}

  async build(organizationId: string, maxTokens: number) {
    const rows = (await this.repo.indexSource(organizationId)) as Array<{
      productId: string;
      name: string;
      categoryName: string | null;
      basePrice: string | null;
      indexLine: string | null;
      updatedAt: string;
    }>;
    const lines = rows.map(
      (r, i) => `${i + 1}. ${r.indexLine || indexLineFallback(r)}`,
    );
    const body = lines.join('\n');
    const text = rows.length
      ? `<catalog_index lots="${rows.length}">\nEvery live lot, one per line: name | type | family | colour | lightness | pattern | thickness | price | stock. Use it to notice a lot the search missed; call search_products before naming a lot to a customer, so its photos and live stock come with it.\n${body}\n</catalog_index>`
      : '';
    const version = createHash('sha256')
      .update(rows.map((r) => `${r.productId}:${r.updatedAt}`).join('|'))
      .digest('hex')
      .slice(0, 16);
    return {
      text,
      lots: rows.length,
      lotsWithoutCard: rows.filter((r) => !r.indexLine).length,
      tokens: approxTokens(text),
      version,
      maxTokens,
    };
  }

  async getForPrompt(
    organizationId: string,
    opts: { force?: boolean } = {},
  ): Promise<CatalogIndexForPrompt> {
    const settings = resolveDiscoveryV2Settings(
      (await this.repo.orgSettings(organizationId)).discoveryV2,
    );
    const hit = this.cache.get(organizationId);
    if (
      !opts.force &&
      hit &&
      Date.now() - hit.at < CACHE_MS &&
      hit.value.maxTokens === settings.catalogIndexMaxTokens &&
      hit.value.enabled === settings.catalogIndexEnabled
    )
      return hit.value;
    const b = await this.build(organizationId, settings.catalogIndexMaxTokens);
    const overCap = b.tokens > settings.catalogIndexMaxTokens;
    const enabled = settings.catalogIndexEnabled && !overCap && b.lots > 0;
    const value: CatalogIndexForPrompt = {
      enabled,
      text: enabled ? b.text : '',
      lots: b.lots,
      lotsWithoutCard: b.lotsWithoutCard,
      tokens: b.tokens,
      maxTokens: settings.catalogIndexMaxTokens,
      overCap,
      version: b.version,
      ...(enabled
        ? {}
        : {
            reason: !settings.catalogIndexEnabled
              ? ('off' as const)
              : overCap
                ? ('over_cap' as const)
                : ('empty' as const),
          }),
    };
    this.cache.set(organizationId, { at: Date.now(), value });
    return value;
  }

  invalidate(organizationId: string) {
    this.cache.delete(organizationId);
  }
}
