/**
 * Discovery test set (chat brain v3, package D6): types shared by the golden set, the engines, the
 * metrics and the runner. A case is one real customer request (from prod search logs and chats,
 * anonymized) with what a perfect product search returns; an engine is anything that turns the
 * request into a ranked list of products and an answer type.
 */

export const DISCOVERY_FAMILIES = [
  'named',
  'misspelt',
  'colour_type',
  'budget',
  'use',
  'style',
  'not_stocked',
  'photo',
  'voice',
  'multi_turn',
] as const;
export type DiscoveryFamily = (typeof DISCOVERY_FAMILIES)[number];

export const PHOTO_KINDS = [
  'slab_closeup',
  'installed',
  'catalog_screenshot',
  'not_stone',
] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

export type Confidence = 'high' | 'medium' | 'low';

/** Attribute constraints a right product must meet (empty list / 0 = no constraint). */
export interface MustHaves {
  categories: string[];
  stoneTypes: string[];
  colours: string[];
  maxPrice: number;
  minPrice: number;
  thicknessMm: number[];
  finishes: string[];
  /** light | dark | '' */
  tone: string;
}

export type ExpectedAnswer =
  /** These lots (every lot of the right varieties) are right. */
  | {
      kind: 'exact';
      productIds: string[];
      askedFor: string;
      mustHave?: MustHaves;
    }
  /** Any lot meeting the must-haves is right; preferredIds are the best few, when clear. */
  | { kind: 'must_have'; mustHave: MustHaves; preferredIds: string[] }
  /** The right answer is "we do not have it"; substituteIds may be offered after saying so. */
  | { kind: 'not_stocked'; askedFor: string; substituteIds: string[] };

export interface ChatLine {
  who: 'customer' | 'business';
  text: string;
  media?: string | null;
  /** Customer photo in the chat: storage key only (photos are never copied into the repo). */
  storageKey?: string | null;
}

/** What the search tool of today's chat brain passed (from the prod log), when it ran. */
export interface SearchArgs {
  query: string;
  category?: string;
  color?: string;
  memoryHints?: string[];
  price?: { maxPrice?: number; minPrice?: number; cheapest?: boolean } | null;
  exclude?: string[];
}

export interface DiscoveryCase {
  id: string;
  family: DiscoveryFamily;
  tags: string[];
  modality: 'text' | 'photo' | 'voice';
  photoKind: PhotoKind | null;
  /** Chat before the request (anonymized), oldest first. */
  context: ChatLine[];
  request: {
    text: string;
    photo: { storageKey: string; mimeType: string } | null;
    voiceTranscript: string | null;
  };
  /** One English sentence: everything the customer wants, including earlier constraints. */
  summary: string;
  /** Arguments today's chat brain gave the search tool; derived from the summary when none were logged. */
  searchArgs: SearchArgs;
  expected: ExpectedAnswer;
  label: {
    by: string;
    confidence: Confidence;
    /** Code checks that ran on the label (and what they changed). */
    checks: string[];
    reason: string;
    /** Set when a person confirmed or changed the label (sample sheet). */
    verifiedBy?: string | null;
  };
  source: { logId?: string; messageId?: string; createdAt: string };
}

/** The slice of a catalog lot the scorer needs (snapshot taken with the golden set). */
export interface CatalogLot {
  id: string;
  variety: string;
  category: string | null;
  colour: string | null;
  thicknessMm: number | null;
  finish: string | null;
  /** Rs per sqft; null = price on request. */
  price: number | null;
  /** light | mid | dark, from the colour (white / cream / beige = light; black / brown / blue / red / green = dark). */
  tone: string | null;
  stoneType: string | null;
}

export interface DiscoveryGoldenSet {
  version: string;
  org: string;
  createdAt: string;
  sha256: string;
  cases: DiscoveryCase[];
  catalog: CatalogLot[];
}

/**
 * What an engine returns for one case. answer: match = "we have what you asked"; partial = "not
 * exactly, closest / similar" (labelled as such to the reply model); none = nothing / not available.
 */
export interface EngineOutput {
  answer: 'match' | 'partial' | 'none';
  productIds: string[];
  /** Raw outcome of the engine, for the report (e.g. exact_name, closest, photo_match). */
  outcome: string;
  latencyMs: number;
  costUsd?: number;
  note?: string;
}

/** A discovery engine scored by the runner. Today's engine is `today`; engine v2 (D3) registers its own. */
export interface DiscoveryEngine {
  id: string;
  label: string;
  /** Rough USD per case (embeddings, vision checks), for the estimate shown before a run. */
  estimatedUsdPerCase: number;
  search(organizationId: string, c: DiscoveryCase): Promise<EngineOutput>;
}

export interface CaseScore {
  caseId: string;
  family: DiscoveryFamily;
  modality: DiscoveryCase['modality'];
  expectedKind: ExpectedAnswer['kind'];
  confidence: Confidence;
  answer: EngineOutput['answer'];
  outcome: string;
  /** First three returned product ids. */
  top3: string[];
  /** null when the metric does not apply to the case. */
  top1Right: boolean | null;
  top3Right: boolean | null;
  /** Returned something as a match when the answer is "we do not have it", or named a different product as the asked one. */
  wrongSubstitution: boolean;
  /** not_stocked cases: said "not available" (with or without a labelled substitute). */
  correctAbstention: boolean | null;
  /** Said "none" although a right product exists. */
  falseAbstention: boolean;
  /** Must-haves broken by a top-3 result, by attribute (colour, stone_type, budget, thickness, finish, tone). */
  violations: string[];
  /** 0-100 for this case (see metrics). */
  score: number;
  latencyMs: number;
  costUsd: number;
  error?: string;
}

export interface RateBlock {
  cases: number;
  top1: number | null;
  top3: number | null;
  wrongSubstitution: number | null;
  correctAbstention: number | null;
  falseAbstention: number | null;
  mustHaveViolation: number | null;
  score: number | null;
}

export interface DiscoverySummary {
  cases: number;
  scored: number;
  errors: number;
  score: number;
  overall: RateBlock;
  text: RateBlock;
  photo: RateBlock;
  voice: RateBlock;
  /** Only labels marked high confidence (the strictest read). */
  highConfidence: RateBlock;
  byFamily: Record<string, RateBlock>;
  byPhotoKind: Record<string, RateBlock>;
  violationsByAttribute: Record<string, number>;
  latency: { p50: number; p95: number; max: number };
  costUsd: number;
  /** Families with the lowest score, worst first. */
  worstFamilies: Array<{ family: string; score: number; cases: number }>;
}
