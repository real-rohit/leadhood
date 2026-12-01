/**
 * Discovery data repair (chat brain v3, package D0). Pure helpers: the content hash of a text
 * vector, the key of the fields that feed the search text, the SQL filter every vector search
 * uses, colour clean-up suggestions and the re-embed cost estimate. The services load the rows.
 */
import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import {
  embeddingCostUsd,
  estimateTextTokens,
  formatEmbeddingText,
} from '../../ai/utils/multimodal-embedding.util.js';

/** A burst of edits to one lot embeds once: the text job waits this long before it runs. */
export const TEXT_REEMBED_DEBOUNCE_MS = 20_000;

/** Products per batch of the re-embed job (one queue job per batch; the cursor is saved after each). */
export const REEMBED_BATCH_SIZE = 10;
/** Default and allowed rate of the re-embed job, products per minute. */
export const REEMBED_DEFAULT_PER_MINUTE = 30;
export const REEMBED_MAX_PER_MINUTE = 120;
/** A run whose heartbeat is older than this is shown as "stuck" and can be resumed. */
export const REEMBED_STUCK_MS = 10 * 60_000;

/** sha256 of exactly what a text vector is made from (the document title and text). */
export function textVectorHash(
  text: string,
  title: string | null | undefined,
): string {
  return createHash('sha256')
    .update(`${String(title || '').trim()}\u0000${String(text || '').trim()}`)
    .digest('hex');
}

export type SearchableInput = {
  name?: string | null;
  description?: string | null;
  categoryId?: string | null;
  metadata?: unknown;
};

/**
 * The fields of a product that end up in its search text (buildProductSearchText): name,
 * description, category, colour and the catalog's category name. Two products with the same key
 * get the same text vector (the variety profile and category definition re-queue on their own).
 * Price, stock and slab counts are not in the search text, so they are left out on purpose.
 */
export function searchableInputKey(p: SearchableInput): string {
  const meta = (
    p.metadata && typeof p.metadata === 'object' ? p.metadata : {}
  ) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return JSON.stringify([
    String(p.name || '').trim(),
    String(p.description || '').trim(),
    p.categoryId || null,
    str(meta.color),
    str(meta.category_name),
  ]);
}

/**
 * The WHERE part every product vector search uses (alias `pe` for product_embeddings and `p` for
 * the joined products row): a live product, a vector of the current model (unrecorded ones from
 * before migration 0373 still count, as before), and, once the org's re-embed run has finished
 * (`cutover`), only text vectors on the current format. Image vectors never had a prefix, so their
 * format did not change and they stay in.
 */
export function liveVectorFilterSql(opts: {
  model: string;
  cutover: boolean;
  format: string;
}): SQL {
  const format = opts.cutover
    ? sql`AND (pe.kind <> 'text' OR (pe.model_version = ${opts.format} AND pe.model = ${opts.model}))`
    : sql``;
  return sql`(
    p.is_active = true
    AND p.deleted_at IS NULL
    AND pe.embedding IS NOT NULL
    AND (pe.model IS NULL OR pe.model = ${opts.model})
    ${format}
  )`;
}

/** Why a product's text vector needs rebuilding (null = it is current). */
export type TextVectorNeed =
  'missing' | 'old_format' | 'other_model' | 'text_changed' | null;

export function textVectorNeed(
  existing: {
    model: string | null;
    modelVersion: string | null;
    contentHash: string | null;
  } | null,
  want: { model: string; format: string; hash: string },
): TextVectorNeed {
  if (!existing) return 'missing';
  if (existing.modelVersion !== want.format) return 'old_format';
  if (existing.model !== want.model) return 'other_model';
  if (existing.contentHash !== want.hash) return 'text_changed';
  return null;
}

/** Tokens and USD to re-embed these texts as documents (gemini-embedding-2 text price). */
export function estimateReembedCost(
  items: Array<{ text: string; title?: string | null }>,
): {
  items: number;
  tokens: number;
  usd: number;
} {
  let tokens = 0;
  for (const it of items) {
    tokens += estimateTextTokens(
      formatEmbeddingText(it.text, 'document', it.title),
    );
  }
  const usd = embeddingCostUsd({
    textTokens: tokens,
    imageTokens: 0,
    audioTokens: 0,
    videoTokens: 0,
  });
  return { items: items.length, tokens, usd: Math.round(usd * 1e6) / 1e6 };
}

/** One colour written several ways (White / white / WHITE). */
export type ColourCluster = {
  /** The spelling to keep: the one most lots use; ties go to Title Case. */
  keep: string;
  others: Array<{ value: string; count: number }>;
  /** Lots that would change. */
  count: number;
};

/** "  light   GREY " → "Light Grey" (the form a new colour value is suggested in). */
export function titleCaseColour(value: string): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(
      /(^|[\s\-/])([a-z])/g,
      (_, a: string, b: string) => a + b.toUpperCase(),
    );
}

/** Colour key that ignores case and extra spaces. */
export function colourKey(value: string): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Colours written in more than one way, with the spelling to keep. Blank values are left out. */
export function colourClusters(
  values: Array<string | null | undefined>,
): ColourCluster[] {
  const byKey = new Map<string, Map<string, number>>();
  for (const raw of values) {
    if (typeof raw !== 'string') continue;
    const v = raw.trim();
    if (!v) continue;
    const k = colourKey(v);
    const m = byKey.get(k) || new Map<string, number>();
    m.set(raw, (m.get(raw) || 0) + 1);
    byKey.set(k, m);
  }
  const out: ColourCluster[] = [];
  for (const m of byKey.values()) {
    if (m.size < 2) continue;
    const entries = [...m.entries()].sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      const at = a[0] === titleCaseColour(a[0]) ? 0 : 1;
      const bt = b[0] === titleCaseColour(b[0]) ? 0 : 1;
      return at - bt || a[0].localeCompare(b[0]);
    });
    const [keep] = entries[0];
    const others = entries.slice(1).map(([value, count]) => ({ value, count }));
    out.push({ keep, others, count: others.reduce((n, o) => n + o.count, 0) });
  }
  return out.sort((a, b) => b.count - a.count || a.keep.localeCompare(b.keep));
}

/**
 * Owner-confirmed colour spellings (`{ "white": "White" }`, keys from colourKey). Catalog sync
 * applies the map to the colour it receives, so a fix on a synced lot survives the next sync.
 */
export type ColourMap = Record<string, string>;

export function applyColourMap(
  value: unknown,
  map: ColourMap | null | undefined,
): unknown {
  if (typeof value !== 'string' || !map) return value;
  const to = map[colourKey(value)];
  return typeof to === 'string' && to.trim() ? to : value;
}

export function readColourMap(settings: unknown): ColourMap {
  const s = (
    settings && typeof settings === 'object' ? settings : {}
  ) as Record<string, unknown>;
  const fixes = s.catalogDataFixes as Record<string, unknown> | undefined;
  const map = fixes?.colourMap;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  const out: ColourMap = {};
  for (const [k, v] of Object.entries(map as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[colourKey(k)] = v.trim();
  }
  return out;
}
