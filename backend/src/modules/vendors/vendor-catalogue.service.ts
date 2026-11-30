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
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  vendorCatalogues,
  vendorOfferings,
  vendorProfiles,
  type VendorMediaRef,
} from '../../core/database/schema/vendors.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { isTransientInboundMediaUrl } from '../../infrastructure/storage/media-url.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiSpendCapExceededError } from '../ai/utils/ai-spend-cap.util.js';
import { photoReadModel } from '../ai/utils/ai-model-settings.util.js';
import { checkableUrl, safeFetch, safeFetchImage } from '../website-check/safe-fetch.util.js';
import type { AddVendorCatalogueDto } from './dto/vendor-media.dto.js';
import {
  VENDOR_CATALOGUE_READ_JOB,
  VENDOR_CATALOGUE_RECEIVED_EVENT,
  VENDOR_MEDIA_QUEUE,
  VENDOR_MIN_IMAGE_PX,
  VENDOR_PDF_MAX_BYTES,
  VENDOR_PDF_MAX_PAGES,
  VENDOR_PROFILE_REQUESTED_EVENT,
  VENDOR_WEBSITE_MAX_PAGES,
  vendorWorkersDisabled,
  type VendorCatalogueKind,
  type VendorCatalogueReadJobData,
  type VendorCatalogueReceivedEvent,
  type VendorCatalogueSource,
  type VendorCatalogueView,
  type VendorMediaSource,
  type VendorProfileRequestedEvent,
} from './vendor-suite.types.js';
import { VendorsService, type AiOfferingInput } from './vendors.service.js';
import { VendorMediaService } from './vendor-media.service.js';
import { normalizeOfferingName } from './vendor-offering-name.util.js';
import { vendorCatalogueKey } from './vendor-media.util.js';
import {
  catalogueRowsSchema,
  cleanCatalogueRows,
  looksLikePdf,
  pagesTextForPrompt,
  productNameForPagePhoto,
  readPdfCatalogue,
  type CatalogueProductRow,
} from './vendor-pdf.util.js';
import {
  WEBSITE_IMAGE_MAX_BYTES,
  WEBSITE_MAX_PHOTOS,
  extractPageImages,
  extractPageText,
  isPdfUrl,
  looksEmptyWithoutJs,
  pickCatalogueLinks,
  renderPageHtml,
  safeFetchBytes,
} from './vendor-website.util.js';

/** The unique per-vendor offering key of a name ('' when the name is unusable). */
const offeringKey = (name: string | null | undefined): string => normalizeOfferingName(name ?? '')?.normalizedKey ?? '';

/** A failure we show as is on the catalogue (short, English); not retried by the queue. */
class CatalogueReadError extends Error {}

/** PDFs from chats may be bigger than an upload; above this we do not open them at all. */
const PDF_HARD_MAX_BYTES = 60 * 1024 * 1024;
/** PDFs up to this size are sent to Gemini inline (base64 adds a third; the request limit is 20 MB). */
const PDF_INLINE_MAX_BYTES = 14 * 1024 * 1024;
/** Photos kept from one PDF. */
const PDF_MAX_PHOTOS = 150;
/** Chromium renders at most this many pages of one website catalogue (2-CPU server). */
const WEBSITE_MAX_RENDERS = 3;
const CATALOGUE_SWEEP_INTERVAL_MS = 15 * 60_000;

const catalogueColumns = {
  id: vendorCatalogues.id,
  organizationId: vendorCatalogues.organizationId,
  vendorId: vendorCatalogues.vendorId,
  kind: vendorCatalogues.kind,
  storageKey: vendorCatalogues.storageKey,
  url: vendorCatalogues.url,
  fileName: vendorCatalogues.fileName,
  status: vendorCatalogues.status,
  pages: vendorCatalogues.pages,
  productsFound: vendorCatalogues.productsFound,
  photosFound: vendorCatalogues.photosFound,
  error: vendorCatalogues.error,
  source: vendorCatalogues.source,
  sourceRef: vendorCatalogues.sourceRef,
  createdAt: vendorCatalogues.createdAt,
  finishedAt: vendorCatalogues.finishedAt,
};
type CatalogueRow = typeof vendorCatalogues.$inferSelect;
type CatalogueViewRow = Pick<
  CatalogueRow,
  | 'id'
  | 'organizationId'
  | 'vendorId'
  | 'kind'
  | 'storageKey'
  | 'url'
  | 'fileName'
  | 'status'
  | 'pages'
  | 'productsFound'
  | 'photosFound'
  | 'error'
  | 'source'
  | 'sourceRef'
  | 'createdAt'
  | 'finishedAt'
>;

interface ReadResult {
  pages: number;
  productsFound: number;
  photosFound: number;
  kind: VendorCatalogueKind;
}

