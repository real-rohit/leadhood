/**
 * Discovery engine v2 (chat brain v3, package D3): types shared by the requirement builder, the
 * stock check, the SQL filters, the candidates, the rerankers, the result contract for the reply
 * model, the owner's test box and the eval adapter. Generic: no industry words. Attribute keys and
 * values come from the org's truth-card definitions (D1).
 */
import type { NotStockedReplyParts } from '../catalog-knowledge/catalog-knowledge-reply.util.js';

/** said = the customer said it (this or an earlier message, or the search tool's arguments); inferred = a guess (buyer-mind state). */
export type ConstraintStanding = 'said' | 'inferred';
/** must = never relaxed silently; nice = ranks higher when met, never blocks. */
export type ConstraintLevel = 'must' | 'nice';
export type ConstraintSource =
  | 'search_args'
  | 'message'
  | 'earlier_message'
  | 'buyer_mind'
  | 'alias'
  | 'photo';

interface ConstraintBase {
  /** Stable id inside one requirement (c1, c2…), used by rerankers to name the unmet one. */
  id: string;
  level: ConstraintLevel;
  standing: ConstraintStanding;
  source: ConstraintSource;
  /** The customer's words that produced it. */
  text: string;
}

/** A select / multi attribute of the truth card (colour family, type, lightness, finish…). */
export interface FacetConstraint extends ConstraintBase {
  kind: 'facet';
  key: string;
  label: string;
  /** Any of these values (canonical, from the attribute's allowed list). */
  values: string[];
  /** true = must NOT be any of these values ("not black"). */
  negate?: boolean;
}

/** A number attribute (thickness, size…), in the attribute's unit. */
export interface MeasureConstraint extends ConstraintBase {
  kind: 'measure';
  key: string;
  label: string;
  unit: string | null;
  min?: number;
  max?: number;
}

export interface PriceConstraint extends ConstraintBase {
  kind: 'price';
  min?: number;
  max?: number;
  cheapest?: boolean;
}

export interface CategoryConstraint extends ConstraintBase {
  kind: 'category';
  categoryIds: string[];
  names: string[];
}

/** The customer named products we have (by name, sound-alike or an approved alias). */
export interface NameConstraint extends ConstraintBase {
  kind: 'name';
  productIds: string[];
  /** Variety keys (normalised product names without the lot part). */
  varietyKeys: string[];
  label: string;
}

/** A name-like word the catalog does not know (not a product, not an attribute value): the lot must be that thing. */
export interface TermConstraint extends ConstraintBase {
  kind: 'term';
  term: string;
}

/** Products the customer turned down. */
export interface ExcludeConstraint extends ConstraintBase {
  kind: 'exclude';
  varietyKeys: string[];
}

export type Constraint =
  | FacetConstraint
  | MeasureConstraint
  | PriceConstraint
  | CategoryConstraint
  | NameConstraint
  | TermConstraint
  | ExcludeConstraint;

export interface Requirement {
  constraints: Constraint[];
  /** Text for the meaning search (query format of D0) and for the rerankers. */
  searchText: string;
  /** What the customer asked for, in their words (the search query when given). */
  askedFor: string;
  /** One English line per constraint, for the owner's test box and the reply model. */
  summary: string[];
}

/** One lot as the engine sees it after the SQL filter (truth card + product row). */
export interface LotRow {
  productId: string;
  name: string;
  varietyKey: string;
  categoryId: string | null;
  categoryName: string | null;
  hasCard: boolean;
  facets: Record<string, string | string[] | boolean>;
  measures: Record<string, number>;
  priceAmount: number | null;
  priceOnRequest: boolean;
  inStock: boolean | null;
  stockQty: number | null;
  indexLine: string | null;
  /** Must-have attribute keys this lot has no value for (kept only as "not recorded"). */
  unknownKeys: string[];
}

export interface CandidateSignals {
  /** 0–1: the product name / alias matched what was asked (exact 1, normalised 0.9, sound 0.75). */
  name: number;
  /** 0–1 cosine similarity of the meaning search, when it ran. */
  meaning: number | null;
  /** 0–1 image similarity from the photo result (D4), when given. */
  image: number | null;
  /** Share of nice-to-haves this lot meets (0–1), null when there are none. */
  nice: number | null;
  /** Pinned by a merchant rule, preferred for this chat, or in a promoted category. Never beats a better must-have match. */
  promoted: boolean;
}

export interface Candidate extends LotRow {
  signals: CandidateSignals;
  score: number;
}

export type VerdictKind = 'fits' | 'fits_except' | 'no_fit';

export interface LotVerdict {
  productId: string;
  verdict: VerdictKind;
  /** fits_except: the one requirement not met (constraint id), or an unrecorded attribute. */
  unmetConstraintId?: string | null;
  /** fits_except: in plain English ("thickness is 20 mm, asked 18 mm"). */
  difference?: string | null;
  /** 0–1. */
  confidence: number;
}

export interface RerankInput {
  organizationId: string;
  requirement: Requirement;
  candidates: Candidate[];
  /** Plain lines describing each candidate (attributes, price, stock), same order as candidates. */
  lotLines: string[];
}

