import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, gt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { prospectingSettings, prospectCompanies } from '../../core/database/schema/prospecting.js';
import { scrapingdogCache, scrapingdogCalls } from '../../core/database/schema/leadhood.js';
import { HOT_SCORE } from './hunt/intent.util.js';
import {
  ENDPOINTS,
  ScrapingdogClient,
  type CachedResponse,
  type CallRecord,
  type ScrapingdogEndpoint,
  type ScrapingdogStore,
} from './providers/scrapingdog.client.js';

/** LEADHOOD_DEMO_MODE=true: Scrapingdog answers come only from the cache (offline demo). */
export function demoMode(): boolean {
  return process.env.LEADHOOD_DEMO_MODE === 'true';
}

/** The apps that call Scrapingdog (one usage row each in the Usage tab). */
export type ScrapingdogFeature = 'hunts' | 'lead_enrich' | 'website_check' | 'review_watch' | 'settings';

function cacheTtlMs(): number {
  const h = Number(process.env.SCRAPINGDOG_CACHE_TTL_HOURS);
  return (Number.isFinite(h) && h > 0 ? h : 72) * 3_600_000;
}

/**
 * Scrapingdog for one org: its own key (Prospecting settings) or the SCRAPINGDOG_API_KEY env var,
 * the DB response cache (shared, keyed by endpoint + params without the key) and per-call usage.
 */
@Injectable()
export class ScrapingdogService {
  private readonly logger = new Logger(ScrapingdogService.name);

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /** The key to use, and where it came from. Never leaves the backend. */
  async keyFor(organizationId: string): Promise<{ key: string | null; source: 'org' | 'env' | 'none' }> {
    const [row] = await this.db
      .select({ key: prospectingSettings.scrapingdogApiKey })
      .from(prospectingSettings)
      .where(eq(prospectingSettings.organizationId, organizationId))
      .limit(1);
    if (row?.key) return { key: row.key, source: 'org' };
    const env = (process.env.SCRAPINGDOG_API_KEY || '').trim();
    return env ? { key: env, source: 'env' } : { key: null, source: 'none' };
  }

  /** A store that records calls against this org, and the hunt or app that made them. */
  store(organizationId: string | null, listId: string | null = null, feature: ScrapingdogFeature = 'hunts'): ScrapingdogStore {
    const db = this.db;
    const logger = this.logger;
    return {
      async get(key: string): Promise<CachedResponse | null> {
        // Demo mode ignores expiry: whatever was cached keeps the demo working offline.
        const where = demoMode()
          ? eq(scrapingdogCache.key, key)
          : and(eq(scrapingdogCache.key, key), sql`(${scrapingdogCache.pinned} OR ${scrapingdogCache.expiresAt} > now())`);
        const [row] = await db
          .select({ body: scrapingdogCache.body, contentType: scrapingdogCache.contentType })
          .from(scrapingdogCache)
          .where(where)
          .limit(1);
        if (!row) return null;
        await db.update(scrapingdogCache).set({ hits: sql`${scrapingdogCache.hits} + 1` }).where(eq(scrapingdogCache.key, key));
        return row;
      },
      async set(key, endpoint, params, value, ttlMs) {
        const expiresAt = new Date(Date.now() + ttlMs);
        await db
          .insert(scrapingdogCache)
          .values({ key, endpoint, params, body: value.body, contentType: value.contentType, expiresAt })
          .onConflictDoUpdate({
            target: scrapingdogCache.key,
            set: { body: value.body, contentType: value.contentType, params, expiresAt, createdAt: new Date() },
          });
      },
      async record(call: CallRecord) {
        try {
          await db.insert(scrapingdogCalls).values({
            organizationId,
            listId,
            endpoint: call.endpoint,
            credits: call.credits,
            cached: call.cached,
            ok: call.ok,
            errorCode: call.errorCode ?? null,
            durationMs: call.durationMs,
            feature,
          });
        } catch (err: any) {
          logger.warn(`Could not record a Scrapingdog call: ${err?.message || err}`);
        }
      },
    };
  }

  async client(organizationId: string, listId: string | null = null, feature: ScrapingdogFeature = 'hunts'): Promise<ScrapingdogClient> {
    const { key } = await this.keyFor(organizationId);
    return new ScrapingdogClient(key, this.store(organizationId, listId, feature), { demoMode: demoMode(), cacheTtlMs: cacheTtlMs() });
  }

  /** A client with a given key (the settings Test button checks the key being typed or saved). */
  clientWithKey(key: string | null, organizationId: string | null): ScrapingdogClient {
    return new ScrapingdogClient(key, this.store(organizationId), { demoMode: demoMode(), cacheTtlMs: cacheTtlMs() });
  }

  /** Pin every cache row a set of hunts used, so the demo never expires (scripts/leadhood). */
  async pinAll(): Promise<number> {
    const rows = await this.db.update(scrapingdogCache).set({ pinned: true }).returning({ key: scrapingdogCache.key });
    return rows.length;
  }

