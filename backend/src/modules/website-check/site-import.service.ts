import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import * as cheerio from 'cheerio';
import { and, desc, eq, gt, inArray, isNull, lt, ne } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  searchConsoleConnections,
  siteImports,
  websiteConnections,
  websiteWidgets,
} from '../../core/database/schema/marketing_growth.js';
import {
  sitePages,
  sites,
  type SiteBlock,
  type SiteContact,
  type SiteSeo,
} from '../../core/database/schema/sites.js';
import { MarketingMaterialsService } from '../marketing-materials/marketing-materials.service.js';
import { SiteGeneratorService } from '../sites/site-generator.service.js';
import { normalizeBlocks } from '../sites/site-blocks.util.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import { checkableUrl, safeFetch, safeFetchImage } from './safe-fetch.util.js';
import {
  mapForImport,
  parseForImport,
  uniqueSlugs,
  worthImporting,
  type ImportedPage,
  type ParsedPage,
} from './site-import.util.js';
import { WebsiteCheckService } from './website-check.service.js';
import { SiteRedirectsService } from '../sites/site-redirects.service.js';
import { sameHost } from './website-platforms.js';

export type OwnershipProof = 'cms' | 'search_console' | 'widget' | 'meta_tag';

export interface SiteImportReport {
  pages: {
    oldUrl: string;
    newPath: string;
    title: string;
    sections: number;
    action: 'added' | 'updated';
  }[];
  photos: { copied: number; skipped: number };
  skippedPages: {
    url: string;
    reason: 'not_needed' | 'unreadable' | 'empty' | 'limit';
  }[];
  createdSite: boolean;
  contactFilled: string[];
}

interface ImportBackup {
  pages: { id: string; title: string; blocks: SiteBlock[]; seo: SiteSeo }[];
  addedPageIds: string[];
  site: { seo: SiteSeo; contact: SiteContact } | null;
  createdSiteId: string | null;
}

const MAX_PAGES = 12;
const MAX_PHOTOS = 40;
/** Smaller files are icons and buttons, not photos. */
const MIN_PHOTO_BYTES = 12 * 1024;
const STALE_MS = 15 * 60_000;

/**
 * G7.6: brings the business's existing website into its Leadhood site, for owners who want to
 * switch. Only with the owner's consent and for a website they have shown is theirs. The words
 * and photos are theirs and are kept as they are; the import changes only the Leadhood site's
 * working copy (the live site changes when the owner publishes), and can be undone.
 */