export interface RerankOutput {
  verdicts: LotVerdict[];
  model: string;
  costUsd: number;
  latencyMs: number;
  /** Set when the model call failed and the rules verdicts were used instead. */
  fellBack?: string;
}

/** A reranker that can be compared on the test set. */
export interface Reranker {
  id: RerankerId;
  rerank(input: RerankInput): Promise<RerankOutput>;
}

export const RERANKER_IDS = ['gemini_decision', 'claude', 'rules'] as const;
export type RerankerId = (typeof RERANKER_IDS)[number];

/**
 * A ready-made photo result from package D4 (photo / voice / video). D3 never reads the photo
 * itself: it takes what D4 found and merges it into the requirement and the candidates.
 */
export interface PhotoDiscoveryInput {
  /** What the photo is (D4 decides). A photo that is not a product adds nothing. */
  kind:
    'product_closeup' | 'installed' | 'screenshot' | 'not_product' | 'unknown';
  /** Image similarity per product, 0–1 (higher = closer). */
  productScores: Array<{ productId: string; similarity: number }>;
  /** Attributes read from the photo (truth-card keys → canonical values). Added as inferred nice-to-haves. */
  attributes?: Record<string, string>;
  /** D4's own wording rule for the match ("same", "very_similar", "similar", "different"), per product. */
  evidence?: Record<string, 'same' | 'very_similar' | 'similar' | 'different'>;
}

/** Same inputs as ProductsService.aiLookup, plus the optional D4 photo result. */
export interface DiscoveryV2Input {
  organizationId: string;
  conversationId?: string | null;
  query: string;
  category?: string;
  color?: string;
  preferredProductIds?: string[];
  memoryHints?: string[];
  price?: { minPrice?: number; maxPrice?: number; cheapest?: boolean } | null;
  exclude?: string[];
  /** Earlier chat lines, oldest first (tests and the eval pass them; live reads the conversation). */
  conversation?: Array<{ who: 'customer' | 'business'; text: string }>;
  photo?: PhotoDiscoveryInput | null;
  /**
   * Customer photos of this turn. Used only when no D4 photo result is given: until D4 lands, the
   * old engine's photo matcher is read through the same PhotoDiscoveryInput (photoFromOldMatcher).
   */
  customerImages?: Array<{
    url?: string;
    storageKey?: string;
    mimeType?: string;
    mediaId?: string;
  }>;
  /** Override the org setting (test box, eval). */
  reranker?: RerankerId;
  source?: 'ai_chat' | 'test';
}

export type AnswerType =
  'exact_match' | 'fits_with_difference' | 'nothing_fits' | 'not_stocked';

export interface ResultLotPhoto {
  url: string;
  /** Which lot this photo belongs to. A photo is only ever attached with its lot's name. */
  productId: string;
  productName: string;
}

export interface ResultLot {
  productId: string;
  name: string;
  categoryName: string | null;
  /** Attribute label → value, from the truth card (only standing feed / confident AI / confirmed). */
  attributes: Record<string, string>;
  price: {
    amount: number | null;
    currency: string | null;
    unit: string | null;
    onRequest: boolean;
  };
  stock: {
    inStock: boolean | null;
    quantity: number | null;
    lotsOfVariety: number;
  };
  verdict: VerdictKind | 'substitute';
  /** fits_except / substitute: the stated difference. */
  difference: string | null;
  confidence: number;
  photos: ResultLotPhoto[];
  videos: ResultLotPhoto[];
  description: string | null;
  /** Internal: promoted / pinned (kept for the trace, never decides the order over must-haves). */
  promoted: boolean;
}

export interface Relaxation {
  /** The must-have this would relax. */
  constraintId: string;
  /** Plain English ("beige up to 200", "other colours under 150"). */
  label: string;
  /** Lots it would open up. */
  lots: number;
  /** For a budget: the lowest price that would fit. */
  newMax?: number;
}

export interface DiscoveryV2Trace {
  requirement: Requirement;
  stockCheck: { kind: 'not_stocked' | 'alias' | 'none'; names: string[] };
  filters: string[];
  filteredCount: number;
  candidates: Array<{
    productId: string;
    name: string;
    score: number;
    signals: CandidateSignals;
    unknownKeys: string[];
  }>;
  verdicts: LotVerdict[];
  reranker: {
    id: RerankerId;
    model: string;
    costUsd: number;
    latencyMs: number;
    fellBack?: string;
  } | null;
  timingsMs: Record<string, number>;
  costUsd: number;
}

/** What the search tool returns to the reply model when engine v2 is on. */
export interface DiscoveryV2Result {
  engine: 'v2';
  answerType: AnswerType;
  askedFor: string;
  /** The stated requirement, one English line each (said / inferred, must / nice). */
  requirement: string[];
  lots: ResultLot[];
  /** not_stocked: D2's honest sentence parts (statement first, substitute only when approved). */
  notStocked: Array<{ name: string; parts: NotStockedReplyParts }>;
  /** nothing_fits: which must-have blocks, and the two cheapest relaxations as one question. */
  blockedBy: string[];
  relaxations: Relaxation[];
  question: string | null;
  /** Instructions for the reply model (English). */
  guidance: string;
  trace: DiscoveryV2Trace;
}
