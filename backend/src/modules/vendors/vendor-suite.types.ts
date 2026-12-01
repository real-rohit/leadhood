/**
 * Vendor suite: shared types, event names and queue names (docs/vendors/contracts.md).
 * Every builder imports from here; change it only together with contracts.md.
 */
import type {
  VendorCatalogueKind,
  VendorCatalogueRunStatus,
  VendorCatalogueSource,
  VendorCatalogueStatus,
  VendorEvidenceKind,
  VendorMediaLabelStatus,
  VendorMediaRef,
  VendorMediaSource,
  VendorOfferingEvidence,
  VendorOfferingSource,
  VendorOutreachGoal,
  VendorOutreachStatus,
  VendorProfileSource,
  VendorProfileStatus,
  VendorVerdict,
  VendorVerdictSource,
} from '../../core/database/schema/vendors.js';

export type {
  VendorCatalogueKind,
  VendorCatalogueRunStatus,
  VendorCatalogueSource,
  VendorCatalogueStatus,
  VendorEvidenceKind,
  VendorMediaLabelStatus,
  VendorMediaRef,
  VendorMediaSource,
  VendorOfferingEvidence,
  VendorOfferingSource,
  VendorOutreachGoal,
  VendorOutreachStatus,
  VendorProfileSource,
  VendorProfileStatus,
  VendorVerdict,
  VendorVerdictSource,
};

// ---------------------------------------------------------------------------------------------
// Value lists (DTO @IsIn, MCP enums, client filters)
// ---------------------------------------------------------------------------------------------

export const VENDOR_PROFILE_STATUSES: readonly VendorProfileStatus[] = [
  'active',
  'needs_check',
  'suggested_remove',
  'removed',
];
export const VENDOR_VERDICTS: readonly VendorVerdict[] = [
  'goods_vendor',
  'service_vendor',
  'buyer',
  'auto_reply',
  'spam',
  'peer_business',
  'unclear',
];
/** Verdicts that mean "this is a real vendor" (status stays / becomes active). */
export const VENDOR_KEEP_VERDICTS: readonly VendorVerdict[] = ['goods_vendor', 'service_vendor'];
/** Verdicts that put the profile on the "AI says not a vendor" list (status suggested_remove). */
export const VENDOR_REMOVE_VERDICTS: readonly VendorVerdict[] = [
  'buyer',
  'auto_reply',
  'spam',
  'peer_business',
];
export const VENDOR_PROFILE_SOURCES: readonly VendorProfileSource[] = [
  'chat',
  'label',
  'customer_type',
  'group',
  'capture',
  'import',
  'manual',
];
export const VENDOR_MEDIA_SOURCES: readonly VendorMediaSource[] = [
  'chat',
  'group',
  'catalogue_pdf',
  'website',
  'upload',
];
export const VENDOR_CATALOGUE_KINDS: readonly VendorCatalogueKind[] = ['pdf', 'website', 'images'];
export const VENDOR_OUTREACH_GOALS: readonly VendorOutreachGoal[] = ['catalogue', 'rates', 'custom'];

/** List sort keys (GET /vendors?sort=). best_match needs `product` (else falls back to last_contact). */
export const VENDOR_LIST_SORTS = ['last_contact', 'products', 'rate_date', 'name', 'best_match'] as const;
export type VendorListSort = (typeof VENDOR_LIST_SORTS)[number];
/** List tabs (GET /vendors?tab=). review = status needs_check OR verdict null/unclear (not removed). */
export const VENDOR_LIST_TABS = ['all', 'review', 'suggested_remove'] as const;
export type VendorListTab = (typeof VENDOR_LIST_TABS)[number];

// ---------------------------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------------------------

/** Max tries per photo embed / offering enrich / vendor profile before giving up (error kept). */
export const VENDOR_MAX_ATTEMPTS = 3;
/** Catalogue PDF limits: larger files are cut to these. */
export const VENDOR_PDF_MAX_PAGES = 60;
export const VENDOR_PDF_MAX_BYTES = 25 * 1024 * 1024;
/** Website catalogue: home page + up to this many product / gallery pages on the same site. */
export const VENDOR_WEBSITE_MAX_PAGES = 10;
/** Website / PDF images smaller than this (either side, px) are skipped. */
export const VENDOR_MIN_IMAGE_PX = 300;
/** Profiler debounce: a burst of new messages / photos gives one profile run. */
export const VENDOR_PROFILE_DEBOUNCE_MS = 2 * 60_000;
/** Customer photo → vendor photo: cosine distance cut-off (cross-modal products use 0.62). */
export const VENDOR_PHOTO_MAX_DISTANCE = 0.62;
/** Stock matches weaker than this (or none) → also look for vendor matches (MAX_CLIP_IMAGE_DISTANCE). */
export const VENDOR_STOCK_WEAK_DISTANCE = 0.45;
/** Photo strip on list rows. */
export const VENDOR_LIST_THUMBS = 4;

