import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { catalogs } from '../../../core/database/schema/products.js';
import { metaAdsConnections } from '../../../core/database/schema/meta_ads.js';
import { pitches } from '../../../core/database/schema/pitches.js';
import { sites } from '../../../core/database/schema/sites.js';
import { sitePixelEvents, sitePixelSettings } from '../../../core/database/schema/site_pixel.js';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { MetaAdsGraphClient } from '../../meta-ads/meta-ads-graph.client.js';
import { capiRequestBody, readCapiSettings } from '../../meta-ads/meta-capi.util.js';
import { rowsOf, withOrg } from '../../sales/sales-db.util.js';
import {
  PIXEL_PAGE_KINDS,
  buildServerPixelEvent,
  cleanPixelBeacon,
  nextPixelSettings,
  pixelDatasetOf,
  pixelHealthOf,
  pixelOffReason,
  publicPixelConfig,
  readPixelSettings,
  serverCopyStatus,
  type PixelCountRow,
  type PixelPageKind,
  type PixelSettings,
  type PixelSettingsInput,
  type PublicPixelConfig,
} from './site-pixel.util.js';

export type PixelActor = { organizationId: string; userId?: string | null; role?: string | null };

const READERS = new Set(['owner', 'admin', 'manager', 'super_admin']);
const WRITERS = new Set(['owner', 'admin', 'super_admin']);
const FLUSH_MS = 30_000;
const KEEP_DAYS = 30;
const BATCH = 200;
const CONFIG_CACHE_MS = 30_000;

type OrgPixel = { organizationId: string; settings: PixelSettings; datasetId: string | null; capiEnabled: boolean; testEventCode: string | null };

/**
 * Meta pixel on the business's hosted pages (package M5). Off by default (no settings row = off).
 *
 * - Public pages ask `config(kind, ref)` which pixel to load. The business behind the page is found
 *   from the page itself (site subdomain, catalog slug, pitch slug), so one business's pixel can never
 *   show on another's page.
 * - After consent the page sends a beacon per event (our own first-party count); PageView /
 *   ViewContent / Contact get a server copy with the same event id (Meta counts them once). The
 *   website Lead's server copy is the CRM's own Conversions API Lead, which uses the browser's id.
 * - Health: pages seen, browser vs server counts, deduplication rate (no Meta token needed).
 */
