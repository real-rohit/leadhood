import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { and, asc, desc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  vendorCatalogues,
  vendorMedia,
  vendorOfferings,
  vendorProfiles,
  type VendorCatalogueStatus,
  type VendorKind,
  type VendorMediaRef,
  type VendorOfferingEvidence,
  type VendorOfferingSource,
  type VendorOfferingStatus,
  type VendorProfileSource,
  type VendorProfileStatus,
  type VendorVerdict,
  type VendorVerdictSource,
} from '../../core/database/schema/vendors.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { users } from '../../core/database/schema/users.js';
import { agentPhoneCallEvents } from '../../core/database/schema/agent_phone_call_events.js';
import { segmentPlaybooks } from '../../core/database/schema/business_rules.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { proformaInvoices } from '../../core/database/schema/documents.js';
import { toEvolutionCustomerPhone } from '../leads/utils/phone.util.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import type { LeadSource } from '../leads/utils/lead-source.util.js';
import type { LeadsService } from '../leads/leads.service.js';
import type { ProductsService } from '../products/products.service.js';
import type { VendorMediaService } from './vendor-media.service.js';
import type { VendorMediaQueryDto } from './dto/vendor-media.dto.js';
import type { VendorCatalogueService } from './vendor-catalogue.service.js';
import type { VendorVerdictService } from './vendor-verdict.service.js';
import type { VendorProfilerService } from './vendor-profiler.service.js';
import {
  VENDOR_LIST_THUMBS,
  VENDOR_MAX_ATTEMPTS,
  VENDOR_PROFILE_REQUESTED_EVENT,
  type VendorCatalogueView,
  type VendorListSort,
  type VendorMediaView,
  type VendorProfileRequestedEvent,
} from './vendor-suite.types.js';
import {
  decodeVendorCursor,
  encodeVendorCursor,
  groupDuplicates,
  mergeAiOffering,
  mergeEvidence,
  mergeMediaRefs,
  toCsv,
  utcDayStart,
} from './vendor-suite.util.js';
import { customerPurchases, leadStages, leads, leadStates, type LeadNurtureMeta } from '../../core/database/schema/leads.js';
import { recordAiMistake } from '../ai/utils/ai-mistakes.util.js';
import { buildSegmentCorrection, CORRECTION_MESSAGE_WINDOW } from '../nurture/utils/segment-correction.util.js';
import { pushRejected } from '../nurture/utils/segment-decision.util.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { LEAD_CONTEXT_CHANGED, type LeadContextChangedEvent } from '../ai/constants/lead-context-events.js';
import { nurtureSegments } from '../../core/database/schema/nurture.js';
import { productCategories, products } from '../../core/database/schema/products.js';
import {
  FUZZY_NAME_SIMILARITY,
  KEYWORD_RRF_WEIGHT,
  MIN_FUZZY_WORD_LENGTH,
  MIN_KEYWORD_LENGTH,
  ProductEmbeddingService,
} from '../products/product-embedding.service.js';
import { MAX_PRODUCT_TEXT_VECTOR_DISTANCE } from '../products/product-embed.constants.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { loadDemandVocabulary } from '../products/demand-vocabulary.query.js';
import {
  buildOfferingEmbedText,
  distinctiveWords,
  findVendorPhoneInText,
  lexicallyGrounded,
  normalizeOfferingName,
  normalizeRateUnit,
  parseOfferedRate,
  phoneKey,
  splitOfferingNames,
} from './vendor-offering-name.util.js';
import type {
  CreateVendorOfferingDto,
  RemoveVendorDto,
  UpdateVendorDto,
  UpdateVendorOfferingDto,
  UpdateVendorSuiteSettingsDto,
  VendorBulkActionDto,
  VendorExportQueryDto,
  VendorQueryDto,
  VendorReviewQueueDto,
} from './dto/vendor.dto.js';
import {
  VENDOR_DETECTED_EVENT,
  isVendorCustomerType,
  isVendorLabel,
  isVendorSegment,
  type VendorDetectedEvent,
} from './vendor-guard.js';

/** Org switches for the vendor suite (organizations.settings.vendorSuite). */
export interface VendorSuiteSettings {
  aiProcessing: boolean;
  photoMatch: boolean;
  vendorMatches: boolean;
  dailyPhotoLimit: number;
  dailyPageLimit: number;
  /** Default margin when a vendor product is published to the catalog (percent on the vendor rate + fixed amount). */
  defaultMarginPct: number;
  defaultMarginFixed: number;
  /** Products posted in an "Add vendor products" WhatsApp group go to our catalog at the default margin. */
  groupAutoCatalog: boolean;
  /** The AI asks a vendor, in their private chat, for the rate of products that have none (default on). */
  autoAskRates: boolean;
  usedToday: { photos: number; pages: number };
}
type StoredVendorSuiteSettings = Partial<Omit<VendorSuiteSettings, 'usedToday'>>;
const DEFAULT_SUITE_SETTINGS: Omit<VendorSuiteSettings, 'usedToday'> = {
  aiProcessing: true,
  photoMatch: true,
  vendorMatches: true,
  dailyPhotoLimit: 300,
  dailyPageLimit: 200,
  defaultMarginPct: 0,
  defaultMarginFixed: 0,
  groupAutoCatalog: false,
  autoAskRates: true,
};
const SUITE_SETTINGS_TTL_MS = 30_000;

import { MAX_MARGIN_PCT, marginNumber, catalogState, type CatalogState } from './vendor-margin.util.js';

export interface VendorActor {
  userId: string | null;
  role: string | null | undefined;
}
const MANAGER_ROLES = new Set(['owner', 'admin', 'manager', 'super_admin']);
export const VENDOR_MANAGER_ONLY = 'Only owners, admins and managers can do this.';
export const VENDOR_SETTINGS_ADMIN_ONLY = 'Only owners and admins can change vendor settings.';
export function assertVendorManager(actor: VendorActor): void {
  if (!MANAGER_ROLES.has(String(actor.role ?? ''))) throw new ForbiddenException(VENDOR_MANAGER_ONLY);
}

/** Vendor found by lead / phone (active or needs_check). */
export interface VendorRef {
  id: string;
  leadId: string;
  conversationId: string | null;
  company: string | null;
  status: VendorProfileStatus;
}

export interface VendorStats {
  vendors: number;
  withProducts: number;
  withPhotos: number;
  withCatalogue: number;
  needsReview: number;
  suggestedRemove: number;
  removed: number;
  draftOfferings: number;
  openOutreach: number;
  photos: number;
  photosPending: number;
}

export interface VendorListItem extends VendorView {
  photoCount: number;
  catalogueCount: number;
  offeringCount: number;
  thumbs: VendorMediaView[];
  latestRate: {
    offeringId: string;
    rawName: string;
    rate: string | null;
    rateUnit: string | null;
    currency: string | null;
    quotedAt: Date | null;
  } | null;
  matchScore?: number;
  hasChat: boolean;
}

export interface VendorDetail extends VendorListItem {
  media: VendorMediaView[];
  catalogues: VendorCatalogueView[];
  evidence: VendorEvidence & {
    calls: Array<{ at: Date | null; direction: string; durationSeconds: number | null; transcriptExcerpt: string | null }>;
  };
  tasks: Array<{
    id: string;
    title: string;
    status: string;
    dueAt: Date | null;
    assignedToId: string | null;
    assigneeName: string | null;
    taskType: string | null;
    campaignId: string | null;
    outcome: string | null;
  }>;
  duplicates: Array<{ id: string; name: string | null; phone: string | null; city: string | null }>;
  mergedFrom: Array<{ id: string; name: string | null }>;
}

/** Open task statuses (not done / skipped / on hold). */
const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'] as const;
/** Export caps. */
export const VENDOR_EXPORT_MAX = 5000;
/** Lead source for a lead created for a vendor phone, by profile source. */
const LEAD_SOURCE_FOR: Record<VendorProfileSource, LeadSource> = {
  chat: 'whatsapp',
  label: 'manual',
  customer_type: 'manual',
  group: 'manual',
  capture: 'web_capture',
  import: 'import',
  manual: 'manual',
};

/** One product / item the AI heard a vendor offer (record_vendor_offering tool item). */
export interface AiOfferingInput {
  name: string;
  grade?: string | null;
  sizes?: string | null;
  /** Any dimension / spec the industry uses (thickness, gauge, capacity…). */
  thickness?: string | null;
  quantity?: string | null;
  /** "₹110 per sqft", 110, "Rs 2500/ton", "$4 per box" … */
  rate?: string | number | null;
  rateUnit?: string | null;
  currency?: string | null;
  notes?: string | null;
  /** Category the source names ("Granite"); the catalog link may still set its own. */
  categoryLabel?: string | null;
  /** Per-item evidence / rate time (the profiler); overrides the ctx values. */
  evidence?: VendorOfferingEvidence | null;
  quotedAt?: Date | string | null;
  confidence?: number | null;
  source?: VendorOfferingSource | null;
}

export interface AiVendorContext {
  company?: string | null;
  contactName?: string | null;
  city?: string | null;
  website?: string | null;
  vendorKind?: VendorKind | null;
  sourceMessageId?: string | null;
  confidence?: number | null;
  media?: VendorMediaRef[];
  /** Where the facts came from (default 'ai'). */
  source?: VendorOfferingSource | null;
  evidence?: VendorOfferingEvidence | null;
  /** When the rate was said (message / call time). */
  quotedAt?: Date | string | null;
  /** Profile source when this call creates the profile. */
  profileSource?: VendorProfileSource | null;
}

