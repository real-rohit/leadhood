import { Inject, Injectable, Logger, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { vendorMedia, vendorProfiles } from '../../core/database/schema/vendors.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { ProductEmbeddingService } from '../products/product-embedding.service.js';
import type { InboundCustomerImageRef } from '../products/customer-inbound-media.util.js';
import { INBOUND_MEDIA_SETTLED_EVENT, INBOUND_TEXT_SAVED_EVENT } from '../tasks/utils/paused-reply-gate.util.js';
import { VendorsService } from './vendors.service.js';
import { VendorMediaService } from './vendor-media.service.js';
import { isVendorOrStopLabelled } from './vendor-guard.js';
import {
  VENDOR_PHOTO_MAX_DISTANCE,
  VENDOR_STOCK_WEAK_DISTANCE,
  vendorWorkersDisabled,
  type MessagePhotoMatch,
  type PhotoMatchVendor,
} from './vendor-suite.types.js';

/** Vendor matches kept under one customer photo. */
const MAX_VENDOR_MATCHES = 5;
/** Stock product ids kept. */
const MAX_STOCK_IDS = 5;
/** Photo matches running at once in this process (each is one embedding call, maybe a caption). */
const MAX_CONCURRENT = 2;
/** Waiting matches beyond this are dropped (a burst of 100 photos must not pile up in memory). */
const MAX_WAITING = 50;
/** RRF score of a strong offering text hit (keyword 2/61 + variety 3/61 + name 2/61 ≈ 0.115). */
const OFFERING_SCORE_FULL = 7 / 61;
const THUMB_LINK_SECONDS = 6 * 60 * 60;

export const ASK_VENDOR_DRAFT_TEXT = 'Hello, do you have this? Please share the rate and stock.';

function isImageMeta(meta: Record<string, unknown>): boolean {
  const t = String(meta.mediaType || '').toLowerCase();
  const m = String(meta.mimeType || '').toLowerCase();
  return t === 'image' || t.startsWith('image/') || m.startsWith('image/');
}

function imageRefOf(meta: Record<string, unknown>): InboundCustomerImageRef | null {
  if (!isImageMeta(meta)) return null;
  const storageKey = typeof meta.storageKey === 'string' ? meta.storageKey.trim() : '';
  const url = typeof meta.mediaUrl === 'string' ? meta.mediaUrl.trim() : '';
  if (!storageKey && !url) return null;
  return {
    storageKey: storageKey || undefined,
    url: url || undefined,
    mimeType: typeof meta.mimeType === 'string' ? meta.mimeType : undefined,
  };
}

/**
 * Customer photo → stock matches, and vendor matches when stock is weak (plan §F). Saved on
 * messages.metadata.photoMatch; vendorMatches never carry a phone, never reach the AI prompt, and are
 * stripped for viewers without the Vendors page (StorageService.hydrateMessageForClient strips them
 * for every client payload; inbox getMessages puts them back for members with the page).
 * Owner: be-flows. Contract: docs/vendors/contracts.md §4.5.
 */
@Injectable()
export class VendorPhotoMatchService {
  private readonly logger = new Logger(VendorPhotoMatchService.name);
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly dbService: DatabaseService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings: ProductEmbeddingService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => VendorMediaService))
    private readonly vendorMediaService: VendorMediaService,
    private readonly storage: StorageService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // ── Inbound hook ──────────────────────────────────────────────────────────────────────────────

  /**
   * Every inbound message whose media finished downloading (AI on or off). A vendor's photo / PDF goes
   * to the vendor library; a customer's photo is matched against stock (and vendors when stock is
   * weak). Runs only where background workers run (DISABLE_BACKGROUND_WORKERS=true → nothing).
   */
  @OnEvent(INBOUND_MEDIA_SETTLED_EVENT, { async: true })
  async onInboundMediaSettled(evt: { organizationId?: string; conversationId: string; messageId?: string }): Promise<void> {
    if (vendorWorkersDisabled() || !evt?.organizationId || !evt.messageId) return;
    const organizationId = evt.organizationId;
    try {
      const [row] = await this.db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          senderType: messages.senderType,
          isInternal: messages.isInternal,
          content: messages.content,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
          customerPhone: conversations.customerPhone,
          activeLeadId: conversations.activeLeadId,
        })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(
          and(
            eq(messages.id, evt.messageId),
            eq(messages.organizationId, organizationId),
            isNull(messages.deletedAt),
          ),
        )
        .limit(1);
      if (!row || row.senderType !== 'customer' || row.isInternal) return;
      // Group chats are handled by the group bot, never matched here.
      if (/@g\.us$/i.test(row.customerPhone || '')) return;
      const meta = (row.metadata || {}) as Record<string, unknown>;
      if (meta.mediaIngestFailed === true || meta.mediaIngestSkipped === true) return;

      const leadId = row.activeLeadId || (await this.leadForConversation(organizationId, row.conversationId));
      const guard = await isVendorOrStopLabelled(this.db, organizationId, {
        leadId,
        conversationId: row.conversationId,
      });
      const vendor = leadId ? await this.vendors.findVendorByLead(organizationId, leadId).catch(() => null) : null;

      if (vendor || guard.vendor) {
        if (!leadId) return;
        // A vendor's photo / PDF is what they sell: into the vendor library, never matched to stock.
        if (!vendor) await this.vendors.ensureProfileForLead(organizationId, leadId, {}).catch(() => undefined);
        await this.vendorMediaService
          .ingestInboundMessage(organizationId, {
            leadId,
            conversationId: row.conversationId,
            messageId: row.id,
            mediaType: typeof meta.mediaType === 'string' ? meta.mediaType : null,
            mimeType: typeof meta.mimeType === 'string' ? meta.mimeType : null,
            storageKey: typeof meta.storageKey === 'string' ? meta.storageKey : null,
            url: typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null,
            fileName: typeof meta.fileName === 'string' ? meta.fileName : null,
            text: row.content || null,
            at: row.createdAt,
          })
          .catch((err: unknown) => this.logger.warn(`vendor media ingest failed for ${row.id}: ${String(err)}`));
        return;
      }

      const image = imageRefOf(meta);
      if (!image) return;
      await this.limited(() =>
        this.matchCustomerPhoto(organizationId, {
          conversationId: row.conversationId,
          messageId: row.id,
          leadId,
          image,
        }),
      );
    } catch (err) {
      this.logger.warn(`photo match hook failed for ${evt.messageId}: ${String(err)}`);
    }
  }

  /**
   * Every saved customer text message (AI on or off). On a vendor chat, links become catalogues
   * (closing open outreach tasks) and a re-profile is queued, even when the AI is paused there. The
   * AI turn may ingest the same message too: link intake is deduped and profile runs are debounced.
   * Runs only where background workers run (DISABLE_BACKGROUND_WORKERS=true → nothing).
   */
  @OnEvent(INBOUND_TEXT_SAVED_EVENT, { async: true })
  async onInboundTextSaved(evt: { organizationId?: string; conversationId?: string; messageId?: string }): Promise<void> {
    if (vendorWorkersDisabled() || !evt?.organizationId || !evt.conversationId || !evt.messageId) return;
    const organizationId = evt.organizationId;
    try {
      const [row] = await this.db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          senderType: messages.senderType,
          isInternal: messages.isInternal,
          content: messages.content,
          createdAt: messages.createdAt,
          customerPhone: conversations.customerPhone,
          activeLeadId: conversations.activeLeadId,
        })
        .from(messages)
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(
          and(eq(messages.id, evt.messageId), eq(messages.organizationId, organizationId), isNull(messages.deletedAt)),
        )
        .limit(1);
      if (!row || row.senderType !== 'customer' || row.isInternal || !String(row.content || '').trim()) return;
      if (/@g\.us$/i.test(row.customerPhone || '')) return;
      const leadId = row.activeLeadId || (await this.leadForConversation(organizationId, row.conversationId));
      if (!leadId) return;
      let vendor = await this.vendors.findVendorByLead(organizationId, leadId).catch(() => null);
      if (!vendor) {
        const guard = await isVendorOrStopLabelled(this.db, organizationId, { leadId, conversationId: row.conversationId });
        if (!guard.vendor) return;
        await this.vendors.ensureProfileForLead(organizationId, leadId, {}).catch(() => undefined);
        vendor = await this.vendors.findVendorByLead(organizationId, leadId).catch(() => null);
        if (!vendor) return;
      }
      await this.vendorMediaService.ingestInboundMessage(organizationId, {
        leadId,
        conversationId: row.conversationId,
        messageId: row.id,
        mediaType: 'text',
        text: row.content || null,
        at: row.createdAt,
      });
    } catch (err) {
      this.logger.warn(`vendor text ingest failed for ${evt.messageId}: ${String(err)}`);
    }
  }

  private async leadForConversation(organizationId: string, conversationId: string): Promise<string | null> {
    const [lead] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.organizationId, organizationId), eq(leads.conversationId, conversationId), isNull(leads.deletedAt)))
      .orderBy(desc(leads.createdAt))
      .limit(1);
    return lead?.id ?? null;
  }

  /** At most MAX_CONCURRENT matches at once; extra ones wait (and are dropped past MAX_WAITING). */
  private async limited<T>(fn: () => Promise<T>): Promise<T | null> {
    if (this.running >= MAX_CONCURRENT) {
      if (this.waiting.length >= MAX_WAITING) {
        this.logger.warn('photo match queue full; skipping one customer photo');
        return null;
      }
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private async suiteSwitches(organizationId: string): Promise<{ photoMatch: boolean; vendorMatches: boolean }> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const suite = ((org?.settings as Record<string, any> | null)?.vendorSuite || {}) as Record<string, unknown>;
    return { photoMatch: suite.photoMatch !== false, vendorMatches: suite.vendorMatches !== false };
  }

  // ── Match ─────────────────────────────────────────────────────────────────────────────────────

  /** Runs for every inbound customer photo (AI on or off). Idempotent per message (skips if already set unless force). */
  async matchCustomerPhoto(
    organizationId: string,
    input: {
      conversationId: string;
      messageId: string;
      leadId?: string | null;
      image: InboundCustomerImageRef;
      force?: boolean;
    },
  ): Promise<MessagePhotoMatch | null> {
    const switches = await this.suiteSwitches(organizationId);
    if (!switches.photoMatch) return null;

    const [msg] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(and(eq(messages.id, input.messageId), eq(messages.organizationId, organizationId)))
      .limit(1);
    if (!msg) return null;
    const existing = (msg.metadata as Record<string, unknown> | null)?.photoMatch as MessagePhotoMatch | undefined;
    if (existing && !input.force) return existing;

    // A vendor's photo is never matched (it is what they sell).
    if (input.leadId) {
      const vendor = await this.vendors.findVendorByLead(organizationId, input.leadId).catch(() => null);
      if (vendor) return null;
    }
    if (!(await this.aiCore.canUseMultimodalEmbedding(organizationId).catch(() => false))) return null;

    const visionInput = await this.embeddings.resolveVisionImageInput(input.image);
    if (!visionInput) return null;
    let vector: number[];
    try {
      vector = await this.aiCore.generateMultimodalEmbedding(organizationId, { image: visionInput });
    } catch (err) {
      // Spend cap or provider error: no match saved, nothing retried.
      this.logger.warn(`photo match embed failed for ${input.messageId}: ${String(err)}`);
      return null;
    }
    if (!vector?.length) return null;

    const stock = await this.embeddings.searchByVector(organizationId, vector, MAX_STOCK_IDS).catch(() => []);
    const topDistance = stock.length ? Number(stock[0].distance) : null;
    const weak = topDistance === null || topDistance > VENDOR_STOCK_WEAK_DISTANCE;
    const pm: MessagePhotoMatch = {
      at: new Date().toISOString(),
      matchMode: topDistance === null ? 'empty' : weak ? 'similar' : 'exact',
      topDistance: topDistance === null ? null : Number(topDistance.toFixed(4)),
      productIds: stock.slice(0, MAX_STOCK_IDS).map((s) => s.productId),
    };
    if (weak && switches.vendorMatches) {
      const vendorMatches = await this.findVendorMatches(organizationId, vector, visionInput);
      pm.vendorMatches = vendorMatches;
      pm.vendorMatchCount = vendorMatches.length;
    }

    const [updated] = await this.db
      .update(messages)
      .set({
        metadata: sql`coalesce(${messages.metadata}, '{}'::jsonb) || jsonb_build_object('photoMatch', ${sql.param(
          pm as unknown as Record<string, any>,
          messages.metadata,
        )}::jsonb)`,
      })
      .where(and(eq(messages.id, input.messageId), eq(messages.organizationId, organizationId)))
      .returning();
    if (updated && this.realtime) {
      // hydrateMessageForClient strips vendorMatches (vendorMatchCount stays): clients with the Vendors
      // page fetch GET /vendors/photo-match/:messageId.
      this.realtime.emitConversationEvent(organizationId, input.conversationId, 'message_updated', {
        conversationId: input.conversationId,
        message: this.storage.hydrateMessageForClient(updated),
      });
    }
    return pm;
  }

  /** Vendor photos (same vector) + offering text hits (photo caption), merged by vendor, no phone. */
  private async findVendorMatches(
    organizationId: string,
    vector: number[],
    visionInput: string,
  ): Promise<PhotoMatchVendor[]> {
    const byVendor = new Map<string, PhotoMatchVendor>();
    const photoHits = await this.vendorMediaService
      .searchByVector(organizationId, vector, { limit: MAX_VENDOR_MATCHES, maxDistance: VENDOR_PHOTO_MAX_DISTANCE })
      .catch((err: unknown) => {
        this.logger.warn(`vendor photo search failed: ${String(err)}`);
        return [];
      });
    for (const h of photoHits) {
      const photo = h.photos[0];
      byVendor.set(h.vendorId, {
        vendorId: h.vendorId,
        name: h.name,
        city: h.city ?? null,
        offeringName: photo?.name ?? h.offerings[0]?.rawName ?? null,
        mediaId: photo?.mediaId ?? null,
        thumbUrl: photo?.thumbUrl ?? null,
        score: Number(Math.max(0, Math.min(1, h.score)).toFixed(4)),
      });
    }

    // Offering text: what the photo shows, in words (photo read model), against vendors' products.
    if (byVendor.size < MAX_VENDOR_MATCHES) {
      let caption = '';
      try {
        const described = await this.aiCore.describeProductPhoto(
          organizationId,
          visionInput,
          'A customer sent this product photo. Name the product (material, colour, pattern, finish) in a few English words.',
        );
        caption = [described.description, ...(described.tags || [])].join(' ').slice(0, 200);
      } catch (err) {
        this.logger.warn(`photo caption for vendor match failed: ${String(err)}`);
      }
      if (caption.trim()) {
        const suppliers = await this.vendors
          .findSuppliersForProduct(organizationId, caption, { limit: 20, queryEmbedding: vector })
          .catch(() => []);
        for (const s of suppliers) {
          if (byVendor.has(s.vendorId)) continue;
          // Keyword / name / variety evidence only: a cross-modal vector alone is too loose here.
          if (!s.matchedBy.some((m) => m === 'keyword' || m === 'name' || m === 'variety')) continue;
          byVendor.set(s.vendorId, {
            vendorId: s.vendorId,
            name: s.company || s.contactName || 'Vendor',
            city: s.city ?? null,
            offeringName: s.offeringName,
            mediaId: null,
            thumbUrl: null,
            score: Number((0.6 * Math.min(1, s.score / OFFERING_SCORE_FULL)).toFixed(4)),
          });
          if (byVendor.size >= MAX_VENDOR_MATCHES * 2) break;
        }
      }
    }
    if (!byVendor.size) return [];

    // Only live vendors (not removed / merged, lead not deleted).
    const live = await this.db
      .select({ id: vendorProfiles.id })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          inArray(vendorProfiles.id, [...byVendor.keys()]),
          sql`${vendorProfiles.status} <> 'removed'`,
          isNull(vendorProfiles.mergedIntoId),
        ),
      );
    const liveIds = new Set(live.map((r) => r.id));
    return [...byVendor.values()]
      .filter((v) => liveIds.has(v.vendorId))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_VENDOR_MATCHES);
  }

  // ── Reads ─────────────────────────────────────────────────────────────────────────────────────

  /** Full photoMatch of one message (vendor gate is checked by the caller), with fresh thumbnail links. */
  async getForMessage(organizationId: string, messageId: string): Promise<MessagePhotoMatch | null> {
    const [msg] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.organizationId, organizationId), isNull(messages.deletedAt)))
      .limit(1);
    if (!msg) throw new NotFoundException('Message not found');
    const pm = (msg.metadata as Record<string, unknown> | null)?.photoMatch as MessagePhotoMatch | undefined;
    if (!pm) return null;
    const matches = Array.isArray(pm.vendorMatches) ? pm.vendorMatches : [];
    const mediaIds = matches.map((m) => m.mediaId).filter((id): id is string => !!id);
    const keyById = new Map<string, { key: string | null; mimeType: string | null }>();
    if (mediaIds.length) {
      const rows = await this.db
        .select({ id: vendorMedia.id, storageKey: vendorMedia.storageKey, mimeType: vendorMedia.mimeType })
        .from(vendorMedia)
        .where(and(eq(vendorMedia.organizationId, organizationId), inArray(vendorMedia.id, mediaIds), isNull(vendorMedia.deletedAt)));
      for (const r of rows) keyById.set(r.id, { key: r.storageKey, mimeType: r.mimeType });
    }
    const fresh = await Promise.all(
      matches.map(async (m) => {
        const hit = m.mediaId ? keyById.get(m.mediaId) : undefined;
        if (m.mediaId && !hit) return { ...m, mediaId: null, thumbUrl: null };
        if (!hit?.key) return m;
        const thumbUrl = await this.storage
          .signedDownloadUrl(hit.key, {
            fileName: hit.key.split('/').pop() || 'photo.jpg',
            contentType: hit.mimeType || 'image/jpeg',
            expiresInSeconds: THUMB_LINK_SECONDS,
          })
          .catch(() => null);
        return { ...m, thumbUrl: thumbUrl ?? m.thumbUrl ?? null };
      }),
    );
    return { ...pm, vendorMatches: fresh, vendorMatchCount: fresh.length };
  }

  /** "Ask vendor": the vendor chat + a ready English draft + the customer photo to attach. */
  async askVendorDraft(
    organizationId: string,
    messageId: string,
    vendorId: string,
  ): Promise<{
    vendorId: string;
    leadId: string;
    conversationId: string | null;
    draftText: string;
    attachment: { storageKey: string | null; url: string | null; mimeType: string | null } | null;
  }> {
    const [msg] = await this.db
      .select({ metadata: messages.metadata, senderType: messages.senderType })
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.organizationId, organizationId), isNull(messages.deletedAt)))
      .limit(1);
    if (!msg) throw new NotFoundException('Message not found');
    const [vendor] = await this.db
      .select({ id: vendorProfiles.id, leadId: vendorProfiles.leadId, conversationId: leads.conversationId })
      .from(vendorProfiles)
      .innerJoin(leads, and(eq(leads.id, vendorProfiles.leadId), isNull(leads.deletedAt)))
      .where(
        and(
          eq(vendorProfiles.organizationId, organizationId),
          eq(vendorProfiles.id, vendorId),
          sql`${vendorProfiles.status} <> 'removed'`,
        ),
      )
      .limit(1);
    if (!vendor) throw new NotFoundException('Vendor not found');

    const meta = (msg.metadata || {}) as Record<string, unknown>;
    const image = imageRefOf(meta);
    const attachment = image
      ? {
          storageKey: image.storageKey ?? null,
          url: image.storageKey ? this.storage.resolveProxyMediaUrl(image.storageKey.replace(/^\/+/, '')) : image.url ?? null,
          mimeType: image.mimeType ?? 'image/jpeg',
        }
      : null;
    return {
      vendorId: vendor.id,
      leadId: vendor.leadId,
      conversationId: vendor.conversationId ?? null,
      draftText: ASK_VENDOR_DRAFT_TEXT,
      attachment,
    };
  }
}
