import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { META_WEB_CLICK_EVENT, type MetaWebClickEvent } from '../../shared/events/meta-capi.event.js';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  catalogProducts,
  catalogs,
  catalogSessions,
  catalogShareLinks,
  conversations,
  leadActivities,
  leads,
  products,
  users,
} from '../../core/database/schema/index.js';
import {
  canAccessAssignedUser,
  resolveTeamDataScope,
  type RequestScope,
} from '../../core/auth/rbac/scope.util.js';
import {
  cleanCatalogBeacon,
  computeProductInterest,
  dailySeries,
  forwardedLinkIds,
  productsCsv,
  rankProducts,
  summarizeCatalogSessions,
  timelineLine,
  topProductIds,
  type ProductMeta,
  type ProductSort,
  type SessionLite,
} from './catalog-analytics.js';

const TRACK_PER_MIN = 120;
const CATALOG_MAX_VISITS = 2000;
const ORG_MAX_VISITS = 5000;
const CACHE_SECONDS = 600;
const SOURCES = ['inbox', 'mcp', 'manual'];
const DAY_MS = 86_400_000;

export type AnalyticsFilters = {
  days?: number | string | null;
  from?: string | null;
  to?: string | null;
  catalogId?: string | null;
  senderId?: string | null;
  trackedOnly?: boolean | string | null;
};

type Range = { from: Date | null; to: Date; prevFrom: Date | null; prevTo: Date | null; days: number | null };

/** The date window of a request: last N days (1–365), a custom from/to, or all time. */
export function resolveRange(f: AnalyticsFilters, now = new Date()): Range {
  const fromRaw = f.from ? new Date(f.from) : null;
  const toRaw = f.to ? new Date(f.to) : null;
  if (fromRaw && !Number.isNaN(fromRaw.getTime())) {
    const to = toRaw && !Number.isNaN(toRaw.getTime()) ? new Date(toRaw.getTime() + DAY_MS) : now;
    const span = Math.max(DAY_MS, to.getTime() - fromRaw.getTime());
    return {
      from: fromRaw,
      to,
      prevFrom: new Date(fromRaw.getTime() - span),
      prevTo: fromRaw,
      days: Math.min(365, Math.ceil(span / DAY_MS)),
    };
  }
  const d = Math.round(Number(f.days));
  if (Number.isFinite(d) && d > 0) {
    const days = Math.min(365, d);
    const from = new Date(now.getTime() - days * DAY_MS);
    return { from, to: now, prevFrom: new Date(from.getTime() - days * DAY_MS), prevTo: from, days };
  }
  return { from: null, to: now, prevFrom: null, prevTo: null, days: null };
}