export interface VendorOfferingView {
  id: string;
  rawName: string;
  normalizedKey: string;
  catalogProductId: string | null;
  catalogMatchScore: number | null;
  varietyKey: string | null;
  categoryId: string | null;
  categoryLabel: string | null;
  grade: string | null;
  sizes: string | null;
  thickness: string | null;
  quantity: string | null;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  notes: string | null;
  status: VendorOfferingStatus;
  confidence: number | null;
  mediaRefs: VendorMediaRef[];
  embedded: boolean;
  quotedAt: Date | null;
  evidence: VendorOfferingEvidence[];
  source: VendorOfferingSource | null;
  /** Photos in the library linked to this offering. */
  photoCount: number;
  /** Publish-to-catalog: margin last applied, the vendor rate it was made from, when, and the state now. */
  marginPct: string | null;
  marginFixed: string | null;
  catalogCost: string | null;
  catalogPublishedAt: Date | null;
  catalogState: CatalogState;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * What a reviewer (person or AI on MCP) needs to decide whether a contact really sells to us: the
 * lead's own words plus the CRM facts that contradict a vendor (a buying stage, purchases).
 */
export interface VendorEvidence {
  customerMessages: Array<{ at: Date; text: string }>;
  customerMessageCount: number;
  stage: string | null;
  customerType: string | null;
  purchases: number;
  leadCreatedAt: Date | null;
  /** The nurture summary's one-line "who is this" when the AI has written one. */
  who: string | null;
}

export interface VendorView {
  id: string;
  leadId: string;
  conversationId: string | null;
  leadName: string | null;
  company: string | null;
  contactName: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  phone: string | null;
  website: string | null;
  vendorKind: VendorKind;
  notes: string | null;
  mediaRefs: VendorMediaRef[];
  lastContactAt: Date | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  status: VendorProfileStatus;
  verdict: VendorVerdict | null;
  verdictConfidence: number | null;
  verdictReason: string | null;
  verdictSource: VendorVerdictSource | null;
  verdictAt: Date | null;
  source: VendorProfileSource | null;
  aiSummary: string | null;
  aiSummaryEditedAt: Date | null;
  aiCategories: string[];
  catalogueStatus: VendorCatalogueStatus;
  catalogueReceivedAt: Date | null;
  mergedIntoId: string | null;
  profiledAt: Date | null;
  profileError: string | null;
  offerings: VendorOfferingView[];
  evidence?: VendorEvidence;
}

/** A profile shown on the default lists: not removed, not merged away. */
const profileVisible = sql`(${vendorProfiles.status} <> 'removed' and ${vendorProfiles.mergedIntoId} is null)`;
const leadAlive = sql`exists (select 1 from ${leads} l0 where l0.id = ${vendorProfiles.leadId} and l0.deleted_at is null)`;

/** "Nothing recorded yet" test: at least one offering that was not rejected. */
const usableOfferingExists = sql`exists (select 1 from ${vendorOfferings} o where o.vendor_id = ${vendorProfiles.id} and o.status <> 'rejected')`;
const draftOfferingExists = sql`exists (select 1 from ${vendorOfferings} o where o.vendor_id = ${vendorProfiles.id} and o.status = 'ai_draft')`;

export interface SupplierMatch {
  vendorId: string;
  company: string | null;
  contactName: string | null;
  city: string | null;
  phone: string | null;
  leadId: string;
  conversationId: string | null;
  offeringId: string;
  offeringName: string;
  rate: string | null;
  rateUnit: string | null;
  currency: string | null;
  status: VendorOfferingStatus;
  /** Fused relevance (Reciprocal Rank Fusion of keyword, semantic and same-variety signals). */
  score: number;
  /** name = the ask and the offering share a distinctive product word (not a category / colour / filler). */
  matchedBy: Array<'keyword' | 'semantic' | 'variety' | 'name'>;
}

/**
 * A product hybrid-search hit is a candidate for the offering's catalog link only when its fused score
 * shows a keyword-side hit (KEYWORD_RRF_WEIGHT=2 → ≥ 2/61; vector-only ≤ 1/61). The keyword side also
 * fires on trigram similarity and variety descriptions ("tent" ~ Ten Brown, "kitchen" in a profile),
 * so the candidate is then verified with `lexicallyGrounded` — a shared distinctive product word.
 */
const CATALOG_LINK_MIN_SCORE = 1.5 / 61;
const CATALOG_LINK_CANDIDATES = 5;
/** catalog_match_score = 0 means "checked, no grounded match" (so the self-heal does not retry). */
const CATALOG_NO_MATCH = 0;
const RRF_K = 60;
/** Same-variety link is the strongest signal — worth more than a top keyword rank. */
const VARIETY_BONUS = 3 / (RRF_K + 1);
/**
 * A shared distinctive word ("toranto" in "Toranto 2 cm") is worth a top keyword rank on its own, so a
 * product name beats offerings that merely share the category word ("marble") with the ask. Same idea
 * as `lexicallyGrounded` for catalog links.
 */
const DISTINCTIVE_WORD_BONUS = 2 / (RRF_K + 1);
/** Fuzzy-name weight of a category / colour / qualifier word of this org (vs 1.0 for a product word). */
const VOCAB_WORD_WEIGHT = 0.3;
const PHONE_CACHE_TTL_MS = 5 * 60_000;
/** Self-heal: link + embed offerings that are still pending (backfill rows, failed AI calls). */
const SELF_HEAL_INTERVAL_MS = 5 * 60_000;

/**
 * A JS array inside a drizzle `sql` template expands to a parenthesised list "($1, $2)" — fine for
 * `IN`, invalid as an array. Build an explicit ARRAY[...] for `= ANY(...)` / `unnest(...)`.
 */
function sqlArray(values: readonly string[], type: 'text' | 'uuid') {
  if (!values.length) return sql.raw(`'{}'::${type}[]`);
  return sql`ARRAY[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::${sql.raw(type)}[]`;
}
const SELF_HEAL_FIRST_DELAY_MS = 60_000;
/** Lead-field keys that name what a vendor SELLS (vendor-only; not the buyer `material` role). */
const VENDOR_SUPPLY_KEYS = ['vendorMaterialOffered', 'vendorProductOffered', 'productOffered', 'product_offered'];
/** Postgres twin of vendor-guard.ts VENDOR_LABEL_RE ("Type: Vendor", "Supplier", "Vendor / Supplier"). */
const VENDOR_LABEL_SQL_RE = '^\\s*(type\\s*:\\s*)?(vendor|sup{1,2}lier)s?\\y';
const SELF_HEAL_BATCH = 40;

/** The org's AI spend cap stopped the call (not a failed try; never retried right away). */
export function isSpendCapError(err: unknown): boolean {
  return err instanceof AiSpendCapExceededError || (err as { name?: string } | null)?.name === 'AiSpendCapExceededError';
}

const clean = (v: unknown, max = 255): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

/**
 * Vendors / suppliers: who sells what (docs/future-plans/vendor-segment-audit-2026-10-12.md §5).
 *
 * Rows are created by the AI in collect mode (record_vendor_offering), by the backfill script and by
 * the Vendors page; the team confirms or rejects AI drafts. Matching reuses the product-discovery
 * engine: the offering is linked to the catalog through `hybridSearchByText`, embedded with the same
 * text model as products, and "who can supply X?" fuses full-text, trigram and vector ranks (RRF)
 * over vendor_offerings exactly like products do. No industry word lists anywhere.
 */
@Injectable()
export class VendorsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VendorsService.name);
  private readonly phoneCache = new Map<string, { keys: Set<string>; at: number }>();
  private selfHealTimer: NodeJS.Timeout | null = null;
  private selfHealRunning = false;
  private readonly suiteSettingsCache = new Map<string, { value: Omit<VendorSuiteSettings, 'usedToday'>; at: number }>();

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings: ProductEmbeddingService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // Sibling suite services are looked up lazily (they inject this service; no constructor cycle).
  private async mediaService(): Promise<VendorMediaService | null> {
    try {
      const { VendorMediaService: Cls } = await import('./vendor-media.service.js');
      return this.moduleRef.get(Cls, { strict: false });
    } catch {
      return null;
    }
  }

  private async catalogueService(): Promise<VendorCatalogueService | null> {
    try {
      const { VendorCatalogueService: Cls } = await import('./vendor-catalogue.service.js');
      return this.moduleRef.get(Cls, { strict: false });
    } catch {
      return null;
    }
  }

  private async verdictService(): Promise<VendorVerdictService> {
    const { VendorVerdictService: Cls } = await import('./vendor-verdict.service.js');
    return this.moduleRef.get(Cls, { strict: false });
  }

  private async profilerService(): Promise<VendorProfilerService> {
    const { VendorProfilerService: Cls } = await import('./vendor-profiler.service.js');
    return this.moduleRef.get(Cls, { strict: false });
  }

  private async productsService(): Promise<ProductsService | null> {
    try {
      const { ProductsService: Cls } = await import('../products/products.service.js');
      return this.moduleRef.get(Cls, { strict: false });
    } catch {
      return null;
    }
  }

  /**
   * Catalog products made from these offerings (publish to catalog with a margin) go inactive, so the
   * AI and the team stop offering a product no vendor supplies any more. Only products made from the
   * offering itself (metadata.vendorOfferingId); a real stock match is never touched. Never throws.
   */
  async deactivateCatalogProducts(
    organizationId: string,
    where: { offeringIds?: string[]; vendorIds?: string[] },
  ): Promise<number> {
    const offeringIds = (where.offeringIds || []).filter(Boolean);
    const vendorIds = (where.vendorIds || []).filter(Boolean);
    if (!offeringIds.length && !vendorIds.length) return 0;
    try {
      const rows = await this.db
        .select({ id: vendorOfferings.id, productId: vendorOfferings.catalogProductId })
        .from(vendorOfferings)
        .where(
          and(
            eq(vendorOfferings.organizationId, organizationId),
            offeringIds.length ? inArray(vendorOfferings.id, offeringIds) : inArray(vendorOfferings.vendorId, vendorIds),
          ),
        );
      const linked = rows.filter((r): r is { id: string; productId: string } => !!r.productId);
      if (!linked.length) return 0;
      const live = await this.db
        .select({ id: products.id, metadata: products.metadata })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            inArray(products.id, linked.map((r) => r.productId)),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        );
      const madeFrom = new Map(linked.map((r) => [r.productId, r.id]));
      const svc = await this.productsService();
      let n = 0;
      for (const p of live) {
        if ((p.metadata as Record<string, unknown> | null)?.vendorOfferingId !== madeFrom.get(p.id)) continue;
        if (svc) {
          await svc.update(organizationId, p.id, { isActive: false }, { userId: null, via: 'system' });
        } else {
          await this.db
            .update(products)
            .set({ isActive: false, deactivatedAt: new Date(), updatedAt: new Date() })
            .where(eq(products.id, p.id));
        }
        n++;
      }
      return n;
    } catch (err) {
      this.logger.warn(`vendor catalog products not deactivated: ${String(err)}`);
      return 0;
    }
  }

  private async leadsService(): Promise<LeadsService> {
    const { LeadsService: Cls } = await import('../leads/leads.service.js');
    return this.moduleRef.get(Cls, { strict: false });
  }

  /** Drop the cached vendor phone list (after a phone / status change). */
  forgetPhoneCache(organizationId: string): void {
    this.phoneCache.delete(organizationId);
  }

  /**
   * Pending offerings (no catalog link yet, or no embedding — backfilled rows, or an AI call that
   * failed mid-chat) get enriched in the background, same switch as the other workers.
   */
  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    const tick = () => {
      void this.ensureProfilesForLabelledVendors()
        .catch((err: any) => this.logger.warn(`[vendors] labelled-vendor sweep failed: ${err?.message || err}`))
        .then(() => this.enrichPendingAll())
        .catch((err: any) => this.logger.warn(`[vendors] self-heal failed: ${err?.message || err}`));
    };
    this.selfHealTimer = setInterval(tick, SELF_HEAL_INTERVAL_MS);
    setTimeout(tick, SELF_HEAL_FIRST_DELAY_MS).unref?.();
    this.selfHealTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.selfHealTimer) clearInterval(this.selfHealTimer);
  }

  /**
   * One batch of pending offerings across orgs. Never overlaps itself. A row is tried at most
   * VENDOR_MAX_ATTEMPTS times (enrich_attempts, error kept in enrich_error); an org at its AI
   * spend cap is skipped for the rest of the batch (the cap is not a failed try).
   */
  async enrichPendingAll(): Promise<number> {
    if (this.selfHealRunning) return 0;
    this.selfHealRunning = true;
    try {
      const rows = await this.db
        .select({ id: vendorOfferings.id, organizationId: vendorOfferings.organizationId })
        .from(vendorOfferings)
        .where(
          and(
            or(isNull(vendorOfferings.embeddedAt), isNull(vendorOfferings.catalogMatchScore))!,
            sql`${vendorOfferings.enrichAttempts} < ${VENDOR_MAX_ATTEMPTS}`,
            ne(vendorOfferings.status, 'rejected'),
          ),
        )
        .orderBy(asc(vendorOfferings.enrichAttempts), desc(vendorOfferings.updatedAt))
        .limit(SELF_HEAL_BATCH);
      let done = 0;
      const capped = new Set<string>();
      for (const r of rows) {
        if (capped.has(r.organizationId)) continue;
        const res = await this.enrichOffering(r.organizationId, r.id);
        if (res === 'spend_cap') capped.add(r.organizationId);
        else done++;
      }
      if (done) this.logger.log(`[vendors] self-heal enriched ${done} offering(s)`);
      return done;
    } finally {
      this.selfHealRunning = false;
    }
  }

  // ── Profiles ────────────────────────────────────────────────────────────────────────────────

  /**
   * A lead became a vendor without an AI reply (a person added the "Type: Vendor" / "Supplier" label
   * or set the Vendor / Supplier customer type — the AI is then off, so record_vendor_offering never
   * runs). Make sure it is on the vendor list: profile seeded from the lead (company, contact, phone,
   * city), the photos they sent in chat as evidence, and draft offerings from what the lead's own
   * vendor fields already say. Then the vendor check + profiler run (debounced).
   */
  @OnEvent(VENDOR_DETECTED_EVENT, { async: true })
  async onVendorDetected(evt: VendorDetectedEvent): Promise<void> {
    if (!evt?.organizationId || !evt?.leadId) return;
    try {
      const profile = await this.ensureVendorFromLead(
        evt.organizationId,
        evt.leadId,
        evt.via === 'customer_type' ? 'customer_type' : 'label',
      );
      if (profile && profile.status !== 'removed') this.requestProfileEvent(evt.organizationId, profile.id, 'message');
    } catch (err: any) {
      this.logger.warn(`[vendors] auto profile for lead ${evt.leadId} (${evt.via}) failed: ${err?.message || err}`);
    }
  }

  /** Fire-and-forget profiler request (the profiler debounces and checks the org switch). */
  private requestProfileEvent(organizationId: string, vendorId: string, reason: VendorProfileRequestedEvent['reason']) {
    const evt: VendorProfileRequestedEvent = { organizationId, vendorId, reason };
    try {
      this.events?.emit(VENDOR_PROFILE_REQUESTED_EVENT, evt);
    } catch {
      /* listeners never break the caller */
    }
  }

  /** Profile + chat photos + drafts from vendor-specific lead fields. Idempotent. */
  async ensureVendorFromLead(organizationId: string, leadId: string, source: VendorProfileSource = 'label') {
    const [lead] = await this.db
      .select({ conversationId: leads.conversationId, facts: leadStates.facts })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId), isNull(leads.deletedAt)))
      .limit(1);
    if (!lead) return null;

    const media: VendorMediaRef[] = [];
    if (lead.conversationId) {
      const rows = await this.db
        .select({ id: messages.id, metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, lead.conversationId),
            eq(messages.senderType, 'customer'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
            sql`${messages.metadata}->>'mediaType' in ('image', 'video', 'document')`,
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(20);
      for (const r of rows) {
        const m = (r.metadata || {}) as Record<string, unknown>;
        const storageKey = typeof m.storageKey === 'string' ? m.storageKey : undefined;
        const url = typeof m.mediaUrl === 'string' && /^https?:\/\//i.test(m.mediaUrl) ? m.mediaUrl : undefined;
        if (!storageKey && !url) continue;
        media.push({ url, storageKey, mediaType: typeof m.mediaType === 'string' ? m.mediaType : undefined, messageId: r.id });
      }
    }

    const profile = await this.ensureProfileForLead(organizationId, leadId, { media, source });
    // People decided: a removed profile gets no new drafts.
    if (profile.status === 'removed') return profile;

    // Only fields that are explicitly about the vendor's supply (never the buyer `material` role,
    // which old buyer flows filled with our own template-offer products).
    const facts = (lead.facts || {}) as Record<string, unknown>;
    const offered = VENDOR_SUPPLY_KEYS.map((k) => clean(facts[k], 1000)).find(Boolean);
    if (offered) {
      await this.recordOfferingsFromAi(
        organizationId,
        leadId,
        splitOfferingNames(offered).map((name) => ({
          name,
          quantity: clean(facts.availableQuantity, 1000),
          sizes: clean(facts.sizesAvailable, 1000),
          grade: clean(facts.vendorQualityGrade ?? facts.qualityGrade, 64),
          rate: clean(facts.offeredRate, 100),
        })),
        { source: 'ai' },
      ).catch((err: any) => this.logger.warn(`[vendors] draft offerings for lead ${leadId} failed: ${err?.message || err}`));
    }
    return profile;
  }

  /**
   * Leads that should be vendors but have no profile yet (the sweep). Rules (plan §A.1):
   *  - open leads only, not deleted;
   *  - a chat label / lead tag "Type: Vendor" / "Supplier", OR a vendor customer type (collect mode,
   *    or a type named vendor / supplier);
   *  - the newest lead per chat only;
   *  - no profile yet on this chat or on this phone (last 10 digits) — any status, so a removed
   *    profile ("people decided") is never re-created;
   *  - deduped by phone inside the batch.
   */
  async findVendorSweepCandidates(
    opts: { organizationId?: string | null; limit?: number } = {},
  ): Promise<Array<{ leadId: string; organizationId: string; source: 'label' | 'customer_type'; phoneKey: string | null }>> {
    const re = VENDOR_LABEL_SQL_RE;
    const limit = Math.max(1, Math.min(5000, opts.limit ?? 50));
    const orgFilter = opts.organizationId ? sql`AND l.organization_id = ${opts.organizationId}` : sql``;
    const rows = (await this.db.execute(sql`
      WITH vendor_types AS (
        SELECT s.id
        FROM nurture_segments s
        LEFT JOIN segment_playbooks sp
          ON sp.segment_id = s.id AND sp.organization_id = s.organization_id AND sp.is_active = true
        WHERE sp.mode = 'collect' OR s.label ~* 'vendor|suppl|supl' OR s.slug ~* 'vendor|suppl|supl'
      ),
      cand AS (
        SELECT l.id, l.organization_id, l.conversation_id, l.created_at, l.updated_at,
          right(regexp_replace(coalesce(l.phone, c.customer_phone, ''), '[^0-9]', '', 'g'), 10) AS pk,
          CASE
            WHEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(l.tags) = 'array' THEN l.tags ELSE '[]'::jsonb END) t WHERE t ~* ${re})
              OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(c.labels) = 'array' THEN c.labels ELSE '[]'::jsonb END) t WHERE t ~* ${re})
            THEN 'label' ELSE 'customer_type'
          END AS src
        FROM leads l
        LEFT JOIN conversations c ON c.id = l.conversation_id
        WHERE l.deleted_at IS NULL AND l.is_open = true ${orgFilter}
          AND (
            EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(l.tags) = 'array' THEN l.tags ELSE '[]'::jsonb END) t WHERE t ~* ${re})
            OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(c.labels) = 'array' THEN c.labels ELSE '[]'::jsonb END) t WHERE t ~* ${re})
            OR l.segment_id IN (SELECT id FROM vendor_types)
          )
      ),
      newest AS (
        SELECT DISTINCT ON (coalesce(conversation_id::text, id::text)) *
        FROM cand
        ORDER BY coalesce(conversation_id::text, id::text), created_at DESC
      )
      SELECT n.id, n.organization_id, n.src, n.pk
      FROM newest n
      WHERE NOT EXISTS (SELECT 1 FROM vendor_profiles vp WHERE vp.lead_id = n.id)
        AND NOT EXISTS (
          SELECT 1 FROM vendor_profiles vp
          JOIN leads l2 ON l2.id = vp.lead_id
          WHERE vp.organization_id = n.organization_id
            AND (
              (n.conversation_id IS NOT NULL AND l2.conversation_id = n.conversation_id)
              OR (length(n.pk) = 10 AND (
                right(regexp_replace(coalesce(vp.phone, ''), '[^0-9]', '', 'g'), 10) = n.pk
                OR right(regexp_replace(coalesce(l2.phone, ''), '[^0-9]', '', 'g'), 10) = n.pk
              ))
            )
        )
      ORDER BY n.updated_at DESC
      LIMIT ${limit}
    `)) as unknown as Array<{ id: string; organization_id: string; src: 'label' | 'customer_type'; pk: string | null }>;
    const seen = new Set<string>();
    const out: Array<{ leadId: string; organizationId: string; source: 'label' | 'customer_type'; phoneKey: string | null }> = [];
    for (const r of rows) {
      const pk = r.pk && r.pk.length === 10 ? r.pk : null;
      if (pk) {
        const key = `${r.organization_id}:${pk}`;
        if (seen.has(key)) continue;
        seen.add(key);
      }
      out.push({ leadId: r.id, organizationId: r.organization_id, source: r.src === 'label' ? 'label' : 'customer_type', phoneKey: pk });
    }
    return out;
  }

  /**
   * The sweep: profiles for the candidates above. It does not start AI work by itself (the one-time
   * backfill script runs the vendor check + profiler with a dry-run first); a swept vendor is
   * profiled when its next message, photo or call arrives.
   */
  async ensureProfilesForLabelledVendors(limit = 50, organizationId: string | null = null): Promise<number> {
    const rows = await this.findVendorSweepCandidates({ organizationId, limit });
    let made = 0;
    for (const r of rows) {
      try {
        if (await this.ensureVendorFromLead(r.organizationId, r.leadId, r.source)) made++;
      } catch (err: any) {
        this.logger.warn(`[vendors] sweep profile for lead ${r.leadId} failed: ${err?.message || err}`);
      }
    }
    if (made) this.logger.log(`[vendors] created ${made} vendor profile(s) for labelled / typed vendor chats`);
    return made;
  }

  /**
   * The vendor profile for a lead, created on first use. Non-empty patch values fill empty columns.
   * Never changes the status: a removed profile stays removed (people decided).
   */
  async ensureProfileForLead(
    organizationId: string,
    leadId: string,
    patch: Partial<Pick<AiVendorContext, 'company' | 'contactName' | 'city' | 'website' | 'vendorKind'>> & {
      media?: VendorMediaRef[];
      source?: VendorProfileSource | null;
    } = {},
  ) {
    const [lead] = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        phone: leads.phone,
        company: leads.company,
        facts: leadStates.facts,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId), isNull(leads.deletedAt)))
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');

    const facts = (lead.facts || {}) as Record<string, unknown>;
    const seeded = {
      company: clean(patch.company) ?? clean(lead.company) ?? clean(facts.companyName) ?? clean(facts.company),
      contactName: clean(patch.contactName) ?? clean(facts.contact_name) ?? clean(lead.name),
      city: clean(patch.city) ?? clean(facts.vendorCity) ?? clean(facts.companyCity) ?? clean(facts.city),
      website: clean(patch.website, 500) ?? clean(facts.website, 500),
      phone: clean(lead.phone, 50),
    };

    const [existing] = await this.db
      .select()
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.leadId, leadId)))
      .limit(1);

    if (!existing) {
      const [row] = await this.db
        .insert(vendorProfiles)
        .values({
          organizationId,
          leadId,
          ...seeded,
          vendorKind: patch.vendorKind ?? 'goods',
          mediaRefs: mergeMediaRefs([], patch.media ?? [], 50),
          lastContactAt: new Date(),
          source: patch.source ?? null,
        })
        .onConflictDoNothing()
        .returning();
      this.phoneCache.delete(organizationId);
      if (row) return row;
    }

    const current =
      existing ??
      (
        await this.db
          .select()
          .from(vendorProfiles)
          .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.leadId, leadId)))
          .limit(1)
      )[0];

    const update: Partial<typeof vendorProfiles.$inferInsert> = { lastContactAt: new Date(), updatedAt: new Date() };
    if (!current.company && seeded.company) update.company = seeded.company;
    if (!current.contactName && seeded.contactName) update.contactName = seeded.contactName;
    if (!current.city && seeded.city) update.city = seeded.city;
    if (!current.website && seeded.website) update.website = seeded.website;
    if (!current.phone && seeded.phone) update.phone = seeded.phone;
    if (!current.source && patch.source) update.source = patch.source;
    if (patch.vendorKind && current.vendorKind === 'goods' && patch.vendorKind !== 'goods') {
      update.vendorKind = patch.vendorKind;
    }
    if (patch.media?.length) {
      const merged = mergeMediaRefs(current.mediaRefs, patch.media, 50);
      if (merged.length !== current.mediaRefs.length || merged[0] !== current.mediaRefs[0]) update.mediaRefs = merged;
    }
    const [row] = await this.db
      .update(vendorProfiles)
      .set(update)
      .where(eq(vendorProfiles.id, current.id))
      .returning();
    return row;
  }

  /**
   * Called by the AI's record_vendor_offering tool, the profiler, capture and catalogue reading.
   * Each item becomes one offering (a comma list in a single name is split), then each offering is
   * linked to the catalog and embedded. Re-recording the same name follows mergeAiOffering: people's
   * edits win (a confirmed / reviewed row only gains evidence), drafts get empty fields filled and a
   * NEWER rate. Evidence and media are merged without duplicates. A removed profile gets nothing.
   */
  async recordOfferingsFromAi(
    organizationId: string,
    leadId: string,
    items: AiOfferingInput[],
    ctx: AiVendorContext = {},
  ): Promise<{ vendorId: string; company: string | null; recorded: string[]; skipped: string[] }> {
    const profile = await this.ensureProfileForLead(organizationId, leadId, {
      company: ctx.company,
      contactName: ctx.contactName,
      city: ctx.city,
      website: ctx.website,
      vendorKind: ctx.vendorKind ?? undefined,
      media: ctx.media,
      source: ctx.profileSource ?? undefined,
    });
    if (profile.status === 'removed') {
      return { vendorId: profile.id, company: profile.company, recorded: [], skipped: items.map((i) => String(i?.name ?? '')) };
    }

    const recorded: string[] = [];
    const skipped: string[] = [];
    const expanded: AiOfferingInput[] = [];
    for (const item of items.slice(0, 20)) {
      const names = splitOfferingNames(item?.name);
      if (!names.length) {
        skipped.push(String(item?.name ?? ''));
        continue;
      }
      for (const name of names) expanded.push({ ...item, name });
    }

    const toDate = (v: Date | string | null | undefined): Date | null => {
      if (!v) return null;
      const d = v instanceof Date ? v : new Date(v);
      return Number.isFinite(d.getTime()) ? d : null;
    };

    const touched: string[] = [];
    for (const item of expanded.slice(0, 20)) {
      const n = normalizeOfferingName(item.name);
      if (!n) {
        skipped.push(item.name);
        continue;
      }
      const parsedRate = parseOfferedRate(item.rate);
      const rate = parsedRate.rate !== null ? String(parsedRate.rate) : null;
      const evidence = item.evidence ?? ctx.evidence ?? null;
      const quotedAt = toDate(item.quotedAt ?? ctx.quotedAt) ?? (rate !== null ? new Date() : null);
      const incoming = {
        grade: clean(item.grade, 64),
        sizes: clean(item.sizes, 1000),
        thickness: clean(item.thickness, 128),
        quantity: clean(item.quantity, 1000),
        rate,
        rateUnit: normalizeRateUnit(item.rateUnit) ?? parsedRate.rateUnit,
        currency: clean(item.currency, 8)?.toUpperCase() ?? parsedRate.currency,
        notes: clean(item.notes, 2000),
        categoryLabel: clean(item.categoryLabel, 120),
        quotedAt,
        evidence,
        mediaRefs: mergeMediaRefs([], ctx.media ?? []),
        sourceMessageId: ctx.sourceMessageId ?? null,
        confidence: item.confidence ?? ctx.confidence ?? null,
      };
      const [inserted] = await this.db
        .insert(vendorOfferings)
        .values({
          organizationId,
          vendorId: profile.id,
          rawName: n.rawName,
          normalizedKey: n.normalizedKey,
          grade: incoming.grade,
          sizes: incoming.sizes,
          thickness: incoming.thickness,
          quantity: incoming.quantity,
          rate: incoming.rate,
          rateUnit: incoming.rateUnit,
          currency: incoming.currency,
          notes: incoming.notes,
          categoryLabel: incoming.categoryLabel,
          sourceMessageId: incoming.sourceMessageId,
          mediaRefs: incoming.mediaRefs,
          confidence: incoming.confidence,
          status: 'ai_draft' as VendorOfferingStatus,
          quotedAt: incoming.quotedAt,
          evidence: mergeEvidence([], [evidence]),
          source: item.source ?? ctx.source ?? 'ai',
        })
        .onConflictDoNothing()
        .returning({ id: vendorOfferings.id });
      if (inserted) {
        touched.push(inserted.id);
        recorded.push(n.rawName);
        continue;
      }
      const [current] = await this.db
        .select()
        .from(vendorOfferings)
        .where(and(eq(vendorOfferings.vendorId, profile.id), eq(vendorOfferings.normalizedKey, n.normalizedKey)))
        .limit(1);
      if (!current) {
        skipped.push(n.rawName);
        continue;
      }
      const patch = mergeAiOffering(current, incoming);
      if (Object.keys(patch).length) {
        await this.db
          .update(vendorOfferings)
          .set({ ...patch, updatedAt: new Date() })
          .where(eq(vendorOfferings.id, current.id));
      }
      touched.push(current.id);
      recorded.push(n.rawName);
    }

    // Catalog link + embedding for anything not yet enriched. Failures never fail the reply.
    await Promise.allSettled(touched.map((id) => this.enrichOffering(organizationId, id)));

    if (recorded.length) {
      this.logger.log(
        `[vendors] lead=${leadId} vendor=${profile.id} recorded ${recorded.length} offering(s): ${recorded.join(' | ')}`,
      );
    }
    return { vendorId: profile.id, company: profile.company, recorded, skipped };
  }

  // ── Enrichment: catalog link + embedding (the product-discovery engine) ─────────────────────

  /**
   * Links an offering to the catalog through the same hybrid search the AI uses to find products
   * (`hybridSearchByText`: full-text + trigram + text/image vectors, RRF), accepting only a lexically
   * grounded hit (see CATALOG_LINK_MIN_SCORE), and stores the offering's text embedding in the
   * catalog's embedding space so customer asks can be matched semantically. Idempotent; `force`
   * recomputes an existing link/embedding.
   */
  async enrichOffering(
    organizationId: string,
    offeringId: string,
    force = false,
  ): Promise<'done' | 'failed' | 'spend_cap' | 'missing'> {
    const [o] = await this.db
      .select({
        id: vendorOfferings.id,
        rawName: vendorOfferings.rawName,
        grade: vendorOfferings.grade,
        sizes: vendorOfferings.sizes,
        thickness: vendorOfferings.thickness,
        notes: vendorOfferings.notes,
        categoryLabel: vendorOfferings.categoryLabel,
        catalogProductId: vendorOfferings.catalogProductId,
        catalogMatchScore: vendorOfferings.catalogMatchScore,
        catalogPublishedAt: vendorOfferings.catalogPublishedAt,
        embeddedAt: vendorOfferings.embeddedAt,
      })
      .from(vendorOfferings)
      .where(and(eq(vendorOfferings.organizationId, organizationId), eq(vendorOfferings.id, offeringId)))
      .limit(1);
    if (!o) return 'missing';

    const patch: Partial<typeof vendorOfferings.$inferInsert> = {};
    const st = { failure: null as string | null, capped: false };
    const noteError = (step: string, err: any) => {
      if (isSpendCapError(err)) st.capped = true;
      st.failure = `${step}: ${String(err?.message || err).slice(0, 300)}`;
    };

    // null score = never checked; 0 = checked, nothing grounded; >0 = linked.
    // A product published to the catalog keeps its link: the search must not re-point or clear it.
    if (!o.catalogPublishedAt && (force || o.catalogMatchScore === null)) {
      try {
        const link = await this.linkToCatalog(organizationId, o.rawName);
        if (link) {
          patch.catalogProductId = link.productId;
          patch.catalogMatchScore = link.score;
          patch.varietyKey = link.varietyKey;
          patch.categoryId = link.categoryId;
          patch.categoryLabel = link.categoryLabel;
        } else {
          patch.catalogProductId = null;
          patch.catalogMatchScore = CATALOG_NO_MATCH;
          if (force) {
            patch.varietyKey = null;
            patch.categoryId = null;
            patch.categoryLabel = null;
          }
        }
      } catch (err: any) {
        this.logger.warn(`[vendors] catalog link failed for ${offeringId}: ${err?.message || err}`);
        noteError('catalog link', err);
      }
    }

    if (!st.capped && (force || !o.embeddedAt)) {
      try {
        const text = buildOfferingEmbedText({ ...o, categoryLabel: patch.categoryLabel ?? o.categoryLabel });
        const embedding = await this.embedText(organizationId, text);
        if (embedding?.length) {
          patch.embedding = embedding;
          patch.embeddedAt = new Date();
        } else if (!st.failure) {
          st.failure = 'embedding: empty result';
        }
      } catch (err: any) {
        this.logger.warn(`[vendors] embedding failed for ${offeringId}: ${err?.message || err}`);
        noteError('embedding', err);
      }
    }

    // A failed try is counted (the self-heal stops at VENDOR_MAX_ATTEMPTS); the spend cap is not a
    // failed try — the error is kept and the row waits for the cap to clear.
    if (st.failure) {
      patch.enrichError = st.failure;
      if (!st.capped) patch.enrichAttempts = sql`${vendorOfferings.enrichAttempts} + 1` as unknown as number;
    } else if (Object.keys(patch).length) {
      patch.enrichError = null;
      if (force) patch.enrichAttempts = 0;
    }

    if (Object.keys(patch).length) {
      await this.db
        .update(vendorOfferings)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(vendorOfferings.id, offeringId));
    }
    return st.capped ? 'spend_cap' : st.failure ? 'failed' : 'done';
  }

  /**
   * The catalog product an offering name (or a customer ask) denotes: the best hybrid-search hit with
   * a keyword-side score that also shares a distinctive product word with the text. Null otherwise.
   */
  private async linkToCatalog(
    organizationId: string,
    name: string,
  ): Promise<{ productId: string; score: number; varietyKey: string | null; categoryId: string | null; categoryLabel: string | null } | null> {
    const hits = (await this.embeddings.hybridSearchByText(organizationId, name, { limit: CATALOG_LINK_CANDIDATES }))
      .filter((h) => h.rrfScore >= CATALOG_LINK_MIN_SCORE);
    if (!hits.length) return null;
    const [rows, vocab] = await Promise.all([
      this.db
        .select({
          id: products.id,
          name: products.name,
          // products.variety_key is a generated column (migration 0127), not in the drizzle schema.
          varietyKey: sql<string | null>`${products}.variety_key`,
          categoryId: products.categoryId,
          categoryName: productCategories.name,
        })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(and(eq(products.organizationId, organizationId), inArray(products.id, hits.map((h) => h.productId)))),
      loadDemandVocabulary(this.dbService, organizationId),
    ]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const hit of hits) {
      const p = byId.get(hit.productId);
      if (!p) continue;
      if (!lexicallyGrounded(name, `${p.name} ${p.varietyKey ?? ''}`, vocab)) continue;
      return {
        productId: p.id,
        score: hit.rrfScore,
        varietyKey: p.varietyKey ?? null,
        categoryId: p.categoryId ?? null,
        categoryLabel: p.categoryName ? p.categoryName.slice(0, 120) : null,
      };
    }
    return null;
  }

  /** Same embedding space as product text vectors (multimodal text embed, text-embed fallback). */
  private async embedText(organizationId: string, text: string): Promise<number[] | null> {
    const q = text.trim().slice(0, 2000);
    if (!q) return null;
    try {
      return await this.aiCore.generateMultimodalEmbedding(organizationId, { text: q });
    } catch (err: any) {
      this.logger.warn(`[vendors] multimodal embed failed, text fallback: ${err?.message || err}`);
      return this.aiCore.generateEmbedding(organizationId, q);
    }
  }

  /** Re-link and re-embed offerings (after the backfill, or a catalog change). */
  async reindexOfferings(organizationId: string, opts: { force?: boolean; limit?: number } = {}) {
    const limit = Math.min(500, Math.max(1, opts.limit ?? 200));
    const rows = await this.db
      .select({ id: vendorOfferings.id })
      .from(vendorOfferings)
      .where(
        and(
          eq(vendorOfferings.organizationId, organizationId),
          opts.force
            ? sql`true`
            : or(isNull(vendorOfferings.embeddedAt), isNull(vendorOfferings.catalogMatchScore))!,
        ),
      )
      .orderBy(desc(vendorOfferings.updatedAt))
      .limit(limit);
    let done = 0;
    for (const r of rows) {
      await this.enrichOffering(organizationId, r.id, !!opts.force);
      done++;
    }
    return { processed: done, remaining: rows.length === limit ? 'maybe more — run again' : 0 };
  }

  // ── Reads ───────────────────────────────────────────────────────────────────────────────────

  /**
   * WHERE parts for the list / export / outreach filters. Always: this org, lead not deleted.
   * Tab all (default) hides removed and merged profiles, unless `status` asks for a profile status.
   * `product` runs the hybrid supplier match; its vendor order is returned as `rankedIds`.
   */
  async listConditions(
    organizationId: string,
    q: VendorQueryDto,
  ): Promise<{ conditions: SQL[]; rankedIds: string[] | null; scores: Map<string, number> | null; empty: boolean }> {
    const conditions: SQL[] = [eq(vendorProfiles.organizationId, organizationId)];
    const offeringStatuses = ['ai_draft', 'confirmed', 'rejected'];
    const legacyOfferingStatus = q.status && offeringStatuses.includes(q.status) ? (q.status as VendorOfferingStatus) : null;
    const profileStatus = q.status && !legacyOfferingStatus ? (q.status as VendorProfileStatus) : null;

    const tab = q.tab ?? 'all';
    if (tab === 'suggested_remove') {
      conditions.push(eq(vendorProfiles.status, 'suggested_remove'));
    } else if (tab === 'review') {
      conditions.push(
        sql`(${profileVisible} and ${vendorProfiles.status} <> 'suggested_remove' and (${vendorProfiles.status} = 'needs_check' or ${vendorProfiles.verdict} is null or ${vendorProfiles.verdict} = 'unclear'))`,
      );
    } else if (!profileStatus) {
      conditions.push(profileVisible);
    }
    if (profileStatus) conditions.push(eq(vendorProfiles.status, profileStatus));

    const search = clean(q.search, 200);
    if (search) {
      const like = `%${search}%`;
      conditions.push(
        or(
          ilike(vendorProfiles.company, like),
          ilike(vendorProfiles.contactName, like),
          ilike(vendorProfiles.phone, like),
          ilike(vendorProfiles.city, like),
          ilike(leads.name, like),
          sql`exists (select 1 from ${vendorOfferings} o where o.vendor_id = ${vendorProfiles.id} and o.raw_name ilike ${like})`,
        )!,
      );
    }
    const city = clean(q.city, 200);
    if (city) conditions.push(ilike(vendorProfiles.city, `%${city}%`));
    if (q.kind) conditions.push(eq(vendorProfiles.vendorKind, q.kind));
    const offeringStatus = q.offeringStatus ?? legacyOfferingStatus;
    if (offeringStatus) {
      conditions.push(
        sql`exists (select 1 from ${vendorOfferings} o where o.vendor_id = ${vendorProfiles.id} and o.status = ${offeringStatus})`,
      );
    }
    if (q.hasOfferings === true) conditions.push(usableOfferingExists);
    else if (q.hasOfferings === false) conditions.push(sql`not ${usableOfferingExists}`);
    if (q.verified === true) conditions.push(sql`${vendorProfiles.verifiedAt} is not null`);
    else if (q.verified === false) conditions.push(isNull(vendorProfiles.verifiedAt));
    if (q.verdict) conditions.push(eq(vendorProfiles.verdict, q.verdict));
    if (q.source) conditions.push(eq(vendorProfiles.source, q.source));

    const category = clean(q.category, 120);
    if (category) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(category);
      let label = category;
      if (isUuid) {
        const [cat] = await this.db
          .select({ name: productCategories.name })
          .from(productCategories)
          .where(and(eq(productCategories.organizationId, organizationId), eq(productCategories.id, category)))
          .limit(1);
        label = cat?.name ?? '';
      }
      const byId = isUuid
        ? sql`exists (select 1 from ${vendorOfferings} o where o.vendor_id = ${vendorProfiles.id} and o.status <> 'rejected' and o.category_id = ${category}::uuid)`
        : sql`false`;
      const byLabel = label
        ? sql`(exists (select 1 from ${vendorOfferings} o where o.vendor_id = ${vendorProfiles.id} and o.status <> 'rejected' and lower(trim(o.category_label)) = lower(${label}))
            or exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(${vendorProfiles.aiCategories}) = 'array' then ${vendorProfiles.aiCategories} else '[]'::jsonb end) t where lower(trim(t)) = lower(${label})))`
        : sql`false`;
      conditions.push(sql`(${byId} or ${byLabel})`);
    }

    const mediaExists = sql`exists (select 1 from ${vendorMedia} vm where vm.vendor_id = ${vendorProfiles.id} and vm.deleted_at is null)`;
    if (q.hasPhotos === true) conditions.push(mediaExists);
    else if (q.hasPhotos === false) conditions.push(sql`not ${mediaExists}`);
    const catalogueHave = sql`(${vendorProfiles.catalogueStatus} = 'received' or exists (select 1 from ${vendorCatalogues} vc where vc.vendor_id = ${vendorProfiles.id} and vc.status = 'done'))`;
    if (q.hasCatalogue === true) conditions.push(catalogueHave);
    else if (q.hasCatalogue === false) conditions.push(sql`not ${catalogueHave}`);
    const chatExists = sql`exists (select 1 from ${messages} cm where cm.conversation_id = ${leads.conversationId} and cm.sender_type = 'customer' and cm.is_internal = false and cm.deleted_at is null)`;
    if (q.noChat === true) conditions.push(sql`not ${chatExists}`);
    else if (q.noChat === false) conditions.push(chatExists);

    let rankedIds: string[] | null = null;
    let scores: Map<string, number> | null = null;
    const product = clean(q.product, 200);
    if (product) {
      // Same hybrid matcher as "who can supply" — vendors with a matching offering, best first.
      const matches = await this.findSuppliersForProduct(organizationId, product, { limit: 200 });
      scores = new Map();
      for (const m of matches) if (!scores.has(m.vendorId)) scores.set(m.vendorId, m.score);
      rankedIds = [...scores.keys()];
      if (!rankedIds.length) return { conditions, rankedIds, scores, empty: true };
      conditions.push(inArray(vendorProfiles.id, rankedIds));
    }
    return { conditions, rankedIds, scores, empty: false };
  }

  /** Sort column, direction and keyset cast for a list sort (contracts §3.1). */
  private sortSpec(sort: Exclude<VendorListSort, 'best_match'>): {
    expr: SQL;
    dir: 'asc' | 'desc';
    cast: 'timestamptz' | 'int' | 'text';
    nullable: boolean;
  } {
    switch (sort) {
      case 'products':
        return {
          expr: sql`(select count(*)::int from ${vendorOfferings} so where so.vendor_id = ${vendorProfiles.id} and so.status <> 'rejected')`,
          dir: 'desc',
          cast: 'int',
          nullable: false,
        };
      case 'rate_date':
        return {
          expr: sql`(select max(so.quoted_at) from ${vendorOfferings} so where so.vendor_id = ${vendorProfiles.id} and so.status <> 'rejected')`,
          dir: 'desc',
          cast: 'timestamptz',
          nullable: true,
        };
      case 'name':
        return {
          expr: sql`nullif(lower(trim(coalesce(nullif(trim(${vendorProfiles.company}), ''), nullif(trim(${leads.name}), ''), ${vendorProfiles.contactName}, ''))), '')`,
          dir: 'asc',
          cast: 'text',
          nullable: true,
        };
      case 'last_contact':
      default:
        return { expr: sql`${vendorProfiles.lastContactAt}`, dir: 'desc', cast: 'timestamptz', nullable: true };
    }
  }

  /** Keyset "after this row" for (expr NULLS LAST, id) in the sort direction. */
  private keysetAfter(
    spec: { expr: SQL; dir: 'asc' | 'desc'; cast: string; nullable: boolean },
    cursor: { v: string | null; id: string },
  ): SQL {
    const cmp = spec.dir === 'desc' ? sql.raw('<') : sql.raw('>');
    const id = sql`${cursor.id}::uuid`;
    if (cursor.v === null) {
      return sql`(${spec.expr} is null and ${vendorProfiles.id} ${cmp} ${id})`;
    }
    const v = sql`${cursor.v}::${sql.raw(spec.cast)}`;
    const base = sql`(${spec.expr} ${cmp} ${v} or (${spec.expr} = ${v} and ${vendorProfiles.id} ${cmp} ${id})`;
    return spec.nullable ? sql`${base} or ${spec.expr} is null)` : sql`${base})`;
  }

  /**
   * GET /vendors. Cursor mode (default): { items, nextCursor, total|null }. Legacy mode (`page`
   * set, old apps): { items, total, page, limit }. Same items either way (VendorListItem).
   */
  async list(organizationId: string, q: VendorQueryDto) {
    const limit = Math.min(100, Math.max(1, Math.floor(Number(q.limit) || 25)));
    const legacy = q.page !== undefined && q.page !== null;
    const page = Math.max(1, Math.floor(Number(q.page) || 1));
    const { conditions, rankedIds, scores, empty } = await this.listConditions(organizationId, q);
    if (empty) {
      return legacy ? { items: [], total: 0, page, limit } : { items: [], nextCursor: null, total: q.withTotal ? 0 : null };
    }
    const where = and(...conditions);
    const leadJoin = and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt));

    const countTotal = async () => {
      const [{ total }] = (await this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(vendorProfiles)
        .innerJoin(leads, leadJoin)
        .where(where)) as Array<{ total: number }>;
      return Number(total) || 0;
    };

    // best_match keeps the hybrid rank (needs product; else falls back to last contact). A product
    // filter without an explicit sort also lists best match first.
    const wantsBest = q.sort === 'best_match' || (!q.sort && !!rankedIds);
    if (wantsBest && rankedIds) {
      const cur = decodeVendorCursor(q.cursor);
      const offset = legacy ? (page - 1) * limit : cur && 'o' in cur ? cur.o : 0;
      const rows = await this.db
        .select({ profile: vendorProfiles, leadName: leads.name, conversationId: leads.conversationId })
        .from(vendorProfiles)
        .innerJoin(leads, leadJoin)
        .where(where)
        .orderBy(sql`array_position(${sqlArray(rankedIds, 'uuid')}, ${vendorProfiles.id})`, desc(vendorProfiles.id))
        .limit(limit + 1)
        .offset(offset);
      const more = rows.length > limit;
      const items = await this.toListItems(organizationId, rows.slice(0, limit), scores);
      if (legacy) return { items, total: await countTotal(), page, limit };
      return {
        items,
        nextCursor: more ? encodeVendorCursor({ o: offset + limit }) : null,
        total: q.withTotal ? await countTotal() : null,
      };
    }

    const sort = (q.sort && q.sort !== 'best_match' ? q.sort : 'last_contact') as Exclude<VendorListSort, 'best_match'>;
    const spec = this.sortSpec(sort);
    const order =
      spec.dir === 'desc'
        ? [sql`${spec.expr} desc nulls last`, desc(vendorProfiles.id)]
        : [sql`${spec.expr} asc nulls last`, asc(vendorProfiles.id)];

    if (legacy) {
      const rows = await this.db
        .select({ profile: vendorProfiles, leadName: leads.name, conversationId: leads.conversationId })
        .from(vendorProfiles)
        .innerJoin(leads, leadJoin)
        .where(where)
        .orderBy(...order)
        .limit(limit)
        .offset((page - 1) * limit);
      const items = await this.toListItems(organizationId, rows, scores);
      return { items, total: await countTotal(), page, limit };
    }

    const cur = decodeVendorCursor(q.cursor);
    const pageWhere = cur && 'id' in cur ? and(where, this.keysetAfter(spec, cur)) : where;
    const rows = await this.db
      .select({
        profile: vendorProfiles,
        leadName: leads.name,
        conversationId: leads.conversationId,
        sortValue: sql<string | null>`(${spec.expr})::text`,
      })
      .from(vendorProfiles)
      .innerJoin(leads, leadJoin)
      .where(pageWhere)
      .orderBy(...order)
      .limit(limit + 1);
    const more = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const last = pageRows[pageRows.length - 1];
    const items = await this.toListItems(organizationId, pageRows, scores);
    return {
      items,
      nextCursor: more && last ? encodeVendorCursor({ v: last.sortValue ?? null, id: last.profile.id }) : null,
      total: q.withTotal ? await countTotal() : null,
    };
  }

  /** Options for the Vendors page City / Product dropdowns, most vendors first (removed excluded). */
  async filterOptions(organizationId: string) {
    const cityRows = (await this.db.execute(sql`
      select trim(p.city) as value, count(*)::int as count
      from ${vendorProfiles} p
      join ${leads} l on l.id = p.lead_id and l.deleted_at is null
      where p.organization_id = ${organizationId} and p.status <> 'removed' and p.merged_into_id is null
        and coalesce(trim(p.city), '') <> ''
      group by trim(p.city)
      order by count desc, value
      limit 300
    `)) as unknown as Array<{ value: string; count: number | string }>;
    const productRows = (await this.db.execute(sql`
      select min(trim(o.raw_name)) as value, count(distinct o.vendor_id)::int as count
      from ${vendorOfferings} o
      join ${vendorProfiles} p on p.id = o.vendor_id and p.status <> 'removed' and p.merged_into_id is null
      join ${leads} l on l.id = p.lead_id and l.deleted_at is null
      where o.organization_id = ${organizationId} and o.status <> 'rejected' and coalesce(trim(o.raw_name), '') <> ''
      group by lower(trim(o.raw_name))
      order by count desc, value
      limit 500
    `)) as unknown as Array<{ value: string; count: number | string }>;
    const toOptions = (rows: typeof cityRows) => rows.map((r) => ({ value: r.value, count: Number(r.count) || 0 }));
    return { cities: toOptions(cityRows), products: toOptions(productRows) };
  }

  /** Whole-org numbers for the Vendors page header (filters do not change them). */
  async stats(organizationId: string): Promise<VendorStats> {
    const rows = (await this.db.execute(sql`
      with base as (
        select p.id, p.status, p.verdict, p.merged_into_id, p.catalogue_status
        from ${vendorProfiles} p
        join ${leads} l on l.id = p.lead_id and l.deleted_at is null
        where p.organization_id = ${organizationId}
      ),
      act as (select * from base where status <> 'removed' and merged_into_id is null)
      select
        (select count(*)::int from act) as vendors,
        (select count(*)::int from act a where exists (select 1 from ${vendorOfferings} o where o.vendor_id = a.id and o.status <> 'rejected')) as with_products,
        (select count(*)::int from act a where exists (select 1 from ${vendorMedia} m where m.vendor_id = a.id and m.deleted_at is null)) as with_photos,
        (select count(*)::int from act a where a.catalogue_status = 'received' or exists (select 1 from ${vendorCatalogues} c where c.vendor_id = a.id and c.status = 'done')) as with_catalogue,
        (select count(*)::int from act a where a.status <> 'suggested_remove' and (a.status = 'needs_check' or a.verdict is null or a.verdict = 'unclear')) as needs_review,
        (select count(*)::int from base where status = 'suggested_remove') as suggested_remove,
        (select count(*)::int from base where status = 'removed') as removed,
        (select count(*)::int from ${vendorOfferings} o join act a on a.id = o.vendor_id where o.status = 'ai_draft') as draft_offerings,
        (select count(*)::int from ${tasks} t where t.organization_id = ${organizationId} and t.task_type = 'vendor_outreach'
            and t.deleted_at is null and t.status in ('todo', 'in_progress', 'blocked')) as open_outreach,
        (select count(*)::int from ${vendorMedia} m join act a on a.id = m.vendor_id where m.deleted_at is null) as photos,
        (select count(*)::int from ${vendorMedia} m join act a on a.id = m.vendor_id
            where m.deleted_at is null and m.embedded_at is null and m.embed_attempts < ${VENDOR_MAX_ATTEMPTS}) as photos_pending
    `)) as unknown as Array<Record<string, number | string | null>>;
    const r = rows[0] ?? {};
    const n = (k: string) => Number(r[k]) || 0;
    return {
      vendors: n('vendors'),
      withProducts: n('with_products'),
      withPhotos: n('with_photos'),
      withCatalogue: n('with_catalogue'),
      needsReview: n('needs_review'),
      suggestedRemove: n('suggested_remove'),
      removed: n('removed'),
      draftOfferings: n('draft_offerings'),
      openOutreach: n('open_outreach'),
      photos: n('photos'),
      photosPending: n('photos_pending'),
    };
  }

  /**
   * Category chips: offering categories (category_id / category_label) and the profiler's
   * ai_categories, counted as distinct active vendors. A label that names an org category joins it.
   */
  async categories(organizationId: string): Promise<{ items: Array<{ key: string; label: string; categoryId: string | null; count: number }> }> {
    const rows = (await this.db.execute(sql`
      with act as (
        select p.id, p.ai_categories
        from ${vendorProfiles} p
        join ${leads} l on l.id = p.lead_id and l.deleted_at is null
        where p.organization_id = ${organizationId} and p.status <> 'removed' and p.merged_into_id is null
      ),
      cats as (
        select id, name from ${productCategories} where organization_id = ${organizationId}
      ),
      pairs as (
        select o.vendor_id, coalesce(o.category_id, pc2.id) as cid, coalesce(pc.name, trim(o.category_label)) as label
        from ${vendorOfferings} o
        join act on act.id = o.vendor_id
        left join cats pc on pc.id = o.category_id
        left join cats pc2 on o.category_id is null and lower(pc2.name) = lower(trim(o.category_label))
        where o.status <> 'rejected' and (o.category_id is not null or coalesce(trim(o.category_label), '') <> '')
        union all
        select act.id, pc.id, coalesce(pc.name, trim(t)) as label
        from act
        cross join lateral jsonb_array_elements_text(case when jsonb_typeof(act.ai_categories) = 'array' then act.ai_categories else '[]'::jsonb end) t
        left join cats pc on lower(pc.name) = lower(trim(t))
        where trim(t) <> ''
      )
      select coalesce(cid::text, lower(label)) as key, min(label) as label, (array_agg(cid::text) filter (where cid is not null))[1] as category_id,
             count(distinct vendor_id)::int as count
      from pairs
      where coalesce(label, '') <> ''
      group by coalesce(cid::text, lower(label))
      order by count desc, label
      limit 40
    `)) as unknown as Array<{ key: string; label: string; category_id: string | null; count: number | string }>;
    return {
      items: rows.map((r) => ({
        key: String(r.key),
        label: String(r.label),
        categoryId: r.category_id ?? null,
        count: Number(r.count) || 0,
      })),
    };
  }

  /** Active / needs-check profiles sharing a phone (last 10 digits) or a chat. */
  async duplicates(organizationId: string): Promise<{
    groups: Array<{
      key: string;
      vendors: Array<{
        id: string;
        name: string | null;
        city: string | null;
        phone: string | null;
        leadId: string;
        conversationId: string | null;
        offeringCount: number;
        photoCount: number;
        createdAt: Date;
      }>;
    }>;
  }> {
    const rows = (await this.db.execute(sql`
      with c as (
        select p.id, coalesce(nullif(trim(p.company), ''), nullif(trim(p.contact_name), ''), l.name) as name,
          p.city, coalesce(p.phone, l.phone) as phone, p.lead_id, l.conversation_id, p.created_at,
          right(regexp_replace(coalesce(nullif(p.phone, ''), l.phone, ''), '[^0-9]', '', 'g'), 10) as pk
        from ${vendorProfiles} p
        join ${leads} l on l.id = p.lead_id and l.deleted_at is null
        where p.organization_id = ${organizationId} and p.status in ('active', 'needs_check') and p.merged_into_id is null
      )
      select c.*,
        (select count(*)::int from ${vendorOfferings} o where o.vendor_id = c.id and o.status <> 'rejected') as offering_count,
        (select count(*)::int from ${vendorMedia} m where m.vendor_id = c.id and m.deleted_at is null) as photo_count
      from c
      where (length(c.pk) = 10 and c.pk in (select pk from c where length(pk) = 10 group by pk having count(*) > 1))
         or (c.conversation_id is not null and c.conversation_id in (
              select conversation_id from c where conversation_id is not null group by conversation_id having count(*) > 1))
      order by c.created_at
      limit 2000
    `)) as unknown as Array<Record<string, any>>;
    const groups = groupDuplicates(
      rows.map((r) => ({
        id: String(r.id),
        phoneKey: r.pk ? String(r.pk) : null,
        conversationId: r.conversation_id ? String(r.conversation_id) : null,
        row: r,
      })),
    );
    return {
      groups: groups.map((g) => ({
        key: g.key,
        vendors: g.items.map(({ row: r }) => ({
          id: String(r.id),
          name: r.name ?? null,
          city: r.city ?? null,
          phone: r.phone ?? null,
          leadId: String(r.lead_id),
          conversationId: r.conversation_id ?? null,
          offeringCount: Number(r.offering_count) || 0,
          photoCount: Number(r.photo_count) || 0,
          createdAt: r.created_at instanceof Date ? r.created_at : new Date(r.created_at),
        })),
      })),
    };
  }

  /** CSV of the filtered list (or `ids`), English headers, at most `max` rows (5,000; MCP 2,000). */
  async exportCsv(organizationId: string, q: VendorExportQueryDto, opts: { max?: number } = {}): Promise<string> {
    const max = Math.min(VENDOR_EXPORT_MAX, Math.max(1, opts.max ?? VENDOR_EXPORT_MAX));
    const ids = String(q.ids ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[0-9a-f-]{36}$/i.test(s));
    const base = { ...q, ids: undefined, cursor: undefined, page: undefined } as VendorQueryDto;
    const { conditions, rankedIds, empty } = ids.length
      ? { conditions: [eq(vendorProfiles.organizationId, organizationId), inArray(vendorProfiles.id, ids)], rankedIds: null, empty: false }
      : await this.listConditions(organizationId, base);
    if (empty) return toCsv([]);
    const sort = (q.sort && q.sort !== 'best_match' ? q.sort : 'last_contact') as Exclude<VendorListSort, 'best_match'>;
    const spec = this.sortSpec(sort);
    const rows = await this.db
      .select({ profile: vendorProfiles, leadName: leads.name, conversationId: leads.conversationId })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(and(...conditions))
      .orderBy(
        ...(rankedIds && (q.sort === 'best_match' || !q.sort)
          ? [sql`array_position(${sqlArray(rankedIds, 'uuid')}, ${vendorProfiles.id})`]
          : [spec.dir === 'desc' ? sql`${spec.expr} desc nulls last` : sql`${spec.expr} asc nulls last`]),
        desc(vendorProfiles.id),
      )
      .limit(max);
    const views = await this.attachOfferings(rows);
    const photoCounts = await this.countByVendor(vendorMedia, views.map((v) => v.id), sql`deleted_at is null`);
    const base_url = (process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '');
    const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : '');
    const lines = views.map((v) => {
      const usable = v.offerings.filter((o) => o.status !== 'rejected');
      const latest = this.latestRateOf(usable);
      return [
        v.company || v.leadName || v.contactName || '',
        v.company,
        v.contactName,
        v.phone,
        v.city,
        v.state,
        v.country,
        v.vendorKind,
        v.status,
        v.verdict,
        usable.map((o) => o.rawName).join('; '),
        latest?.rate ? `${latest.currency ?? ''} ${latest.rate}${latest.rateUnit ? ` / ${latest.rateUnit}` : ''}`.trim() : '',
        iso(latest?.quotedAt),
        photoCounts.get(v.id) ?? 0,
        v.catalogueStatus,
        iso(v.lastContactAt),
        `${base_url}/dashboard/leads/${v.leadId}`,
      ];
    });
    return toCsv(lines);
  }

  /** Detail of one vendor (VendorDetail). Removed / merged ones still open here. */
  async get(organizationId: string, id: string, _opts: { includeChat?: boolean } = {}): Promise<VendorDetail> {
    const [row] = await this.db
      .select({ profile: vendorProfiles, leadName: leads.name, conversationId: leads.conversationId })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, id)))
      .limit(1);
    if (!row) throw new NotFoundException('Vendor not found');
    const [item] = await this.toListItems(organizationId, [row], null);
    const leadId = item.leadId;
    const conversationId = item.conversationId;

    const [media, catalogues, evidenceMap, calls, taskRows, duplicates, mergedFrom] = await Promise.all([
      (async () => {
        const svc = await this.mediaService();
        if (!svc) return [] as VendorMediaView[];
        return (await svc.list(organizationId, id, { limit: 60 } as VendorMediaQueryDto)).items;
      })().catch(() => [] as VendorMediaView[]),
      (async () => {
        const svc = await this.catalogueService();
        return svc ? await svc.list(organizationId, id) : ([] as VendorCatalogueView[]);
      })().catch(() => [] as VendorCatalogueView[]),
      this.chatEvidence(organizationId, [leadId]),
      this.callsForLead(organizationId, leadId, conversationId).catch(() => []),
      this.tasksForLead(organizationId, leadId).catch(() => []),
      this.duplicatesOf(organizationId, row.profile, conversationId).catch(() => []),
      this.db
        .select({ id: vendorProfiles.id, company: vendorProfiles.company, contactName: vendorProfiles.contactName })
        .from(vendorProfiles)
        .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.mergedIntoId, id))),
    ]);
    const chat: VendorEvidence = evidenceMap.get(leadId) ?? {
      customerMessages: [],
      customerMessageCount: 0,
      stage: null,
      customerType: null,
      purchases: 0,
      leadCreatedAt: null,
      who: null,
    };
    return {
      ...item,
      media,
      catalogues,
      evidence: { ...chat, calls },
      tasks: taskRows,
      duplicates,
      mergedFrom: mergedFrom.map((m) => ({ id: m.id, name: m.company ?? m.contactName ?? null })),
    };
  }

  /** The lead's calls (newest 20) with a transcript excerpt when the recording was transcribed. */
  private async callsForLead(organizationId: string, leadId: string, conversationId: string | null) {
    const rows = (await this.db.execute(sql`
      select e.called_at, e.direction, e.duration_seconds, left(m.metadata->>'transcript', 400) as transcript
      from ${agentPhoneCallEvents} e
      left join ${messages} m on m.id = e.note_id
      where e.organization_id = ${organizationId}
        and (
          coalesce(e.corrected_lead_id, e.lead_id) = ${leadId}
          ${conversationId ? sql`or (e.corrected_lead_id is null and e.lead_id is null and e.conversation_id = ${conversationId})` : sql``}
        )
      order by e.called_at desc nulls last
      limit 20
    `)) as unknown as Array<{ called_at: Date | string | null; direction: string | null; duration_seconds: number | null; transcript: string | null }>;
    return rows.map((r) => ({
      at: r.called_at ? new Date(r.called_at) : null,
      direction: r.direction ?? 'unknown',
      durationSeconds: r.duration_seconds != null ? Number(r.duration_seconds) : null,
      transcriptExcerpt: r.transcript ? String(r.transcript) : null,
    }));
  }

  /** Open tasks plus the last 10 finished ones on the vendor's lead. */
  private async tasksForLead(organizationId: string, leadId: string): Promise<VendorDetail['tasks']> {
    const select = {
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      dueAt: tasks.dueAt,
      assignedToId: tasks.assignedToId,
      assigneeName: users.name,
      taskType: tasks.taskType,
      metadata: tasks.metadata,
    };
    const base = and(eq(tasks.organizationId, organizationId), eq(tasks.leadId, leadId), isNull(tasks.deletedAt));
    const [open, done] = await Promise.all([
      this.db
        .select(select)
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.assignedToId))
        .where(and(base, inArray(tasks.status, [...OPEN_TASK_STATUSES, 'on_hold'])))
        .orderBy(asc(tasks.dueAt))
        .limit(50),
      this.db
        .select(select)
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.assignedToId))
        .where(and(base, inArray(tasks.status, ['done', 'skipped'])))
        .orderBy(sql`${tasks.completedAt} desc nulls last`)
        .limit(10),
    ]);
    return [...open, ...done].map((t) => {
      const m = (t.metadata ?? {}) as Record<string, unknown>;
      return {
        id: t.id,
        title: t.title,
        status: t.status,
        dueAt: t.dueAt ?? null,
        assignedToId: t.assignedToId ?? null,
        assigneeName: t.assigneeName ?? null,
        taskType: t.taskType ?? null,
        campaignId: typeof m.campaignId === 'string' ? m.campaignId : null,
        outcome: typeof m.outcome === 'string' ? m.outcome : null,
      };
    });
  }

  /** Other active / needs-check profiles on the same phone or chat. */
  private async duplicatesOf(
    organizationId: string,
    profile: typeof vendorProfiles.$inferSelect,
    conversationId: string | null,
  ): Promise<VendorDetail['duplicates']> {
    const [lead] = await this.db.select({ phone: leads.phone }).from(leads).where(eq(leads.id, profile.leadId)).limit(1);
    const pk = phoneKey(profile.phone) ?? phoneKey(lead?.phone ?? null);
    if (!pk && !conversationId) return [];
    const rows = (await this.db.execute(sql`
      select p.id, coalesce(nullif(trim(p.company), ''), nullif(trim(p.contact_name), ''), l.name) as name,
        coalesce(p.phone, l.phone) as phone, p.city
      from ${vendorProfiles} p
      join ${leads} l on l.id = p.lead_id and l.deleted_at is null
      where p.organization_id = ${organizationId} and p.id <> ${profile.id}
        and p.status in ('active', 'needs_check') and p.merged_into_id is null
        and (
          ${conversationId ? sql`l.conversation_id = ${conversationId}` : sql`false`}
          ${pk ? sql`or right(regexp_replace(coalesce(nullif(p.phone, ''), l.phone, ''), '[^0-9]', '', 'g'), 10) = ${pk}` : sql``}
        )
      limit 20
    `)) as unknown as Array<{ id: string; name: string | null; phone: string | null; city: string | null }>;
    return rows.map((r) => ({ id: String(r.id), name: r.name ?? null, phone: r.phone ?? null, city: r.city ?? null }));
  }

  /**
   * Vendors a reviewer should look at: no usable offering, AI drafts awaiting confirmation, or a
   * profile nobody has verified — each with the chat evidence needed to decide (VendorEvidence).
   * Removed / merged profiles and deleted leads are left out.
   */
  async reviewQueue(organizationId: string, q: VendorReviewQueueDto) {
    const page = Math.max(1, Math.floor(Number(q.page) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(q.limit) || 20)));
    const filter = q.filter ?? 'all';
    const empty = sql`not ${usableOfferingExists}`;
    const unverified = sql`${vendorProfiles.verifiedAt} is null`;
    const need =
      filter === 'empty'
        ? empty
        : filter === 'drafts'
          ? draftOfferingExists
          : filter === 'unverified'
            ? unverified
            : sql`(${empty} or ${draftOfferingExists} or ${unverified})`;
    const visible = and(eq(vendorProfiles.organizationId, organizationId), profileVisible, leadAlive);
    const where = and(visible, need);

    const [summary] = (await this.db
      .select({
        total: sql<number>`count(*)::int`,
        empty: sql<number>`count(*) filter (where ${empty})::int`,
        drafts: sql<number>`count(*) filter (where ${draftOfferingExists})::int`,
        unverified: sql<number>`count(*) filter (where ${unverified})::int`,
      })
      .from(vendorProfiles)
      .where(visible)) as Array<{
      total: number;
      empty: number;
      drafts: number;
      unverified: number;
    }>;
    const [{ total }] = (await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(vendorProfiles)
      .where(where)) as Array<{ total: number }>;

    const rows = await this.db
      .select({ profile: vendorProfiles, leadName: leads.name, conversationId: leads.conversationId })
      .from(vendorProfiles)
      .leftJoin(leads, eq(leads.id, vendorProfiles.leadId))
      .where(where)
      .orderBy(sql`${vendorProfiles.lastContactAt} desc nulls last`, desc(vendorProfiles.updatedAt))
      .limit(limit)
      .offset((page - 1) * limit);
    const items = await this.attachOfferings(rows);
    if (q.includeChat !== false && items.length) {
      const evidence = await this.chatEvidence(organizationId, items.map((v) => v.leadId));
      for (const v of items) v.evidence = evidence.get(v.leadId);
    }
    return {
      items,
      total,
      page,
      limit,
      filter,
      summary: { vendors: summary.total, empty: summary.empty, drafts: summary.drafts, unverified: summary.unverified },
    };
  }

  /** The lead's first 5 and last 3 customer messages plus stage / type / purchases, keyed by lead id. */
  private async chatEvidence(organizationId: string, leadIds: string[]): Promise<Map<string, VendorEvidence>> {
    const out = new Map<string, VendorEvidence>();
    const ids = [...new Set(leadIds)];
    if (!ids.length) return out;

    const facts = await this.db
      .select({
        leadId: leads.id,
        createdAt: leads.createdAt,
        stage: leadStages.name,
        customerType: nurtureSegments.label,
        who: sql<string | null>`left(${leads.nurtureSummary}->>'who', 200)`,
        purchases: sql<number>`(select count(*) from ${customerPurchases} cp where cp.lead_id = ${leads.id})::int`,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .leftJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
      .where(and(eq(leads.organizationId, organizationId), inArray(leads.id, ids)));
    for (const f of facts) {
      out.set(f.leadId, {
        customerMessages: [],
        customerMessageCount: 0,
        stage: f.stage ?? null,
        customerType: f.customerType ?? null,
        purchases: Number(f.purchases) || 0,
        leadCreatedAt: f.createdAt ?? null,
        who: f.who ?? null,
      });
    }

    const rows = (await this.db.execute(sql`
      select lead_id, at, text, total
      from (
        select l.id as lead_id, m.created_at as at, left(m.content, 300) as text,
               row_number() over (partition by l.id order by m.created_at) as rn_asc,
               row_number() over (partition by l.id order by m.created_at desc) as rn_desc,
               count(*) over (partition by l.id) as total
        from ${leads} l
        join ${messages} m on m.conversation_id = l.conversation_id
        where l.id = any(${sqlArray(ids, 'uuid')})
          and m.sender_type = 'customer' and m.deleted_at is null
          and m.content <> '' and m.content not like '[%'
      ) x
      where rn_asc <= 5 or rn_desc <= 3
      order by lead_id, at
    `)) as unknown as Array<{ lead_id: string; at: Date | string; text: string; total: number | string }>;
    for (const r of rows) {
      const e = out.get(r.lead_id);
      if (!e) continue;
      e.customerMessageCount = Number(r.total) || 0;
      e.customerMessages.push({ at: r.at instanceof Date ? r.at : new Date(r.at), text: r.text });
    }
    return out;
  }

  /** The vendor on this lead, or null (also null for a removed profile or a deleted lead). */
  async getForLead(organizationId: string, leadId: string): Promise<VendorView | null> {
    const [row] = await this.db
      .select({ profile: vendorProfiles, leadName: leads.name, conversationId: leads.conversationId })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          eq(vendorProfiles.leadId, leadId),
          ne(vendorProfiles.status, 'removed'),
        ),
      )
      .limit(1);
    if (!row) return null;
    const [view] = await this.attachOfferings([row]);
    return view;
  }

  /** count(*) per vendor_id of a vendor-suite table, for these vendors. */
  private async countByVendor(
    table: typeof vendorMedia | typeof vendorCatalogues,
    vendorIds: string[],
    extra: SQL = sql`true`,
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!vendorIds.length) return out;
    try {
      const rows = (await this.db.execute(sql`
        select vendor_id, count(*)::int as n from ${table}
        where vendor_id = any(${sqlArray(vendorIds, 'uuid')}) and ${extra}
        group by vendor_id
      `)) as unknown as Array<{ vendor_id: string; n: number | string }>;
      for (const r of rows) out.set(String(r.vendor_id), Number(r.n) || 0);
    } catch (err: any) {
      this.logger.warn(`[vendors] count failed: ${err?.message || err}`);
    }
    return out;
  }

  /** The newest quoted rate among usable offerings (quoted_at, else last update). */
  private latestRateOf(offerings: VendorOfferingView[]): VendorListItem['latestRate'] {
    let best: VendorOfferingView | null = null;
    let bestAt = -Infinity;
    for (const o of offerings) {
      if (o.status === 'rejected' || o.rate == null) continue;
      const at = new Date(o.quotedAt ?? o.updatedAt).getTime();
      if (at > bestAt) {
        best = o;
        bestAt = at;
      }
    }
    return best
      ? {
          offeringId: best.id,
          rawName: best.rawName,
          rate: best.rate,
          rateUnit: best.rateUnit,
          currency: best.currency,
          quotedAt: best.quotedAt ?? null,
        }
      : null;
  }

  /** VendorView rows → list items (counts, photo strip, latest rate, chat flag, match score). */
  async toListItems(
    organizationId: string,
    rows: Array<{ profile: typeof vendorProfiles.$inferSelect; leadName: string | null; conversationId: string | null }>,
    scores: Map<string, number> | null,
  ): Promise<VendorListItem[]> {
    if (!rows.length) return [];
    const views = await this.attachOfferings(rows);
    const ids = views.map((v) => v.id);
    const convIds = [...new Set(views.map((v) => v.conversationId).filter((c): c is string => !!c))];
    const [photoCounts, catalogueCounts, chats, thumbs] = await Promise.all([
      this.countByVendor(vendorMedia, ids, sql`deleted_at is null`),
      this.countByVendor(vendorCatalogues, ids),
      convIds.length
        ? (this.db.execute(sql`
            select c.id from unnest(${sqlArray(convIds, 'uuid')}) as c(id)
            where exists (
              select 1 from ${messages} m
              where m.conversation_id = c.id and m.sender_type = 'customer' and m.is_internal = false and m.deleted_at is null
            )
          `) as unknown as Promise<Array<{ id: string }>>).then((r) => new Set(r.map((x) => String(x.id))))
        : Promise.resolve(new Set<string>()),
      (async () => {
        const svc = await this.mediaService();
        return svc ? await svc.thumbsForVendors(organizationId, ids, VENDOR_LIST_THUMBS) : new Map<string, VendorMediaView[]>();
      })().catch(() => new Map<string, VendorMediaView[]>()),
    ]);
    return views.map((v) => {
      const usable = v.offerings.filter((o) => o.status !== 'rejected');
      const item: VendorListItem = {
        ...v,
        photoCount: photoCounts.get(v.id) ?? 0,
        catalogueCount: catalogueCounts.get(v.id) ?? 0,
        offeringCount: usable.length,
        thumbs: thumbs.get(v.id) ?? [],
        latestRate: this.latestRateOf(usable),
        hasChat: !!v.conversationId && chats.has(v.conversationId),
      };
      const score = scores?.get(v.id);
      if (score !== undefined) item.matchScore = score;
      return item;
    });
  }

  private async attachOfferings(
    rows: Array<{ profile: typeof vendorProfiles.$inferSelect; leadName: string | null; conversationId: string | null }>,
  ): Promise<VendorView[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.profile.id);
    const offerings = await this.db
      .select({
        id: vendorOfferings.id,
        vendorId: vendorOfferings.vendorId,
        rawName: vendorOfferings.rawName,
        normalizedKey: vendorOfferings.normalizedKey,
        catalogProductId: vendorOfferings.catalogProductId,
        catalogMatchScore: vendorOfferings.catalogMatchScore,
        varietyKey: vendorOfferings.varietyKey,
        categoryId: vendorOfferings.categoryId,
        categoryLabel: vendorOfferings.categoryLabel,
        grade: vendorOfferings.grade,
        sizes: vendorOfferings.sizes,
        thickness: vendorOfferings.thickness,
        quantity: vendorOfferings.quantity,
        rate: vendorOfferings.rate,
        rateUnit: vendorOfferings.rateUnit,
        currency: vendorOfferings.currency,
        notes: vendorOfferings.notes,
        status: vendorOfferings.status,
        confidence: vendorOfferings.confidence,
        mediaRefs: vendorOfferings.mediaRefs,
        embeddedAt: vendorOfferings.embeddedAt,
        quotedAt: vendorOfferings.quotedAt,
        evidence: vendorOfferings.evidence,
        source: vendorOfferings.source,
        marginPct: vendorOfferings.marginPct,
        marginFixed: vendorOfferings.marginFixed,
        catalogCost: vendorOfferings.catalogCost,
        catalogPublishedAt: vendorOfferings.catalogPublishedAt,
        createdAt: vendorOfferings.createdAt,
        updatedAt: vendorOfferings.updatedAt,
      })
      .from(vendorOfferings)
      .where(inArray(vendorOfferings.vendorId, ids))
      .orderBy(desc(vendorOfferings.updatedAt));
    const offeringPhotos = new Map<string, number>();
    if (offerings.length) {
      try {
        const counts = (await this.db.execute(sql`
          select offering_id, count(*)::int as n from ${vendorMedia}
          where vendor_id = any(${sqlArray(ids, 'uuid')}) and offering_id is not null and deleted_at is null
          group by offering_id
        `)) as unknown as Array<{ offering_id: string; n: number | string }>;
        for (const c of counts) offeringPhotos.set(String(c.offering_id), Number(c.n) || 0);
      } catch {
        /* photo counts are a nicety */
      }
    }
    // Which linked catalog products were made from their offering (publish-to-catalog), for catalogState.
    const ours = new Set<string>();
    const linkedIds = [...new Set(offerings.map((o) => o.catalogProductId).filter((x): x is string => !!x))];
    if (linkedIds.length) {
      try {
        const linked = await this.db
          .select({ id: products.id, metadata: products.metadata })
          .from(products)
          .where(and(inArray(products.id, linkedIds), isNull(products.deletedAt)));
        const byProduct = new Map(linked.map((p) => [p.id, (p.metadata as Record<string, unknown> | null)?.vendorOfferingId]));
        for (const o of offerings) {
          if (o.catalogProductId && byProduct.get(o.catalogProductId) === o.id) ours.add(o.id);
        }
      } catch {
        /* the catalog state is a nicety */
      }
    }
    const byVendor = new Map<string, VendorOfferingView[]>();
    for (const o of offerings) {
      const list = byVendor.get(o.vendorId) ?? [];
      const { vendorId: _v, embeddedAt, ...rest } = o;
      list.push({
        ...rest,
        evidence: Array.isArray(rest.evidence) ? rest.evidence : [],
        embedded: !!embeddedAt,
        photoCount: offeringPhotos.get(o.id) ?? 0,
        catalogState: catalogState({
          status: o.status,
          rate: o.rate,
          catalogProductId: o.catalogProductId,
          linkedIsOurs: ours.has(o.id),
          catalogCost: o.catalogCost,
          catalogPublishedAt: o.catalogPublishedAt,
        }),
      });
      byVendor.set(o.vendorId, list);
    }
    return rows.map(({ profile: p, leadName, conversationId }) => ({
      id: p.id,
      leadId: p.leadId,
      conversationId,
      leadName,
      company: p.company,
      contactName: p.contactName,
      city: p.city,
      state: p.state,
      country: p.country,
      phone: p.phone,
      website: p.website,
      vendorKind: p.vendorKind,
      notes: p.notes,
      mediaRefs: p.mediaRefs,
      lastContactAt: p.lastContactAt,
      verifiedAt: p.verifiedAt,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      status: p.status,
      verdict: p.verdict ?? null,
      verdictConfidence: p.verdictConfidence ?? null,
      verdictReason: p.verdictReason ?? null,
      verdictSource: p.verdictSource ?? null,
      verdictAt: p.verdictAt ?? null,
      source: p.source ?? null,
      aiSummary: p.aiSummary ?? null,
      aiSummaryEditedAt: p.aiSummaryEditedAt ?? null,
      aiCategories: Array.isArray(p.aiCategories) ? p.aiCategories : [],
      catalogueStatus: p.catalogueStatus,
      catalogueReceivedAt: p.catalogueReceivedAt ?? null,
      mergedIntoId: p.mergedIntoId ?? null,
      profiledAt: p.profiledAt ?? null,
      profileError: p.profileError ?? null,
      offerings: byVendor.get(p.id) ?? [],
    }));
  }

  // ── Writes from the app / MCP ───────────────────────────────────────────────────────────────

  async updateProfile(
    organizationId: string,
    id: string,
    dto: UpdateVendorDto,
    userId?: string | null,
    role?: string | null,
  ) {
    const given = definedOnly(dto);
    if (given.status) {
      // Changing the status is a manager's call, and a "not a vendor" or merged profile is never
      // brought back here (restore / un-merge has its own flow).
      assertVendorManager({ userId: userId ?? null, role });
      const [current] = await this.db
        .select({ status: vendorProfiles.status, mergedIntoId: vendorProfiles.mergedIntoId })
        .from(vendorProfiles)
        .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, id)))
        .limit(1);
      if (!current) throw new NotFoundException('Vendor not found');
      if (current.status === 'removed' || current.mergedIntoId) {
        throw new BadRequestException('This vendor was removed or merged; its status cannot be changed here.');
      }
    }
    const patch: Partial<typeof vendorProfiles.$inferInsert> = { updatedAt: new Date() };
    for (const k of ['company', 'contactName', 'city', 'state', 'country', 'phone', 'website', 'notes'] as const) {
      if (given[k] !== undefined) patch[k] = clean(given[k], k === 'notes' ? 4000 : k === 'website' ? 500 : k === 'country' ? 100 : k === 'phone' ? 50 : 255);
    }
    if (given.vendorKind) patch.vendorKind = given.vendorKind;
    if (given.verified === true) {
      patch.verifiedBy = userId ?? null;
      patch.verifiedAt = new Date();
    } else if (given.verified === false) {
      patch.verifiedBy = null;
      patch.verifiedAt = null;
    }
    // A person's summary is kept: the profiler never overwrites it (null hands it back to the AI).
    if (given.aiSummary !== undefined) {
      const text = clean(given.aiSummary, 1000);
      patch.aiSummary = text;
      patch.aiSummaryEditedAt = text ? new Date() : null;
    }
    if (given.status) {
      // active / needs_check only (removed / merged profiles were refused above).
      patch.status = given.status;
    }
    if (given.catalogueStatus) {
      patch.catalogueStatus = given.catalogueStatus;
      if (given.catalogueStatus === 'received') {
        patch.catalogueReceivedAt = sql`coalesce(${vendorProfiles.catalogueReceivedAt}, now())` as unknown as Date;
      } else if (given.catalogueStatus === 'none') {
        patch.catalogueReceivedAt = null;
      }
    }
    const [row] = await this.db
      .update(vendorProfiles)
      .set(patch)
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, id)))
      .returning({ id: vendorProfiles.id });
    if (!row) throw new NotFoundException('Vendor not found');
    if (given.phone !== undefined || given.status) this.phoneCache.delete(organizationId);
    return this.get(organizationId, id);
  }

  private async categoryLabelFor(organizationId: string, categoryId: string): Promise<string> {
    const [cat] = await this.db
      .select({ name: productCategories.name })
      .from(productCategories)
      .where(and(eq(productCategories.organizationId, organizationId), eq(productCategories.id, categoryId)))
      .limit(1);
    if (!cat) throw new BadRequestException('categoryId is not a category of this organization');
    return cat.name.slice(0, 120);
  }

  /**
   * A person adds an offering (confirmed). When the name already exists for this vendor, the given
   * fields update it (only the ones sent) and a manual evidence entry is added.
   */
  async addOffering(organizationId: string, vendorId: string, dto: CreateVendorOfferingDto, userId?: string | null) {
    const [vendor] = await this.db
      .select({ id: vendorProfiles.id })
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)))
      .limit(1);
    if (!vendor) throw new NotFoundException('Vendor not found');
    const n = normalizeOfferingName(dto.rawName);
    if (!n) throw new BadRequestException('Offering name is required');
    const given = definedOnly(dto);
    const now = new Date();
    const parsedRate = given.rate !== undefined ? parseOfferedRate(given.rate) : null;
    const fields: Partial<typeof vendorOfferings.$inferInsert> = {};
    if (given.grade !== undefined) fields.grade = clean(given.grade, 64);
    if (given.sizes !== undefined) fields.sizes = clean(given.sizes, 1000);
    if (given.thickness !== undefined) fields.thickness = clean(given.thickness, 128);
    if (given.quantity !== undefined) fields.quantity = clean(given.quantity, 1000);
    if (parsedRate) {
      fields.rate = parsedRate.rate !== null ? String(parsedRate.rate) : null;
      if (given.rateUnit === undefined && parsedRate.rateUnit) fields.rateUnit = parsedRate.rateUnit;
      if (given.currency === undefined && parsedRate.currency) fields.currency = parsedRate.currency;
    }
    if (given.rateUnit !== undefined) fields.rateUnit = normalizeRateUnit(given.rateUnit);
    if (given.currency !== undefined) fields.currency = clean(given.currency, 8)?.toUpperCase() ?? null;
    if (given.notes !== undefined) fields.notes = clean(given.notes, 2000);
    if (given.quotedAt !== undefined) fields.quotedAt = given.quotedAt ? new Date(given.quotedAt) : null;
    else if (parsedRate && parsedRate.rate !== null) fields.quotedAt = now;
    if (given.categoryId !== undefined) {
      fields.categoryId = given.categoryId;
      fields.categoryLabel = given.categoryId ? await this.categoryLabelFor(organizationId, given.categoryId) : null;
    }
    const manualEvidence: VendorOfferingEvidence = { kind: 'manual', ref: userId ?? null, excerpt: null };

    const [inserted] = await this.db
      .insert(vendorOfferings)
      .values({
        organizationId,
        vendorId,
        rawName: n.rawName,
        normalizedKey: n.normalizedKey,
        ...fields,
        status: 'confirmed',
        source: 'manual',
        evidence: mergeEvidence([], [manualEvidence]),
        reviewedBy: userId ?? null,
        reviewedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: vendorOfferings.id });
    let offeringId = inserted?.id ?? null;
    if (!offeringId) {
      const [current] = await this.db
        .select({ id: vendorOfferings.id, evidence: vendorOfferings.evidence })
        .from(vendorOfferings)
        .where(and(eq(vendorOfferings.vendorId, vendorId), eq(vendorOfferings.normalizedKey, n.normalizedKey)))
        .limit(1);
      if (!current) throw new NotFoundException('Offering not found');
      offeringId = current.id;
      await this.db
        .update(vendorOfferings)
        .set({
          ...fields,
          status: 'confirmed',
          evidence: mergeEvidence(current.evidence, [manualEvidence]),
          reviewedBy: userId ?? null,
          reviewedAt: now,
          updatedAt: now,
        })
        .where(eq(vendorOfferings.id, current.id));
    }
    await this.enrichOffering(organizationId, offeringId);
    const [saved] = await this.db.select().from(vendorOfferings).where(eq(vendorOfferings.id, offeringId)).limit(1);
    const { embedding: _e, ...rest } = saved;
    return rest;
  }

  async updateOffering(organizationId: string, offeringId: string, dto: UpdateVendorOfferingDto, userId?: string | null) {
    const given = definedOnly(dto);
    const patch: Partial<typeof vendorOfferings.$inferInsert> = { updatedAt: new Date() };
    let renamed = false;
    if (given.rawName !== undefined) {
      const n = normalizeOfferingName(given.rawName);
      if (!n) throw new BadRequestException('Offering name is required');
      patch.rawName = n.rawName;
      patch.normalizedKey = n.normalizedKey;
      // A new name means a new catalog link and embedding.
      patch.catalogProductId = null;
      patch.catalogMatchScore = null;
      patch.embeddedAt = null;
      patch.enrichAttempts = 0;
      patch.enrichError = null;
      renamed = true;
    }
    if (given.grade !== undefined) patch.grade = clean(given.grade, 64);
    if (given.sizes !== undefined) patch.sizes = clean(given.sizes, 1000);
    if (given.thickness !== undefined) patch.thickness = clean(given.thickness, 128);
    if (given.quantity !== undefined) patch.quantity = clean(given.quantity, 1000);
    if (given.rate !== undefined) {
      const parsed = parseOfferedRate(given.rate);
      patch.rate = parsed.rate !== null ? String(parsed.rate) : null;
      if (given.rateUnit === undefined && parsed.rateUnit) patch.rateUnit = parsed.rateUnit;
      if (given.currency === undefined && parsed.currency) patch.currency = parsed.currency;
      // A rate changed by hand is quoted now unless the person gave the date.
      if (given.quotedAt === undefined) patch.quotedAt = parsed.rate !== null ? new Date() : null;
    }
    if (given.quotedAt !== undefined) patch.quotedAt = given.quotedAt ? new Date(given.quotedAt) : null;
    if (given.rateUnit !== undefined) patch.rateUnit = normalizeRateUnit(given.rateUnit);
    if (given.currency !== undefined) patch.currency = clean(given.currency, 8)?.toUpperCase() ?? null;
    if (given.notes !== undefined) patch.notes = clean(given.notes, 2000);
    if (given.categoryId !== undefined) {
      patch.categoryId = given.categoryId;
      patch.categoryLabel = given.categoryId ? await this.categoryLabelFor(organizationId, given.categoryId) : null;
    }
    if (given.status) {
      patch.status = given.status;
      patch.reviewedBy = userId ?? null;
      patch.reviewedAt = new Date();
    }
    const [row] = await this.db
      .update(vendorOfferings)
      .set(patch)
      .where(and(eq(vendorOfferings.organizationId, organizationId), eq(vendorOfferings.id, offeringId)))
      .returning({ id: vendorOfferings.id });
    if (!row) throw new NotFoundException('Offering not found');
    if (renamed) await this.enrichOffering(organizationId, offeringId, true);
    const [saved] = await this.db.select().from(vendorOfferings).where(eq(vendorOfferings.id, offeringId)).limit(1);
    const { embedding: _e, ...rest } = saved;
    return rest;
  }

  async deleteOffering(organizationId: string, offeringId: string) {
    // Its catalog product (published with a margin) goes inactive first: nobody supplies it now.
    await this.deactivateCatalogProducts(organizationId, { offeringIds: [offeringId] });
    const deleted = await this.db
      .delete(vendorOfferings)
      .where(and(eq(vendorOfferings.organizationId, organizationId), eq(vendorOfferings.id, offeringId)))
      .returning({ id: vendorOfferings.id });
    if (!deleted.length) throw new NotFoundException('Offering not found');
    return { deleted: true };
  }

  /** The customer type a person named (validated), null = clear, undefined = leave as is. */
  async resolveLeadCustomerType(
    organizationId: string,
    opts: { leadCustomerTypeId?: string | null; clearLeadCustomerType?: boolean | null },
  ): Promise<{ id: string; name: string; slug: string } | null | undefined> {
    if (opts.leadCustomerTypeId) {
      const [seg] = await this.db
        .select({ id: nurtureSegments.id, name: nurtureSegments.label, slug: nurtureSegments.slug })
        .from(nurtureSegments)
        .where(and(eq(nurtureSegments.organizationId, organizationId), eq(nurtureSegments.id, opts.leadCustomerTypeId)))
        .limit(1);
      if (!seg) throw new BadRequestException('leadCustomerTypeId is not a customer type of this organization');
      return seg;
    }
    if (opts.clearLeadCustomerType) return null;
    return undefined;
  }

  /**
   * "This is not a vendor": drop the profile (offerings cascade) and, if asked, fix the lead's customer
   * type — set the buyer type the reviewer named, or clear it so the classifier re-types the lead on its
   * next message. The lead, chat and history stay. (Hard delete, kept for MCP delete_vendor; the
   * Vendors page uses POST /vendors/:id/verdict, which keeps the row as status removed.)
   */
  async removeVendor(
    organizationId: string,
    vendorId: string,
    dto: RemoveVendorDto = {},
    performedById: string | null = null,
  ) {
    const [profile] = await this.db
      .select({ id: vendorProfiles.id, leadId: vendorProfiles.leadId })
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, vendorId)))
      .limit(1);
    if (!profile) throw new NotFoundException('Vendor not found');

    const leadCustomerType = await this.resolveLeadCustomerType(organizationId, dto);

    await this.deactivateCatalogProducts(organizationId, { vendorIds: [profile.id] });
    await this.db.delete(vendorProfiles).where(eq(vendorProfiles.id, profile.id));
    this.phoneCache.delete(organizationId);
    if (leadCustomerType !== undefined) {
      await this.applyNotVendorToLead(organizationId, profile.leadId, leadCustomerType, performedById, {
        stripLabels: true,
      });
    }
    return {
      deleted: true,
      leadId: profile.leadId,
      leadCustomerType: leadCustomerType === undefined ? 'unchanged' : (leadCustomerType?.name ?? null),
    };
  }

  /**
   * The lead side of "not a vendor" (removeVendor and the verdict decision). With a customer type
   * (or null = clear): the type is set by a person (locked for the AI, or cleared with the rejected
   * guess remembered) and a correction is logged when the AI had typed it. With `stripLabels`: the
   * "Type: Vendor" / "Supplier" label and tag go too — left in place they would re-type the lead as
   * a vendor and recreate the profile.
   */
  async applyNotVendorToLead(
    organizationId: string,
    leadId: string,
    leadCustomerType: { id: string; name: string; slug: string } | null | undefined,
    performedById: string | null,
    opts: { stripLabels: boolean },
  ): Promise<void> {
    const [leadRow] = await this.db
      .select({
        id: leads.id,
        conversationId: leads.conversationId,
        segmentId: leads.segmentId,
        segmentSource: leads.segmentSource,
        nurtureMeta: leads.nurtureMeta,
        tags: leads.tags,
        segmentSlug: nurtureSegments.slug,
        segmentLabel: nurtureSegments.label,
      })
      .from(leads)
      .leftJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
      .where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId)))
      .limit(1);
    if (!leadRow) return;
    const now = new Date();
    const leadPatch: Partial<typeof leads.$inferInsert> = {};
    const meta: LeadNurtureMeta =
      leadRow.nurtureMeta && typeof leadRow.nurtureMeta === 'object' ? leadRow.nurtureMeta : {};
    const segSnapshot: Record<string, unknown> = { ...(meta.segment ?? {}) };
    const prevConfidence = typeof segSnapshot.confidence === 'number' ? segSnapshot.confidence : null;

    if (leadCustomerType !== undefined) {
      // A person decided the type: lock it for the AI (or clear it and remember the rejected guess).
      const segMeta: Record<string, unknown> = { ...(meta.segment ?? {}) };
      delete segMeta.candidate;
      delete segMeta.conflict;
      if (leadCustomerType) {
        Object.assign(segMeta, {
          confidence: 1,
          evidence: null,
          evidenceFound: true,
          humanSetAt: now.toISOString(),
          humanSetBy: performedById,
          previousSegmentId: null,
        });
      } else {
        if (leadRow.segmentSlug) segMeta.rejected = pushRejected(segMeta.rejected as any, leadRow.segmentSlug, now);
        delete segMeta.humanSetAt;
        delete segMeta.humanSetBy;
      }
      leadPatch.segmentId = leadCustomerType?.id ?? null;
      leadPatch.segmentSource = leadCustomerType ? 'human' : null;
      leadPatch.segmentClassificationStatus = null;
      leadPatch.nurtureMeta = { ...meta, segment: segMeta } as LeadNurtureMeta;
    }
    const leadTags = Array.isArray(leadRow.tags) ? leadRow.tags.map(String) : [];
    const keptTags = opts.stripLabels ? leadTags.filter((t) => !isVendorLabel(t)) : leadTags;
    if (keptTags.length !== leadTags.length) leadPatch.tags = keptTags;
    if (Object.keys(leadPatch).length) {
      await this.db
        .update(leads)
        .set({ ...leadPatch, updatedAt: now })
        .where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId)));
    }
    if (leadRow.conversationId && (opts.stripLabels || leadCustomerType !== undefined)) {
      if (opts.stripLabels) {
        const [conv] = await this.db
          .select({ labels: conversations.labels })
          .from(conversations)
          .where(eq(conversations.id, leadRow.conversationId))
          .limit(1);
        const labels = Array.isArray(conv?.labels) ? conv.labels.map(String) : [];
        const keptLabels = labels.filter((l) => !isVendorLabel(l));
        if (keptLabels.length !== labels.length) {
          await this.db
            .update(conversations)
            .set({ labels: keptLabels, updatedAt: now })
            .where(eq(conversations.id, leadRow.conversationId));
        }
      }
      const evt: LeadContextChangedEvent = {
        organizationId,
        conversationId: leadRow.conversationId,
        reason: 'labels',
      };
      this.events?.emit(LEAD_CONTEXT_CHANGED, evt);
    }
    if (
      leadCustomerType !== undefined &&
      leadRow.segmentSource !== 'human' &&
      (leadRow.segmentId || meta.segment?.candidate)
    ) {
      const recent = leadRow.conversationId
        ? await this.db
            .select({ content: messages.content })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, leadRow.conversationId),
                eq(messages.senderType, 'customer'),
                isNull(messages.deletedAt),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(CORRECTION_MESSAGE_WINDOW)
        : [];
      await recordAiMistake(
        this.db,
        buildSegmentCorrection({
          organizationId,
          leadId: leadRow.id,
          conversationId: leadRow.conversationId ?? null,
          prevSlug: leadRow.segmentSlug ?? meta.segment?.candidate?.slug ?? null,
          prevLabel: leadRow.segmentLabel ?? null,
          nextSlug: leadCustomerType?.slug ?? null,
          nextLabel: leadCustomerType?.name ?? null,
          nextSegmentId: leadCustomerType?.id ?? null,
          aiConfidence: prevConfidence,
          aiEvidence: (meta.segment?.evidence as string | null) ?? null,
          provider: meta.segment?.provider ?? null,
          model: meta.segment?.model ?? null,
          customerMessages: recent.map((m) => String(m.content ?? '')).reverse(),
          now,
        }),
      );
    }
  }

  /** True when the lead's current customer type is a vendor / supplier type. */
  async leadHasVendorType(organizationId: string, leadId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ segmentId: leads.segmentId })
      .from(leads)
      .where(and(eq(leads.organizationId, organizationId), eq(leads.id, leadId)))
      .limit(1);
    return isVendorSegment(this.dbService, organizationId, row?.segmentId ?? null);
  }

  // ── Vendor suite: lookups, settings, bulk, merge ────────────────────────────────────────────

  /** Vendor on this lead (active or needs_check), null otherwise. */
  async findVendorByLead(organizationId: string, leadId: string): Promise<VendorRef | null> {
    if (!leadId) return null;
    const [row] = await this.db
      .select({
        id: vendorProfiles.id,
        leadId: vendorProfiles.leadId,
        conversationId: leads.conversationId,
        company: vendorProfiles.company,
        status: vendorProfiles.status,
      })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          eq(vendorProfiles.leadId, leadId),
          inArray(vendorProfiles.status, ['active', 'needs_check']),
          isNull(vendorProfiles.mergedIntoId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Vendor with this phone (last 10 digits on the profile or the lead; active or needs_check). */
  async findVendorByPhone(organizationId: string, phone: string | null | undefined): Promise<VendorRef | null> {
    const key = phoneKey(phone ?? null);
    if (!key) return null;
    const [row] = await this.db
      .select({
        id: vendorProfiles.id,
        leadId: vendorProfiles.leadId,
        conversationId: leads.conversationId,
        company: vendorProfiles.company,
        status: vendorProfiles.status,
      })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          inArray(vendorProfiles.status, ['active', 'needs_check']),
          isNull(vendorProfiles.mergedIntoId),
          or(
            sql`right(regexp_replace(coalesce(${vendorProfiles.phone}, ''), '[^0-9]', '', 'g'), 10) = ${key}`,
            sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${key}`,
          )!,
        ),
      )
      .orderBy(sql`${vendorProfiles.lastContactAt} desc nulls last`)
      .limit(1);
    return row ?? null;
  }

  /** The org's vendor customer type: the active collect-mode type, else a type named vendor / supplier. */
  async vendorCustomerTypeId(organizationId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ segmentId: segmentPlaybooks.segmentId })
      .from(segmentPlaybooks)
      .where(
        and(
          eq(segmentPlaybooks.organizationId, organizationId),
          eq(segmentPlaybooks.isActive, true),
          eq(segmentPlaybooks.mode, 'collect'),
        ),
      )
      .limit(1);
    if (row?.segmentId) return row.segmentId;
    const segs = await this.db
      .select({ id: nurtureSegments.id, label: nurtureSegments.label, slug: nurtureSegments.slug })
      .from(nurtureSegments)
      .where(and(eq(nurtureSegments.organizationId, organizationId), eq(nurtureSegments.isActive, true)));
    return segs.find((g) => isVendorCustomerType({ label: g.label, slug: g.slug }))?.id ?? null;
  }

  /**
   * The vendor for a phone, created when none exists (group intake, manual add): an existing lead
   * with this phone gets a profile; otherwise a new lead (foreign numbers "+digits", the vendor
   * customer type and the "Type: Vendor" tag) plus a profile. A phone whose only vendor profile was
   * marked "not a vendor" is refused (people decided; restore it on the Vendors page first).
   */
  async ensureVendorForPhone(
    organizationId: string,
    input: {
      phone: string;
      company?: string | null;
      contactName?: string | null;
      city?: string | null;
      source: VendorProfileSource;
      userId?: string | null;
    },
  ): Promise<{ vendorId: string; leadId: string; created: boolean; skippedExistingLeadId: string | null }> {
    const raw = String(input.phone ?? '').trim();
    const digits = raw.replace(/\D/g, '');
    const key = phoneKey(raw);
    if (!key || digits.length < 10 || digits.length > 15) throw new BadRequestException('A valid phone number is needed.');
    const existing = await this.findVendorByPhone(organizationId, raw);
    if (existing) {
      await this.ensureProfileForLead(organizationId, existing.leadId, {
        company: input.company,
        contactName: input.contactName,
        city: input.city,
      });
      return { vendorId: existing.id, leadId: existing.leadId, created: false, skippedExistingLeadId: null };
    }
    const [removed] = await this.db
      .select({ id: vendorProfiles.id })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          eq(vendorProfiles.status, 'removed'),
          isNull(vendorProfiles.mergedIntoId),
          or(
            sql`right(regexp_replace(coalesce(${vendorProfiles.phone}, ''), '[^0-9]', '', 'g'), 10) = ${key}`,
            sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${key}`,
          )!,
        ),
      )
      .limit(1);
    if (removed) {
      throw new BadRequestException('This number was marked "not a vendor". Restore it on the Vendors page first.');
    }

    // An existing lead is reused only when it is clearly this vendor: already vendor-labelled /
    // vendor-typed / profiled, or the same full number (country code included) and not a buyer
    // (moved past the first stage, won, or has a proforma). Otherwise a separate vendor lead is made,
    // so a buyer's number posted in the vendor group never turns that buyer into a vendor.
    const vendorTypeId = await this.vendorCustomerTypeId(organizationId);
    const candidates = await this.db
      .select({
        id: leads.id,
        phone: leads.phone,
        tags: leads.tags,
        segmentId: leads.segmentId,
        hasProfile: sql<boolean>`exists (select 1 from ${vendorProfiles} vp where vp.lead_id = ${leads.id} and vp.merged_into_id is null)`,
        isBuyer: sql<boolean>`(
          exists (select 1 from ${proformaInvoices} pi where pi.lead_id = ${leads.id})
          or exists (
            select 1 from ${leadStages} st
            where st.id = ${leads.stageId}
              and (st.kind <> 'open' or st."order" > (
                select min(s2."order") from ${leadStages} s2 where s2.organization_id = ${organizationId}
              ))
          )
        )`,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${key}`,
        ),
      )
      .orderBy(desc(leads.isOpen), desc(leads.createdAt))
      .limit(20);
    const fullInput = toEvolutionCustomerPhone(raw);
    const isVendorLead = (c: (typeof candidates)[number]) =>
      !!c.hasProfile ||
      (!!vendorTypeId && c.segmentId === vendorTypeId) ||
      (Array.isArray(c.tags) && c.tags.some((t) => isVendorLabel(String(t))));
    const lead =
      candidates.find(isVendorLead) ??
      candidates.find(
        (c) => !!fullInput && !!c.phone && toEvolutionCustomerPhone(c.phone) === fullInput && !c.isBuyer,
      ) ??
      null;
    const skippedExistingLeadId = lead ? null : (candidates[0]?.id ?? null);
    if (lead) {
      const profile = await this.ensureProfileForLead(organizationId, lead.id, {
        company: input.company,
        contactName: input.contactName,
        city: input.city,
        source: input.source,
      });
      if (profile.status === 'removed') {
        throw new BadRequestException('This number was marked "not a vendor". Restore it on the Vendors page first.');
      }
      return { vendorId: profile.id, leadId: lead.id, created: false, skippedExistingLeadId: null };
    }

    // Foreign / full numbers keep "+digits"; a bare 10-digit number stays as the org enters it.
    const phone = raw.startsWith('+') || digits.length > 10 ? `+${digits.replace(/^00/, '')}` : digits;
    const company = clean(input.company);
    const contactName = clean(input.contactName);
    const segmentId = vendorTypeId;
    const leadsService = await this.leadsService();
    const created: any = await leadsService.create(organizationId, input.userId ?? null, {
      name: contactName || company || phone,
      company: company ?? undefined,
      phone,
      source: LEAD_SOURCE_FOR[input.source] ?? 'manual',
      segmentId: segmentId ?? undefined,
    } as any);
    const leadId: string | undefined = created?.id;
    if (!leadId) throw new BadRequestException('The vendor lead could not be created.');
    // System tag (after create, so tag governance only applies to tags a person chose).
    const [row] = await this.db.select({ tags: leads.tags }).from(leads).where(eq(leads.id, leadId)).limit(1);
    const tags = Array.isArray(row?.tags) ? row.tags.map(String) : [];
    if (!tags.some((t) => isVendorLabel(t))) {
      await this.db.update(leads).set({ tags: ['Type: Vendor', ...tags], updatedAt: new Date() }).where(eq(leads.id, leadId));
    }
    const profile = await this.ensureProfileForLead(organizationId, leadId, {
      company,
      contactName,
      city: input.city,
      source: input.source,
    });
    this.phoneCache.delete(organizationId);
    return { vendorId: profile.id, leadId, created: true, skippedExistingLeadId };
  }

  private async storedSuiteSettings(organizationId: string): Promise<Omit<VendorSuiteSettings, 'usedToday'>> {
    const hit = this.suiteSettingsCache.get(organizationId);
    if (hit && Date.now() - hit.at < SUITE_SETTINGS_TTL_MS) return hit.value;
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const saved = ((org?.settings as Record<string, unknown> | null)?.vendorSuite ?? {}) as StoredVendorSuiteSettings;
    const num = (v: unknown, d: number, max: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : d;
    const value = {
      aiProcessing: typeof saved.aiProcessing === 'boolean' ? saved.aiProcessing : DEFAULT_SUITE_SETTINGS.aiProcessing,
      photoMatch: typeof saved.photoMatch === 'boolean' ? saved.photoMatch : DEFAULT_SUITE_SETTINGS.photoMatch,
      vendorMatches: typeof saved.vendorMatches === 'boolean' ? saved.vendorMatches : DEFAULT_SUITE_SETTINGS.vendorMatches,
      dailyPhotoLimit: num(saved.dailyPhotoLimit, DEFAULT_SUITE_SETTINGS.dailyPhotoLimit, 5000),
      dailyPageLimit: num(saved.dailyPageLimit, DEFAULT_SUITE_SETTINGS.dailyPageLimit, 2000),
      defaultMarginPct: marginNumber(saved.defaultMarginPct, MAX_MARGIN_PCT) ?? DEFAULT_SUITE_SETTINGS.defaultMarginPct,
      defaultMarginFixed: marginNumber(saved.defaultMarginFixed) ?? DEFAULT_SUITE_SETTINGS.defaultMarginFixed,
      groupAutoCatalog:
        typeof saved.groupAutoCatalog === 'boolean' ? saved.groupAutoCatalog : DEFAULT_SUITE_SETTINGS.groupAutoCatalog,
      autoAskRates: typeof saved.autoAskRates === 'boolean' ? saved.autoAskRates : DEFAULT_SUITE_SETTINGS.autoAskRates,
    };
    this.suiteSettingsCache.set(organizationId, { value, at: Date.now() });
    return value;
  }

  /** Photos described + embedded today / catalogue pages read today (UTC day). */
  private async usedToday(organizationId: string): Promise<{ photos: number; pages: number }> {
    const since = utcDayStart().toISOString();
    try {
      const rows = (await this.db.execute(sql`
        select
          (select count(*)::int from ${vendorMedia} where organization_id = ${organizationId} and embedded_at >= ${since}::timestamptz) as photos,
          (select coalesce(sum(pages), 0)::int from ${vendorCatalogues} where organization_id = ${organizationId}
              and kind <> 'images' and status in ('reading', 'done', 'failed')
              and coalesce(finished_at, updated_at) >= ${since}::timestamptz) as pages
      `)) as unknown as Array<{ photos: number | string; pages: number | string }>;
      return { photos: Number(rows[0]?.photos) || 0, pages: Number(rows[0]?.pages) || 0 };
    } catch {
      return { photos: 0, pages: 0 };
    }
  }

  async getSuiteSettings(organizationId: string): Promise<VendorSuiteSettings> {
    const [stored, usedToday] = await Promise.all([this.storedSuiteSettings(organizationId), this.usedToday(organizationId)]);
    return { ...stored, usedToday };
  }

  async updateSuiteSettings(
    organizationId: string,
    actor: VendorActor,
    dto: UpdateVendorSuiteSettingsDto,
  ): Promise<VendorSuiteSettings> {
    if (!['owner', 'admin', 'super_admin'].includes(String(actor.role ?? ''))) {
      throw new ForbiddenException(VENDOR_SETTINGS_ADMIN_ONLY);
    }
    const given = definedOnly(dto);
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    const settings = (org.settings ?? {}) as Record<string, unknown>;
    const current = (settings.vendorSuite ?? {}) as StoredVendorSuiteSettings;
    const next: StoredVendorSuiteSettings = { ...current, ...given };
    await this.db
      .update(organizations)
      .set({ settings: { ...settings, vendorSuite: next } as any, updatedAt: new Date() })
      .where(eq(organizations.id, organizationId));
    this.suiteSettingsCache.delete(organizationId);
    return this.getSuiteSettings(organizationId);
  }

  /**
   * How many photos (described + embedded) / catalogue pages may still be read today. 0 when the
   * org switched vendor AI processing off. Callers stop (and keep the row for tomorrow) at 0.
   */
  async remainingDailyBudget(organizationId: string, kind: 'photos' | 'pages'): Promise<number> {
    const s = await this.storedSuiteSettings(organizationId);
    if (!s.aiProcessing) return 0;
    const used = await this.usedToday(organizationId);
    return kind === 'photos'
      ? Math.max(0, s.dailyPhotoLimit - used.photos)
      : Math.max(0, s.dailyPageLimit - used.pages);
  }

  /** POST /vendors/bulk (MCP bulk_vendor_action). */
  async bulk(
    organizationId: string,
    actor: VendorActor,
    dto: VendorBulkActionDto,
  ): Promise<{ action: string; updated: number; skipped: Array<{ vendorId: string; reason: string }> }> {
    const ids = [...new Set(dto.vendorIds ?? [])].slice(0, 200);
    const skipped: Array<{ vendorId: string; reason: string }> = [];
    let updated = 0;
    const found = ids.length
      ? await this.db
          .select({ id: vendorProfiles.id })
          .from(vendorProfiles)
          .where(and(eq(vendorProfiles.organizationId, organizationId), inArray(vendorProfiles.id, ids)))
      : [];
    const have = new Set(found.map((r) => r.id));
    for (const id of ids) if (!have.has(id)) skipped.push({ vendorId: id, reason: 'not_found' });
    const valid = ids.filter((id) => have.has(id));

    switch (dto.action) {
      case 'verify':
      case 'unverify': {
        if (!valid.length) break;
        const rows = await this.db
          .update(vendorProfiles)
          .set(
            dto.action === 'verify'
              ? { verifiedAt: new Date(), verifiedBy: actor.userId ?? null, updatedAt: new Date() }
              : { verifiedAt: null, verifiedBy: null, updatedAt: new Date() },
          )
          .where(and(eq(vendorProfiles.organizationId, organizationId), inArray(vendorProfiles.id, valid)))
          .returning({ id: vendorProfiles.id });
        updated = rows.length;
        break;
      }
      case 'not_vendor':
      case 'keep': {
        assertVendorManager(actor);
        const verdict = await this.verdictService();
        const res = await verdict.decide(organizationId, valid, dto.action, actor.userId ?? null, {
          leadCustomerTypeId: dto.leadCustomerTypeId,
          clearLeadCustomerType: dto.clearLeadCustomerType,
        });
        updated = res.updated;
        for (const id of res.skipped) skipped.push({ vendorId: id, reason: 'unchanged' });
        break;
      }
      case 'recheck': {
        const verdict = await this.verdictService();
        let n = 0;
        let capped = false;
        for (const id of valid) {
          if (capped || n >= 50) {
            skipped.push({ vendorId: id, reason: capped ? 'spend_cap' : 'limit' });
            continue;
          }
          n++;
          try {
            await verdict.checkVendor(organizationId, id, { force: false });
            updated++;
          } catch (err: any) {
            if (isSpendCapError(err)) capped = true;
            skipped.push({ vendorId: id, reason: capped ? 'spend_cap' : String(err?.message || err).slice(0, 200) });
          }
        }
        break;
      }
      case 'reprofile': {
        const profiler = await this.profilerService();
        for (const id of valid) {
          const r = await profiler
            .requestProfile(organizationId, id, 'manual', { force: true })
            .catch(() => ({ queued: false }));
          if (r.queued) updated++;
          else skipped.push({ vendorId: id, reason: 'not_queued' });
        }
        break;
      }
    }
    if (updated && (dto.action === 'not_vendor' || dto.action === 'keep')) this.phoneCache.delete(organizationId);
    return { action: dto.action, updated, skipped };
  }

  /**
   * Merge `sourceIds` INTO `targetId` (same vendor, several numbers / chats). Offerings move (on a
   * name clash the target's row wins, its empty fields are filled from the source, evidence and
   * media are merged), photos move (VendorMediaService.moveToVendor), catalogues move. Each source
   * stays as status removed with merged_into_id = target. Owner / admin / manager.
   */
  async merge(
    organizationId: string,
    targetId: string,
    sourceIds: string[],
    actor: VendorActor,
  ): Promise<{ target: VendorDetail; merged: number; offeringsMoved: number; mediaMoved: number; cataloguesMoved: number }> {
    assertVendorManager(actor);
    const ids = [...new Set(sourceIds)].filter((id) => id !== targetId).slice(0, 20);
    if (!ids.length) throw new BadRequestException('Pick at least one other vendor to merge.');
    const [target] = await this.db
      .select()
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, organizationId), eq(vendorProfiles.id, targetId)))
      .limit(1);
    if (!target) throw new NotFoundException('Vendor not found');
    if (target.status === 'removed') throw new BadRequestException('Restore this vendor before merging into it.');
    const sources = await this.db
      .select()
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, organizationId), inArray(vendorProfiles.id, ids)));
    if (sources.length !== ids.length) throw new NotFoundException('Vendor not found');
    if (sources.some((s) => s.mergedIntoId)) throw new BadRequestException('One of these vendors was already merged.');

    let offeringsMoved = 0;
    let mediaMoved = 0;
    let cataloguesMoved = 0;
    const media = await this.mediaService();
    const now = new Date();
    const notes: string[] = [];
    const fill: Partial<typeof vendorProfiles.$inferInsert> = {};
    let mediaRefs = target.mediaRefs;
    let lastContactAt = target.lastContactAt;
    let catalogueReceivedAt = target.catalogueReceivedAt;

    for (const s of sources) {
      await this.db.transaction(async (tx) => {
        const [tOffers, sOffers] = await Promise.all([
          tx.select().from(vendorOfferings).where(eq(vendorOfferings.vendorId, targetId)),
          tx.select().from(vendorOfferings).where(eq(vendorOfferings.vendorId, s.id)),
        ]);
        const byKey = new Map(tOffers.map((o) => [o.normalizedKey, o]));
        for (const so of sOffers) {
          const to = byKey.get(so.normalizedKey);
          if (!to) {
            await tx
              .update(vendorOfferings)
              .set({ vendorId: targetId, updatedAt: now })
              .where(eq(vendorOfferings.id, so.id));
            offeringsMoved++;
            continue;
          }
          const patch: Partial<typeof vendorOfferings.$inferInsert> = {
            evidence: mergeEvidence(to.evidence, so.evidence),
            mediaRefs: mergeMediaRefs(to.mediaRefs, so.mediaRefs),
            updatedAt: now,
          };
          for (const k of ['grade', 'sizes', 'thickness', 'quantity', 'rate', 'rateUnit', 'currency', 'notes', 'categoryId', 'categoryLabel', 'quotedAt', 'catalogProductId', 'varietyKey'] as const) {
            if (to[k] == null && so[k] != null) (patch as Record<string, unknown>)[k] = so[k];
          }
          // A person's confirmation is never lost: a confirmed source row makes the kept row confirmed.
          if (so.status === 'confirmed' && to.status !== 'confirmed') {
            patch.status = 'confirmed';
            patch.reviewedBy = so.reviewedBy ?? null;
            patch.reviewedAt = so.reviewedAt ?? null;
          }
          // The newer quote wins (rate + its unit / currency / quote time travel together).
          const tQuoted = to.quotedAt ? new Date(to.quotedAt).getTime() : 0;
          const sQuoted = so.quotedAt ? new Date(so.quotedAt).getTime() : 0;
          if (so.rate != null && to.rate != null && sQuoted > tQuoted) {
            patch.rate = so.rate;
            patch.rateUnit = so.rateUnit ?? to.rateUnit;
            patch.currency = so.currency ?? to.currency;
            patch.quotedAt = so.quotedAt;
          }
          await tx.update(vendorOfferings).set(patch).where(eq(vendorOfferings.id, to.id));
          // Photos linked to the source row follow the kept row before it goes.
          await tx.update(vendorMedia).set({ offeringId: to.id, updatedAt: now }).where(eq(vendorMedia.offeringId, so.id));
          await tx.delete(vendorOfferings).where(eq(vendorOfferings.id, so.id));
          offeringsMoved++;
        }
        // Catalogues: a source_ref already on the target stays with the source (unique per vendor).
        const moved = (await tx.execute(sql`
          update ${vendorCatalogues} c set vendor_id = ${targetId}, updated_at = now()
          where c.vendor_id = ${s.id}
            and (c.source_ref is null or not exists (
              select 1 from ${vendorCatalogues} t where t.vendor_id = ${targetId} and t.source_ref = c.source_ref))
          returning c.id
        `)) as unknown as Array<{ id: string }>;
        cataloguesMoved += moved.length;
        await tx
          .update(vendorProfiles)
          .set({ status: 'removed', mergedIntoId: targetId, updatedAt: now })
          .where(eq(vendorProfiles.id, s.id));
      });
      if (media) {
        try {
          mediaMoved += await media.moveToVendor(organizationId, s.id, targetId);
        } catch (err: any) {
          this.logger.warn(`[vendors] merge: photos of ${s.id} not moved: ${err?.message || err}`);
        }
      }
      for (const k of ['company', 'contactName', 'city', 'state', 'country', 'phone', 'website'] as const) {
        if (!target[k] && !fill[k] && s[k]) fill[k] = s[k];
      }
      mediaRefs = mergeMediaRefs(mediaRefs, s.mediaRefs, 50);
      if (s.lastContactAt && (!lastContactAt || s.lastContactAt > lastContactAt)) lastContactAt = s.lastContactAt;
      if (s.catalogueStatus === 'received' && !catalogueReceivedAt) catalogueReceivedAt = s.catalogueReceivedAt ?? now;
      notes.push(`Merged from ${s.company || s.contactName || 'vendor'}${s.phone ? ` (${s.phone})` : ''} on ${now.toISOString().slice(0, 10)}.`);
    }

    await this.db
      .update(vendorProfiles)
      .set({
        ...fill,
        mediaRefs,
        lastContactAt,
        ...(catalogueReceivedAt && target.catalogueStatus !== 'received'
          ? { catalogueStatus: 'received' as const, catalogueReceivedAt }
          : {}),
        notes: [target.notes, ...notes].filter(Boolean).join('\n').slice(0, 4000),
        updatedAt: now,
      })
      .where(eq(vendorProfiles.id, targetId));
    this.phoneCache.delete(organizationId);
    this.requestProfileEvent(organizationId, targetId, 'manual');
    return {
      target: await this.get(organizationId, targetId),
      merged: sources.length,
      offeringsMoved,
      mediaMoved,
      cataloguesMoved,
    };
  }

  // ── Matching: "who can supply X?" ───────────────────────────────────────────────────────────

  /**
   * Vendors offering what a customer asked for. The same hybrid retrieval as product discovery, run
   * over vendor_offerings and fused with RRF:
   *   keyword  — full-text on search_vector (any word) + pg_trgm word_similarity on raw_name (typos),
   *   semantic — cosine distance of the ask's text vector to the offering's vector (synonyms, Hinglish),
   *   variety  — the ask resolves (via the product hybrid search) to a catalog variety the offering is
   *              linked to: strongest signal, added as a bonus.
   * Rejected offerings never match; confirmed ones outrank drafts at equal score.
   */
  async findSuppliersForProduct(
    organizationId: string,
    name: string,
    opts: { includeDrafts?: boolean; limit?: number; queryEmbedding?: number[] | null } = {},
  ): Promise<SupplierMatch[]> {
    const q = clean(name, 200);
    if (!q) return [];
    const limit = Math.min(200, Math.max(1, opts.limit ?? 20));
    const poolSize = Math.max(limit * 4, 40);

    const [varietyKey, queryEmbedding, vocab] = await Promise.all([
      this.resolveAskVariety(organizationId, q),
      opts.queryEmbedding?.length
        ? Promise.resolve(opts.queryEmbedding)
        : this.embedText(organizationId, q).catch(() => null),
      loadDemandVocabulary(this.dbService, organizationId).catch(() => null),
    ]);
    const vocabWords = [...(vocab?.categoryWords ?? []), ...(vocab?.genericWords ?? [])];
    const distinct = distinctiveWords(q, vocab);

    const qv = queryEmbedding?.length ? `[${queryEmbedding.join(',')}]` : null;
    const vectorCte = qv
      ? sql`
        vector_ranked AS (
          SELECT id, row_number() OVER (ORDER BY dist) AS rnk
          FROM (
            SELECT o.id, (o.embedding <=> ${qv}::vector) AS dist
            FROM vendor_offerings o
            WHERE o.organization_id = ${organizationId} AND o.embedding IS NOT NULL AND o.status <> 'rejected'
          ) s
          WHERE dist < ${MAX_PRODUCT_TEXT_VECTOR_DISTANCE}
          ORDER BY dist
          LIMIT ${poolSize}
        )`
      : sql`vector_ranked AS (SELECT NULL::uuid AS id, NULL::bigint AS rnk WHERE false)`;
    const varietyCte = varietyKey
      ? sql`
        variety_hit AS (
          SELECT o.id FROM vendor_offerings o
          WHERE o.organization_id = ${organizationId} AND o.status <> 'rejected' AND o.variety_key = ${varietyKey}
        )`
      : sql`variety_hit AS (SELECT NULL::uuid AS id WHERE false)`;
    const distinctCte = distinct.length
      ? sql`
        name_hit AS (
          SELECT o.id FROM vendor_offerings o
          WHERE o.organization_id = ${organizationId} AND o.status <> 'rejected'
            AND EXISTS (
              SELECT 1
              FROM unnest(${sqlArray(distinct, 'text')}) w,
                   unnest(regexp_split_to_array(lower(o.raw_name), '[^[:alnum:]]+')) t
              WHERE t = w
                 OR (length(w) >= 5 AND length(t) >= 5
                     AND left(t, least(length(w), length(t))) = left(w, least(length(w), length(t)))
                     AND abs(length(w) - length(t)) <= 2)
            )
        )`
      : sql`name_hit AS (SELECT NULL::uuid AS id WHERE false)`;
    const statusFilter = opts.includeDrafts === false ? sql`AND o.status = 'confirmed'` : sql``;

    const rows = (await this.db.execute(sql`
      WITH kw_words AS (
        SELECT w FROM unnest(tsvector_to_array(to_tsvector('simple', ${q}))) w
        WHERE length(w) >= ${MIN_KEYWORD_LENGTH}
      ),
      kw AS (
        SELECT
          (SELECT nullif(string_agg(t, ' | ') FILTER (WHERE t <> ''), '')::tsquery
             FROM (SELECT plainto_tsquery('english', w)::text AS t FROM kw_words) x) AS t,
          (SELECT array_agg(w) FROM kw_words WHERE length(w) >= ${MIN_FUZZY_WORD_LENGTH}) AS words
      ),
      keyword_ranked AS (
        SELECT o.id, row_number() OVER (ORDER BY (coalesce(ts_rank(o.search_vector, kw.t), 0) + coalesce(fz.score, 0)) DESC) AS rnk
        FROM vendor_offerings o
        CROSS JOIN kw
        LEFT JOIN LATERAL (
          SELECT sum(s * CASE WHEN w = ANY(${sqlArray(vocabWords, 'text')}) THEN ${VOCAB_WORD_WEIGHT}::float ELSE 1.0 END) AS score
          FROM (SELECT w, word_similarity(w, o.raw_name) AS s FROM unnest(coalesce(kw.words, '{}'::text[])) w) z
          WHERE s >= ${FUZZY_NAME_SIMILARITY}
        ) fz ON true
        WHERE o.organization_id = ${organizationId} AND o.status <> 'rejected'
          AND ((kw.t IS NOT NULL AND o.search_vector @@ kw.t) OR fz.score >= ${FUZZY_NAME_SIMILARITY})
        LIMIT ${poolSize}
      ),
      ${vectorCte},
      ${varietyCte},
      ${distinctCte},
      fused AS (
        SELECT
          coalesce(k.id, v.id, h.id, n.id) AS id,
          coalesce(${KEYWORD_RRF_WEIGHT}::float / (${RRF_K} + k.rnk), 0)
            + coalesce(1.0 / (${RRF_K} + v.rnk), 0)
            + CASE WHEN h.id IS NOT NULL THEN ${VARIETY_BONUS}::float ELSE 0 END
            + CASE WHEN n.id IS NOT NULL THEN ${DISTINCTIVE_WORD_BONUS}::float ELSE 0 END AS score,
          (k.id IS NOT NULL) AS by_keyword,
          (v.id IS NOT NULL) AS by_semantic,
          (h.id IS NOT NULL) AS by_variety,
          (n.id IS NOT NULL) AS by_name
        FROM keyword_ranked k
        FULL OUTER JOIN vector_ranked v ON v.id = k.id
        FULL OUTER JOIN variety_hit h ON h.id = coalesce(k.id, v.id)
        FULL OUTER JOIN name_hit n ON n.id = coalesce(k.id, v.id, h.id)
      )
      SELECT f.id AS offering_id, f.score, f.by_keyword, f.by_semantic, f.by_variety, f.by_name,
        o.raw_name, o.rate, o.rate_unit, o.currency, o.status,
        p.id AS vendor_id, p.company, p.contact_name, p.city, p.phone, p.lead_id,
        l.conversation_id
      FROM fused f
      JOIN vendor_offerings o ON o.id = f.id
      JOIN vendor_profiles p ON p.id = o.vendor_id AND p.status <> 'removed' AND p.merged_into_id IS NULL
      JOIN leads l ON l.id = p.lead_id AND l.deleted_at IS NULL
      WHERE f.id IS NOT NULL ${statusFilter}
      ORDER BY f.score DESC, (o.status = 'confirmed') DESC, p.last_contact_at DESC NULLS LAST
      LIMIT ${limit}
    `)) as unknown as Array<Record<string, any>>;

    return rows.map((r) => ({
      vendorId: String(r.vendor_id),
      company: r.company ?? null,
      contactName: r.contact_name ?? null,
      city: r.city ?? null,
      phone: r.phone ?? null,
      leadId: String(r.lead_id),
      conversationId: r.conversation_id ?? null,
      offeringId: String(r.offering_id),
      offeringName: String(r.raw_name),
      rate: r.rate != null ? String(r.rate) : null,
      rateUnit: r.rate_unit ?? null,
      currency: r.currency ?? null,
      status: r.status as VendorOfferingStatus,
      score: Number(r.score) || 0,
      matchedBy: [
        ...(r.by_keyword ? (['keyword'] as const) : []),
        ...(r.by_semantic ? (['semantic'] as const) : []),
        ...(r.by_variety ? (['variety'] as const) : []),
        ...(r.by_name ? (['name'] as const) : []),
      ],
    }));
  }

  /** The catalog variety a customer ask denotes (same grounded link check as offerings); null if none. */
  private async resolveAskVariety(organizationId: string, ask: string): Promise<string | null> {
    try {
      return (await this.linkToCatalog(organizationId, ask))?.varietyKey ?? null;
    } catch {
      return null;
    }
  }

  /** For a list of asked-for names (enquiries board / missing-demand report): who offers each. */
  async matchDemand(organizationId: string, names: string[]) {
    const unique = [...new Set(names.map((s) => clean(s, 200)).filter((s): s is string => !!s))].slice(0, 50);
    const items = await Promise.all(
      unique.map(async (name) => {
        const vendors = await this.findSuppliersForProduct(organizationId, name, { limit: 10 });
        return { name, count: new Set(vendors.map((v) => v.vendorId)).size, vendors };
      }),
    );
    return { items };
  }

  // ── Guard: a buyer-side reply must never carry a vendor's phone number ──────────────────────

  private async vendorPhoneKeys(organizationId: string): Promise<Set<string>> {
    const hit = this.phoneCache.get(organizationId);
    if (hit && Date.now() - hit.at < PHONE_CACHE_TTL_MS) return hit.keys;
    // Removed profiles ("not a vendor") and deleted leads are not vendors any more.
    const rows = await this.db
      .select({ profilePhone: vendorProfiles.phone, leadPhone: leads.phone })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          // A merged profile's phone still belongs to a vendor (the merge target).
          sql`(${vendorProfiles.status} <> 'removed' or ${vendorProfiles.mergedIntoId} is not null)`,
        ),
      );
    const keys = new Set<string>();
    for (const r of rows) {
      for (const p of [r.profilePhone, r.leadPhone]) {
        const k = phoneKey(p);
        if (k) keys.add(k);
      }
    }
    this.phoneCache.set(organizationId, { keys, at: Date.now() });
    return keys;
  }

  /** The vendor phone number (as written) found in `text`, or null. Fails open. */
  async findVendorPhoneLeak(organizationId: string, text: string): Promise<string | null> {
    try {
      return findVendorPhoneInText(text, await this.vendorPhoneKeys(organizationId));
    } catch {
      return null;
    }
  }
}
