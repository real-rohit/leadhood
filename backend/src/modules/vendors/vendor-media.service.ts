import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { and, count, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import sharp from 'sharp';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  vendorMedia,
  vendorOfferings,
  vendorProfiles,
  type VendorMediaRef,
} from '../../core/database/schema/vendors.js';
import { messages } from '../../core/database/schema/conversations.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { isTransientInboundMediaUrl } from '../../infrastructure/storage/media-url.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { photoReadModel } from '../ai/utils/ai-model-settings.util.js';
import type { InboundCustomerImageRef } from '../products/customer-inbound-media.util.js';
import { safeFetchImage } from '../website-check/safe-fetch.util.js';
import type {
  UpdateVendorMediaDto,
  VendorMediaQueryDto,
} from './dto/vendor-media.dto.js';
import {
  VENDOR_CATALOGUE_RECEIVED_EVENT,
  VENDOR_LIST_THUMBS,
  VENDOR_MAX_ATTEMPTS,
  VENDOR_MEDIA_ADDED_EVENT,
  VENDOR_MEDIA_EMBED_JOB,
  VENDOR_MEDIA_QUEUE,
  VENDOR_PHOTO_MAX_DISTANCE,
  VENDOR_PROFILE_REQUESTED_EVENT,
  vendorWorkersDisabled,
  type VendorCatalogueKind,
  type VendorCatalogueReceivedEvent,
  type VendorMediaAddedEvent,
  type VendorMediaEmbedJobData,
  type VendorMediaSource,
  type VendorMediaView,
  type VendorPhotoSearchHit,
  type VendorProfileReason,
  type VendorProfileRequestedEvent,
} from './vendor-suite.types.js';
import { VendorsService } from './vendors.service.js';
import { VendorCatalogueService } from './vendor-catalogue.service.js';
import { normalizeOfferingName } from './vendor-offering-name.util.js';
import { extractCatalogueLinks, isPdfUrl } from './vendor-website.util.js';
import {
  MEDIA_EMBED_ERROR_DAILY_LIMIT,
  MEDIA_EMBED_ERROR_SPEND_CAP,
  VENDOR_UPLOAD_MAX_BYTES,
  decodeMediaCursor,
  encodeMediaCursor,
  isPdfRef,
  photoDescribeSchema,
  cleanPhotoDescription,
  vendorMediaKey,
  imageExtFor,
} from './vendor-media.util.js';

/** The unique per-vendor offering key of a name ('' when the name is unusable). */
const offeringKey = (name: string | null | undefined): string => normalizeOfferingName(name ?? '')?.normalizedKey ?? '';

/** What embedMedia did with one photo. */
export type VendorEmbedOutcome = 'embedded' | 'skipped' | 'daily_limit' | 'spend_cap' | 'failed';

/** One inbound vendor chat message (VendorMediaService.ingestInboundMessage). */
export interface VendorInboundMessage {
  leadId: string;
  conversationId: string | null;
  messageId: string;
  /** image | video | document | audio | text */
  mediaType?: string | null;
  mimeType?: string | null;
  storageKey?: string | null;
  url?: string | null;
  fileName?: string | null;
  text?: string | null;
  at?: Date;
}

/** Input image for photo search: raw bytes, or a stored ref. */
export type VendorSearchImage =
  | { buffer: Buffer; mimeType: string }
  | { base64: string; mimeType: string }
  | InboundCustomerImageRef;

/** POST /vendors/photo-search input (one of). */
export interface VendorPhotoSearchInput {
  buffer?: Buffer | null;
  mimeType?: string | null;
  fileData?: string | null;
  fileUrl?: string | null;
  messageId?: string | null;
  mediaId?: string | null;
}

const EMBED_SWEEP_INTERVAL_MS = 10 * 60_000;
const EMBED_SWEEP_FIRST_RUN_MS = 2 * 60_000;
const EMBED_SWEEP_BATCH = 50;
/** Photos sent to the vision / embedding models are made at most this big. */
const MODEL_IMAGE_PX = 1600;
const THUMB_WIDTH = 320;
/** Photo hits looked at before grouping by vendor. */
const SEARCH_POOL = 200;
const PHOTOS_PER_VENDOR = 4;

const mediaColumns = {
  id: vendorMedia.id,
  organizationId: vendorMedia.organizationId,
  vendorId: vendorMedia.vendorId,
  offeringId: vendorMedia.offeringId,
  catalogueId: vendorMedia.catalogueId,
  storageKey: vendorMedia.storageKey,
  url: vendorMedia.url,
  mimeType: vendorMedia.mimeType,
  width: vendorMedia.width,
  height: vendorMedia.height,
  contentHash: vendorMedia.contentHash,
  source: vendorMedia.source,
  sourceRef: vendorMedia.sourceRef,
  pageNumber: vendorMedia.pageNumber,
  aiCaption: vendorMedia.aiCaption,
  aiProductName: vendorMedia.aiProductName,
  aiTags: vendorMedia.aiTags,
  productName: vendorMedia.productName,
  caption: vendorMedia.caption,
  labelStatus: vendorMedia.labelStatus,
  embeddedAt: vendorMedia.embeddedAt,
  embedAttempts: vendorMedia.embedAttempts,
  embedError: vendorMedia.embedError,
  createdAt: vendorMedia.createdAt,
  deletedAt: vendorMedia.deletedAt,
};

type MediaRow = {
  id: string;
  organizationId: string;
  vendorId: string;
  offeringId: string | null;
  catalogueId: string | null;
  storageKey: string | null;
  url: string | null;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  contentHash: string | null;
  source: VendorMediaSource;
  sourceRef: string | null;
  pageNumber: number | null;
  aiCaption: string | null;
  aiProductName: string | null;
  aiTags: string[] | null;
  productName: string | null;
  caption: string | null;
  labelStatus: 'ai' | 'edited';
  embeddedAt: Date | null;
  embedAttempts: number;
  embedError: string | null;
  createdAt: Date;
  deletedAt: Date | null;
};

type AddOpts = {
  fileName?: string | null;
  mimeType?: string | null;
  source: VendorMediaSource;
  sourceRef?: string | null;
  pageNumber?: number | null;
  offeringId?: string | null;
  catalogueId?: string | null;
  productName?: string | null;
  caption?: string | null;
  userId?: string | null;
  /** Skip the vendor lookup (caller already checked it). */
  vendorChecked?: boolean;
};

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

/**
 * Vendor photo library (plan §C): describe (photoReadModel) + embed (gemini-embedding-2) each photo,
 * edit / link / delete, search by photo. Owner: be-media. Contract: docs/vendors/contracts.md §4.3.
 */