@Injectable()
export class SiteImportService {
  private readonly logger = new Logger(SiteImportService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService,
    private readonly checks: WebsiteCheckService,
    private readonly generator: SiteGeneratorService,
    private readonly materials: MarketingMaterialsService,
    private readonly links: MarketingLinksService,
    @Optional() private readonly redirects?: SiteRedirectsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The meta tag that proves a website is this business's (stable, nothing stored). */
  verificationToken(organizationId: string): string {
    const secret = this.config.get<string>('JWT_SECRET') || 'ventaiq-dev';
    return createHmac('sha256', secret)
      .update(`site-import:${organizationId}`)
      .digest('base64url')
      .slice(0, 32);
  }

  /** How (if at all) the owner has shown this website is theirs. */
  async ownership(organizationId: string, rawUrl: string) {
    const url = checkableUrl(rawUrl);
    if (!url) throw new BadRequestException('Enter your website address');
    const metaTag = `<meta name="ventaiq-verification" content="${this.verificationToken(organizationId)}">`;
    const proof = await this.proofFor(organizationId, url.toString());
    return { url: url.toString(), verified: Boolean(proof), proof, metaTag };
  }

  private async proofFor(
    organizationId: string,
    url: string,
  ): Promise<OwnershipProof | null> {
    // A WordPress or Shopify login for it (G7.3).
    const [cms] = await this.db
      .select({ siteUrl: websiteConnections.siteUrl })
      .from(websiteConnections)
      .where(
        and(
          eq(websiteConnections.organizationId, organizationId),
          eq(websiteConnections.status, 'connected'),
        ),
      );
    if (cms && sameHost(cms.siteUrl, url)) return 'cms';
    // Verified in their Google Search Console (G7.4).
    const [gsc] = await this.db
      .select({ siteUrl: searchConsoleConnections.siteUrl })
      .from(searchConsoleConnections)
      .where(
        and(
          eq(searchConsoleConnections.organizationId, organizationId),
          eq(searchConsoleConnections.status, 'connected'),
        ),
      );
    if (gsc?.siteUrl) {
      const host = new URL(url).hostname.replace(/^www\./, '');
      const domain = gsc.siteUrl.startsWith('sc-domain:')
        ? gsc.siteUrl.slice('sc-domain:'.length)
        : null;
      if (
        domain
          ? host === domain || host.endsWith(`.${domain}`)
          : sameHost(gsc.siteUrl, url)
      ) {
        return 'search_console';
      }
    }
    // Leadhood's script is on it (G7.5): only its owner could have put it there.
    const [widget] = await this.db
      .select({
        siteUrl: websiteWidgets.siteUrl,
        lastSeenAt: websiteWidgets.lastSeenAt,
      })
      .from(websiteWidgets)
      .where(eq(websiteWidgets.organizationId, organizationId));
    if (widget?.lastSeenAt && widget.siteUrl && sameHost(widget.siteUrl, url)) {
      return 'widget';
    }
    // The verification meta tag on its home page.
    try {
      const home = await safeFetch(new URL('/', url).toString());
      if (home.body && home.status === 200) {
        const $ = cheerio.load(home.body);
        const tokens = $('meta[name="ventaiq-verification"]')
          .map((_, el) => ($(el).attr('content') || '').trim())
          .get();
        if (tokens.includes(this.verificationToken(organizationId))) {
          return 'meta_tag';
        }
      }
    } catch {
      // unreachable: not verified
    }
    return null;
  }

  private view(row: typeof siteImports.$inferSelect | undefined) {
    if (!row) return null;
    return {
      id: row.id,
      url: row.url,
      status: row.status,
      proof: row.proof,
      report: row.report as unknown as SiteImportReport | null,
      error: row.error,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
    };
  }

  async latest(organizationId: string) {
    await this.db
      .update(siteImports)
      .set({
        status: 'failed',
        error: 'The import stopped before it finished. Please try again.',
        finishedAt: new Date(),
      })
      .where(
        and(
          eq(siteImports.organizationId, organizationId),
          eq(siteImports.status, 'running'),
          lt(siteImports.createdAt, new Date(Date.now() - STALE_MS)),
        ),
      );
    const [row] = await this.db
      .select()
      .from(siteImports)
      .where(eq(siteImports.organizationId, organizationId))
      .orderBy(desc(siteImports.createdAt))
      .limit(1);
    return this.view(row);
  }

  async start(
    organizationId: string,
    userId: string,
    rawUrl: string,
    consent: boolean,
  ) {
    if (consent !== true) {
      throw new BadRequestException(
        'Confirm that this is your website and that you may use its text and photos.',
      );
    }
    const { url, proof } = await this.ownership(organizationId, rawUrl);
    if (!proof) {
      throw new ForbiddenException(
        'First show that this website is yours (add the verification tag, or connect it).',
      );
    }
    const running = await this.latest(organizationId);
    if (running?.status === 'running') {
      throw new BadRequestException('An import is already running.');
    }
    const [row] = await this.db
      .insert(siteImports)
      .values({
        organizationId,
        url,
        proof,
        consentBy: userId,
        consentAt: new Date(),
      })
      .returning();
    void this.run(row.id, organizationId, userId, new URL(url)).catch(
      (err: Error) =>
        this.logger.error(`Site import ${row.id} crashed: ${err.message}`),
    );
    return this.view(row);
  }

  /** The whole import; never throws (the row records a failure). */
  async run(
    id: string,
    organizationId: string,
    userId: string | null,
    url: URL,
  ) {
    try {
      const { report, backup } = await this.importSite(
        organizationId,
        userId,
        url,
      );
      await this.db
        .update(siteImports)
        .set({
          status: 'done',
          report: report as unknown as Record<string, unknown>,
          backup: backup as unknown as Record<string, unknown>,
          finishedAt: new Date(),
        })
        .where(eq(siteImports.id, id));
      // G9.4: the old site's addresses send visitors to their new pages.
      await this.redirects
        ?.fromImport(organizationId, report.pages)
        .catch((err: Error) =>
          this.logger.warn(`Redirects for import ${id}: ${err.message}`),
        );
    } catch (err) {
      this.logger.warn(`Site import ${id} failed: ${(err as Error).message}`);
      await this.db
        .update(siteImports)
        .set({
          status: 'failed',
          error: (err as Error).message.slice(0, 500),
          finishedAt: new Date(),
        })
        .where(eq(siteImports.id, id));
    }
  }

  private async readPages(url: URL) {
    const crawl = await this.checks.crawl(url);
    if (!crawl.pages.length || crawl.pages[0].status >= 400) {
      throw new Error(
        'The website did not open. Check the address and try again.',
      );
    }
    const skipped: SiteImportReport['skippedPages'] = [];
    const parsed: ParsedPage[] = [];
    for (const [i, p] of crawl.pages.entries()) {
      if (p.status < 200 || p.status >= 300) continue;
      if (i > 0 && !worthImporting(p.url)) {
        skipped.push({ url: p.url, reason: 'not_needed' });
        continue;
      }
      if (parsed.length >= MAX_PAGES) {
        skipped.push({ url: p.url, reason: 'limit' });
        continue;
      }
      try {
        const page = await safeFetch(p.url);
        if (!page.body) throw new Error('not HTML');
        parsed.push(parseForImport(page.body, page.finalUrl));
      } catch {
        skipped.push({ url: p.url, reason: 'unreadable' });
      }
    }
    return { parsed, skipped };
  }

  /** Copies the photos into the marketing library (inactive: the sales AI won't send them). */
  private async copyPhotos(
    organizationId: string,
    userId: string | null,
    parsed: ParsedPage[],
  ) {
    const wanted = [
      ...new Map(
        parsed.flatMap((p) => p.images).map((i) => [i.src, i] as const),
      ).values(),
    ].slice(0, MAX_PHOTOS);
    const ids = new Map<string, string>();
    let skipped = 0;
    const host = parsed[0] ? new URL(parsed[0].url).hostname : '';
    const queue = [...wanted];
    const worker = async () => {
      for (let img = queue.shift(); img; img = queue.shift()) {
        try {
          const got = await safeFetchImage(img.src);
          if (!got || got.bytes.length < MIN_PHOTO_BYTES) {
            skipped += 1;
            continue;
          }
          const file =
            decodeURIComponent(
              new URL(img.src).pathname.split('/').pop() || 'photo',
            ) || 'photo';
          const material = await this.materials.create(organizationId, userId, {
            name: (
              img.alt ||
              file.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ')
            ).slice(0, 200),
            description: `From ${host}${new URL(img.src).pathname}`.slice(
              0,
              500,
            ),
            tags: ['website-import'],
            isActive: false,
            fileName: file,
            mimeType: got.mimeType,
            fileData: got.bytes.toString('base64'),
          });
          ids.set(img.src, material.id);
        } catch (err) {
          skipped += 1;
          this.logger.warn(
            `Photo not imported (${img.src}): ${(err as Error).message}`,
          );
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return {
      ids,
      skipped:
        skipped +
        Math.max(0, parsed.flatMap((p) => p.images).length - wanted.length),
    };
  }

  private async importSite(
    organizationId: string,
    userId: string | null,
    url: URL,
  ) {
    const { parsed, skipped } = await this.readPages(url);
    const photos = await this.copyPhotos(organizationId, userId, parsed);
    const whatsapp = Boolean(await this.links.businessWhatsapp(organizationId));
    const mapped: ImportedPage[] = [];
    for (const p of parsed) {
      const page = mapForImport(p, {
        photo: (src) => photos.ids.get(src),
        whatsapp,
      });
      if (page) mapped.push(page);
      else skipped.push({ url: p.url, reason: 'empty' });
    }
    if (!mapped.length)
      throw new Error('Nothing on the website could be imported.');
    const pages = uniqueSlugs(mapped);

    // No Leadhood site yet: make one first (it gets a name, style and contact details), then fill it.
    let createdSiteId: string | null = null;
    let [site] = await this.db
      .select()
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (!site) {
      await this.generator.generate(organizationId, { useAi: false });
      [site] = await this.db
        .select()
        .from(sites)
        .where(eq(sites.organizationId, organizationId));
      createdSiteId = site.id;
    }

    const home = parsed[0];
    const contact: SiteContact = { ...site.contact };
    const contactFilled: string[] = [];
    const phone = parsed.flatMap((p) => p.phones)[0];
    const email = parsed.flatMap((p) => p.emails)[0];
    if (phone && !contact.phone) {
      contact.phone = phone;
      contactFilled.push('phone');
    }
    if (email && !contact.email) {
      contact.email = email;
      contactFilled.push('email');
    }
    const seo: SiteSeo = { ...site.seo };
    if (!seo.title && home.title) seo.title = home.title.slice(0, 70);
    if (!seo.description && home.description)
      seo.description = home.description.slice(0, 160);

    const backup: ImportBackup = {
      pages: [],
      addedPageIds: [],
      site: createdSiteId ? null : { seo: site.seo, contact: site.contact },
      createdSiteId,
    };
    const report: SiteImportReport = {
      pages: [],
      photos: { copied: photos.ids.size, skipped: photos.skipped },
      skippedPages: skipped,
      createdSite: Boolean(createdSiteId),
      contactFilled,
    };

    await this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(sitePages)
        .where(eq(sitePages.siteId, site.id));
      let order = Math.max(-1, ...existing.map((p) => p.sortOrder)) + 1;
      for (const page of pages) {
        const blocks = normalizeBlocks(page.blocks);
        const same = existing.find((p) => p.slug === page.slug);
        const newPath = page.slug ? `/${page.slug}` : '/';
        if (same) {
          backup.pages.push({
            id: same.id,
            title: same.title,
            blocks: same.blocks,
            seo: same.seo,
          });
          await tx
            .update(sitePages)
            .set({
              blocks,
              seo: page.seo,
              ...(page.kind === 'home' ? {} : { title: page.title }),
              updatedAt: new Date(),
            })
            .where(eq(sitePages.id, same.id));
          report.pages.push({
            oldUrl: page.oldUrl,
            newPath,
            title: page.title,
            sections: blocks.length,
            action: 'updated',
          });
        } else {
          const [row] = await tx
            .insert(sitePages)
            .values({
              siteId: site.id,
              organizationId,
              slug: page.slug,
              title: page.title,
              kind: page.kind,
              blocks,
              seo: page.seo,
              sortOrder: order++,
            })
            .returning({ id: sitePages.id });
          backup.addedPageIds.push(row.id);
          report.pages.push({
            oldUrl: page.oldUrl,
            newPath,
            title: page.title,
            sections: blocks.length,
            action: 'added',
          });
        }
      }
      await tx
        .update(sites)
        .set({ contact, seo, updatedAt: new Date() })
        .where(eq(sites.id, site.id));
    });
    return { report, backup };
  }

  /**
   * Puts the Leadhood site's working copy back as it was before the import. Pages added by the
   * import go (unless published since); a site the import created goes too, if never published.
   * The copied photos stay in the marketing library.
   */
  async undo(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(siteImports)
      .where(
        and(
          eq(siteImports.id, id),
          eq(siteImports.organizationId, organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Import not found');
    if (row.status !== 'done' || !row.backup) {
      throw new BadRequestException('Only a finished import can be undone.');
    }
    const [newer] = await this.db
      .select({ id: siteImports.id })
      .from(siteImports)
      .where(
        and(
          eq(siteImports.organizationId, organizationId),
          eq(siteImports.status, 'done'),
          // Itself excluded: the stored time has microseconds a JS Date drops.
          ne(siteImports.id, row.id),
          gt(siteImports.createdAt, row.createdAt),
        ),
      )
      .limit(1);
    if (newer) throw new BadRequestException('Undo the newer import first.');
    const backup = row.backup as unknown as ImportBackup;
    await this.db.transaction(async (tx) => {
      if (backup.createdSiteId) {
        // The import made the site: remove it again, unless it has been published.
        await tx
          .delete(sites)
          .where(
            and(eq(sites.id, backup.createdSiteId), isNull(sites.publishedAt)),
          );
      }
      for (const p of backup.pages) {
        await tx
          .update(sitePages)
          .set({
            title: p.title,
            blocks: p.blocks,
            seo: p.seo,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(sitePages.id, p.id),
              eq(sitePages.organizationId, organizationId),
            ),
          );
      }
      if (backup.addedPageIds.length) {
        await tx
          .delete(sitePages)
          .where(
            and(
              eq(sitePages.organizationId, organizationId),
              inArray(sitePages.id, backup.addedPageIds),
              isNull(sitePages.publishedAt),
            ),
          );
      }
      if (backup.site) {
        await tx
          .update(sites)
          .set({
            seo: backup.site.seo,
            contact: backup.site.contact,
            updatedAt: new Date(),
          })
          .where(eq(sites.organizationId, organizationId));
      }
      await tx
        .update(siteImports)
        .set({ status: 'undone' })
        .where(eq(siteImports.id, row.id));
    });
    return this.latest(organizationId);
  }
}
