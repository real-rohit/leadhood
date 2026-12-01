/**
 * Types of the product truth card (discovery engine v2, package D1). Shared by the service, the
 * extraction job, the controller, the MCP tools and the search-text builder.
 */
import type {
  TruthAttrFill,
  TruthAttrType,
  TruthReviewReason,
  TruthStanding,
} from '../../../core/database/schema/product_truth.js';

export type { TruthAttrFill, TruthAttrType, TruthReviewReason, TruthStanding };

export type TruthValue = string | number | boolean | string[] | null;

/** An attribute definition as the pure helpers need it (subset of the table row). */
export type AttrDef = {
  key: string;
  label: string;
  type: TruthAttrType;
  allowedValues: string[];
  synonyms: Record<string, string>;
  unit?: string | null;
  groupKey: string;
  fill: TruthAttrFill;
  feedKey?: string | null;
  feedParse?: string | null;
  visionHint?: string | null;
  useAsFilter: boolean;
  useInSearchText: boolean;
  useInIndex: boolean;
  sortOrder: number;
  categoryId?: string | null;
};

/** One stored fact as the pure helpers need it (subset of the table row). */
export type StoredFact = {
  attrKey: string;
  value: TruthValue;
  standing: TruthStanding;
  confidence: number;
  sourceDetail?: string | null;
  aiValue?: TruthValue;
  aiConfidence?: number | null;
  suggestedValue?: TruthValue;
  suggestedById?: string | null;
  suggestionNote?: string | null;
  reviewStatus: 'none' | 'pending' | 'resolved';
  reviewReason?: TruthReviewReason | null;
  setById?: string | null;
  confirmedById?: string | null;
  confirmedAt?: Date | null;
};

/** A new value arriving from one source, before the standing rules decide what to keep. */
export type IncomingFact =
  | { kind: 'feed'; value: TruthValue; sourceDetail: string }
  | {
      kind: 'ai';
      value: TruthValue;
      confidence: number;
      sourceDetail: string;
    }
  | {
      kind: 'person';
      value: TruthValue;
      userId: string | null;
      /** Owner / admin: the value is confirmed. Anyone else: a suggestion for review. */
      canConfirm: boolean;
      note?: string | null;
      via: string;
    };

export type TruthActor = {
  userId: string | null;
  role: string;
  via: 'web' | 'mcp' | 'app' | 'system';
};

export type TruthCardSettings = {
  /** Extraction may run (owner / admin start it). Default off. */
  enabled: boolean;
  /** Vision model; empty = the org's photo-reading model (Settings → AI models). */
  extractionModel: string;
  /** Photos read per lot (1–10). */
  maxPhotosPerLot: number;
  /** AI-read values below this confidence go to the review queue (0.3–0.95). */
  reviewBelow: number;
  /** Build the product search text from the truth card when it has enough facts. */
  useInSearchText: boolean;
  /** Default budget of one extraction run, USD (0.5–15). */
  defaultBudgetUsd: number;
};

export const DEFAULT_TRUTH_CARD_SETTINGS: TruthCardSettings = {
  enabled: false,
  extractionModel: '',
  maxPhotosPerLot: 6,
  reviewBelow: 0.7,
  useInSearchText: true,
  defaultBudgetUsd: 5,
};

/** Facts handed to buildProductSearchText (defined next to it). */
export type { TruthCardSearchFacts } from '../product-profile.util.js';