// ---------------------------------------------------------------------------------------------
// Events (EventEmitter2)
// ---------------------------------------------------------------------------------------------

/** New photos / files saved for a vendor (chat, group, upload). VendorMediaService listens → library + embed. */
export const VENDOR_MEDIA_ADDED_EVENT = 'vendor.media.added';
export interface VendorMediaAddedEvent {
  organizationId: string;
  vendorId: string;
  refs: VendorMediaRef[];
  source: VendorMediaSource;
  /** message id / group message id. */
  sourceRef?: string | null;
}

/** Something new arrived for a vendor (message, photo, PDF, transcript, website). Profiler debounces. */
export const VENDOR_PROFILE_REQUESTED_EVENT = 'vendor.profile.requested';
export type VendorProfileReason =
  | 'message'
  | 'media'
  | 'catalogue'
  | 'call_transcript'
  | 'website'
  | 'group'
  | 'manual'
  | 'backfill';
export interface VendorProfileRequestedEvent {
  organizationId: string;
  vendorId: string;
  reason: VendorProfileReason;
}

/** A vendor sent a photo / PDF / link (or a catalogue finished reading). Outreach auto-done listens. */
export const VENDOR_CATALOGUE_RECEIVED_EVENT = 'vendor.catalogue.received';
export interface VendorCatalogueReceivedEvent {
  organizationId: string;
  vendorId: string;
  kind: VendorCatalogueKind;
}

// ---------------------------------------------------------------------------------------------
// Queues (BullMQ)
// ---------------------------------------------------------------------------------------------

export const VENDOR_PROFILE_QUEUE = 'vendor-profile';
export const VENDOR_PROFILE_JOB = 'profile-vendor';
/** jobId = `vendor-profile-${vendorId}` (debounced with delay VENDOR_PROFILE_DEBOUNCE_MS). */
export interface VendorProfileJobData {
  organizationId: string;
  vendorId: string;
  reason: VendorProfileReason;
  /** Re-check the verdict too (default: only when verdict is null or older than the newest message). */
  withVerdict?: boolean;
  /** Ignore profiled_at / attempts (manual re-profile). */
  force?: boolean;
}

export const VENDOR_MEDIA_QUEUE = 'vendor-media';
/** Describe + embed one vendor_media row. jobId = `vendor-media-${mediaId}`. */
export const VENDOR_MEDIA_EMBED_JOB = 'embed-media';
/** Read one vendor_catalogues row (PDF / website / images). jobId = `vendor-catalogue-${catalogueId}`. */
export const VENDOR_CATALOGUE_READ_JOB = 'read-catalogue';
export interface VendorMediaEmbedJobData {
  organizationId: string;
  mediaId: string;
  force?: boolean;
}
export interface VendorCatalogueReadJobData {
  organizationId: string;
  catalogueId: string;
}
export type VendorMediaQueueJobData = VendorMediaEmbedJobData | VendorCatalogueReadJobData;

/** Same switch as every other worker; queued jobs spend real AI budget. */
export function vendorWorkersDisabled(): boolean {
  return process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test';
}

// ---------------------------------------------------------------------------------------------
// Customer photo match (messages.metadata.photoMatch)
// ---------------------------------------------------------------------------------------------

/**
 * One vendor match under a customer photo. NEVER a phone number. Only members with the Vendors page
 * see it (stripped server-side by stripVendorMatches in inbox reads); never put in an AI prompt.
 */
export interface PhotoMatchVendor {
  vendorId: string;
  name: string;
  city: string | null;
  offeringName: string | null;
  mediaId?: string | null;
  /** Short-lived signed / proxied thumbnail link (built at read time is also fine). */
  thumbUrl?: string | null;
  /** 0–1, higher = closer (1 - cosine distance for photo hits; fused score for offering hits). */
  score: number;
}