  /**
   * Usage panel: calls, credits and cache hits per endpoint, cost per lead (credits per company
   * found), over the last `days` days. An optional hunt narrows it to one list.
   */
  async usage(organizationId: string, opts: { days?: number; listId?: string } = {}) {
    const days = Math.min(Math.max(Math.round(opts.days ?? 30), 1), 365);
    const since = new Date(Date.now() - days * 86_400_000);
    const conds = [eq(scrapingdogCalls.organizationId, organizationId), gte(scrapingdogCalls.createdAt, since)];
    if (opts.listId) conds.push(eq(scrapingdogCalls.listId, opts.listId));
    const rows = await this.db
      .select({
        endpoint: scrapingdogCalls.endpoint,
        calls: sql<number>`count(*)::int`,
        live: sql<number>`count(*) filter (where not ${scrapingdogCalls.cached} and ${scrapingdogCalls.ok})::int`,
        cacheHits: sql<number>`count(*) filter (where ${scrapingdogCalls.cached})::int`,
        errors: sql<number>`count(*) filter (where not ${scrapingdogCalls.ok})::int`,
        credits: sql<number>`coalesce(sum(${scrapingdogCalls.credits}), 0)::int`,
        avgMs: sql<number>`coalesce(avg(${scrapingdogCalls.durationMs}) filter (where not ${scrapingdogCalls.cached}), 0)::int`,
      })
      .from(scrapingdogCalls)
      .where(and(...conds))
      .groupBy(scrapingdogCalls.endpoint);

    const companyConds = [eq(prospectCompanies.organizationId, organizationId), gte(prospectCompanies.createdAt, since)];
    if (opts.listId) companyConds.push(eq(prospectCompanies.listId, opts.listId));
    const [{ leads, hot }] = await this.db
      .select({
        leads: sql<number>`count(*)::int`,
        hot: sql<number>`count(*) filter (where ${prospectCompanies.intentScore} >= ${HOT_SCORE})::int`,
      })
      .from(prospectCompanies)
      .where(and(...companyConds));

    const byEndpoint = rows
      .map((r) => ({ ...r, creditsPerCall: ENDPOINTS[r.endpoint as ScrapingdogEndpoint]?.credits({}) ?? null }))
      .sort((a, b) => b.credits - a.credits);
    const totals = byEndpoint.reduce(
      (t, r) => ({
        calls: t.calls + r.calls,
        live: t.live + r.live,
        cacheHits: t.cacheHits + r.cacheHits,
        errors: t.errors + r.errors,
        credits: t.credits + r.credits,
      }),
      { calls: 0, live: 0, cacheHits: 0, errors: 0, credits: 0 },
    );
    const savedCredits = await this.savedByCache(organizationId, since, opts.listId);
    // Which app spent the credits (hunts, lead enrichment, website check, review watch).
    const byFeature = await this.db
      .select({
        feature: scrapingdogCalls.feature,
        calls: sql<number>`count(*)::int`,
        credits: sql<number>`coalesce(sum(${scrapingdogCalls.credits}), 0)::int`,
      })
      .from(scrapingdogCalls)
      .where(and(...conds))
      .groupBy(scrapingdogCalls.feature);
    return {
      days,
      demoMode: demoMode(),
      byFeature: byFeature.sort((a, b) => b.credits - a.credits),
      byEndpoint,
      totals: {
        ...totals,
        leads: Number(leads),
        hotLeads: Number(hot),
        creditsPerLead: Number(leads) ? Math.round((totals.credits / Number(leads)) * 10) / 10 : null,
        creditsPerHotLead: Number(hot) ? Math.round((totals.credits / Number(hot)) * 10) / 10 : null,
        cacheHitRate: totals.calls ? Math.round((totals.cacheHits / totals.calls) * 100) : 0,
        savedCredits,
      },
    };
  }

  /** Credits the cache saved: each cache hit at the endpoint's normal price. */
  private async savedByCache(organizationId: string, since: Date, listId?: string): Promise<number> {
    const conds = [eq(scrapingdogCalls.organizationId, organizationId), gte(scrapingdogCalls.createdAt, since), eq(scrapingdogCalls.cached, true)];
    if (listId) conds.push(eq(scrapingdogCalls.listId, listId));
    const rows = await this.db
      .select({ endpoint: scrapingdogCalls.endpoint, n: sql<number>`count(*)::int` })
      .from(scrapingdogCalls)
      .where(and(...conds))
      .groupBy(scrapingdogCalls.endpoint);
    return rows.reduce((s, r) => s + (ENDPOINTS[r.endpoint as ScrapingdogEndpoint]?.credits({}) ?? 0) * Number(r.n), 0);
  }

  /** The last calls, newest first (usage panel detail). */
  async recentCalls(organizationId: string, limit = 50) {
    return this.db
      .select({
        endpoint: scrapingdogCalls.endpoint,
        credits: scrapingdogCalls.credits,
        cached: scrapingdogCalls.cached,
        ok: scrapingdogCalls.ok,
        errorCode: scrapingdogCalls.errorCode,
        durationMs: scrapingdogCalls.durationMs,
        listId: scrapingdogCalls.listId,
        createdAt: scrapingdogCalls.createdAt,
      })
      .from(scrapingdogCalls)
      .where(and(eq(scrapingdogCalls.organizationId, organizationId), gt(scrapingdogCalls.createdAt, new Date(Date.now() - 30 * 86_400_000))))
      .orderBy(desc(scrapingdogCalls.createdAt))
      .limit(Math.min(Math.max(limit, 1), 200));
  }
}
