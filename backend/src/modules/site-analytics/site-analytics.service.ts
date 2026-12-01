import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { platformSettings, siteEvents } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { SalesFunnelService } from '../sales-funnel/sales-funnel.service.js';
import { TenantsService, type DeskActor } from '../tenants/tenants.service.js';
import { SITE_SECTIONS, cleanContext, cleanEvents, type RawSiteBatch } from './site-analytics.util.js';

const SETTINGS_KEY = 'site_analytics';
const BATCHES_PER_IP = 300; // per 10 minutes
const EVENTS_PER_DAY = 200_000;
const OWN_HOSTS = ['ventaiq.ai', 'ventaiq.si', 'ventaiq.in', 'localhost', '127.0.0.1'];

export type SiteAnalyticsSettings = { enabled: boolean };

type Row = Record<string, any>;
const num = (v: unknown) => Number(v ?? 0) || 0;

/**
 * Website analytics for ventaiq.ai: the public batched event endpoint, and the numbers the
 * Leadhood workspace sees (visitors, sources, section interest, clicks, funnel, demo leads' journeys).
 * Readers: owners / admins of the Leadhood workspace and super admins (same as the Tenants desk).
 */
@Injectable()
export class SiteAnalyticsService {
  private readonly logger = new Logger(SiteAnalyticsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly tenants: TenantsService,
    private readonly funnel: SalesFunnelService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private rows<T = Row>(query: SQL): Promise<T[]> {
    return this.db.execute(query) as unknown as Promise<T[]>;
  }

  // ── settings ──

  async getSettings(): Promise<SiteAnalyticsSettings> {
    const [row] = await this.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, SETTINGS_KEY))
      .limit(1);
    return { enabled: row?.value?.enabled !== false };
  }

  async saveSettings(actor: DeskActor, input: { enabled?: unknown }) {
    await this.assertReader(actor);
    if (typeof input.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
    const value = { ...(await this.getSettings()), enabled: input.enabled };
    await this.db
      .insert(platformSettings)
      .values({ key: SETTINGS_KEY, value, updatedBy: actor.userId ?? null })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedBy: actor.userId ?? null, updatedAt: new Date() },
      });
    return value;
  }

  // ── access ──

  canRead(actor: DeskActor) {
    return this.tenants.canUseDesk(actor);
  }

  async assertReader(actor: DeskActor) {
    if (!(await this.canRead(actor))) {
      throw new ForbiddenException('Only owners and admins of the Leadhood workspace can see the website analytics.');
    }
  }

  // ── ingest (public) ──

  /** One batch from the website tracker. Never throws on bad input: it just drops it. */
  async ingest(body: RawSiteBatch, ip: string): Promise<{ ok: true; stored: number }> {
    if (!body || typeof body !== 'object' || body.dnt === true) return { ok: true, stored: 0 };
    const ctx = cleanContext(body, OWN_HOSTS);
    const events = cleanEvents(body.events);
    if (!ctx || !events.length) return { ok: true, stored: 0 };
    if (!(await this.getSettings()).enabled) return { ok: true, stored: 0 };
    if (
      (await this.rateLimited(`site:rl:${ip}`, BATCHES_PER_IP, 600, 1)) ||
      (await this.rateLimited('site:rl:day', EVENTS_PER_DAY, 86_400, events.length))
    ) {
      return { ok: true, stored: 0 };
    }
    try {
      await this.db.insert(siteEvents).values(events.map((e) => ({ ...ctx, ...e })));
    } catch (err: any) {
      this.logger.warn(`Site events not saved: ${err.message}`);
      return { ok: true, stored: 0 };
    }
    return { ok: true, stored: events.length };
  }

  private async rateLimited(key: string, limit: number, seconds: number, by: number) {
    try {
      const client = this.redis.getClient();
      const n = await client.incrby(key, by);
      if (n === by) await client.expire(key, seconds);
      return n > limit;
    } catch {
      return false;
    }
  }

  // ── numbers ──

  /** Everything the Website analytics page shows, for the last `days` days (1–365, default 30). */
  async stats(actor: DeskActor, daysIn?: unknown) {
    await this.assertReader(actor);
    const days = Math.max(1, Math.min(365, Math.round(Number(daysIn) || 30)));
    const since = sql`now() - make_interval(days => ${days})`;
    const visits = sql`
      SELECT DISTINCT ON (session_id) session_id, visitor_id,
        coalesce(utm_source, referrer_domain, 'direct') AS source,
        utm_medium, utm_campaign, device, lang, path
      FROM site_events
      WHERE type = 'pageview' AND created_at >= ${since}
      ORDER BY session_id, created_at`;

    const [totals] = await this.rows(sql`
      SELECT count(DISTINCT visitor_id) AS visitors, count(DISTINCT session_id) AS visits,
        count(*) FILTER (WHERE type = 'pageview') AS pageviews
      FROM site_events WHERE created_at >= ${since} AND type = 'pageview'`);

    const trend = await this.rows(sql`
      SELECT to_char((created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
        count(DISTINCT visitor_id) AS visitors, count(DISTINCT session_id) AS visits
      FROM site_events WHERE type = 'pageview' AND created_at >= ${since}
      GROUP BY 1 ORDER BY 1`);

    const group = (col: SQL) =>
      this.rows(sql`
        WITH v AS (${visits})
        SELECT ${col} AS key, count(*) AS visits, count(DISTINCT visitor_id) AS visitors
        FROM v GROUP BY 1 ORDER BY 2 DESC LIMIT 20`);
    const [sources, mediums, campaigns, devices, langs, landing] = await Promise.all([
      group(sql`source`),
      group(sql`coalesce(utm_medium, '—')`),
      group(sql`coalesce(utm_campaign, '—')`),
      group(sql`coalesce(device, '—')`),
      group(sql`coalesce(lang, '—')`),
      group(sql`coalesce(path, '/')`),
    ]);

    const totalVisits = num(totals?.visits);
    const sectionRows = await this.rows(sql`
      WITH s AS (
        SELECT session_id, name, sum(value) AS ms FROM site_events
        WHERE type = 'section' AND created_at >= ${since} GROUP BY 1, 2
      )
      SELECT name, count(*) AS visits, avg(ms) AS avg_ms FROM s GROUP BY 1`);
    const byName = new Map(sectionRows.map((r) => [r.name, r]));
    const sections = SITE_SECTIONS.map((id) => {
      const r = byName.get(id);
      const seen = num(r?.visits);
      return {
        id,
        visits: seen,
        reachPct: totalVisits ? Math.round((seen / totalVisits) * 1000) / 10 : 0,
        avgSeconds: r ? Math.round(num(r.avg_ms) / 100) / 10 : 0,
      };
    });

    const clicks = await this.rows(sql`
      SELECT name, coalesce(detail, '') AS detail, count(*) AS clicks, count(DISTINCT session_id) AS visits,
        mode() WITHIN GROUP (ORDER BY section) AS section
      FROM site_events WHERE type = 'click' AND created_at >= ${since}
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 60`);

    const [scroll] = await this.rows(sql`
      WITH s AS (SELECT session_id, max(value) AS d FROM site_events
        WHERE type = 'scroll' AND created_at >= ${since} GROUP BY 1)
      SELECT count(*) FILTER (WHERE d >= 25) AS p25, count(*) FILTER (WHERE d >= 50) AS p50,
        count(*) FILTER (WHERE d >= 75) AS p75, count(*) FILTER (WHERE d >= 100) AS p100
      FROM s`);

    const [f] = await this.rows(sql`
      SELECT
        count(DISTINCT visitor_id) FILTER (WHERE type = 'pageview') AS visited,
        count(DISTINCT visitor_id) FILTER (WHERE type = 'section' AND name = 'pricing') AS pricing,
        count(DISTINCT visitor_id) FILTER (WHERE type = 'click' AND name IN ('signup', 'book_demo')) AS cta,
        count(DISTINCT visitor_id) FILTER (WHERE type = 'demo_submit') AS demo,
        count(DISTINCT visitor_id) FILTER (WHERE type = 'register') AS registered
      FROM site_events WHERE created_at >= ${since}`);

    const pct = (n: unknown) => (totalVisits ? Math.round((num(n) / totalVisits) * 1000) / 10 : 0);
    const kv = (rs: Row[]) => rs.map((r) => ({ key: String(r.key), visits: num(r.visits), visitors: num(r.visitors) }));

    return {
      days,
      settings: await this.getSettings(),
      totals: { visitors: num(totals?.visitors), visits: totalVisits, pageviews: num(totals?.pageviews) },
      trend: trend.map((r) => ({ day: r.day, visitors: num(r.visitors), visits: num(r.visits) })),
      sources: kv(sources),
      mediums: kv(mediums),
      campaigns: kv(campaigns),
      devices: kv(devices),
      languages: kv(langs),
      landingPages: kv(landing),
      sections,
      clicks: clicks.map((r) => ({
        name: r.name,
        detail: r.detail || null,
        section: r.section ?? null,
        clicks: num(r.clicks),
        visits: num(r.visits),
      })),
      scroll: { p25: pct(scroll?.p25), p50: pct(scroll?.p50), p75: pct(scroll?.p75), p100: pct(scroll?.p100) },
      funnel: [
        { step: 'visited', visitors: num(f?.visited) },
        { step: 'reached_pricing', visitors: num(f?.pricing) },
        { step: 'clicked_signup_or_demo', visitors: num(f?.cta) },
        { step: 'demo_submitted', visitors: num(f?.demo) },
        { step: 'registered', visitors: num(f?.registered) },
      ],
      demoLeads: await this.demoLeads(days),
    };
  }

  /** Demo form leads in the Leadhood workspace with the visitor journey that led to each one. */
  private async demoLeads(days: number) {
    const salesOrg = (await this.funnel.getSettings()).organizationId;
    if (!salesOrg) return [];
    const leadsRows = await this.rows(sql`
      SELECT id, name, phone, company, customer_data->>'funnelStage' AS stage,
        customer_data->>'demoCity' AS city, customer_data->>'demoRequestedAt' AS requested_at,
        customer_data->>'siteVisitorId' AS visitor_id
      FROM leads
      WHERE organization_id = ${salesOrg} AND deleted_at IS NULL
        AND customer_data->>'demoRequestedAt' IS NOT NULL
        AND (customer_data->>'demoRequestedAt')::timestamptz >= now() - make_interval(days => ${days})
      ORDER BY (customer_data->>'demoRequestedAt')::timestamptz DESC
      LIMIT 100`);
    const ids = [...new Set(leadsRows.map((r) => r.visitor_id).filter((v): v is string => typeof v === 'string' && !!v))];
    const journeys = new Map<string, Row>();
    if (ids.length) {
      const list = sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      );
      const first = await this.rows(sql`
        SELECT DISTINCT ON (visitor_id) visitor_id, created_at AS first_seen,
          coalesce(utm_source, referrer_domain, 'direct') AS source, utm_medium, utm_campaign, path, device, lang
        FROM site_events WHERE type = 'pageview' AND visitor_id IN (${list})
        ORDER BY visitor_id, created_at`);
      const agg = await this.rows(sql`
        SELECT visitor_id, count(DISTINCT session_id) AS visits,
          coalesce(jsonb_object_agg(name, ms) FILTER (WHERE name IS NOT NULL), '{}'::jsonb) AS sections
        FROM (
          SELECT visitor_id, session_id, NULL::text AS name, NULL::bigint AS ms FROM site_events
            WHERE visitor_id IN (${list}) AND type = 'pageview'
          UNION ALL
          SELECT visitor_id, NULL, name, sum(value) FROM site_events
            WHERE visitor_id IN (${list}) AND type = 'section' GROUP BY visitor_id, name
        ) x GROUP BY visitor_id`);
      const clicks = await this.rows(sql`
        SELECT visitor_id, name, detail, section, count(*) AS n FROM site_events
        WHERE visitor_id IN (${list}) AND type = 'click'
        GROUP BY 1, 2, 3, 4 ORDER BY 5 DESC`);
      for (const r of first) journeys.set(r.visitor_id, { ...r, clicks: [] });
      for (const r of agg) journeys.set(r.visitor_id, { ...(journeys.get(r.visitor_id) ?? {}), ...r });
      for (const c of clicks) {
        const j = journeys.get(c.visitor_id);
        if (j) (j.clicks ??= []).push({ name: c.name, detail: c.detail ?? null, section: c.section ?? null, count: num(c.n) });
      }
    }
    return leadsRows.map((l) => {
      const j = l.visitor_id ? journeys.get(l.visitor_id) : undefined;
      const secs = (j?.sections ?? {}) as Record<string, number>;
      return {
        leadId: l.id,
        name: l.name,
        phone: l.phone,
        company: l.company,
        city: l.city,
        stage: l.stage,
        requestedAt: l.requested_at,
        journey: j
          ? {
              firstSeen: j.first_seen,
              source: j.source,
              medium: j.utm_medium ?? null,
              campaign: j.utm_campaign ?? null,
              landingPath: j.path ?? null,
              device: j.device ?? null,
              lang: j.lang ?? null,
              visits: num(j.visits),
              sections: SITE_SECTIONS.filter((s) => secs[s] != null).map((s) => ({
                id: s,
                seconds: Math.round(num(secs[s]) / 1000),
              })),
              clicks: (j.clicks ?? []).slice(0, 20),
            }
          : null,
      };
    });
  }
}
