/**
 * Discovery engine v2 settings: organizations.settings.discoveryV2, edited in AI Orchestration →
 * Product Discovery → "Engine v2". Off by default: the old engine stays the default and the
 * fallback. Pure.
 */
import { RERANKER_IDS, type RerankerId } from './discovery-v2.types.js';

export type DiscoveryV2Settings = {
  /** Use engine v2 for the AI's product search (search_products). Default off. */
  enabled: boolean;
  /** Who judges the short list: Gemini decision model, the reply-tier Claude model, or rules only (no model). */
  reranker: RerankerId;
  /** Claude model for the "claude" reranker. */
  claudeModel: string;
  /** Below this confidence a "fits" verdict does not count; nothing above it = "nothing fits". 0.3–0.95. */
  minConfidence: number;
  /** At most this many lots go to the rerank (≤ 20). */
  rerankCandidates: number;
  /** At most this many lots go to the reply model (1–6). */
  maxLots: number;
  /** Lots with price on request are shown when the customer stated a budget (owner question 9; default no). */
  priceOnRequestWithBudget: boolean;
  /** Lots without a value for a must-have attribute: shown as "not recorded" (never as an exact match), or left out. */
  unrecordedAttributes: 'show_as_unrecorded' | 'exclude';
  /** Only lots in stock (a lot with no stock information stays). */
  inStockOnly: boolean;
  /** Catalog index in the brain's prompt (small catalogs). Default off. */
  catalogIndexEnabled: boolean;
  /** Size cap of the catalog index, in tokens (about 4 characters each). 2,000–60,000. */
  catalogIndexMaxTokens: number;
  /** If the model call fails, use the old engine for that search (else the rules verdicts). */
  fallBackToOldEngine: boolean;
};

export const DEFAULT_DISCOVERY_V2_SETTINGS: DiscoveryV2Settings = {
  enabled: false,
  // Rules (facts only) is the best measured checker on the D6 set; a model checker becomes the
  // default only after it wins there (tracker Scores, 2026-11-24).
  reranker: 'rules',
  claudeModel: 'claude-sonnet-5-5',
  minConfidence: 0.6,
  rerankCandidates: 20,
  maxLots: 4,
  priceOnRequestWithBudget: false,
  unrecordedAttributes: 'show_as_unrecorded',
  inStockOnly: true,
  catalogIndexEnabled: false,
  catalogIndexMaxTokens: 25_000,
  fallBackToOldEngine: true,
};

const num = (v: unknown, min: number, max: number, def: number) =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.max(min, Math.min(max, v))
    : def;

export function resolveDiscoveryV2Settings(raw: unknown): DiscoveryV2Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const d = DEFAULT_DISCOVERY_V2_SETTINGS;
  const model = typeof s.claudeModel === 'string' ? s.claudeModel.trim() : '';
  return {
    enabled: s.enabled === true,
    reranker: (RERANKER_IDS as readonly string[]).includes(String(s.reranker))
      ? (s.reranker as RerankerId)
      : d.reranker,
    claudeModel: /^claude-[a-z0-9.-]{3,60}$/.test(model)
      ? model
      : d.claudeModel,
    minConfidence: num(s.minConfidence, 0.3, 0.95, d.minConfidence),
    rerankCandidates: Math.round(
      num(s.rerankCandidates, 3, 20, d.rerankCandidates),
    ),
    maxLots: Math.round(num(s.maxLots, 1, 6, d.maxLots)),
    priceOnRequestWithBudget: s.priceOnRequestWithBudget === true,
    unrecordedAttributes:
      s.unrecordedAttributes === 'exclude' ? 'exclude' : 'show_as_unrecorded',
    inStockOnly: s.inStockOnly !== false,
    catalogIndexEnabled: s.catalogIndexEnabled === true,
    catalogIndexMaxTokens: Math.round(
      num(s.catalogIndexMaxTokens, 2_000, 60_000, d.catalogIndexMaxTokens),
    ),
    fallBackToOldEngine: s.fallBackToOldEngine !== false,
  };
}

/** Only the fields given (undefined = keep), validated by resolving the merge. */
export function mergeDiscoveryV2Settings(
  saved: unknown,
  patch: Partial<Record<keyof DiscoveryV2Settings, unknown>>,
): DiscoveryV2Settings {
  const base = (saved && typeof saved === 'object' ? saved : {}) as Record<
    string,
    unknown
  >;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch || {}))
    if (v !== undefined && k in DEFAULT_DISCOVERY_V2_SETTINGS) clean[k] = v;
  return resolveDiscoveryV2Settings({ ...base, ...clean });
}