@Injectable()
export class VendorMediaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VendorMediaService.name);
  private sweepTimer: NodeJS.Timeout | null = null;
  private sweepStarter: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(
    private readonly dbService: DatabaseService,
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => VendorCatalogueService))
    private readonly catalogues: VendorCatalogueService,
    @InjectQueue(VENDOR_MEDIA_QUEUE)
    private readonly queue: Queue,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------------------------
  // Lifecycle: embed sweep (workers on only)
  // -------------------------------------------------------------------------------------------

  onModuleInit() {
    if (vendorWorkersDisabled()) return;
    this.sweepStarter = setTimeout(() => {
      void this.sweepPendingEmbeds();
      this.sweepTimer = setInterval(() => void this.sweepPendingEmbeds(), EMBED_SWEEP_INTERVAL_MS);
    }, EMBED_SWEEP_FIRST_RUN_MS);
  }

  onModuleDestroy() {
    if (this.sweepStarter) clearTimeout(this.sweepStarter);
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /**
   * Requeue photos not embedded yet (< 3 tries): new ones after 5 min, failed ones after 30 min,
   * daily-limit / spend-cap ones the next day. Removed vendors are skipped. 50 per tick.
   */
  async sweepPendingEmbeds(): Promise<number> {
    if (this.sweeping || vendorWorkersDisabled()) return 0;
    this.sweeping = true;
    try {
      const now = Date.now();
      const newBefore = new Date(now - 5 * 60_000).toISOString();
      const retryBefore = new Date(now - 30 * 60_000).toISOString();
      const rows = (await this.db.execute(sql`
        select vm.id, vm.organization_id
        from ${vendorMedia} vm
        join ${vendorProfiles} vp on vp.id = vm.vendor_id
        where vm.embedded_at is null and vm.deleted_at is null and vm.embed_attempts < ${VENDOR_MAX_ATTEMPTS}
          and vp.status <> 'removed'
          and (
            (vm.embed_error is null and vm.created_at < ${newBefore}::timestamptz)
            or (vm.embed_error in (${MEDIA_EMBED_ERROR_DAILY_LIMIT}, ${MEDIA_EMBED_ERROR_SPEND_CAP})
                and vm.updated_at < date_trunc('day', now()))
            or (vm.embed_error is not null
                and vm.embed_error not in (${MEDIA_EMBED_ERROR_DAILY_LIMIT}, ${MEDIA_EMBED_ERROR_SPEND_CAP})
                and vm.updated_at < ${retryBefore}::timestamptz)
          )
        order by vm.created_at asc
        limit ${EMBED_SWEEP_BATCH}
      `)) as unknown as Array<{ id: string; organization_id: string }>;
      for (const r of rows) {
        await this.enqueueEmbed(r.organization_id, r.id).catch(() => undefined);
      }
      return rows.length;
    } catch (err: any) {
      this.logger.warn(`vendor media sweep failed: ${err?.message || err}`);
      return 0;
    } finally {
      this.sweeping = false;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Intake
  // -------------------------------------------------------------------------------------------

  /** Entry point for a vendor chat message (called by be-flows from the inbound pipeline). */
  async ingestInboundMessage(
    organizationId: string,
    msg: VendorInboundMessage,
  ): Promise<{ vendorId: string | null; photos: number; catalogues: number }> {
    const vendor = await this.vendors.findVendorByLead(organizationId, msg.leadId);
    if (!vendor || vendor.status === 'removed') return { vendorId: null, photos: 0, catalogues: 0 };

    const kinds = new Set<VendorCatalogueKind>();
    let photos = 0;
    let catalogues = 0;
    const mediaType = (msg.mediaType || '').toLowerCase();
    const mime = (msg.mimeType || '').toLowerCase();
    const hasFile = !!(msg.storageKey || msg.url);

    if (hasFile && (mediaType === 'image' || mime.startsWith('image/'))) {
      const r = await this.addFromRefs(
        organizationId,
        vendor.id,
        [{ storageKey: msg.storageKey ?? undefined, url: msg.url ?? undefined, mediaType: 'image', messageId: msg.messageId }],
        { source: 'chat', sourceRef: msg.messageId },
      ).catch((err) => {
        this.logger.warn(`vendor photo intake failed (msg ${msg.messageId}): ${err?.message || err}`);
        return { added: 0, mediaIds: [] as string[] };
      });
      photos += r.added;
      if (r.added) kinds.add('images');
    } else if (
      hasFile &&
      isPdfRef({ mimeType: mime, fileName: msg.fileName, storageKey: msg.storageKey, url: msg.url })
    ) {
      const c = await this.catalogues
        .createFromRef(
          organizationId,
          vendor.id,
          {
            storageKey: msg.storageKey ?? undefined,
            url: msg.url ?? undefined,
            mediaType: 'document',
            messageId: msg.messageId,
            fileName: msg.fileName ?? null,
            mimeType: msg.mimeType ?? 'application/pdf',
          },
          { source: 'chat', sourceRef: msg.messageId },
        )
        .catch((err) => {
          this.logger.warn(`vendor PDF intake failed (msg ${msg.messageId}): ${err?.message || err}`);
          return null;
        });
      if (c) {
        catalogues++;
        kinds.add('pdf');
      }
    }

    for (const link of extractCatalogueLinks(msg.text, 2)) {
      const r = await this.catalogues
        .createFromLinkInternal(organizationId, vendor.id, link, { source: 'chat', sourceRef: link })
        .catch((err) => {
          this.logger.debug(`vendor link intake skipped (${link}): ${err?.message || err}`);
          return null;
        });
      if (r?.created) {
        catalogues++;
        kinds.add(isPdfUrl(link) ? 'pdf' : 'website');
      }
    }

    for (const kind of kinds) this.emitCatalogueReceived(organizationId, vendor.id, kind);
    const reason: VendorProfileReason = catalogues ? 'catalogue' : photos ? 'media' : 'message';
    this.emitProfileRequested(organizationId, vendor.id, reason);
    return { vendorId: vendor.id, photos, catalogues };
  }

  /** VendorsService.ensureProfileForLead / group intake: new files on a vendor → library. */
  @OnEvent(VENDOR_MEDIA_ADDED_EVENT, { async: true })
  async onMediaAdded(e: VendorMediaAddedEvent): Promise<void> {
    try {
      if (!e?.organizationId || !e.vendorId || !e.refs?.length) return;
      const pdfRefs = e.refs.filter((r) => (r.mediaType || '').toLowerCase() === 'document' && isPdfRef({ storageKey: r.storageKey, url: r.url }));
      const r = await this.addFromRefs(e.organizationId, e.vendorId, e.refs, {
        source: e.source,
        sourceRef: e.sourceRef ?? null,
      });
      let pdfs = 0;
      for (const ref of pdfRefs) {
        const c = await this.catalogues
          .createFromRef(
            e.organizationId,
            e.vendorId,
            { ...ref, mimeType: 'application/pdf' },
            {
              source: e.source === 'group' ? 'group' : 'chat',
              sourceRef: ref.messageId ?? e.sourceRef ?? ref.storageKey ?? ref.url ?? null,
            },
          )
          .catch(() => null);
        if (c) pdfs++;
      }
      if (r.added) this.emitCatalogueReceived(e.organizationId, e.vendorId, 'images');
      if (pdfs) this.emitCatalogueReceived(e.organizationId, e.vendorId, 'pdf');
      if (r.added || pdfs) {
        this.emitProfileRequested(e.organizationId, e.vendorId, pdfs ? 'catalogue' : e.source === 'group' ? 'group' : 'media');
      }
    } catch (err: any) {
      this.logger.warn(`vendor media event failed (vendor ${e?.vendorId}): ${err?.message || err}`);
    }
  }

  /** Save refs (already stored files) to the library; dedupe by content hash; enqueue embeds. */
  async addFromRefs(
    organizationId: string,
    vendorId: string,
    refs: VendorMediaRef[],
    opts: {
      source: VendorMediaSource;
      sourceRef?: string | null;
      offeringId?: string | null;
      catalogueId?: string | null;
      productName?: string | null;
      userId?: string | null;
    },
  ): Promise<{ added: number; mediaIds: string[] }> {
    const vendor = await this.vendorRow(organizationId, vendorId);
    if (!vendor || vendor.status === 'removed') return { added: 0, mediaIds: [] };
    const mediaIds: string[] = [];
    const seen = new Set<string>();
    for (const ref of refs.slice(0, 50)) {
      const type = (ref.mediaType || '').toLowerCase();
      // Photos only (plan): videos, voice notes and documents are not photos.
      if (type && type !== 'image' && !type.startsWith('image/')) continue;
      const id = ref.storageKey || ref.url;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      try {
        const file = await this.readRefBytes(ref);
        if (!file) continue;
        const r = await this.addBufferInternal(organizationId, vendorId, file.buffer, {
          mimeType: file.mimeType,
          fileName: null,
          source: opts.source,
          sourceRef: ref.messageId ?? opts.sourceRef ?? null,
          offeringId: opts.offeringId ?? null,
          catalogueId: opts.catalogueId ?? null,
          productName: opts.productName ?? null,
          userId: opts.userId ?? null,
          vendorChecked: true,
        });
        if (r && !r.duplicate) mediaIds.push(r.view.id);
      } catch (err: any) {
        this.logger.debug(`vendor media ref skipped (${id.slice(-60)}): ${err?.message || err}`);
      }
    }
    return { added: mediaIds.length, mediaIds };
  }

  /** Upload bytes under vendors/<org>/<vendorId>/…; null = duplicate (same hash for this vendor). */
  async addFromBuffer(
    organizationId: string,
    vendorId: string,
    buffer: Buffer,
    opts: {
      fileName: string;
      mimeType: string;
      source: VendorMediaSource;
      sourceRef?: string | null;
      pageNumber?: number | null;
      offeringId?: string | null;
      catalogueId?: string | null;
      productName?: string | null;
      caption?: string | null;
      userId?: string | null;
    },
  ): Promise<VendorMediaView | null> {
    const r = await this.addBufferInternal(organizationId, vendorId, buffer, opts);
    return r && !r.duplicate ? r.view : null;
  }

  /** POST /vendors/:id/media/upload: one photo from a person. */
  async uploadPhoto(
    organizationId: string,
    vendorId: string,
    buffer: Buffer,
    opts: {
      fileName: string;
      mimeType: string;
      offeringId?: string | null;
      productName?: string | null;
      caption?: string | null;
      userId?: string | null;
    },
  ): Promise<{ media: VendorMediaView; duplicate: boolean }> {
    if (!buffer?.length) throw new BadRequestException('The photo is empty.');
    if (buffer.length > VENDOR_UPLOAD_MAX_BYTES) throw new BadRequestException('The photo is larger than 15 MB.');
    if (opts.mimeType && !/^image\//i.test(opts.mimeType)) {
      throw new BadRequestException('Only photos can be added here (JPEG, PNG, WebP or HEIC).');
    }
    const r = await this.addBufferInternal(organizationId, vendorId, buffer, {
      ...opts,
      source: 'upload',
      requireUsable: true,
    });
    if (!r) throw new BadRequestException('This file is not a photo we can read.');
    return { media: r.view, duplicate: r.duplicate };
  }

  /** POST /vendors/:id/media (JSON, base64 or link): up to 10 photos. */
  async addFiles(
    organizationId: string,
    vendorId: string,
    files: Array<{ fileName: string; mimeType: string; fileData?: string; fileUrl?: string }>,
    opts: { offeringId?: string | null; productName?: string | null; userId?: string | null },
  ): Promise<{ added: number; items: VendorMediaView[]; duplicates: number }> {
    const items: VendorMediaView[] = [];
    let duplicates = 0;
    for (const f of files.slice(0, 10)) {
      let buffer: Buffer | null = null;
      let mimeType = f.mimeType;
      if (f.fileData) {
        buffer = Buffer.from(f.fileData.replace(/^data:[^;]+;base64,/, ''), 'base64');
      } else if (f.fileUrl) {
        const got = await safeFetchImage(f.fileUrl, VENDOR_UPLOAD_MAX_BYTES);
        if (!got) throw new BadRequestException(`Could not download a photo from ${f.fileUrl.slice(0, 120)}.`);
        buffer = got.bytes;
        mimeType = got.mimeType;
      }
      if (!buffer?.length) throw new BadRequestException(`${f.fileName}: send fileData (base64) or fileUrl.`);
      const r = await this.uploadPhoto(organizationId, vendorId, buffer, {
        fileName: f.fileName,
        mimeType,
        offeringId: opts.offeringId ?? null,
        productName: opts.productName ?? null,
        userId: opts.userId ?? null,
      });
      if (r.duplicate) duplicates++;
      else items.push(r.media);
    }
    return { added: items.length, items, duplicates };
  }

  private async addBufferInternal(
    organizationId: string,
    vendorId: string,
    buffer: Buffer,
    opts: AddOpts & { requireUsable?: boolean },
  ): Promise<{ view: VendorMediaView; duplicate: boolean } | null> {
    if (!opts.vendorChecked) {
      const vendor = await this.vendorRow(organizationId, vendorId);
      if (!vendor) throw new NotFoundException('Vendor not found');
      if (vendor.status === 'removed') throw new BadRequestException('This vendor was removed.');
    }
    if (opts.offeringId) await this.assertOfferingOfVendor(organizationId, vendorId, opts.offeringId);

    const hash = createHash('sha256').update(buffer).digest('hex');
    const existing = await this.findByHash(vendorId, hash);
    if (existing?.deletedAt) {
      // The same photo was deleted earlier and is sent / uploaded again: bring that row back (the
      // unique (vendor, hash) index keeps deleted rows, so a new row cannot be added).
      const restored = await this.restoreDeleted(organizationId, existing, opts);
      if (restored) return { view: this.toView(restored), duplicate: false };
    }
    if (existing && !existing.deletedAt) return { view: this.toView(existing), duplicate: true };

    let meta: sharp.Metadata;
    try {
      meta = await sharp(buffer).metadata();
    } catch {
      if (opts.requireUsable) throw new BadRequestException('This file is not a photo we can read.');
      return null;
    }
    const format = meta.format || '';
    let out = buffer;
    let mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : '';
    if (!mimeType) {
      // HEIC / TIFF / GIF / AVIF … → JPEG so every client and model can show it.
      try {
        out = await sharp(buffer, { animated: false }).rotate().jpeg({ quality: 85, mozjpeg: true }).toBuffer();
        mimeType = 'image/jpeg';
      } catch {
        if (opts.requireUsable) {
          throw new BadRequestException('This photo format cannot be read. Send a JPEG, PNG or WebP photo.');
        }
        return null;
      }
    }
    // EXIF orientations 5–8 are turned a quarter: the shown photo has width and height swapped.
    const turned = (meta.orientation ?? 1) >= 5;
    const width = (turned ? meta.height : meta.width) ?? null;
    const height = (turned ? meta.width : meta.height) ?? null;

    const key = vendorMediaKey(organizationId, vendorId, randomUUID(), imageExtFor(mimeType));
    await this.storage.uploadBuffer(key, out, mimeType);

    const productName = clean(opts.productName, 200);
    const caption = clean(opts.caption, 1000);
    const [row] = await this.db
      .insert(vendorMedia)
      .values({
        organizationId,
        vendorId,
        offeringId: opts.offeringId ?? null,
        catalogueId: opts.catalogueId ?? null,
        storageKey: key,
        mimeType,
        width,
        height,
        fileSize: out.length,
        contentHash: hash,
        source: opts.source,
        sourceRef: clean(opts.sourceRef, 2000),
        pageNumber: opts.pageNumber ?? null,
        productName,
        caption,
        labelStatus: opts.source === 'upload' && (productName || caption) ? 'edited' : 'ai',
        createdBy: opts.userId ?? null,
      })
      .onConflictDoNothing()
      .returning(mediaColumns);
    if (!row) {
      // Same bytes saved at the same moment by another path: keep that one.
      await this.storage.delete(key).catch(() => undefined);
      const again = await this.findByHash(vendorId, hash);
      return again ? { view: this.toView(again), duplicate: true } : null;
    }
    await this.enqueueEmbed(organizationId, row.id).catch((err) =>
      this.logger.warn(`vendor media enqueue failed (${row.id}): ${err?.message || err}`),
    );
    return { view: this.toView(row as MediaRow), duplicate: false };
  }

  // -------------------------------------------------------------------------------------------
  // Read / edit
  // -------------------------------------------------------------------------------------------

  async list(
    organizationId: string,
    vendorId: string,
    q: VendorMediaQueryDto,
  ): Promise<{ items: VendorMediaView[]; nextCursor: string | null; total: number }> {
    const vendor = await this.vendorRow(organizationId, vendorId);
    if (!vendor) throw new NotFoundException('Vendor not found');
    const limit = Math.min(100, Math.max(1, q.limit ?? 40));
    const filters: SQL[] = [
      eq(vendorMedia.organizationId, organizationId),
      eq(vendorMedia.vendorId, vendorId),
      isNull(vendorMedia.deletedAt),
    ];
    if (q.offeringId) filters.push(eq(vendorMedia.offeringId, q.offeringId));
    const search = clean(q.q, 200);
    if (search) {
      const like = `%${search.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      filters.push(
        or(
          ilike(vendorMedia.productName, like),
          ilike(vendorMedia.aiProductName, like),
          ilike(vendorMedia.caption, like),
          ilike(vendorMedia.aiCaption, like),
          sql`${vendorMedia.aiTags}::text ilike ${like}`,
        )!,
      );
    }
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(vendorMedia)
      .where(and(...filters));

    const cursor = decodeMediaCursor(q.cursor);
    const pageFilters = [...filters];
    if (cursor) {
      // Compared at full (microsecond) precision: the cursor holds created_at::text.
      pageFilters.push(
        sql`(${vendorMedia.createdAt}, ${vendorMedia.id}) < (${cursor.c}::timestamptz, ${cursor.id}::uuid)`,
      );
    }
    const rows = (await this.db
      .select({ ...mediaColumns, createdAtText: sql<string>`${vendorMedia.createdAt}::text` })
      .from(vendorMedia)
      .where(and(...pageFilters))
      .orderBy(desc(vendorMedia.createdAt), desc(vendorMedia.id))
      .limit(limit + 1)) as Array<MediaRow & { createdAtText: string }>;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => this.toView(r)),
      nextCursor: rows.length > limit && last ? encodeMediaCursor(last.createdAtText || last.createdAt, last.id) : null,
      total: Number(total) || 0,
    };
  }

  /** One photo (not deleted). */
  async getOne(organizationId: string, mediaId: string): Promise<VendorMediaView> {
    const row = await this.mediaRow(organizationId, mediaId);
    if (!row || row.deletedAt) throw new NotFoundException('Photo not found');
    return this.toView(row);
  }

  /** Up to `perVendor` newest photos per vendor (list photo strip). */
  async thumbsForVendors(
    organizationId: string,
    vendorIds: string[],
    perVendor: number = VENDOR_LIST_THUMBS,
  ): Promise<Map<string, VendorMediaView[]>> {
    const out = new Map<string, VendorMediaView[]>();
    const ids = [...new Set(vendorIds.filter(Boolean))];
    if (!ids.length) return out;
    const n = Math.min(24, Math.max(1, perVendor));
    const rows = (await this.db.execute(sql`
      select * from (
        select vm.id, vm.organization_id, vm.vendor_id, vm.offering_id, vm.catalogue_id, vm.storage_key, vm.url,
               vm.mime_type, vm.width, vm.height, vm.content_hash, vm.source, vm.source_ref, vm.page_number,
               vm.ai_caption, vm.ai_product_name, vm.ai_tags, vm.product_name, vm.caption, vm.label_status,
               vm.embedded_at, vm.embed_attempts, vm.embed_error, vm.created_at, vm.deleted_at,
               row_number() over (partition by vm.vendor_id order by vm.created_at desc, vm.id desc) as rn
        from ${vendorMedia} vm
        where vm.organization_id = ${organizationId}
          and vm.deleted_at is null
          and vm.vendor_id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
      ) t
      where t.rn <= ${n}
      order by t.vendor_id, t.rn
    `)) as unknown as Array<Record<string, unknown>>;
    for (const raw of rows) {
      const view = this.toView(this.fromRaw(raw));
      const list = out.get(view.vendorId) ?? [];
      list.push(view);
      out.set(view.vendorId, list);
    }
    return out;
  }

  async update(
    organizationId: string,
    mediaId: string,
    dto: UpdateVendorMediaDto,
    userId: string | null,
  ): Promise<VendorMediaView> {
    void userId;
    const row = await this.mediaRow(organizationId, mediaId);
    if (!row || row.deletedAt) throw new NotFoundException('Photo not found');
    const patch = definedOnly(dto);
    const set: Partial<typeof vendorMedia.$inferInsert> = { updatedAt: new Date() };
    if ('productName' in patch) set.productName = clean(patch.productName, 200);
    if ('caption' in patch) set.caption = clean(patch.caption, 1000);
    if ('productName' in patch || 'caption' in patch) set.labelStatus = 'edited';
    if ('offeringId' in patch) {
      if (patch.offeringId) await this.assertOfferingOfVendor(organizationId, row.vendorId, patch.offeringId);
      set.offeringId = patch.offeringId ?? null;
    }
    await this.db
      .update(vendorMedia)
      .set(set)
      .where(and(eq(vendorMedia.id, mediaId), eq(vendorMedia.organizationId, organizationId)));
    return this.getOne(organizationId, mediaId);
  }

  /** Soft delete (deleted_at). */
  async remove(organizationId: string, mediaId: string): Promise<{ deleted: boolean }> {
    const [row] = await this.db
      .update(vendorMedia)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(eq(vendorMedia.id, mediaId), eq(vendorMedia.organizationId, organizationId), isNull(vendorMedia.deletedAt)),
      )
      .returning({ id: vendorMedia.id });
    if (!row) throw new NotFoundException('Photo not found');
    return { deleted: true };
  }

  // -------------------------------------------------------------------------------------------
  // Describe + embed
  // -------------------------------------------------------------------------------------------

  async enqueueEmbed(organizationId: string, mediaId: string, force?: boolean): Promise<{ queued: boolean }> {
    const row = await this.mediaRow(organizationId, mediaId);
    if (!row || row.deletedAt) throw new NotFoundException('Photo not found');
    if (force) {
      await this.db
        .update(vendorMedia)
        .set({ embedAttempts: 0, embedError: null, updatedAt: new Date() })
        .where(eq(vendorMedia.id, mediaId));
    } else if (row.embeddedAt || row.embedAttempts >= VENDOR_MAX_ATTEMPTS) {
      return { queued: false };
    }
    const jobId = `vendor-media-${mediaId}`;
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'active' || state === 'waiting' || state === 'delayed') return { queued: true };
      try {
        await existing.remove();
      } catch {
        return { queued: false };
      }
    }
    const data: VendorMediaEmbedJobData = { organizationId, mediaId, ...(force ? { force: true } : {}) };
    await this.queue.add(VENDOR_MEDIA_EMBED_JOB, data, {
      jobId,
      attempts: VENDOR_MAX_ATTEMPTS,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
    return { queued: true };
  }

  /**
   * Job body: caption + product name (photo read model) then image embedding; ≤ 3 tries. Returns
   * what happened (the backfill script stops on 'spend_cap' and counts only 'embedded').
   */
  async embedMedia(organizationId: string, mediaId: string, force?: boolean): Promise<VendorEmbedOutcome> {
    const row = await this.mediaRow(organizationId, mediaId);
    if (!row || row.deletedAt) return 'skipped';
    if (row.embeddedAt && !force) return 'skipped';
    if (row.embedAttempts >= VENDOR_MAX_ATTEMPTS && !force) return 'skipped';
    const vendor = await this.vendorRow(organizationId, row.vendorId);
    if (!vendor || vendor.status === 'removed') return 'skipped';

    const remaining = await this.vendors.remainingDailyBudget(organizationId, 'photos');
    if (remaining <= 0) {
      // Not a failed try: the sweep picks it up again tomorrow.
      await this.db
        .update(vendorMedia)
        .set({ embedError: MEDIA_EMBED_ERROR_DAILY_LIMIT, updatedAt: new Date() })
        .where(eq(vendorMedia.id, mediaId));
      return 'daily_limit';
    }

    try {
      const bytes = row.storageKey ? await this.readStoredBytes(row.storageKey) : null;
      if (!bytes?.length) throw new Error('Photo file not found in storage.');
      const jpeg = await sharp(bytes)
        .rotate()
        .resize({ width: MODEL_IMAGE_PX, height: MODEL_IMAGE_PX, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 85 })
        .toBuffer();
      const base64 = jpeg.toString('base64');

      if (!row.aiCaption || force) {
        const candidates = await this.pageOfferingNames(organizationId, row);
        const described = await this.describePhoto(organizationId, base64, {
          productName: row.productName,
          candidates: candidates.map((c) => c.rawName),
        });
        let offeringId = row.offeringId;
        if (!offeringId && described.productName && candidates.length) {
          const key = offeringKey(described.productName);
          offeringId = candidates.find((c) => c.normalizedKey === key)?.id ?? null;
        }
        await this.db
          .update(vendorMedia)
          .set({
            aiCaption: described.caption,
            aiProductName: described.productName,
            aiTags: described.tags,
            offeringId,
            updatedAt: new Date(),
          })
          .where(eq(vendorMedia.id, mediaId));
      }

      const embedding = await this.aiCore.generateMultimodalEmbedding(organizationId, {
        image: `data:image/jpeg;base64,${base64}`,
      });
      await this.db
        .update(vendorMedia)
        .set({ embedding, embeddedAt: new Date(), embedError: null, updatedAt: new Date() })
        .where(eq(vendorMedia.id, mediaId));
      return 'embedded';
    } catch (err: any) {
      if (err instanceof AiSpendCapExceededError) {
        await this.db
          .update(vendorMedia)
          .set({ embedError: MEDIA_EMBED_ERROR_SPEND_CAP, updatedAt: new Date() })
          .where(eq(vendorMedia.id, mediaId));
        return 'spend_cap'; // never retried while the cap holds
      }
      const message = String(err?.message || err).slice(0, 300);
      const [updated] = await this.db
        .update(vendorMedia)
        .set({
          embedAttempts: sql`${vendorMedia.embedAttempts} + 1`,
          embedError: message,
          updatedAt: new Date(),
        })
        .where(eq(vendorMedia.id, mediaId))
        .returning({ attempts: vendorMedia.embedAttempts });
      this.logger.warn(`vendor photo ${mediaId} embed failed (try ${updated?.attempts ?? '?'}): ${message}`);
      // Let the queue retry with backoff while tries are left; then stop (error kept on the row).
      if ((updated?.attempts ?? VENDOR_MAX_ATTEMPTS) < VENDOR_MAX_ATTEMPTS) throw err;
      return 'failed';
    }
  }

  /** Product names listed on the catalogue page this photo came from (for labelling). */
  private async pageOfferingNames(
    organizationId: string,
    row: MediaRow,
  ): Promise<Array<{ id: string; rawName: string; normalizedKey: string }>> {
    if (!row.catalogueId || !row.pageNumber) return [];
    const ref = `${row.catalogueId}#p${row.pageNumber}`;
    return this.db
      .select({ id: vendorOfferings.id, rawName: vendorOfferings.rawName, normalizedKey: vendorOfferings.normalizedKey })
      .from(vendorOfferings)
      .where(
        and(
          eq(vendorOfferings.organizationId, organizationId),
          eq(vendorOfferings.vendorId, row.vendorId),
          sql`${vendorOfferings.evidence} @> jsonb_build_array(jsonb_build_object('ref', ${ref}::text))`,
        ),
      )
      .limit(20);
  }

  /** Photo read model: product name + one-line caption + search tags, in English. */
  private async describePhoto(
    organizationId: string,
    base64: string,
    hints: { productName?: string | null; candidates?: string[] } = {},
  ): Promise<{ productName: string | null; caption: string | null; tags: string[] }> {
    const settings = await this.aiCore.getSettings(organizationId);
    const lines = [
      'This photo was sent by a supplier (vendor) of a business. Describe the product shown, in English.',
      '- productName: the product / variety / model name if it is written on the photo or clearly known from the hints; else a short plain name of what it is (2–5 words). Never invent a brand.',
      '- caption: one short sentence on how it looks (colour, pattern, finish, material, shape).',
      '- tags: 4–10 lowercase search words (colour, pattern, finish, material, use).',
      'Do not mention prices, phone numbers or people.',
    ];
    if (hints.productName) lines.push(`The vendor calls this product: ${hints.productName.slice(0, 200)}`);
    if (hints.candidates?.length) {
      lines.push(
        `This photo is from a catalogue page that lists: ${hints.candidates.slice(0, 20).join('; ').slice(0, 1500)}.`,
        'If the photo shows one of them, use that exact name as productName.',
      );
    }
    const { data } = await this.aiCore.generateJsonFromMedia<unknown>(
      organizationId,
      'vendor_photo_describe',
      lines.join('\n'),
      [{ mimeType: 'image/jpeg', base64 }],
      photoDescribeSchema(),
      undefined,
      { model: photoReadModel(settings as Record<string, any>) },
    );
    return cleanPhotoDescription(data);
  }

  // -------------------------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------------------------

  /** Embed the image once and search vendor photos (grouped by vendor). */
  async searchByImage(
    organizationId: string,
    image: VendorSearchImage,
    opts: { limit?: number; maxDistance?: number } = {},
  ): Promise<{ items: VendorPhotoSearchHit[]; queryVector: number[] | null }> {
    const file = await this.resolveSearchImage(image);
    if (!file) throw new BadRequestException('The photo could not be read.');
    const jpeg = await this.modelJpeg(file.buffer);
    const queryVector = await this.aiCore.generateMultimodalEmbedding(organizationId, {
      image: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
    });
    const items = await this.searchByVector(organizationId, queryVector, opts);
    return { items, queryVector };
  }

  /**
   * POST /vendors/photo-search and MCP search_vendors_by_photo: one of bytes / base64 / link /
   * messageId / mediaId. A stored vendor photo reuses its vector. Returns the photo-model caption
   * ("Looks like: …") and, when photos find fewer vendors than asked, vendors whose products match
   * that caption by name.
   */
  async photoSearch(
    organizationId: string,
    input: VendorPhotoSearchInput,
    limit = 20,
  ): Promise<{ items: VendorPhotoSearchHit[]; queryCaption: string | null }> {
    const given = [input.buffer?.length ? 1 : 0, input.fileData ? 1 : 0, input.fileUrl ? 1 : 0, input.messageId ? 1 : 0, input.mediaId ? 1 : 0].reduce(
      (a, b) => a + b,
      0,
    );
    if (given !== 1) throw new BadRequestException('Send exactly one of: a photo, fileData, fileUrl, messageId or mediaId.');
    const max = Math.min(50, Math.max(1, limit));

    let vector: number[] | null = null;
    let caption: string | null = null;
    let productName: string | null = null;
    let excludeMediaId: string | null = null;

    if (input.mediaId) {
      const rows = (await this.db.execute(sql`
        select vm.id, vm.storage_key, vm.ai_caption, coalesce(vm.product_name, vm.ai_product_name) as name,
               vm.embedding::text as embedding
        from ${vendorMedia} vm
        where vm.id = ${input.mediaId} and vm.organization_id = ${organizationId} and vm.deleted_at is null
        limit 1
      `)) as unknown as Array<{ id: string; storage_key: string | null; ai_caption: string | null; name: string | null; embedding: string | null }>;
      const m = rows[0];
      if (!m) throw new NotFoundException('Photo not found');
      excludeMediaId = m.id;
      caption = m.ai_caption;
      productName = m.name;
      if (m.embedding) vector = parseVectorText(m.embedding);
      if (!vector) {
        if (!m.storage_key) throw new BadRequestException('This photo has no file.');
        const bytes = await this.readStoredBytes(m.storage_key);
        if (!bytes) throw new BadRequestException('The photo could not be read.');
        input = { buffer: bytes, mimeType: 'image/jpeg' };
      }
    }

    if (!vector) {
      const file = await this.resolveSearchInput(organizationId, input);
      if (!file) throw new BadRequestException('The photo could not be read.');
      const jpeg = await this.modelJpeg(file.buffer);
      const base64 = jpeg.toString('base64');
      const [vec, described] = await Promise.all([
        this.aiCore.generateMultimodalEmbedding(organizationId, { image: `data:image/jpeg;base64,${base64}` }),
        this.describePhoto(organizationId, base64).catch((err) => {
          if (err instanceof AiSpendCapExceededError) throw err;
          return null;
        }),
      ]);
      vector = vec;
      caption = described?.caption ?? null;
      productName = described?.productName ?? null;
    }

    let items = await this.searchByVector(organizationId, vector, { limit: max });
    if (excludeMediaId) {
      items = items
        .map((h) => ({ ...h, photos: h.photos.filter((p) => p.mediaId !== excludeMediaId) }))
        .filter((h) => h.photos.length > 0);
    }

    // Name match on the caption's product name: vendors that list it but have no matching photo.
    if (items.length < max && productName) {
      const have = new Set(items.map((h) => h.vendorId));
      const suppliers = await this.vendors
        .findSuppliersForProduct(organizationId, productName, { includeDrafts: true, limit: 20 })
        .catch(() => []);
      const extra = new Map<string, VendorPhotoSearchHit>();
      for (const s of suppliers) {
        if (have.has(s.vendorId)) continue;
        const hit =
          extra.get(s.vendorId) ??
          ({
            vendorId: s.vendorId,
            name: s.company || s.contactName || 'Vendor',
            city: s.city,
            leadId: s.leadId,
            conversationId: s.conversationId,
            // Below every photo hit: a name match is weaker evidence than a look-alike photo.
            score: 0,
            photos: [],
            offerings: [],
          } satisfies VendorPhotoSearchHit);
        if (hit.offerings.length < 3) {
          hit.offerings.push({ id: s.offeringId, rawName: s.offeringName, rate: s.rate, rateUnit: s.rateUnit, currency: s.currency, quotedAt: null });
        }
        extra.set(s.vendorId, hit);
      }
      const thumbs = await this.thumbsForVendors(organizationId, [...extra.keys()], 2);
      for (const hit of extra.values()) {
        hit.photos = (thumbs.get(hit.vendorId) ?? []).map((t) => ({
          mediaId: t.id,
          thumbUrl: t.thumbUrl,
          name: t.name,
          score: 0,
          offeringId: t.offeringId,
        }));
      }
      items = [...items, ...[...extra.values()].slice(0, max - items.length)];
    }

    const queryCaption = [productName, caption].filter(Boolean).join(': ') || null;
    return { items, queryCaption };
  }

  /** Same search with a ready vector (reused by VendorPhotoMatchService). */
  async searchByVector(
    organizationId: string,
    vector: number[],
    opts: { limit?: number; maxDistance?: number } = {},
  ): Promise<VendorPhotoSearchHit[]> {
    if (!vector?.length) return [];
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const maxDistance = opts.maxDistance ?? VENDOR_PHOTO_MAX_DISTANCE;
    const qv = `[${vector.join(',')}]`;
    const rows = (await this.db.execute(sql`
      with hits as (
        select vm.id, vm.vendor_id, vm.offering_id, vm.storage_key, vm.url,
               coalesce(vm.product_name, vm.ai_product_name) as name,
               (vm.embedding <=> ${qv}::vector) as distance
        from ${vendorMedia} vm
        join ${vendorProfiles} vp on vp.id = vm.vendor_id
        join leads l on l.id = vp.lead_id
        where vm.organization_id = ${organizationId}
          and vm.deleted_at is null and vm.embedding is not null
          and vp.status in ('active', 'needs_check') and vp.merged_into_id is null
          and l.deleted_at is null
        order by vm.embedding <=> ${qv}::vector
        limit ${SEARCH_POOL}
      )
      select h.id, h.vendor_id, h.offering_id, h.storage_key, h.url, h.name, h.distance,
             coalesce(nullif(trim(vp.company), ''), nullif(trim(vp.contact_name), ''), l.name) as vendor_name,
             vp.city, vp.lead_id, l.conversation_id
      from hits h
      join ${vendorProfiles} vp on vp.id = h.vendor_id
      join leads l on l.id = vp.lead_id
      where h.distance < ${maxDistance}
      order by h.distance asc
    `)) as unknown as Array<{
      id: string;
      vendor_id: string;
      offering_id: string | null;
      storage_key: string | null;
      url: string | null;
      name: string | null;
      distance: number | string;
      vendor_name: string | null;
      city: string | null;
      lead_id: string;
      conversation_id: string | null;
    }>;

    const groups = new Map<string, VendorPhotoSearchHit>();
    for (const r of rows) {
      const score = Math.max(0, Math.min(1, 1 - Number(r.distance)));
      let hit = groups.get(r.vendor_id);
      if (!hit) {
        if (groups.size >= limit) continue;
        hit = {
          vendorId: r.vendor_id,
          name: r.vendor_name || 'Vendor',
          city: r.city,
          leadId: r.lead_id,
          conversationId: r.conversation_id,
          score,
          photos: [],
          offerings: [],
        };
        groups.set(r.vendor_id, hit);
      }
      if (hit.photos.length < PHOTOS_PER_VENDOR) {
        hit.photos.push({
          mediaId: r.id,
          thumbUrl: this.links(r.storage_key, r.url).thumbUrl,
          name: r.name,
          score: Math.round(score * 1000) / 1000,
          offeringId: r.offering_id,
        });
      }
      hit.score = Math.max(hit.score, score);
    }
    const hits = [...groups.values()];
    for (const h of hits) h.score = Math.round(h.score * 1000) / 1000;
    await this.attachSearchOfferings(organizationId, hits);
    return hits.sort((a, b) => b.score - a.score);
  }

  /** Offerings linked to the matched photos, else the vendor's top 3 (confirmed, newest rate first). */
  private async attachSearchOfferings(organizationId: string, hits: VendorPhotoSearchHit[]): Promise<void> {
    if (!hits.length) return;
    const vendorIds = hits.map((h) => h.vendorId);
    const rows = (await this.db.execute(sql`
      select * from (
        select o.id, o.vendor_id, o.raw_name, o.rate::text as rate, o.rate_unit, o.currency, o.quoted_at,
               row_number() over (
                 partition by o.vendor_id
                 order by (o.status = 'confirmed') desc, o.quoted_at desc nulls last, o.updated_at desc
               ) as rn
        from ${vendorOfferings} o
        where o.organization_id = ${organizationId} and o.status <> 'rejected'
          and o.vendor_id in (${sql.join(vendorIds.map((id) => sql`${id}`), sql`, `)})
      ) t
      where t.rn <= 30
    `)) as unknown as Array<{
      id: string;
      vendor_id: string;
      raw_name: string;
      rate: string | null;
      rate_unit: string | null;
      currency: string | null;
      quoted_at: Date | string | null;
      rn: number | string;
    }>;
    const byVendor = new Map<string, typeof rows>();
    for (const r of rows) {
      const list = byVendor.get(r.vendor_id) ?? [];
      list.push(r);
      byVendor.set(r.vendor_id, list);
    }
    for (const h of hits) {
      const list = byVendor.get(h.vendorId) ?? [];
      const linked = new Set(h.photos.map((p) => p.offeringId).filter((x): x is string => !!x));
      const chosen = linked.size ? list.filter((o) => linked.has(o.id)) : list.slice(0, 3);
      h.offerings = chosen.slice(0, 5).map((o) => ({
        id: o.id,
        rawName: o.raw_name,
        rate: o.rate,
        rateUnit: o.rate_unit,
        currency: o.currency,
        quotedAt: o.quoted_at ? new Date(o.quoted_at).toISOString() : null,
      }));
    }
  }

  /** Move a merged vendor's photos to the target (hash conflicts: source copy soft-deleted). */
  async moveToVendor(organizationId: string, fromVendorId: string, toVendorId: string): Promise<number> {
    if (!fromVendorId || !toVendorId || fromVendorId === toVendorId) return 0;
    await this.db.execute(sql`
      update ${vendorMedia} s
      set deleted_at = now(), updated_at = now()
      where s.organization_id = ${organizationId} and s.vendor_id = ${fromVendorId} and s.deleted_at is null
        and s.content_hash is not null
        and exists (
          select 1 from ${vendorMedia} t
          where t.vendor_id = ${toVendorId} and t.content_hash = s.content_hash
        )
    `);
    const moved = (await this.db.execute(sql`
      update ${vendorMedia} s
      set vendor_id = ${toVendorId}, updated_at = now()
      where s.organization_id = ${organizationId} and s.vendor_id = ${fromVendorId}
        and not exists (
          select 1 from ${vendorMedia} t
          where t.vendor_id = ${toVendorId} and s.content_hash is not null and t.content_hash = s.content_hash
        )
      returning s.id, s.deleted_at
    `)) as unknown as Array<{ id: string; deleted_at: Date | null }>;
    return moved.filter((r) => !r.deleted_at).length;
  }

  // -------------------------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------------------------

  /** Bytes of a stored object (S3 buffer or local file). */
  async readStoredBytes(key: string): Promise<Buffer | null> {
    const obj = await this.storage.readObject(key).catch(() => null);
    if (!obj) return null;
    if (obj.buffer?.length) return obj.buffer;
    if (obj.path) return fs.readFile(obj.path).catch(() => null);
    return null;
  }

  /** Bytes of a media ref: our storage key (or our own link), else a public photo link. */
  async readRefBytes(ref: { storageKey?: string | null; url?: string | null }): Promise<{ buffer: Buffer; mimeType: string } | null> {
    // vendors/ = this library; group-actions/ = a photo a team member posted in a vendor WhatsApp group
    // (stored by GroupActionService, private bucket). Both are our own files, never a link to fetch.
    const ownKey =
      (ref.storageKey && /^(vendors|group-actions)\//.test(ref.storageKey.replace(/^\/+/, '')) ? ref.storageKey.replace(/^\/+/, '') : null) ||
      this.storage.ownedStorageKey(ref.storageKey, ref.url);
    if (ownKey) {
      const obj = await this.storage.readObject(ownKey).catch(() => null);
      const buffer = obj?.buffer?.length ? obj.buffer : obj?.path ? await fs.readFile(obj.path).catch(() => null) : null;
      if (buffer?.length) return { buffer, mimeType: obj?.mimeType || 'application/octet-stream' };
    }
    const url = ref.url?.trim();
    // WhatsApp / Meta CDN links expire and are encrypted: only the stored copy is usable.
    if (!url || !/^https?:\/\//i.test(url) || isTransientInboundMediaUrl(url)) return null;
    const got = await safeFetchImage(url, VENDOR_UPLOAD_MAX_BYTES);
    return got ? { buffer: got.bytes, mimeType: got.mimeType } : null;
  }

  private async resolveSearchImage(image: VendorSearchImage): Promise<{ buffer: Buffer; mimeType: string } | null> {
    if ('buffer' in image && Buffer.isBuffer(image.buffer)) return { buffer: image.buffer, mimeType: image.mimeType };
    if ('base64' in image && typeof image.base64 === 'string') {
      const buffer = Buffer.from(image.base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
      return buffer.length ? { buffer, mimeType: image.mimeType } : null;
    }
    const ref = image as InboundCustomerImageRef;
    return this.readRefBytes({ storageKey: ref.storageKey, url: ref.url });
  }

  private async resolveSearchInput(
    organizationId: string,
    input: VendorPhotoSearchInput,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    if (input.buffer?.length) return { buffer: input.buffer, mimeType: input.mimeType || 'image/jpeg' };
    if (input.fileData) {
      const buffer = Buffer.from(input.fileData.replace(/^data:[^;]+;base64,/, ''), 'base64');
      if (buffer.length > VENDOR_UPLOAD_MAX_BYTES) throw new BadRequestException('The photo is larger than 15 MB.');
      return buffer.length ? { buffer, mimeType: input.mimeType || 'image/jpeg' } : null;
    }
    if (input.fileUrl) {
      const got = await safeFetchImage(input.fileUrl, VENDOR_UPLOAD_MAX_BYTES);
      return got ? { buffer: got.bytes, mimeType: got.mimeType } : null;
    }
    if (input.messageId) {
      const [m] = await this.db
        .select({ metadata: messages.metadata })
        .from(messages)
        .where(and(eq(messages.id, input.messageId), eq(messages.organizationId, organizationId), isNull(messages.deletedAt)))
        .limit(1);
      if (!m) throw new NotFoundException('Message not found');
      const meta = (m.metadata || {}) as Record<string, unknown>;
      const storageKey = typeof meta.storageKey === 'string' ? meta.storageKey : null;
      const mediaUrl = typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
      const kind = `${meta.mediaType ?? ''} ${meta.mimeType ?? ''}`.toLowerCase();
      if (!kind.includes('image') || (!storageKey && !mediaUrl)) {
        throw new BadRequestException('That message has no photo.');
      }
      return this.readRefBytes({ storageKey, url: mediaUrl });
    }
    return null;
  }

  /** JPEG ≤ 1600 px for the models (also turns HEIC / PNG with alpha into a plain photo). */
  private async modelJpeg(buffer: Buffer): Promise<Buffer> {
    try {
      return await sharp(buffer)
        .rotate()
        .resize({ width: MODEL_IMAGE_PX, height: MODEL_IMAGE_PX, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch {
      throw new BadRequestException('This file is not a photo we can read.');
    }
  }

  private async vendorRow(organizationId: string, vendorId: string) {
    const [row] = await this.db
      .select({ id: vendorProfiles.id, status: vendorProfiles.status, leadId: vendorProfiles.leadId })
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.id, vendorId), eq(vendorProfiles.organizationId, organizationId)))
      .limit(1);
    return row ?? null;
  }

  private async mediaRow(organizationId: string, mediaId: string): Promise<MediaRow | null> {
    const [row] = await this.db
      .select(mediaColumns)
      .from(vendorMedia)
      .where(and(eq(vendorMedia.id, mediaId), eq(vendorMedia.organizationId, organizationId)))
      .limit(1);
    return (row as MediaRow | undefined) ?? null;
  }

  /** Undelete a soft-deleted photo that came in again; re-embed it when it was never embedded. */
  private async restoreDeleted(organizationId: string, row: MediaRow, opts: AddOpts): Promise<MediaRow | null> {
    const productName = clean(opts.productName, 200);
    const [restored] = await this.db
      .update(vendorMedia)
      .set({
        deletedAt: null,
        updatedAt: new Date(),
        ...(opts.offeringId ? { offeringId: opts.offeringId } : {}),
        ...(productName && !row.productName ? { productName } : {}),
      })
      .where(and(eq(vendorMedia.id, row.id), eq(vendorMedia.organizationId, organizationId)))
      .returning(mediaColumns);
    if (!restored) return null;
    if (!restored.embeddedAt) {
      await this.enqueueEmbed(organizationId, restored.id).catch((err) =>
        this.logger.warn(`vendor media enqueue failed (${restored.id}): ${err?.message || err}`),
      );
    }
    return restored as MediaRow;
  }

  private async findByHash(vendorId: string, hash: string): Promise<MediaRow | null> {
    const [row] = await this.db
      .select(mediaColumns)
      .from(vendorMedia)
      .where(and(eq(vendorMedia.vendorId, vendorId), eq(vendorMedia.contentHash, hash)))
      .limit(1);
    return (row as MediaRow | undefined) ?? null;
  }

  private async assertOfferingOfVendor(organizationId: string, vendorId: string, offeringId: string): Promise<void> {
    const [o] = await this.db
      .select({ vendorId: vendorOfferings.vendorId })
      .from(vendorOfferings)
      .where(and(eq(vendorOfferings.id, offeringId), eq(vendorOfferings.organizationId, organizationId)))
      .limit(1);
    if (!o) throw new BadRequestException('That product was not found.');
    if (o.vendorId !== vendorId) throw new BadRequestException('That product belongs to another vendor.');
  }

  /**
   * Readable links: the authenticated media proxy (vendor keys live in the private bucket; never a
   * public base URL). thumbUrl asks the proxy for a 320 px preview.
   */
  private links(storageKey: string | null, url: string | null): { url: string | null; thumbUrl: string | null } {
    if (storageKey) {
      const full = this.storage.resolveProxyMediaUrl(storageKey);
      return { url: full, thumbUrl: `${full}?w=${THUMB_WIDTH}` };
    }
    return { url: url ?? null, thumbUrl: url ?? null };
  }

  /** Preview link of a stored vendor photo (320 px), for lists. */
  thumbUrlFor(storageKey: string | null, url: string | null): string | null {
    return this.links(storageKey, url).thumbUrl;
  }

  private toView(r: MediaRow): VendorMediaView {
    const { url, thumbUrl } = this.links(r.storageKey, r.url);
    return {
      id: r.id,
      vendorId: r.vendorId,
      offeringId: r.offeringId,
      catalogueId: r.catalogueId,
      url,
      thumbUrl,
      mimeType: r.mimeType,
      width: r.width,
      height: r.height,
      source: r.source,
      sourceRef: r.sourceRef,
      pageNumber: r.pageNumber,
      name: r.productName ?? r.aiProductName ?? null,
      aiProductName: r.aiProductName,
      aiCaption: r.aiCaption,
      aiTags: Array.isArray(r.aiTags) ? r.aiTags : [],
      productName: r.productName,
      caption: r.caption,
      labelStatus: r.labelStatus,
      embedded: !!r.embeddedAt,
      embedError: r.embedError,
      createdAt: new Date(r.createdAt).toISOString(),
    };
  }

  private fromRaw(raw: Record<string, unknown>): MediaRow {
    const date = (v: unknown) => (v ? new Date(v as string) : null);
    let tags: unknown = raw.ai_tags;
    if (typeof tags === 'string') {
      try {
        tags = JSON.parse(tags);
      } catch {
        tags = null;
      }
    }
    return {
      id: String(raw.id),
      organizationId: String(raw.organization_id),
      vendorId: String(raw.vendor_id),
      offeringId: (raw.offering_id as string) ?? null,
      catalogueId: (raw.catalogue_id as string) ?? null,
      storageKey: (raw.storage_key as string) ?? null,
      url: (raw.url as string) ?? null,
      mimeType: (raw.mime_type as string) ?? null,
      width: raw.width == null ? null : Number(raw.width),
      height: raw.height == null ? null : Number(raw.height),
      contentHash: (raw.content_hash as string) ?? null,
      source: raw.source as VendorMediaSource,
      sourceRef: (raw.source_ref as string) ?? null,
      pageNumber: raw.page_number == null ? null : Number(raw.page_number),
      aiCaption: (raw.ai_caption as string) ?? null,
      aiProductName: (raw.ai_product_name as string) ?? null,
      aiTags: Array.isArray(tags) ? (tags as string[]) : null,
      productName: (raw.product_name as string) ?? null,
      caption: (raw.caption as string) ?? null,
      labelStatus: (raw.label_status as 'ai' | 'edited') ?? 'ai',
      embeddedAt: date(raw.embedded_at),
      embedAttempts: Number(raw.embed_attempts ?? 0),
      embedError: (raw.embed_error as string) ?? null,
      createdAt: date(raw.created_at) ?? new Date(),
      deletedAt: date(raw.deleted_at),
    };
  }

  private emitCatalogueReceived(organizationId: string, vendorId: string, kind: VendorCatalogueKind) {
    const e: VendorCatalogueReceivedEvent = { organizationId, vendorId, kind };
    this.events?.emit(VENDOR_CATALOGUE_RECEIVED_EVENT, e);
  }

  private emitProfileRequested(organizationId: string, vendorId: string, reason: VendorProfileReason) {
    const e: VendorProfileRequestedEvent = { organizationId, vendorId, reason };
    this.events?.emit(VENDOR_PROFILE_REQUESTED_EVENT, e);
  }
}

/** pgvector text "[0.1,0.2,…]" → numbers; null when unreadable. */
function parseVectorText(text: string): number[] | null {
  try {
    const arr = JSON.parse(text) as unknown;
    return Array.isArray(arr) && arr.length && arr.every((n) => typeof n === 'number') ? (arr as number[]) : null;
  } catch {
    return null;
  }
}