export interface MessagePhotoMatch {
  /** ISO time the match ran. */
  at: string;
  matchMode: 'exact' | 'similar' | 'empty';
  /** Closest stock product distance (cosine), null when nothing found. */
  topDistance: number | null;
  /** Stock product ids, best first (≤ 5). */
  productIds: string[];
  /** How many vendor matches were saved (kept when vendorMatches is stripped, so clients know to fetch). */
  vendorMatchCount?: number;
  vendorMatches?: PhotoMatchVendor[];
}

/**
 * Remove vendor matches from message metadata for viewers without the Vendors page.
 * Pure; returns the same object when there is nothing to strip.
 */
export function stripVendorMatches<T extends { metadata?: unknown }>(message: T): T {
  const meta = message.metadata as Record<string, unknown> | null | undefined;
  const pm = meta?.photoMatch as MessagePhotoMatch | undefined;
  if (!pm || typeof pm !== 'object' || !('vendorMatches' in pm)) return message;
  const rest: MessagePhotoMatch = { ...pm };
  delete rest.vendorMatches;
  return { ...message, metadata: { ...meta, photoMatch: rest } };
}

// ---------------------------------------------------------------------------------------------
// Outreach
// ---------------------------------------------------------------------------------------------

export const VENDOR_OUTREACH_TASK_TYPE = 'vendor_outreach';
export const VENDOR_OUTREACH_TASK_SOURCE = 'vendor_outreach';
export const VENDOR_OUTREACH_OUTCOMES = [
  'catalogue_received',
  'no_answer',
  'not_interested',
  'wrong_number',
] as const;
export type VendorOutreachOutcome = (typeof VENDOR_OUTREACH_OUTCOMES)[number];
/** tasks.metadata on a vendor_outreach task. */
export interface VendorOutreachTaskMetadata {
  campaignId: string;
  vendorId: string;
  goal: VendorOutreachGoal;
  outcome?: VendorOutreachOutcome;
  outcomeAt?: string;
  /** true when closed by the vendor sending a photo / PDF / link. */
  autoDone?: boolean;
  createdVia?: 'ui' | 'mcp';
  createdById?: string | null;
}

// ---------------------------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------------------------

export interface VendorVerdictResult {
  verdict: VendorVerdict;
  /** 0–1. */
  confidence: number;
  /** One line in English with the evidence. */
  reason: string;
  source: VendorVerdictSource;
}

// ---------------------------------------------------------------------------------------------
// Views returned by the new endpoints (contracts.md §3)
// ---------------------------------------------------------------------------------------------

export interface VendorMediaView {
  id: string;
  vendorId: string;
  offeringId: string | null;
  catalogueId: string | null;
  /** Readable link (signed / proxied) built at read time. */
  url: string | null;
  thumbUrl: string | null;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  source: VendorMediaSource;
  sourceRef: string | null;
  pageNumber: number | null;
  /** productName ?? aiProductName. */
  name: string | null;
  aiProductName: string | null;
  aiCaption: string | null;
  aiTags: string[];
  productName: string | null;
  caption: string | null;
  labelStatus: VendorMediaLabelStatus;
  embedded: boolean;
  embedError: string | null;
  createdAt: string;
}

export interface VendorCatalogueView {
  id: string;
  vendorId: string;
  kind: VendorCatalogueKind;
  url: string | null;
  fileName: string | null;
  status: VendorCatalogueRunStatus;
  pages: number | null;
  productsFound: number | null;
  photosFound: number | null;
  error: string | null;
  source: VendorCatalogueSource | null;
  createdAt: string;
  finishedAt: string | null;
}

/** POST /vendors/photo-search result row: vendors grouped, best first. */
export interface VendorPhotoSearchHit {
  vendorId: string;
  name: string;
  city: string | null;
  leadId: string;
  conversationId: string | null;
  /** Best (lowest distance → highest) score among this vendor's photos. */
  score: number;
  photos: Array<{ mediaId: string; thumbUrl: string | null; name: string | null; score: number; offeringId: string | null }>;
  /** Offerings linked to the matched photos (or the vendor's top offerings when none linked). */
  offerings: Array<{ id: string; rawName: string; rate: string | null; rateUnit: string | null; currency: string | null; quotedAt: string | null }>;
}

export interface VendorOutreachProgress {
  campaignId: string;
  total: number;
  done: number;
  open: number;
  outcomes: Record<VendorOutreachOutcome, number>;
  perAgent: Array<{
    userId: string;
    name: string | null;
    total: number;
    done: number;
    catalogueReceived: number;
    pending: number;
  }>;
}
