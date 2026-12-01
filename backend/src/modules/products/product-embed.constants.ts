export const PRODUCT_EMBED_QUEUE = 'product-embed';
export const PRODUCT_EMBED_JOB = 'embed-product';

/**
 * Local-dev switch (§10ah): `DISABLE_PRODUCT_EMBEDDING=true` stops product-photo embedding entirely —
 * the worker isn't registered and nothing is enqueued (products are still marked `pending`, so no
 * backlog builds up in Redis to drain later, which is what caused the §10w ₹3000 incident). Ignored
 * when NODE_ENV=production, so it can never silently switch prod embedding off.
 */
export function isProductEmbeddingDisabled(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.DISABLE_PRODUCT_EMBEDDING === 'true'
  );
}

export const CATALOG_SYNC_QUEUE = 'catalog-sync';
export const CATALOG_SYNC_JOB = 'sync-org-catalog';
export const CATALOG_SYNC_SCHEDULER_JOB = 'schedule-all-catalog-syncs';

export const PRODUCT_MEDIA_QUEUE = 'product-media';
export const PRODUCT_MEDIA_MIRROR_JOB = 'mirror-org-product-media';
export const PRODUCT_MEDIA_MAINTENANCE_JOB = 'product-media-maintenance';

/** Old one-job-per-product generation (no longer queued; leftover jobs are dropped). */
export const PRODUCT_MEDIA_GENERATE_JOB = 'generate-product-media';
/** One AI photo of a generation run (product-media-generation.service.ts). */
export const PRODUCT_MEDIA_GENERATE_ITEM_JOB = 'generate-product-media-item';

export type ProductMediaJobData = {
  organizationId: string;
  /** generate-product-media-item */
  itemId?: string;
  /** legacy generate-product-media */
  productId?: string;
  kind?: string;
  scenes?: string[];
  count?: number;
  instructions?: string;
};

export type ProductEmbedJobData = {
  organizationId: string;
  productId: string;
  force?: boolean;
  /** Only rebuild the text vector (variety profile changed) — no photo embed, no AI call. */
  textOnly?: boolean;
  /** Only index the product's other photos (photo search matches any photo of a product). */
  morePhotosOnly?: boolean;
  /** Only the close-up crops (patch vectors) of the product's first photos. */
  patchesOnly?: boolean;
};

export type CatalogSyncJobData = {
  organizationId: string;
  manual?: boolean;
};

export const DEFAULT_SYNC_INTERVAL_MINUTES = 30;
export const MIN_SYNC_INTERVAL_MINUTES = 15;
export const MAX_SYNC_INTERVAL_MINUTES = 1440;

/**
 * Max cosine distance (`<=>`) to accept a vector hit as "similar".
 * Gemini Embedding 2 (normalized/default 3072-d): image↔image is usually
 * tight; text↔image is looser — 0.62 allows cross-modal text without junk.
 */
export const MAX_PRODUCT_VECTOR_DISTANCE = 0.62;

/**
 * Max cosine distance for a customer's words vs a product's TEXT vector (product-discovery #5).
 * Text↔text distances run lower than text↔photo. Measured 2026-10-04 (gemini-embedding-2): relevant
 * stones 0.21–0.35, unrelated ~0.40.
 */
export const MAX_PRODUCT_TEXT_VECTOR_DISTANCE = 0.38;

/** Soft preference when ranking photo hits (lower = better). */
export const MAX_CLIP_IMAGE_DISTANCE = 0.45;

export function clampSyncIntervalMinutes(raw: unknown): number {
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? parseInt(raw, 10)
        : NaN;
  if (!Number.isFinite(n)) return DEFAULT_SYNC_INTERVAL_MINUTES;
  return Math.min(
    MAX_SYNC_INTERVAL_MINUTES,
    Math.max(MIN_SYNC_INTERVAL_MINUTES, Math.round(n)),
  );
}

/** Discovery data repair (D0): one job per batch of a product text re-embed run. */
export const DISCOVERY_REPAIR_QUEUE = 'discovery-repair';
export const DISCOVERY_REPAIR_JOB = 'reembed-batch';

export type DiscoveryRepairJobData = {
  organizationId: string;
  runId: string;
  /** Index into the run's product list this batch starts at. */
  cursor: number;
};