const truthy = (v: unknown) => v === true || v === 'true' || v === '1';
const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const frontendUrl = () => (process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(/\/+$/, '');

type LoadedSession = SessionLite & { senderId: string | null };

@Injectable()
export class CatalogAnalyticsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ───────────────────────── tracked links ─────────────────────────

  /**
   * One tracked link per send. The lead comes from the conversation's active lead.
   * Anyone who can reach the conversation (or lead) may make one.
   */
  async createShareLink(
    orgId: string,
    actor: RequestScope,
    catalogId: string,
    input: { conversationId?: string; leadId?: string; source?: string },
  ) {
    const [catalog] = await this.db
      .select({ id: catalogs.id, slug: catalogs.slug })
      .from(catalogs)
      .where(
        and(
          eq(catalogs.id, catalogId),
          eq(catalogs.organizationId, orgId),
          eq(catalogs.isActive, true),
          eq(catalogs.isPublic, true),
          isNull(catalogs.deletedAt),
        ),
      )
      .limit(1);
    if (!catalog) throw new NotFoundException('Catalogue not found, not public or not active');

    const source = SOURCES.includes(String(input.source)) ? String(input.source) : 'inbox';
    let leadId: string | null = null;
    let conversationId: string | null = null;
    const teamScope = await resolveTeamDataScope(this.db, orgId, actor);

    if (input.conversationId) {
      if (!isUuid(input.conversationId)) throw new BadRequestException('conversationId is not valid');
      const [conv] = await this.db
        .select({ id: conversations.id, lead: conversations.activeLeadId, assigned: conversations.assignedUserId })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, input.conversationId),
            eq(conversations.organizationId, orgId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      if (!conv) throw new NotFoundException('Conversation not found');
      if (!canAccessAssignedUser(teamScope, conv.assigned)) {
        throw new ForbiddenException('You do not have access to this conversation');
      }
      conversationId = conv.id;
      leadId = conv.lead ?? null;
    } else if (input.leadId) {
      if (!isUuid(input.leadId)) throw new BadRequestException('leadId is not valid');
      const [lead] = await this.db
        .select({ id: leads.id, assigned: leads.assignedUserId })
        .from(leads)
        .where(and(eq(leads.id, input.leadId), eq(leads.organizationId, orgId)))
        .limit(1);
      if (!lead) throw new NotFoundException('Lead not found');
      if (!canAccessAssignedUser(teamScope, lead.assigned)) {
        throw new ForbiddenException('You do not have access to this lead');
      }
      leadId = lead.id;
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const token = randomBytes(9).toString('base64url');
      try {
        await this.db.insert(catalogShareLinks).values({
          organizationId: orgId,
          catalogId: catalog.id,
          token,
          leadId,
          conversationId,
          createdBy: actor.userId,
          source,
        });
        return { token, url: `${frontendUrl()}/catalog/${catalog.slug}?r=${token}`, leadId };
      } catch (err) {
        if (attempt === 2 || !/duplicate|unique/i.test(String((err as Error)?.message))) throw err;
      }
    }
    throw new BadRequestException('Could not create a link');
  }

  // ───────────────────────── public beacon ─────────────────────────

  /**
   * Beacon from the public page: running totals of one visit. The first one makes the visit
   * (and the lead's timeline line); later ones overwrite its numbers, and never lower them.
   */
  async track(slug: string, ip: string, body: unknown, userAgent?: string) {
    if (await this.rateLimited(`catalog:rl:track:${ip}`, TRACK_PER_MIN, 60)) return { ok: false };
    const b = cleanCatalogBeacon(body);
    if (!b) throw new BadRequestException('Bad tracking data');

    const [catalog] = await this.db
      .select({ id: catalogs.id, organizationId: catalogs.organizationId, name: catalogs.name })
      .from(catalogs)
      .where(
        and(
          eq(catalogs.slug, slug),
          eq(catalogs.isActive, true),
          eq(catalogs.isPublic, true),
          isNull(catalogs.deletedAt),
        ),
      )
      .limit(1);
    if (!catalog) throw new NotFoundException('Public catalog not found or unavailable');

    // A token that belongs to another catalogue is ignored (the visit is anonymous).
    let link: { id: string; leadId: string | null } | undefined;
    if (b.token) {
      [link] = await this.db
        .select({ id: catalogShareLinks.id, leadId: catalogShareLinks.leadId })
        .from(catalogShareLinks)
        .where(and(eq(catalogShareLinks.token, b.token), eq(catalogShareLinks.catalogId, catalog.id)))
        .limit(1);
    }

    // Only products that are really in this catalogue.
    const ids = Object.keys(b.products);
    const valid = new Set<string>();
    if (ids.length) {
      const rows = await this.db
        .select({ id: catalogProducts.productId })
        .from(catalogProducts)
        .where(and(eq(catalogProducts.catalogId, catalog.id), inArray(catalogProducts.productId, ids)));
      for (const r of rows) valid.add(r.id);
    }
    const cleanProducts = Object.fromEntries(Object.entries(b.products).filter(([id]) => valid.has(id)));

    const now = new Date();
    const grew = sql`excluded.active_ms >= ${catalogSessions.activeMs}`;
    const [saved] = await this.db
      .insert(catalogSessions)
      .values({
        id: b.sessionId,
        organizationId: catalog.organizationId,
        catalogId: catalog.id,
        shareLinkId: link?.id ?? null,
        leadId: link?.leadId ?? null,
        visitorId: b.visitorId,
        device: b.device,
        referrer: b.referrer,
        activeMs: b.activeMs,
        products: cleanProducts,
        searches: b.searches,
        categories: b.categories,
        actions: b.actions,
        startedAt: now,
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: catalogSessions.id,
        // Another catalogue's visit id is never overwritten; totals never go down (late beacons).
        where: sql`${catalogSessions.catalogId} = ${catalog.id}`,
        set: {
          activeMs: sql`greatest(${catalogSessions.activeMs}, excluded.active_ms)`,
          products: sql`case when ${grew} then excluded.products else ${catalogSessions.products} end`,
          searches: sql`case when ${grew} then excluded.searches else ${catalogSessions.searches} end`,
          categories: sql`case when ${grew} then excluded.categories else ${catalogSessions.categories} end`,
          actions: sql`case when ${grew} then excluded.actions else ${catalogSessions.actions} end`,
          lastSeenAt: now,
        },
      })
      .returning({
        inserted: sql<boolean>`(xmax = 0)`,
        leadId: catalogSessions.leadId,
        shareLinkId: catalogSessions.shareLinkId,
        activeMs: catalogSessions.activeMs,
        products: catalogSessions.products,
      });
    if (!saved) return { ok: true }; // the id belongs to another catalogue

    if (saved.inserted && saved.shareLinkId) {
      await this.db
        .update(catalogShareLinks)
        .set({
          openCount: sql`${catalogShareLinks.openCount} + 1`,
          firstOpenedAt: sql`coalesce(${catalogShareLinks.firstOpenedAt}, ${now})`,
          lastOpenedAt: now,
        })
        .where(eq(catalogShareLinks.id, saved.shareLinkId));
    }

    // First beacon of a visit that came from a Meta ad (fbclid / fbc / UTM): keep the click on the lead.
    const click = (body as { click?: unknown } | null)?.click;
    if (saved.inserted && saved.leadId && click && typeof click === 'object' && this.events) {
      const evt: MetaWebClickEvent = {
        organizationId: catalog.organizationId,
        leadId: saved.leadId,
        click,
        userAgent: userAgent ?? null,
        ip,
        origin: 'catalog',
      };
      this.events.emit(META_WEB_CLICK_EVENT, evt);
    }

    if (saved.leadId) {
      await this.writeTimeline(catalog, b.sessionId, saved.leadId, link?.id ?? null, saved.activeMs, saved.products);
    }
    return { ok: true };
  }

  /** One timeline line per visit: made on the first beacon, updated only when the text changed. */
  private async writeTimeline(
    catalog: { id: string; organizationId: string; name: string },
    sessionId: string,
    leadId: string,
    shareLinkId: string | null,
    activeMs: number,
    sessionProducts: SessionLite['products'],
  ) {
    const topIds = topProductIds(sessionProducts, 3);
    const names = new Map<string, string>();
    if (topIds.length) {
      const rows = await this.db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(and(inArray(products.id, topIds), eq(products.organizationId, catalog.organizationId)));
      for (const r of rows) names.set(r.id, r.name);
    }
    const description = timelineLine(
      catalog.name,
      activeMs,
      topIds.map((id) => names.get(id)).filter((n): n is string => !!n),
    );

    // Claim the timeline row atomically so two early beacons make only one line.
    const activityId = randomUUID();
    const [claimed] = await this.db
      .update(catalogSessions)
      .set({ leadActivityId: activityId })
      .where(and(eq(catalogSessions.id, sessionId), isNull(catalogSessions.leadActivityId)))
      .returning({ id: catalogSessions.id });
    if (claimed) {
      await this.db.insert(leadActivities).values({
        id: activityId,
        organizationId: catalog.organizationId,
        leadId,
        type: 'catalog_viewed',
        description,
        metadata: { catalogId: catalog.id, sessionId, shareLinkId },
      });
      return;
    }
    const [row] = await this.db
      .select({ activityId: catalogSessions.leadActivityId })
      .from(catalogSessions)
      .where(eq(catalogSessions.id, sessionId))
      .limit(1);
    if (!row?.activityId) return;
    await this.db
      .update(leadActivities)
      .set({ description })
      .where(and(eq(leadActivities.id, row.activityId), sql`${leadActivities.description} <> ${description}`));
  }

  // ───────────────────────── loading ─────────────────────────

  private async loadSessions(
    orgId: string,
    f: { catalogId?: string | null; senderId?: string | null; trackedOnly?: boolean },
    from: Date | null,
    to: Date | null,
    limit: number,
  ): Promise<LoadedSession[]> {
    const where = [eq(catalogSessions.organizationId, orgId)];
    if (f.catalogId) where.push(eq(catalogSessions.catalogId, f.catalogId));
    if (from) where.push(gte(catalogSessions.startedAt, from));
    if (to) where.push(lt(catalogSessions.startedAt, to));
    if (f.trackedOnly) where.push(sql`${catalogSessions.leadId} is not null`);
    if (f.senderId) where.push(eq(catalogShareLinks.createdBy, f.senderId));
    const rows = await this.db
      .select({
        id: catalogSessions.id,
        catalogId: catalogSessions.catalogId,
        shareLinkId: catalogSessions.shareLinkId,
        leadId: catalogSessions.leadId,
        visitorId: catalogSessions.visitorId,
        device: catalogSessions.device,
        activeMs: catalogSessions.activeMs,
        products: catalogSessions.products,
        searches: catalogSessions.searches,
        categories: catalogSessions.categories,
        actions: catalogSessions.actions,
        startedAt: catalogSessions.startedAt,
        lastSeenAt: catalogSessions.lastSeenAt,
        senderId: catalogShareLinks.createdBy,
      })
      .from(catalogSessions)
      .leftJoin(catalogShareLinks, eq(catalogShareLinks.id, catalogSessions.shareLinkId))
      .where(and(...where))
      .orderBy(desc(catalogSessions.startedAt))
      .limit(limit);
    return rows;
  }

  private async productMeta(orgId: string, productIds: string[]): Promise<ProductMeta[]> {
    if (!productIds.length) return [];
    const rows = await this.db
      .select({ id: products.id, name: products.name, images: products.images })
      .from(products)
      .where(and(eq(products.organizationId, orgId), inArray(products.id, productIds)));
    return rows.map((r) => ({ id: r.id, name: r.name, image: firstImage(r.images) }));
  }

  private async catalogProductIds(orgId: string, catalogId?: string | null): Promise<Map<string, string[]>> {
    const rows = await this.db
      .select({ catalogId: catalogProducts.catalogId, productId: catalogProducts.productId })
      .from(catalogProducts)
      .innerJoin(catalogs, eq(catalogs.id, catalogProducts.catalogId))
      .where(
        and(
          eq(catalogs.organizationId, orgId),
          isNull(catalogs.deletedAt),
          ...(catalogId ? [eq(catalogs.id, catalogId)] : []),
        ),
      );
    const out = new Map<string, string[]>();
    for (const r of rows) out.set(r.catalogId, [...(out.get(r.catalogId) ?? []), r.productId]);
    return out;
  }

  private async leadNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter((i): i is string => !!i))];
    if (!list.length) return new Map();
    const rows = await this.db.select({ id: leads.id, name: leads.name }).from(leads).where(inArray(leads.id, list));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async userNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const list = [...new Set(ids.filter((i): i is string => !!i))];
    if (!list.length) return new Map();
    const rows = await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, list));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async linkCounts(orgId: string, f: AnalyticsFilters, range: Range) {
    const where = [eq(catalogShareLinks.organizationId, orgId)];
    if (f.catalogId) where.push(eq(catalogShareLinks.catalogId, f.catalogId));
    if (f.senderId) where.push(eq(catalogShareLinks.createdBy, f.senderId));
    if (range.from) where.push(gte(catalogShareLinks.createdAt, range.from));
    return this.db
      .select({
        id: catalogShareLinks.id,
        catalogId: catalogShareLinks.catalogId,
        createdBy: catalogShareLinks.createdBy,
        createdAt: catalogShareLinks.createdAt,
        openCount: catalogShareLinks.openCount,
      })
      .from(catalogShareLinks)
      .where(and(...where));
  }

  // ───────────────────────── reads ─────────────────────────

  /** Same lead-visibility rule as the lead page (the member's own team's leads). */
  async assertLeadAccess(orgId: string, leadId: string, scope: RequestScope) {
    if (!isUuid(leadId)) throw new NotFoundException('Lead not found');
    const [lead] = await this.db
      .select({ assigned: leads.assignedUserId })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, orgId)))
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    const team = await resolveTeamDataScope(this.db, orgId, scope);
    if (!canAccessAssignedUser(team, lead.assigned)) throw new ForbiddenException('You do not have access to this lead');
  }

  /** Stats of one catalogue (dashboard Analytics tab, MCP get_catalog_analytics). */
  async catalogAnalytics(orgId: string, catalogId: string, f: AnalyticsFilters) {
    if (!isUuid(catalogId)) throw new NotFoundException('Catalogue not found');
    const [catalog] = await this.db
      .select({ id: catalogs.id, name: catalogs.name })
      .from(catalogs)
      .where(and(eq(catalogs.id, catalogId), eq(catalogs.organizationId, orgId), isNull(catalogs.deletedAt)))
      .limit(1);
    if (!catalog) throw new NotFoundException('Catalogue not found');

    const range = resolveRange(f);
    const [rows, byCatalog, links] = await Promise.all([
      this.loadSessions(orgId, { catalogId }, range.from, null, CATALOG_MAX_VISITS),
      this.catalogProductIds(orgId, catalogId),
      this.linkCounts(orgId, { ...f, catalogId }, range),
    ]);
    const productIds = byCatalog.get(catalogId) ?? [];
    const meta = await this.productMeta(orgId, productIds);
    const senderByLink = new Map<string, string | null>();
    const linkIds = new Set(rows.map((r) => r.shareLinkId).filter((i): i is string => !!i));
    if (linkIds.size) {
      const l = await this.db
        .select({ id: catalogShareLinks.id, by: catalogShareLinks.createdBy })
        .from(catalogShareLinks)
        .where(inArray(catalogShareLinks.id, [...linkIds]));
      for (const x of l) senderByLink.set(x.id, x.by);
    }

    const summary = summarizeCatalogSessions(
      rows,
      meta,
      { sent: links.length, opened: links.filter((l) => l.openCount > 0).length },
      (id) => (id ? senderByLink.get(id) ?? null : null),
    );
    return this.decorateVisits({ catalogId, catalogName: catalog.name, days: range.days, ...summary }, orgId);
  }

  /** Adds lead / sender names to a summary's visit list. */
  private async decorateVisits<T extends { visits: { leadId: string | null; senderId: string | null }[] }>(
    out: T,
    _orgId: string,
  ) {
    const [leadNames, userNames] = await Promise.all([
      this.leadNames(out.visits.map((v) => v.leadId)),
      this.userNames(out.visits.map((v) => v.senderId)),
    ]);
    return {
      ...out,
      visits: out.visits.map((v) => ({
        ...v,
        leadName: v.leadId ? leadNames.get(v.leadId) ?? null : null,
        senderName: v.senderId ? userNames.get(v.senderId) ?? null : null,
      })),
    };
  }

  /** One lead's catalogue visits and the products they looked at most. Lead access is checked by the caller. */
  async leadCatalogViews(orgId: string, leadId: string) {
    const rows = await this.db
      .select({
        id: catalogSessions.id,
        catalogId: catalogSessions.catalogId,
        catalogName: catalogs.name,
        shareLinkId: catalogSessions.shareLinkId,
        visitorId: catalogSessions.visitorId,
        device: catalogSessions.device,
        activeMs: catalogSessions.activeMs,
        products: catalogSessions.products,
        searches: catalogSessions.searches,
        categories: catalogSessions.categories,
        actions: catalogSessions.actions,
        startedAt: catalogSessions.startedAt,
        lastSeenAt: catalogSessions.lastSeenAt,
      })
      .from(catalogSessions)
      .innerJoin(catalogs, eq(catalogs.id, catalogSessions.catalogId))
      .where(and(eq(catalogSessions.organizationId, orgId), eq(catalogSessions.leadId, leadId)))
      .orderBy(desc(catalogSessions.startedAt))
      .limit(100);

    const lite: SessionLite[] = rows.map((r) => ({ ...r, leadId }));
    const forwarded = forwardedLinkIds(lite);
    const interest = computeProductInterest(lite);
    const top = [...interest.values()].sort((a, b) => b.score - a.score).slice(0, 5);
    const ids = new Set<string>(top.map((t) => t.productId));
    for (const r of rows) for (const id of topProductIds(r.products, 3)) ids.add(id);
    const meta = new Map((await this.productMeta(orgId, [...ids])).map((m) => [m.id, m]));

    return {
      leadId,
      totals: {
        visits: rows.length,
        totalActiveMs: rows.reduce((t, r) => t + r.activeMs, 0),
        lastVisitAt: rows[0]?.lastSeenAt ?? null,
        anotherDevice: rows.some((r) => !!r.shareLinkId && forwarded.has(r.shareLinkId)),
      },
      likedProducts: top.map((t) => ({
        id: t.productId,
        name: meta.get(t.productId)?.name ?? 'Product',
        image: meta.get(t.productId)?.image ?? null,
        score: Math.round(t.score * 10) / 10,
        ms: t.ms,
        opens: t.opens,
      })),
      visits: rows.map((r) => ({
        id: r.id,
        catalogId: r.catalogId,
        catalogName: r.catalogName,
        device: r.device,
        startedAt: r.startedAt,
        activeMs: r.activeMs,
        anotherDevice: !!r.shareLinkId && forwarded.has(r.shareLinkId),
        searches: (r.searches || []).slice(0, 5),
        topProducts: topProductIds(r.products, 3).map((id) => ({ id, name: meta.get(id)?.name ?? 'Product' })),
        summary: timelineLine(
          r.catalogName,
          r.activeMs,
          topProductIds(r.products, 3).map((id) => meta.get(id)?.name ?? 'Product'),
        ),
      })),
    };
  }

  /** Org-wide screen: KPIs, daily series, catalogue and agent tables, recent visits. */
  async overview(orgId: string, f: AnalyticsFilters) {
    return this.cached(orgId, 'overview', f, async () => {
      const range = resolveRange(f);
      const trackedOnly = truthy(f.trackedOnly);
      const filters = { catalogId: f.catalogId, senderId: f.senderId, trackedOnly };
      const [rows, links, catalogRows] = await Promise.all([
        this.loadSessions(orgId, filters, range.from, null, ORG_MAX_VISITS),
        this.linkCounts(orgId, f, range),
        this.db
          .select({ id: catalogs.id, name: catalogs.name })
          .from(catalogs)
          .where(and(eq(catalogs.organizationId, orgId), isNull(catalogs.deletedAt))),
      ]);
      const catalogName = new Map(catalogRows.map((c) => [c.id, c.name]));
      const interest = computeProductInterest(rows);
      const topIds = [...interest.values()].sort((a, b) => b.score - a.score).slice(0, 50).map((i) => i.productId);
      const recentIds = rows.slice(0, 30).flatMap((r) => topProductIds(r.products, 3));
      const meta = new Map((await this.productMeta(orgId, [...new Set([...topIds, ...recentIds])])).map((m) => [m.id, m]));
      const forwarded = forwardedLinkIds(rows);

      const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
      const n = rows.length;
      const opened = links.filter((l) => l.openCount > 0).length;

      // Catalogue comparison
      const perCatalog = new Map<string, SessionLite[]>();
      for (const r of rows) perCatalog.set(r.catalogId, [...(perCatalog.get(r.catalogId) ?? []), r]);
      const catalogTable = [...new Set([...links.map((l) => l.catalogId), ...perCatalog.keys()])].map((cid) => {
        const cl = links.filter((l) => l.catalogId === cid);
        const cs = perCatalog.get(cid) ?? [];
        const top = [...computeProductInterest(cs).values()].sort((a, b) => b.score - a.score)[0];
        const topMeta = top ? meta.get(top.productId) : undefined;
        return {
          catalogId: cid,
          name: catalogName.get(cid) ?? 'Catalogue',
          linksSent: cl.length,
          linksOpened: cl.filter((l) => l.openCount > 0).length,
          openRatePct: cl.length ? Math.round((cl.filter((l) => l.openCount > 0).length / cl.length) * 100) : 0,
          visits: cs.length,
          avgActiveMs: cs.length ? Math.round(sum(cs.map((s) => s.activeMs)) / cs.length) : 0,
          topProduct: topMeta ? { id: topMeta.id, name: topMeta.name } : null,
        };
      }).sort((a, b) => b.visits - a.visits);

      // Agent table
      const senders = new Set<string>();
      for (const l of links) if (l.createdBy) senders.add(l.createdBy);
      for (const r of rows) if (r.senderId) senders.add(r.senderId);
      const senderNames = await this.userNames([...senders]);
      const agentTable = [...senders].map((uid) => {
        const al = links.filter((l) => l.createdBy === uid);
        const as = rows.filter((r) => r.senderId === uid);
        const ao = al.filter((l) => l.openCount > 0).length;
        return {
          userId: uid,
          name: senderNames.get(uid) ?? 'Team member',
          linksSent: al.length,
          linksOpened: ao,
          openRatePct: al.length ? Math.round((ao / al.length) * 100) : 0,
          avgActiveMs: as.length ? Math.round(sum(as.map((s) => s.activeMs)) / as.length) : 0,
        };
      }).sort((a, b) => b.linksSent - a.linksSent);

      // Recent visits
      const leadNames = await this.leadNames(rows.slice(0, 30).map((r) => r.leadId));
      const recent = rows.slice(0, 30).map((r) => ({
        id: r.id,
        leadId: r.leadId,
        leadName: r.leadId ? leadNames.get(r.leadId) ?? null : null,
        catalogId: r.catalogId,
        catalogName: catalogName.get(r.catalogId) ?? 'Catalogue',
        senderName: r.senderId ? senderNames.get(r.senderId) ?? null : null,
        device: r.device,
        startedAt: r.startedAt,
        activeMs: r.activeMs,
        anotherDevice: !!r.shareLinkId && forwarded.has(r.shareLinkId),
        topProducts: topProductIds(r.products, 3).map((id) => ({ id, name: meta.get(id)?.name ?? 'Product' })),
      }));

      const chartDays = range.days ?? 90;
      return {
        days: range.days,
        totals: {
          linksSent: links.length,
          linksOpened: opened,
          openRatePct: links.length ? Math.round((opened / links.length) * 100) : 0,
          visits: n,
          visitors: new Set(rows.map((r) => r.visitorId)).size,
          leadsReached: new Set(rows.map((r) => r.leadId).filter(Boolean)).size,
          avgActiveMs: n ? Math.round(sum(rows.map((r) => r.activeMs)) / n) : 0,
          shares: sum(rows.map((r) => r.actions?.share ?? 0)),
          prints: sum(rows.map((r) => r.actions?.print ?? 0)),
        },
        series: dailySeries(
          rows.map((r) => ({ at: r.startedAt })),
          links.map((l) => ({ at: l.createdAt })),
          chartDays,
        ),
        catalogs: catalogTable,
        agents: agentTable,
        recentVisits: recent,
        truncated: n >= ORG_MAX_VISITS,
      };
    });
  }

  /** Ranked product interest with the trend against the previous period (§5.7). Also "searched but missing". */
  async productInterest(orgId: string, f: AnalyticsFilters & { sort?: string | null }) {
    const sort: ProductSort = (['score', 'rising', 'skipped', 'ignored'] as const).includes(f.sort as ProductSort)
      ? (f.sort as ProductSort)
      : 'score';
    return this.cached(orgId, `products:${sort}`, f, async () => {
      const range = resolveRange(f);
      const filters = { catalogId: f.catalogId, senderId: f.senderId, trackedOnly: truthy(f.trackedOnly) };
      const [current, previous, byCatalog] = await Promise.all([
        this.loadSessions(orgId, filters, range.from, null, ORG_MAX_VISITS),
        range.prevFrom ? this.loadSessions(orgId, filters, range.prevFrom, range.prevTo, ORG_MAX_VISITS) : Promise.resolve([]),
        this.catalogProductIds(orgId, f.catalogId),
      ]);
      const inCatalog = new Set([...byCatalog.values()].flat());
      const ids = new Set<string>(inCatalog);
      for (const r of current) for (const id of Object.keys(r.products)) ids.add(id);
      const meta = await this.productMeta(orgId, [...ids]);
      const items = rankProducts(current, previous, meta, inCatalog, sort);
      const missing = sort === 'score' ? await this.searchedButMissing(orgId, current, meta) : [];
      return { days: range.days, sort, visits: current.length, items, searchedButMissing: missing };
    });
  }

  /** Search terms that matched no product name (the catalogue's products and the org's products). */
  private async searchedButMissing(orgId: string, rows: SessionLite[], _meta: ProductMeta[]) {
    const counts = new Map<string, number>();
    for (const r of rows) for (const t of r.searches || []) counts.set(t, (counts.get(t) ?? 0) + 1);
    const terms = [...counts.keys()].slice(0, 300);
    if (!terms.length) return [];
    const all = await this.db
      .select({ name: products.name })
      .from(products)
      .where(and(eq(products.organizationId, orgId), isNull(products.deletedAt)));
    const names = all.map((p) => p.name.toLowerCase());
    return terms
      .filter((t) => !names.some((n) => n.includes(t)))
      .map((term) => ({ term, count: counts.get(term)! }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);
  }

  /** One product: score, rank, trend, per-catalogue split and the leads who looked most. */
  async productCatalogInterest(orgId: string, productId: string, f: AnalyticsFilters) {
    if (!isUuid(productId)) throw new NotFoundException('Product not found');
    const range = resolveRange(f);
    const [current, previous] = await Promise.all([
      this.loadSessions(orgId, {}, range.from, null, ORG_MAX_VISITS),
      range.prevFrom ? this.loadSessions(orgId, {}, range.prevFrom, range.prevTo, ORG_MAX_VISITS) : Promise.resolve([]),
    ]);
    const cur = computeProductInterest(current);
    const prev = computeProductInterest(previous);
    const mine = cur.get(productId);
    const ordered = [...cur.values()].sort((a, b) => b.score - a.score);
    const rank = mine ? ordered.findIndex((s) => s.productId === productId) + 1 : null;
    const prevScore = prev.get(productId)?.score ?? 0;
    const score = mine ? Math.round(mine.score * 10) / 10 : 0;

    const catalogIds = mine ? [...mine.catalogs.keys()] : [];
    const catalogRows = catalogIds.length
      ? await this.db.select({ id: catalogs.id, name: catalogs.name }).from(catalogs).where(inArray(catalogs.id, catalogIds))
      : [];
    const cname = new Map(catalogRows.map((c) => [c.id, c.name]));
    const leadEntries = mine ? [...mine.byLead.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 10) : [];
    const leadNames = await this.leadNames(leadEntries.map(([id]) => id));
    return {
      productId,
      days: range.days,
      score,
      rank,
      ofProducts: ordered.length,
      trendPct: prevScore > 0 ? Math.round(((score - prevScore) / prevScore) * 100) : null,
      visits: mine?.visits ?? 0,
      viewRatePct: current.length ? Math.round(((mine?.visits ?? 0) / current.length) * 100) : 0,
      avgMs: mine?.visits ? Math.round(mine.ms / mine.visits) : 0,
      opens: mine?.opens ?? 0,
      media: mine?.media ?? 0,
      catalogs: [...(mine?.catalogs.entries() ?? [])].map(([id, visits]) => ({
        id,
        name: cname.get(id) ?? 'Catalogue',
        visits,
      })),
      leads: leadEntries.map(([id, l]) => ({
        id,
        name: leadNames.get(id) ?? 'Lead',
        ms: l.ms,
        opens: l.opens,
        lastSeenAt: l.last,
      })),
    };
  }

  async exportCsv(orgId: string, f: AnalyticsFilters) {
    const res = await this.productInterest(orgId, { ...f, sort: 'score' });
    return productsCsv(res.items);
  }

  // ───────────────────────── helpers ─────────────────────────

  /** Redis cache per (org, kind, filters); never blocks when Redis is down. */
  private async cached<T>(orgId: string, kind: string, f: AnalyticsFilters, build: () => Promise<T>): Promise<T> {
    const key = `catalog:an:${orgId}:${kind}:${createHash('sha1')
      .update(JSON.stringify([f.days ?? null, f.from ?? null, f.to ?? null, f.catalogId ?? null, f.senderId ?? null, truthy(f.trackedOnly)]))
      .digest('hex')}`;
    try {
      const hit = await this.redis.getClient().get(key);
      if (hit) return JSON.parse(hit) as T;
    } catch {
      /* fail open */
    }
    const value = await build();
    try {
      await this.redis.getClient().set(key, JSON.stringify(value), 'EX', CACHE_SECONDS);
    } catch {
      /* fail open */
    }
    return value;
  }

  /** Fixed-window counter in Redis; never blocks a visitor when Redis is down. */
  private async rateLimited(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    try {
      const client = this.redis.getClient();
      const n = await client.incr(key);
      if (n === 1) await client.expire(key, windowSeconds);
      return n > limit;
    } catch {
      return false;
    }
  }
}

function firstImage(images: unknown): string | null {
  if (!Array.isArray(images) || !images.length) return null;
  const f = images[0] as unknown;
  if (typeof f === 'string') return f;
  if (f && typeof f === 'object' && typeof (f as { url?: unknown }).url === 'string') return (f as { url: string }).url;
  return null;
}