@Injectable()
export class SitePixelService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SitePixelService.name);
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;
  private readonly cache = new Map<string, { at: number; value: OrgPixel | null }>();

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly graph?: MetaAdsGraphClient,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db as any;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.flush().catch((e) => this.logger.warn(`flush: ${e?.message}`)), FLUSH_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ── access ──

  assertReader(actor: PixelActor) {
    if (!READERS.has(String(actor.role || ''))) throw new ForbiddenException('Only an owner, admin or manager can see this');
  }

  assertWriter(actor: PixelActor) {
    if (!WRITERS.has(String(actor.role || ''))) throw new ForbiddenException('Only an owner or admin can change this');
  }

  // ── settings ──

  private async savedSettings(organizationId: string): Promise<PixelSettings> {
    const rows = await withOrg<any[]>(this.db, organizationId, (tx) =>
      tx
        .select({ settings: sitePixelSettings.settings })
        .from(sitePixelSettings)
        .where(eq(sitePixelSettings.organizationId, organizationId))
        .limit(1),
    );
    return readPixelSettings(rows[0]?.settings);
  }

  private async capiOf(organizationId: string) {
    const [conn] = await this.db
      .select({ metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const capi = readCapiSettings((conn?.metadata || {}) as Record<string, any>);
    return { datasetId: capi.datasetId, enabled: !!conn && capi.enabled, testEventCode: capi.testEventCode };
  }

  /** Datasets the Meta connection offers (ticked in the Meta sign-in, plus the Conversions API one). */
  async datasetOptions(organizationId: string): Promise<Array<{ id: string; name: string; source: 'connection' | 'conversions_api' }>> {
    const out = new Map<string, { id: string; name: string; source: 'connection' | 'conversions_api' }>();
    const conn = await this.tokens?.unified(organizationId).catch(() => null);
    for (const id of conn?.assets.datasets || []) {
      out.set(id, { id, name: conn?.names.datasets?.[id] || id, source: 'connection' });
    }
    const capi = await this.capiOf(organizationId);
    if (capi.datasetId && !out.has(capi.datasetId)) {
      out.set(capi.datasetId, { id: capi.datasetId, name: capi.datasetId, source: 'conversions_api' });
    }
    return [...out.values()];
  }

  async getSettings(actor: PixelActor) {
    this.assertReader(actor);
    const [settings, options, capi] = await Promise.all([
      this.savedSettings(actor.organizationId),
      this.datasetOptions(actor.organizationId),
      this.capiOf(actor.organizationId),
    ]);
    const datasetId = pixelDatasetOf(settings, capi.datasetId);
    return {
      settings,
      datasetOptions: options,
      /** Free text only when the Meta connection offers no dataset. */
      freeTextDataset: options.length === 0,
      effectiveDatasetId: datasetId,
      conversionsApiDatasetId: capi.datasetId,
      conversionsApiEnabled: capi.enabled,
      /** The CRM's website Lead goes to the Conversions API dataset: a different pixel cannot count it once. */
      leadDedupeWarning: !!(datasetId && capi.datasetId && datasetId !== capi.datasetId),
    };
  }

  async updateSettings(actor: PixelActor, input: PixelSettingsInput) {
    this.assertWriter(actor);
    if (!input || typeof input !== 'object') throw new BadRequestException('Nothing to save');
    const saved = await this.savedSettings(actor.organizationId);
    const options = (await this.datasetOptions(actor.organizationId)).map((o) => o.id);
    const next = nextPixelSettings(saved, input, {
      datasetOptions: options,
      actorId: actor.userId || 'unknown',
      now: new Date(),
    });
    await withOrg(this.db, actor.organizationId, (tx) =>
      tx
        .insert(sitePixelSettings)
        .values({ organizationId: actor.organizationId, settings: next, updatedBy: actor.userId || null })
        .onConflictDoUpdate({
          target: sitePixelSettings.organizationId,
          set: { settings: next, updatedBy: actor.userId || null, updatedAt: new Date() },
        }),
    );
    this.cache.delete(actor.organizationId);
    return this.getSettings(actor);
  }

  // ── public pages ──

  /** The business behind a public page; null when the page is not public. */
  async orgOfPage(kind: string, ref: string): Promise<string | null> {
    const key = String(ref || '').trim().toLowerCase().slice(0, 255);
    if (!key) return null;
    if (kind === 'site') {
      const [row] = await this.db
        .select({ org: sites.organizationId })
        .from(sites)
        .where(and(eq(sites.subdomain, key), eq(sites.status, 'published')))
        .limit(1);
      return row?.org || null;
    }
    if (kind === 'catalog') {
      // Same rule as the public catalog page (CatalogsService.findPublicBySlug).
      const [row] = await this.db
        .select({ org: catalogs.organizationId })
        .from(catalogs)
        .where(and(eq(catalogs.slug, key), eq(catalogs.isActive, true), eq(catalogs.isPublic, true), isNull(catalogs.deletedAt)))
        .limit(1);
      return row?.org || null;
    }
    if (kind === 'pitch') {
      const [row] = await this.db
        .select({ org: pitches.organizationId })
        .from(pitches)
        .where(and(eq(pitches.slug, key), eq(pitches.status, 'live'), isNull(pitches.deletedAt)))
        .limit(1);
      return row?.org || null;
    }
    // Proforma, order and every other kind: never.
    return null;
  }

  private async orgPixel(organizationId: string): Promise<OrgPixel> {
    const hit = this.cache.get(organizationId);
    if (hit && hit.value && Date.now() - hit.at < CONFIG_CACHE_MS) return hit.value;
    const [settings, capi] = await Promise.all([this.savedSettings(organizationId), this.capiOf(organizationId)]);
    const value: OrgPixel = {
      organizationId,
      settings,
      datasetId: pixelDatasetOf(settings, capi.datasetId),
      capiEnabled: capi.enabled,
      testEventCode: capi.testEventCode,
    };
    if (this.cache.size > 5000) this.cache.clear();
    this.cache.set(organizationId, { at: Date.now(), value });
    return value;
  }

  /** What a public page loads. `{ enabled: false }` for anything not allowed (and unknown pages). */
  async config(kind: string, ref: string): Promise<PublicPixelConfig> {
    if (!(PIXEL_PAGE_KINDS as readonly string[]).includes(kind)) return { enabled: false };
    const org = await this.orgOfPage(kind, ref);
    if (!org) return { enabled: false };
    const p = await this.orgPixel(org);
    return publicPixelConfig(p.settings, kind, p.datasetId);
  }

  /**
   * One beacon from a page (sent only after consent). Stored only when the page's business has the
   * pixel on for that page kind, so a beacon can never write into another business.
   */
  async ingest(body: unknown, meta: { ip: string | null; userAgent: string | null }): Promise<{ ok: true; stored: number }> {
    const b = cleanPixelBeacon(body);
    if (!b) return { ok: true, stored: 0 };
    const org = await this.orgOfPage(b.kind, b.ref);
    if (!org) return { ok: true, stored: 0 };
    const p = await this.orgPixel(org);
    if (pixelOffReason(p.settings, b.kind, p.datasetId)) return { ok: true, stored: 0 };
    const userAgent = meta.userAgent ? meta.userAgent.slice(0, 500) : null;
    const ip = meta.ip && meta.ip !== 'unknown' ? meta.ip.slice(0, 64) : null;
    const rows = b.events.map((e) => {
      const status = serverCopyStatus(p.settings, e, { userAgent, url: b.url, capiEnabled: p.capiEnabled });
      return {
        organizationId: org,
        pageKind: b.kind,
        pageRef: b.ref,
        path: b.path,
        eventName: e.name,
        eventId: e.eventId,
        datasetId: p.datasetId,
        contentIds: e.contentIds,
        fbp: b.fbp,
        fbc: b.fbc,
        // Kept only for the server copy (Meta requires them), cleared once it is done.
        userAgent: status === 'pending' ? userAgent : null,
        ip: status === 'pending' ? ip : null,
        url: b.url,
        serverStatus: status,
      };
    });
    const inserted = await withOrg<any[]>(this.db, org, (tx) =>
      tx
        .insert(sitePixelEvents)
        .values(rows)
        .onConflictDoNothing({ target: [sitePixelEvents.organizationId, sitePixelEvents.eventId] })
        .returning({ id: sitePixelEvents.id }),
    );
    return { ok: true, stored: inserted.length };
  }

  // ── server copy ──

  private async route(organizationId: string): Promise<string | null> {
    const unified = await this.tokens?.get(organizationId, 'dataset').catch(() => null);
    if (unified?.token) return unified.token;
    const [conn] = await this.db
      .select({ token: metaAdsConnections.accessToken })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    return conn?.token || null;
  }

  /** Sends pending server copies (every 30 s), forgets IPs of finished rows, drops rows after 30 days. */
  async flush(now: Date = new Date()): Promise<{ sent: number; failed: number; skipped: number }> {
    if (this.flushing) return { sent: 0, failed: 0, skipped: 0 };
    this.flushing = true;
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    try {
      // The org list is read without an org set: the job runs for every business (owner connection).
      const orgs = rowsOf<{ org: string }>(
        await this.db.execute(
          sql`select distinct organization_id::text as org from site_pixel_events where server_status = 'pending' limit 200`,
        ),
      );
      for (const { org } of orgs) {
        const r = await this.flushOrg(org, now);
        sent += r.sent;
        failed += r.failed;
        skipped += r.skipped;
      }
      await this.db.execute(sql`delete from site_pixel_events where created_at < ${new Date(now.getTime() - KEEP_DAYS * 86400_000).toISOString()}::timestamptz`);
    } finally {
      this.flushing = false;
    }
    return { sent, failed, skipped };
  }

  async flushOrg(organizationId: string, now: Date = new Date()) {
    const p = await this.orgPixel(organizationId);
    const rows = await withOrg<any[]>(this.db, organizationId, (tx) =>
      tx
        .select()
        .from(sitePixelEvents)
        .where(and(eq(sitePixelEvents.organizationId, organizationId), eq(sitePixelEvents.serverStatus, 'pending')))
        .limit(BATCH),
    );
    const done = async (ids: string[], status: 'sent' | 'failed' | 'skipped', error: string | null) => {
      if (!ids.length) return;
      await withOrg(this.db, organizationId, (tx) =>
        tx
          .update(sitePixelEvents)
          .set({ serverStatus: status, serverError: error, serverAt: now, ip: null, userAgent: null })
          .where(and(eq(sitePixelEvents.organizationId, organizationId), inArray(sitePixelEvents.id, ids))),
      );
    };
    const token = p.settings.enabled && p.settings.serverCopy && p.capiEnabled && p.datasetId ? await this.route(organizationId) : null;
    if (!token || !this.graph || !p.datasetId) {
      await done(rows.map((r: any) => r.id), 'skipped', !token ? 'No Meta token or the server copy is off' : null);
      return { sent: 0, failed: 0, skipped: rows.length };
    }
    type Item = { id: string; dataset: string | null; event: Record<string, any> | null };
    const items: Item[] = rows.map((r: any) => ({ id: r.id, dataset: r.datasetId, event: buildServerPixelEvent(r, now) }));
    // A row fired for another pixel (the business changed it since) cannot be counted once: skip it.
    const sendable = items.filter((x) => x.event && (!x.dataset || x.dataset === p.datasetId));
    const notSendable = items.filter((x) => !sendable.includes(x)).map((x) => x.id);
    await done(notSendable, 'skipped', 'Too old, or the pixel changed');
    if (!sendable.length) return { sent: 0, failed: 0, skipped: notSendable.length };
    try {
      await this.graph.postCapiEvents(p.datasetId, token, capiRequestBody(sendable.map((x) => x.event!), p.testEventCode));
      await done(sendable.map((x) => x.id), 'sent', null);
      return { sent: sendable.length, failed: 0, skipped: notSendable.length };
    } catch (e: any) {
      await done(sendable.map((x) => x.id), 'failed', String(e?.message || e).slice(0, 500));
      return { sent: 0, failed: sendable.length, skipped: notSendable.length };
    }
  }

  // ── health ──

  async health(actor: PixelActor, hours = 24) {
    this.assertReader(actor);
    const h = Math.min(168, Math.max(1, Math.round(Number(hours) || 24)));
    const org = actor.organizationId;
    const since = new Date(Date.now() - h * 3600_000).toISOString();
    const result = await withOrg(this.db, org, (tx) =>
      tx.execute(sql`
        select e.page_kind, e.page_ref, e.path, e.event_name, e.server_status,
          (e.event_name = 'Lead' and exists (
            select 1 from meta_capi_events m
            where m.organization_id = e.organization_id and m.event_id = e.event_id and m.status = 'sent'
          )) as crm_sent,
          count(*)::int as n
        from site_pixel_events e
        where e.organization_id = ${org} and e.created_at > ${since}::timestamptz
        group by 1, 2, 3, 4, 5, 6`),
    );
    const rows: PixelCountRow[] = rowsOf<Record<string, unknown>>(result).map((r) => ({
      pageKind: String(r.page_kind),
      pageRef: String(r.page_ref),
      path: (r.path as string) || null,
      eventName: String(r.event_name),
      serverStatus: String(r.server_status),
      crmSent: r.crm_sent === true,
      n: Number(r.n) || 0,
    }));
    const p = await this.orgPixel(org);
    const [lastError] = await withOrg<any[]>(this.db, org, (tx) =>
      tx
        .select({ error: sitePixelEvents.serverError, at: sitePixelEvents.serverAt })
        .from(sitePixelEvents)
        .where(and(eq(sitePixelEvents.organizationId, org), eq(sitePixelEvents.serverStatus, 'failed')))
        .orderBy(sql`${sitePixelEvents.serverAt} desc nulls last`)
        .limit(1),
    );
    return {
      enabled: p.settings.enabled,
      consentMode: p.settings.consentMode,
      datasetId: p.datasetId,
      serverCopy: p.settings.serverCopy && p.capiEnabled,
      ...pixelHealthOf(rows, h),
      lastServerError: lastError ? { error: lastError.error, at: lastError.at } : null,
    };
  }

  // ── "check my pages" ──

  /** Every public page of the business: does the pixel load there, why not, and was it seen today. */
  async checkPages(actor: PixelActor) {
    this.assertReader(actor);
    const org = actor.organizationId;
    const p = await this.orgPixel(org);
    const pages: Array<{ kind: PixelPageKind; ref: string; title: string }> = [];
    const [site] = await this.db
      .select({ subdomain: sites.subdomain, status: sites.status })
      .from(sites)
      .where(eq(sites.organizationId, org))
      .limit(1);
    if (site?.status === 'published') pages.push({ kind: 'site', ref: site.subdomain, title: site.subdomain });
    const cats = await this.db
      .select({ slug: catalogs.slug, name: catalogs.name })
      .from(catalogs)
      .where(and(eq(catalogs.organizationId, org), eq(catalogs.isActive, true), eq(catalogs.isPublic, true), isNull(catalogs.deletedAt)))
      .limit(50);
    for (const c of cats) pages.push({ kind: 'catalog', ref: String(c.slug).toLowerCase(), title: c.name });
    const pits = await this.db
      .select({ slug: pitches.slug, title: pitches.title })
      .from(pitches)
      .where(and(eq(pitches.organizationId, org), eq(pitches.status, 'live'), isNull(pitches.deletedAt)))
      .limit(50);
    for (const x of pits) pages.push({ kind: 'pitch', ref: String(x.slug).toLowerCase(), title: x.title });
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const seen = rowsOf<{ page_kind: string; page_ref: string; n: number; last: string }>(
      await withOrg(this.db, org, (tx) =>
        tx.execute(sql`
          select page_kind, page_ref, count(*)::int as n, max(created_at) as last
          from site_pixel_events where organization_id = ${org} and created_at > ${since}::timestamptz
          group by 1, 2`),
      ),
    );
    const seenBy = new Map(seen.map((s) => [`${s.page_kind}|${s.page_ref}`, s]));
    const results = [];
    for (const page of pages) {
      // The same answer the page itself gets (resolved from the page, as a visitor would).
      const owner = await this.orgOfPage(page.kind, page.ref);
      const cfg = owner === org ? publicPixelConfig(p.settings, page.kind, p.datasetId) : { enabled: false as const };
      const s = seenBy.get(`${page.kind}|${page.ref}`);
      results.push({
        ...page,
        loads: cfg.enabled,
        reason: cfg.enabled ? null : owner !== org ? 'other_business' : pixelOffReason(p.settings, page.kind, p.datasetId),
        consentMode: cfg.enabled ? cfg.consentMode : null,
        seenLastDay: s ? Number(s.n) : 0,
        lastSeenAt: s?.last || null,
      });
    }
    return {
      datasetId: p.datasetId,
      pages: results,
      neverCovered: ['proforma', 'order'],
    };
  }
}