const CATALOGUE_SYSTEM =
  'You read supplier catalogues and price lists for a business. List only products the supplier offers, as written. ' +
  'Never invent products, prices or sizes. Leave a field empty when it is not written. Never copy phone numbers.';

/**
 * Catalogue intake (plan §D): PDF (pdfjs-dist + sharp, Gemini reads rows), website (safe-fetch +
 * page-extract, Puppeteer only for empty pages), image batches. Owner: be-media.
 * Contract: docs/vendors/contracts.md §4.4. Queue: VENDOR_MEDIA_QUEUE job VENDOR_CATALOGUE_READ_JOB.
 */
/** What readCatalogue did with one catalogue. */
export type VendorCatalogueReadOutcome = 'done' | 'skipped' | 'failed' | 'spend_cap';

@Injectable()
export class VendorCatalogueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VendorCatalogueService.name);
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly dbService: DatabaseService,
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => VendorsService))
    private readonly vendors: VendorsService,
    @Inject(forwardRef(() => VendorMediaService))
    private readonly media: VendorMediaService,
    @InjectQueue(VENDOR_MEDIA_QUEUE)
    private readonly queue: Queue,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  onModuleInit() {
    if (vendorWorkersDisabled()) return;
    this.sweepTimer = setInterval(() => void this.sweepStuck(), CATALOGUE_SWEEP_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /** Requeue catalogues left queued (no job) or reading (the server restarted mid-read). */
  async sweepStuck(): Promise<number> {
    if (vendorWorkersDisabled()) return 0;
    try {
      const queuedBefore = new Date(Date.now() - 30 * 60_000).toISOString();
      const readingBefore = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
      const rows = (await this.db.execute(sql`
        select id, organization_id from ${vendorCatalogues}
        where (status = 'queued' and updated_at < ${queuedBefore}::timestamptz)
           or (status = 'reading' and updated_at < ${readingBefore}::timestamptz)
        order by updated_at asc
        limit 20
      `)) as unknown as Array<{ id: string; organization_id: string }>;
      for (const r of rows) {
        await this.db
          .update(vendorCatalogues)
          .set({ status: 'queued', updatedAt: new Date() })
          .where(eq(vendorCatalogues.id, r.id));
        await this.enqueueRead(r.organization_id, r.id).catch(() => undefined);
      }
      return rows.length;
    } catch (err: any) {
      this.logger.warn(`vendor catalogue sweep failed: ${err?.message || err}`);
      return 0;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Create
  // -------------------------------------------------------------------------------------------

  async createFromUpload(
    organizationId: string,
    vendorId: string,
    buffer: Buffer,
    opts: { fileName: string; mimeType: string; userId?: string | null },
  ): Promise<VendorCatalogueView> {
    await this.assertVendor(organizationId, vendorId);
    if (!buffer?.length) throw new BadRequestException('The file is empty.');
    if (buffer.length > VENDOR_PDF_MAX_BYTES) throw new BadRequestException('The file is larger than 25 MB.');
    const mime = (opts.mimeType || '').toLowerCase();
    let kind: VendorCatalogueKind;
    let ext: string;
    let storedMime: string;
    if (looksLikePdf(buffer) || mime.includes('pdf')) {
      if (!looksLikePdf(buffer)) throw new BadRequestException('This file is not a PDF.');
      kind = 'pdf';
      ext = 'pdf';
      storedMime = 'application/pdf';
    } else if (mime.startsWith('image/')) {
      const meta = await sharp(buffer).metadata().catch(() => null);
      if (!meta?.format) throw new BadRequestException('This file is not a photo we can read.');
      kind = 'images';
      ext = meta.format === 'jpeg' ? 'jpg' : meta.format;
      storedMime = mime;
    } else {
      throw new BadRequestException('Send a PDF catalogue or a photo.');
    }
    const key = vendorCatalogueKey(organizationId, vendorId, randomUUID(), ext);
    await this.storage.uploadBuffer(key, buffer, storedMime);
    const [row] = await this.db
      .insert(vendorCatalogues)
      .values({
        organizationId,
        vendorId,
        kind,
        storageKey: key,
        fileName: (opts.fileName || `catalogue.${ext}`).slice(0, 255),
        status: 'queued',
        source: 'upload',
        createdBy: opts.userId ?? null,
      })
      .returning(catalogueColumns);
    await this.enqueueRead(organizationId, row.id);
    return this.toView(row);
  }

  async createFromLink(
    organizationId: string,
    vendorId: string,
    url: string,
    opts: { source: VendorCatalogueSource; sourceRef?: string | null; userId?: string | null },
  ): Promise<VendorCatalogueView> {
    const r = await this.createFromLinkInternal(organizationId, vendorId, url, opts);
    return r.view;
  }

  /** Like createFromLink, and says whether a new catalogue was made (false = same link already saved). */
  async createFromLinkInternal(
    organizationId: string,
    vendorId: string,
    rawUrl: string,
    opts: { source: VendorCatalogueSource; sourceRef?: string | null; userId?: string | null },
  ): Promise<{ view: VendorCatalogueView; created: boolean }> {
    const url = checkableUrl(rawUrl || '');
    if (!url) throw new BadRequestException('That link cannot be opened. Send an http or https website address.');
    await this.assertVendor(organizationId, vendorId);
    const sourceRef = opts.sourceRef ? opts.sourceRef.slice(0, 2000) : null;
    const [row] = await this.db
      .insert(vendorCatalogues)
      .values({
        organizationId,
        vendorId,
        kind: isPdfUrl(url.toString()) ? 'pdf' : 'website',
        url: url.toString(),
        status: 'queued',
        source: opts.source,
        sourceRef,
        createdBy: opts.userId ?? null,
      })
      .onConflictDoNothing()
      .returning(catalogueColumns);
    if (!row) {
      const existing = sourceRef ? await this.bySourceRef(vendorId, sourceRef) : null;
      if (!existing) throw new BadRequestException('This link could not be saved.');
      return { view: this.toView(existing), created: false };
    }
    await this.enqueueRead(organizationId, row.id);
    return { view: this.toView(row), created: true };
  }

  /** A PDF already stored (chat / group message). Idempotent on (vendorId, sourceRef). */
  async createFromRef(
    organizationId: string,
    vendorId: string,
    ref: VendorMediaRef & { fileName?: string | null; mimeType?: string | null },
    opts: { source: VendorCatalogueSource; sourceRef?: string | null; userId?: string | null },
  ): Promise<VendorCatalogueView | null> {
    if (!ref?.storageKey && !ref?.url) return null;
    const vendor = await this.vendorRow(organizationId, vendorId);
    if (!vendor || vendor.status === 'removed') return null;
    const sourceRef = (opts.sourceRef ?? ref.messageId ?? null)?.slice(0, 2000) ?? null;
    const [row] = await this.db
      .insert(vendorCatalogues)
      .values({
        organizationId,
        vendorId,
        kind: 'pdf',
        storageKey: ref.storageKey ?? null,
        url: ref.url ?? null,
        fileName: ref.fileName ? ref.fileName.slice(0, 255) : null,
        status: 'queued',
        source: opts.source,
        sourceRef,
        createdBy: opts.userId ?? null,
      })
      .onConflictDoNothing()
      .returning(catalogueColumns);
    if (!row) return null;
    await this.enqueueRead(organizationId, row.id);
    return this.toView(row);
  }

  /** POST /vendors/:id/catalogues (JSON) and MCP add_vendor_catalogue: url, or fileData + fileName + mimeType. */
  async createFromJson(
    organizationId: string,
    vendorId: string,
    dto: AddVendorCatalogueDto,
    userId: string | null,
  ): Promise<VendorCatalogueView> {
    if (dto.url && dto.fileData) throw new BadRequestException('Send a link or a file, not both.');
    if (dto.url) return this.createFromLink(organizationId, vendorId, dto.url, { source: 'link', userId });
    if (!dto.fileData) throw new BadRequestException('Send a link (url) or a file (fileData, fileName, mimeType).');
    const buffer = Buffer.from(dto.fileData.replace(/^data:[^;]+;base64,/, ''), 'base64');
    const mimeType = dto.mimeType || (looksLikePdf(buffer) ? 'application/pdf' : '');
    if (!mimeType) throw new BadRequestException('mimeType is required for a file.');
    return this.createFromUpload(organizationId, vendorId, buffer, {
      fileName: dto.fileName || (mimeType.includes('pdf') ? 'catalogue.pdf' : 'photo.jpg'),
      mimeType,
      userId,
    });
  }

  // -------------------------------------------------------------------------------------------
  // Read
  // -------------------------------------------------------------------------------------------

  async list(organizationId: string, vendorId: string): Promise<VendorCatalogueView[]> {
    const rows = await this.db
      .select(catalogueColumns)
      .from(vendorCatalogues)
      .where(and(eq(vendorCatalogues.organizationId, organizationId), eq(vendorCatalogues.vendorId, vendorId)))
      .orderBy(desc(vendorCatalogues.createdAt))
      .limit(200);
    return rows.map((r) => this.toView(r));
  }

  async get(organizationId: string, catalogueId: string): Promise<VendorCatalogueView> {
    const row = await this.row(organizationId, catalogueId);
    if (!row) throw new NotFoundException('Catalogue not found');
    return this.toView(row);
  }

  async retry(organizationId: string, catalogueId: string): Promise<VendorCatalogueView> {
    const row = await this.row(organizationId, catalogueId);
    if (!row) throw new NotFoundException('Catalogue not found');
    if (row.status !== 'failed' && row.status !== 'done') {
      throw new BadRequestException('This catalogue is still being read.');
    }
    await this.assertVendor(organizationId, row.vendorId);
    await this.db
      .update(vendorCatalogues)
      .set({ status: 'queued', error: null, finishedAt: null, updatedAt: new Date() })
      .where(eq(vendorCatalogues.id, catalogueId));
    await this.enqueueRead(organizationId, catalogueId);
    return this.get(organizationId, catalogueId);
  }

  private async enqueueRead(organizationId: string, catalogueId: string): Promise<void> {
    const jobId = `vendor-catalogue-${catalogueId}`;
    const existing = await this.queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === 'active' || state === 'waiting' || state === 'delayed') return;
      await existing.remove().catch(() => undefined);
    }
    const data: VendorCatalogueReadJobData = { organizationId, catalogueId };
    await this.queue.add(VENDOR_CATALOGUE_READ_JOB, data, {
      jobId,
      attempts: 2,
      backoff: { type: 'exponential', delay: 60_000 },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
  }

  /**
   * Job body. Returns what happened (the backfill script stops on 'spend_cap' and counts only 'done').
   * Pages are charged to the daily page limit when reading starts (chargePages), so failed and
   * retried reads count too.
   */
  async readCatalogue(organizationId: string, catalogueId: string): Promise<VendorCatalogueReadOutcome> {
    const row = await this.fullRow(organizationId, catalogueId);
    if (!row) return 'skipped';
    const vendor = await this.vendorRow(organizationId, row.vendorId);
    if (!vendor) return 'skipped';
    await this.db
      .update(vendorCatalogues)
      .set({ status: 'reading', error: null, updatedAt: new Date() })
      .where(eq(vendorCatalogues.id, catalogueId));

    try {
      if (vendor.status === 'removed') throw new CatalogueReadError('This vendor was removed.');
      // A photo is not a page: only PDFs and websites count against the daily page limit.
      const pageBudget =
        row.kind === 'images' ? 1 : await this.vendors.remainingDailyBudget(organizationId, 'pages');
      if (pageBudget <= 0) {
        const settings = await this.vendors.getSuiteSettings(organizationId).catch(() => null);
        if (settings && settings.aiProcessing === false) {
          throw new CatalogueReadError('Vendor AI reading is switched off in Vendor settings.');
        }
        throw new CatalogueReadError('Daily page limit reached; try again tomorrow.');
      }

      const ctx = { row, leadId: vendor.leadId, pageBudget };
      let result: ReadResult;
      if (row.kind === 'pdf') {
        const bytes = await this.loadFile(row);
        result = await this.readPdf(organizationId, ctx, bytes);
      } else if (row.kind === 'website') {
        result = await this.readWebsite(organizationId, ctx);
      } else {
        result = await this.readImages(organizationId, row);
      }

      const now = new Date();
      await this.db
        .update(vendorCatalogues)
        .set({
          kind: result.kind,
          status: 'done',
          pages: result.pages,
          productsFound: result.productsFound,
          photosFound: result.photosFound,
          error: null,
          finishedAt: now,
          updatedAt: now,
        })
        .where(eq(vendorCatalogues.id, catalogueId));
      await this.db
        .update(vendorProfiles)
        .set({ catalogueStatus: 'received', catalogueReceivedAt: now, updatedAt: now })
        .where(and(eq(vendorProfiles.id, row.vendorId), eq(vendorProfiles.organizationId, organizationId)));
      const received: VendorCatalogueReceivedEvent = { organizationId, vendorId: row.vendorId, kind: result.kind };
      this.events?.emit(VENDOR_CATALOGUE_RECEIVED_EVENT, received);
      const profile: VendorProfileRequestedEvent = { organizationId, vendorId: row.vendorId, reason: 'catalogue' };
      this.events?.emit(VENDOR_PROFILE_REQUESTED_EVENT, profile);
      return 'done';
    } catch (err: any) {
      const known = err instanceof CatalogueReadError;
      const cap = err instanceof AiSpendCapExceededError;
      const message = cap
        ? 'The AI spend limit was reached; try again later.'
        : known
          ? err.message
          : 'The catalogue could not be read.';
      if (!known && !cap) this.logger.warn(`vendor catalogue ${catalogueId} failed: ${err?.stack || err}`);
      const now = new Date();
      await this.db
        .update(vendorCatalogues)
        .set({ status: 'failed', error: message.slice(0, 300), finishedAt: now, updatedAt: now })
        .where(eq(vendorCatalogues.id, catalogueId));
      // Unknown errors (network, provider) get one more queue try; known ones and the cap do not.
      if (!known && !cap) throw err;
      return cap ? 'spend_cap' : 'failed';
    }
  }

  /**
   * Charge the pages about to be read to today's page limit, before any AI call: the row's pages are
   * set while it is 'reading' (usedToday sums reading / done / failed rows), so a read that fails
   * after the AI call still counts. Never lowers an earlier charge on the same row.
   */
  private async chargePages(catalogueId: string, pages: number): Promise<void> {
    if (!(pages > 0)) return;
    await this.db
      .update(vendorCatalogues)
      .set({ pages: sql`greatest(coalesce(${vendorCatalogues.pages}, 0), ${pages})` as unknown as number, updatedAt: new Date() })
      .where(eq(vendorCatalogues.id, catalogueId));
  }

  // -------------------------------------------------------------------------------------------
  // PDF
  // -------------------------------------------------------------------------------------------

  private async readPdf(
    organizationId: string,
    ctx: { row: CatalogueRow; leadId: string; pageBudget: number },
    bytes: Buffer,
  ): Promise<ReadResult> {
    const { row } = ctx;
    if (bytes.length > PDF_HARD_MAX_BYTES) throw new CatalogueReadError('This PDF is larger than 60 MB.');
    if (!looksLikePdf(bytes)) throw new CatalogueReadError('This file is not a PDF.');
    const maxPages = Math.min(VENDOR_PDF_MAX_PAGES, ctx.pageBudget);

    let pdf: Awaited<ReturnType<typeof readPdfCatalogue>>;
    try {
      pdf = await readPdfCatalogue(bytes, {
        maxPages,
        minImagePx: VENDOR_MIN_IMAGE_PX,
        maxImages: PDF_MAX_PHOTOS,
      });
    } catch {
      throw new CatalogueReadError('This PDF could not be opened (it may be damaged or password-protected).');
    }

    await this.chargePages(row.id, pdf.pagesRead);

    // Product rows: the whole PDF inline when it is small and all of it may be read; else page text.
    const settings = await this.aiCore.getSettings(organizationId);
    const model = photoReadModel(settings as Record<string, any>);
    const schema = catalogueRowsSchema(false);
    const prompt = [
      'List every product this supplier catalogue / price list offers.',
      'For each: name (as written), grade, sizes, thickness (or another key spec), rate, rateUnit, currency, and the page number it is on.',
      'Write field values in English; keep product names as written.',
    ].join('\n');
    let raw: unknown = { rows: [] };
    const inline = bytes.length <= PDF_INLINE_MAX_BYTES && pdf.totalPages <= maxPages;
    if (inline) {
      raw = (
        await this.aiCore.generateJsonFromMedia<unknown>(
          organizationId,
          'vendor_catalogue_pdf',
          prompt,
          [{ mimeType: 'application/pdf', base64: bytes.toString('base64') }],
          schema,
          CATALOGUE_SYSTEM,
          { model },
        )
      ).data;
    } else if (pdf.texts.length) {
      raw = (
        await this.aiCore.generateJsonFromMedia<unknown>(
          organizationId,
          'vendor_catalogue_pdf',
          `${prompt}\nThe catalogue text, page by page:\n${pagesTextForPrompt(pdf.texts)}`,
          [],
          schema,
          CATALOGUE_SYSTEM,
          { model },
        )
      ).data;
    }
    const rows = cleanCatalogueRows(raw, { maxPage: pdf.pagesRead });

    // Offerings, one call per page (evidence ref = <catalogueId>#p<page>).
    const byPage = new Map<number | null, CatalogueProductRow[]>();
    for (const r of rows) {
      const list = byPage.get(r.page ?? null) ?? [];
      list.push(r);
      byPage.set(r.page ?? null, list);
    }
    let productsFound = 0;
    for (const [page, list] of byPage) {
      const ref = page ? `${row.id}#p${page}` : row.id;
      productsFound += await this.recordRows(organizationId, ctx.leadId, list, {
        source: 'pdf',
        evidence: { kind: 'pdf', ref, excerpt: excerptOf(list, row.fileName) },
        quotedAt: row.createdAt,
      });
    }
    const offeringIds = await this.offeringIdsByName(organizationId, row.vendorId, rows.map((r) => r.name));

    // Photos, labelled with the product of their page.
    const perPage = new Map<number, number>();
    for (const img of pdf.images) perPage.set(img.page, (perPage.get(img.page) ?? 0) + 1);
    const indexOnPage = new Map<number, number>();
    let photosFound = 0;
    for (const img of pdf.images.slice(0, PDF_MAX_PHOTOS)) {
      const idx = indexOnPage.get(img.page) ?? 0;
      indexOnPage.set(img.page, idx + 1);
      const name = productNameForPagePhoto(rows, img.page, idx, perPage.get(img.page) ?? 1);
      const added = await this.media
        .addFromBuffer(organizationId, row.vendorId, img.jpeg, {
          fileName: `page-${img.page}-${idx + 1}.jpg`,
          mimeType: 'image/jpeg',
          source: 'catalogue_pdf',
          sourceRef: row.id,
          pageNumber: img.page,
          catalogueId: row.id,
          productName: name,
          offeringId: name ? (offeringIds.get(offeringKey(name)) ?? null) : null,
        })
        .catch((err) => {
          this.logger.debug(`catalogue photo skipped: ${err?.message || err}`);
          return null;
        });
      if (added) photosFound++;
    }
    return { pages: pdf.pagesRead, productsFound, photosFound, kind: 'pdf' };
  }

  // -------------------------------------------------------------------------------------------
  // Website
  // -------------------------------------------------------------------------------------------

  private async readWebsite(
    organizationId: string,
    ctx: { row: CatalogueRow; leadId: string; pageBudget: number },
  ): Promise<ReadResult> {
    const { row } = ctx;
    const start = checkableUrl(row.url || '');
    if (!start) throw new CatalogueReadError('That link cannot be opened.');
    if (isPdfUrl(start.toString())) return this.readPdfLink(organizationId, ctx, start.toString());

    let home: Awaited<ReturnType<typeof safeFetch>>;
    try {
      home = await safeFetch(start.toString(), 15_000);
    } catch {
      throw new CatalogueReadError('The website could not be opened.');
    }
    if (home.contentType.includes('pdf')) return this.readPdfLink(organizationId, ctx, home.finalUrl);
    if (home.status >= 400) throw new CatalogueReadError(`The website answered with status ${home.status}.`);
    if (!home.body || !/html|xml|text\/plain/.test(home.contentType)) {
      throw new CatalogueReadError('This link is not a web page or a PDF.');
    }

    let renders = 0;
    const pageHtml = async (url: string, html: string): Promise<string> => {
      const imgs = extractPageImages(html, url, VENDOR_MIN_IMAGE_PX).length;
      if (renders >= WEBSITE_MAX_RENDERS || !looksEmptyWithoutJs(extractPageText(html).text, imgs)) return html;
      renders++;
      return (await renderPageHtml(url).catch(() => null)) || html;
    };

    const maxPages = Math.max(1, Math.min(1 + VENDOR_WEBSITE_MAX_PAGES, ctx.pageBudget));
    const pages: Array<{ url: string; html: string }> = [];
    const homeHtml = await pageHtml(home.finalUrl, home.body);
    pages.push({ url: home.finalUrl, html: homeHtml });
    for (const link of pickCatalogueLinks(homeHtml, home.finalUrl, maxPages - 1)) {
      try {
        const p = await safeFetch(link, 15_000);
        if (p.status >= 400 || !p.body || !/html/.test(p.contentType)) continue;
        pages.push({ url: p.finalUrl, html: await pageHtml(p.finalUrl, p.body) });
      } catch {
        // one page failing does not stop the catalogue
      }
    }

    await this.chargePages(ctx.row.id, pages.length);

    // Products from the page text.
    const texts = pages.map((p) => ({ url: p.url, ...extractPageText(p.html, 6000) }));
    const body = texts
      .filter((t) => t.text)
      .map((t) => `--- Page ${t.url} ---\n${t.title ? `Title: ${t.title}\n` : ''}${t.text}`)
      .join('\n')
      .slice(0, 60_000);
    let rows: CatalogueProductRow[] = [];
    if (body.trim()) {
      const settings = await this.aiCore.getSettings(organizationId);
      const { data } = await this.aiCore.generateJsonFromMedia<unknown>(
        organizationId,
        'vendor_catalogue_website',
        [
          'These are pages of a supplier website. List every product the supplier offers.',
          'For each: name (as written), grade, sizes, thickness (or another key spec), rate, rateUnit, currency, and the page address (url) it is listed on.',
          'Skip navigation, blog posts and services that are not products. Write field values in English; keep product names as written.',
          body,
        ].join('\n'),
        [],
        catalogueRowsSchema(true),
        CATALOGUE_SYSTEM,
        { model: photoReadModel(settings as Record<string, any>) },
      );
      rows = cleanCatalogueRows(data);
    }

    const pageUrls = new Set(pages.map((p) => p.url));
    const byUrl = new Map<string, CatalogueProductRow[]>();
    for (const r of rows) {
      const url = r.url && pageUrls.has(r.url) ? r.url : home.finalUrl;
      const list = byUrl.get(url) ?? [];
      list.push(r);
      byUrl.set(url, list);
    }
    let productsFound = 0;
    for (const [url, list] of byUrl) {
      productsFound += await this.recordRows(organizationId, ctx.leadId, list, {
        source: 'website',
        evidence: { kind: 'website', ref: url, excerpt: excerptOf(list, null) },
        quotedAt: new Date(),
      });
    }
    const offeringIds = await this.offeringIdsByName(organizationId, row.vendorId, rows.map((r) => r.name));
    const rowNames = rows.map((r) => ({ name: r.name, key: offeringKey(r.name) })).filter((r) => r.key);

    // Photos ≥ 300 px from every page, deduped (by link here, by bytes in the library).
    const seen = new Set<string>();
    const candidates: Array<{ url: string; alt: string | null }> = [];
    for (const p of pages) {
      for (const img of extractPageImages(p.html, p.url, VENDOR_MIN_IMAGE_PX)) {
        if (seen.has(img.url)) continue;
        seen.add(img.url);
        candidates.push({ url: img.url, alt: img.alt });
      }
    }
    let photosFound = 0;
    for (const c of candidates.slice(0, WEBSITE_MAX_PHOTOS * 2)) {
      if (photosFound >= WEBSITE_MAX_PHOTOS) break;
      const got = await safeFetchImage(c.url, WEBSITE_IMAGE_MAX_BYTES);
      if (!got) continue;
      const meta = await sharp(got.bytes).metadata().catch(() => null);
      if (!meta?.width || !meta?.height || Math.min(meta.width, meta.height) < VENDOR_MIN_IMAGE_PX) continue;
      const altKey = c.alt ? offeringKey(c.alt) : '';
      const match = altKey
        ? rowNames.find((r) => r.key === altKey || (r.key.length >= 4 && altKey.includes(r.key)))
        : undefined;
      const added = await this.media
        .addFromBuffer(organizationId, row.vendorId, got.bytes, {
          fileName: c.url.split('/').pop()?.split('?')[0]?.slice(0, 120) || 'photo.jpg',
          mimeType: got.mimeType,
          source: 'website',
          sourceRef: c.url,
          catalogueId: row.id,
          productName: match?.name ?? null,
          offeringId: match ? (offeringIds.get(match.key) ?? null) : null,
        })
        .catch(() => null);
      if (added) photosFound++;
    }
    return { pages: pages.length, productsFound, photosFound, kind: 'website' };
  }

  /** A website link that is a PDF file. */
  private async readPdfLink(
    organizationId: string,
    ctx: { row: CatalogueRow; leadId: string; pageBudget: number },
    url: string,
  ): Promise<ReadResult> {
    let file: Awaited<ReturnType<typeof safeFetchBytes>>;
    try {
      file = await safeFetchBytes(url, { maxBytes: PDF_HARD_MAX_BYTES, timeoutMs: 60_000 });
    } catch (err: any) {
      throw new CatalogueReadError(String(err?.message || 'The PDF could not be downloaded.').slice(0, 200));
    }
    return this.readPdf(organizationId, ctx, file.bytes);
  }

  // -------------------------------------------------------------------------------------------
  // Images
  // -------------------------------------------------------------------------------------------

  private async readImages(organizationId: string, row: CatalogueRow): Promise<ReadResult> {
    const bytes = await this.loadFile(row);
    const source: VendorMediaSource = row.source === 'chat' ? 'chat' : row.source === 'group' ? 'group' : 'upload';
    const added = await this.media.addFromBuffer(organizationId, row.vendorId, bytes, {
      fileName: row.fileName || 'photo.jpg',
      mimeType: 'image/jpeg',
      source,
      sourceRef: row.sourceRef ?? row.id,
      catalogueId: row.id,
      userId: row.createdBy ?? null,
    });
    return { pages: 0, productsFound: 0, photosFound: added ? 1 : 0, kind: 'images' };
  }

  // -------------------------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------------------------

  /** Rows → offerings via VendorsService.recordOfferingsFromAi (20 per call). Returns how many were recorded. */
  private async recordRows(
    organizationId: string,
    leadId: string,
    rows: CatalogueProductRow[],
    ctx: {
      source: 'pdf' | 'website';
      evidence: { kind: 'pdf' | 'website'; ref: string; excerpt: string | null };
      quotedAt: Date;
    },
  ): Promise<number> {
    let recorded = 0;
    for (let i = 0; i < rows.length; i += 20) {
      const items: AiOfferingInput[] = rows.slice(i, i + 20).map((r) => ({
        name: r.name,
        grade: r.grade ?? null,
        sizes: r.sizes ?? null,
        thickness: r.thickness ?? null,
        rate: r.rate ?? null,
        rateUnit: r.rateUnit ?? null,
        currency: r.currency ?? null,
      }));
      const res = await this.vendors.recordOfferingsFromAi(organizationId, leadId, items, {
        source: ctx.source,
        evidence: ctx.evidence,
        quotedAt: ctx.quotedAt,
      });
      recorded += res.recorded.length;
    }
    return recorded;
  }

  private async offeringIdsByName(organizationId: string, vendorId: string, names: string[]): Promise<Map<string, string>> {
    const keys = [...new Set(names.map((n) => offeringKey(n)).filter(Boolean))];
    const out = new Map<string, string>();
    if (!keys.length) return out;
    const rows = await this.db
      .select({ id: vendorOfferings.id, key: vendorOfferings.normalizedKey })
      .from(vendorOfferings)
      .where(
        and(
          eq(vendorOfferings.organizationId, organizationId),
          eq(vendorOfferings.vendorId, vendorId),
          inArray(vendorOfferings.normalizedKey, keys.slice(0, 500)),
        ),
      );
    for (const r of rows) out.set(r.key, r.id);
    return out;
  }

  /** The catalogue file: our stored copy, else its public link (guarded download). */
  private async loadFile(row: CatalogueRow): Promise<Buffer> {
    if (row.storageKey) {
      const bytes = await this.media.readStoredBytes(row.storageKey);
      if (bytes?.length) return bytes;
    }
    const url = row.url?.trim();
    if (url && /^https?:\/\//i.test(url) && !isTransientInboundMediaUrl(url)) {
      try {
        return (await safeFetchBytes(url, { maxBytes: PDF_HARD_MAX_BYTES, timeoutMs: 60_000 })).bytes;
      } catch (err: any) {
        throw new CatalogueReadError(String(err?.message || 'The file could not be downloaded.').slice(0, 200));
      }
    }
    throw new CatalogueReadError('The file is no longer available.');
  }

  private async assertVendor(organizationId: string, vendorId: string): Promise<void> {
    const v = await this.vendorRow(organizationId, vendorId);
    if (!v) throw new NotFoundException('Vendor not found');
    if (v.status === 'removed') throw new BadRequestException('This vendor was removed.');
  }

  private async vendorRow(organizationId: string, vendorId: string) {
    const [row] = await this.db
      .select({ id: vendorProfiles.id, status: vendorProfiles.status, leadId: vendorProfiles.leadId })
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.id, vendorId), eq(vendorProfiles.organizationId, organizationId)))
      .limit(1);
    return row ?? null;
  }

  private async row(organizationId: string, catalogueId: string): Promise<CatalogueViewRow | null> {
    const [row] = await this.db
      .select(catalogueColumns)
      .from(vendorCatalogues)
      .where(and(eq(vendorCatalogues.id, catalogueId), eq(vendorCatalogues.organizationId, organizationId)))
      .limit(1);
    return row ?? null;
  }

  private async fullRow(organizationId: string, catalogueId: string): Promise<CatalogueRow | null> {
    const [row] = await this.db
      .select()
      .from(vendorCatalogues)
      .where(and(eq(vendorCatalogues.id, catalogueId), eq(vendorCatalogues.organizationId, organizationId)))
      .limit(1);
    return row ?? null;
  }

  private async bySourceRef(vendorId: string, sourceRef: string): Promise<CatalogueViewRow | null> {
    const [row] = await this.db
      .select(catalogueColumns)
      .from(vendorCatalogues)
      .where(and(eq(vendorCatalogues.vendorId, vendorId), eq(vendorCatalogues.sourceRef, sourceRef)))
      .limit(1);
    return row ?? null;
  }

  private toView(r: CatalogueViewRow): VendorCatalogueView {
    return {
      id: r.id,
      vendorId: r.vendorId,
      kind: r.kind,
      url: r.storageKey ? this.storage.resolveProxyMediaUrl(r.storageKey) : (r.url ?? null),
      fileName: r.fileName,
      status: r.status,
      pages: r.pages,
      productsFound: r.productsFound,
      photosFound: r.photosFound,
      error: r.error,
      source: r.source ?? null,
      createdAt: new Date(r.createdAt).toISOString(),
      finishedAt: r.finishedAt ? new Date(r.finishedAt).toISOString() : null,
    };
  }
}

/** Short evidence text: the first product names (and the file name). */
function excerptOf(rows: CatalogueProductRow[], fileName: string | null): string | null {
  const names = rows
    .slice(0, 5)
    .map((r) => (r.rate ? `${r.name} (${r.rate}${r.rateUnit ? ` ${r.rateUnit}` : ''})` : r.name))
    .join(', ');
  const s = [fileName, names].filter(Boolean).join(': ');
  return s ? s.slice(0, 300) : null;
}
