import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { leads } from '../../../core/database/schema/leads.js';
import { leadEnrichments, reviewWatches } from '../../../core/database/schema/leadhood.js';
import { extractPage, type PageFacts } from '../../website-check/page-extract.util.js';
import { ScrapingdogService, type ScrapingdogFeature } from '../scrapingdog.service.js';
import { ProviderError } from '../providers/provider-error.js';
import type { AiAnswer, MapsPlace, MapsReview, ScrapingdogClient, SerpResponse } from '../providers/scrapingdog.client.js';
import {
  aiAnswerSignals,
  auditIssues,
  domainOf,
  hiringSignals,
  intentScore,
  mentions,
  newsSignals,
  reviewSignals,
  searchSignals,
  websiteSignals,
  type NewSignal,
} from '../hunt/intent.util.js';

/** Fixed English sentences (translated on web; no values inside). */
export const APP_ERRORS = {
  noKey: 'Add your Scrapingdog API key in Prospecting first.',
  notOnMaps: 'Google Maps found no business with that name. Add the city or the exact business name and try again.',
  badUrl: 'Enter a website address, for example https://example.com.',
  failed: 'Scrapingdog did not answer. Try again in a minute.',
} as const;

const mapsLink = (name: string) => `https://www.google.com/maps/search/${encodeURIComponent(name)}`;

/** The best Maps match for a name: same words first, then the top result. */
function pickPlace(places: MapsPlace[], name: string): MapsPlace | null {
  const withTitle = places.filter((p) => p?.title);
  return withTitle.find((p) => mentions(p.title!, { name })) ?? withTitle[0] ?? null;
}

function pageFacts(html: unknown, url: string): PageFacts | null {
  try {
    return extractPage(typeof html === 'string' ? html : '', url, 200);
  } catch {
    return null;
  }
}

/** Run one Scrapingdog call; a failure becomes "no data" so one API never sinks the whole check. */
async function soft<T>(fn: () => Promise<{ data: T; credits: number }>, spent: { credits: number }): Promise<T | null> {
  try {
    const r = await fn();
    spent.credits += r.credits;
    return r.data;
  } catch (err) {
    if (err instanceof ProviderError && (err.code === 'bad_key' || err.code === 'no_credits')) throw err;
    return null;
  }
}

/**
 * Scrapingdog outside hunts: Leads & Pipeline enrichment, Website Check's Google and AI visibility,
 * and Customers' review watch. Same org key, cache, retries and credit tracking as hunts; each app's
 * calls are counted under its own name in the Usage tab.
 */
@Injectable()
export class ScrapingdogAppsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly scrapingdog: ScrapingdogService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async client(organizationId: string, feature: ScrapingdogFeature): Promise<ScrapingdogClient> {
    const { key } = await this.scrapingdog.keyFor(organizationId);
    if (!key && process.env.LEADHOOD_DEMO_MODE !== 'true') throw new BadRequestException(APP_ERRORS.noKey);
    return this.scrapingdog.client(organizationId, null, feature);
  }

  private rethrow(err: unknown): never {
    if (err instanceof ProviderError) {
      if (err.code === 'bad_key') throw new BadRequestException('Scrapingdog refused the API key. Check it in Prospecting settings, then run the hunt again.');
      if (err.code === 'no_credits') throw new BadRequestException('Scrapingdog has no credits left. Add credits in Scrapingdog, then run the hunt again.');
      throw new BadRequestException(APP_ERRORS.failed);
    }
    throw err;
  }

  // ── Leads & Pipeline: enrich a lead ─────────────────────────────────────

  async lastEnrichment(organizationId: string, leadId: string) {
    const [row] = await this.db
      .select()
      .from(leadEnrichments)
      .where(and(eq(leadEnrichments.leadId, leadId), eq(leadEnrichments.organizationId, organizationId)))
      .limit(1);
    return row ?? null;
  }

  /**
   * Google Maps (the listing) → Web Scraping (website audit) → Maps Reviews → Google Jobs → Google
   * News → Google Search (is it found for "best <category> in <city>"). Same signals and score as a
   * hunt, stored on the lead.
   */
  async enrichLead(organizationId: string, leadId: string, input: { company?: string; city?: string; country?: string }) {
    const [lead] = await this.db
      .select({ id: leads.id, name: leads.name, company: leads.company, customerData: leads.customerData })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    const cd = (lead.customerData ?? {}) as Record<string, unknown>;
    const company = (input.company || lead.company || lead.name || '').trim().slice(0, 200);
    const city = (input.city || (typeof cd.city === 'string' ? cd.city : '') || (typeof cd.location === 'string' ? cd.location : '')).trim().slice(0, 100);
    const country = (input.country || 'in').toLowerCase();
    if (!company) throw new BadRequestException(APP_ERRORS.notOnMaps);

    const sd = await this.client(organizationId, 'lead_enrich');
    const spent = { credits: 0 };
    try {
      const maps = await soft(() => sd.mapsSearch(`${company}${city ? ` ${city}` : ''}`, { country }), spent);
      const place = pickPlace(maps?.search_results ?? [], company);
      const name = place?.title || company;
      const website = place?.website || null;
      const who = { name, domain: domainOf(website) };
      const signals: NewSignal[] = [];

      let audit: Record<string, unknown> | null = null;
      if (place && !website) signals.push(...websiteSignals(null, null));
      if (website) {
        const html = await soft(() => sd.scrape(website), spent);
        const facts = html ? pageFacts(html, website) : null;
        signals.push(...websiteSignals(facts, website));
        audit = facts ? { url: website, issues: auditIssues(facts), words: facts.words, title: facts.title } : { url: website, issues: ['the page could not be read'] };
      }
      if (place?.data_id) {
        const rev = await soft(() => sd.mapsReviews(place.data_id!), spent);
        signals.push(...reviewSignals({ rating: place.rating ?? null, reviews: place.reviews ?? null, mapsUrl: mapsLink(name) }, rev?.reviews_results ?? []));
      }
      const jobs = await soft(() => sd.jobs(`${name} jobs`, { country }), spent);
      signals.push(...hiringSignals(jobs?.jobs_results, who));
      const news = await soft(() => sd.news(name, { country }), spent);
      signals.push(...newsSignals(news?.news_results, who));
      if (place?.type && city) {
        const q = `best ${place.type.toLowerCase()} in ${city}`;
        const serp = await soft(() => sd.serp(q, { country }), spent);
        signals.push(...searchSignals(serp, q, who));
      }

      // One signal of each kind, best first.
      const seen = new Set<string>();
      const unique = signals.filter((s) => (seen.has(s.dedupeKey) ? false : (seen.add(s.dedupeKey), true))).sort((a, b) => b.points - a.points);
      const row = {
        organizationId,
        leadId,
        company: name.slice(0, 300),
        city: city || null,
        score: intentScore(unique),
        place: place
          ? { name, website, rating: place.rating ?? null, reviews: place.reviews ?? null, type: place.type ?? null, address: place.address ?? null, phone: place.phone ?? null, mapsUrl: mapsLink(name) }
          : null,
        signals: unique.map((s) => ({ type: s.type, text: s.text, points: s.points, sourceUrl: s.sourceUrl, endpoint: s.endpoint })),
        audit,
        credits: spent.credits,
        updatedAt: new Date(),
      };
      const [saved] = await this.db
        .insert(leadEnrichments)
        .values(row)
        .onConflictDoUpdate({ target: leadEnrichments.leadId, set: { ...row, createdAt: undefined } as any })
        .returning();
      return saved;
    } catch (err) {
      this.rethrow(err);
    }
  }

  // ── Website Check: Google and AI visibility ─────────────────────────────

  /**
   * Web Scraping (audit) → Google Search for a buyer's query (rank of the site) → Google AI Overview
   * (when Google shows one) → Google AI Mode (is the business named or cited).
   */
  async websiteVisibility(organizationId: string, input: { url: string; query: string; name?: string; country?: string }) {
    let url = input.url.trim();
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const domain = domainOf(url);
    if (!domain) throw new BadRequestException(APP_ERRORS.badUrl);
    const query = input.query.trim().slice(0, 200);
    const country = (input.country || 'in').toLowerCase();
    const who = { name: (input.name || domain.split('.')[0]).trim(), domain };
    const sd = await this.client(organizationId, 'website_check');
    const spent = { credits: 0 };
    try {
      const html = await soft(() => sd.scrape(url), spent);
      const facts = html ? pageFacts(html, url) : null;
      const issues = facts ? auditIssues(facts) : ['the page could not be read'];

      const serp = await soft(() => sd.serp(query, { country }), spent);
      const organic = serp?.organic_results ?? [];
      const idx = organic.findIndex((r) => domainOf(r.link) === domain);
      const competitors = organic
        .filter((r) => domainOf(r.link) !== domain)
        .slice(0, 5)
        .map((r) => ({ title: r.title ?? '', link: r.link ?? '' }));

      const overviewUrl = (serp as SerpResponse | null)?.ai_overview?.url;
      const overview = overviewUrl ? await soft<AiAnswer>(() => sd.aiOverview(overviewUrl), spent) : null;
      const aiMode = await soft<AiAnswer>(() => sd.aiMode(query, { country }), spent);
      const cited = (a: AiAnswer | null) =>
        a ? { shown: true, cited: aiAnswerSignals(a, query, who, 'google_ai_mode').length === 0, sources: (a.references ?? []).slice(0, 5).map((r) => ({ title: r.title ?? '', link: r.link ?? '' })) } : { shown: false, cited: false, sources: [] };

      return {
        url,
        domain,
        query,
        audit: { issues, words: facts?.words ?? 0, title: facts?.title ?? null, mobile: !!facts?.viewport },
        google: { position: idx >= 0 ? idx + 1 : null, checked: organic.length, competitors },
        aiOverview: cited(overview),
        aiMode: cited(aiMode),
        credits: spent.credits,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      this.rethrow(err);
    }
  }

  // ── Customers: review watch ─────────────────────────────────────────────

  listWatches(organizationId: string) {
    return this.db.select().from(reviewWatches).where(eq(reviewWatches.organizationId, organizationId)).orderBy(reviewWatches.kind, desc(reviewWatches.createdAt));
  }

  async addWatch(organizationId: string, input: { query: string; kind: 'own' | 'competitor'; country?: string }) {
    const query = input.query.trim().slice(0, 300);
    const [row] = await this.db
      .insert(reviewWatches)
      .values({ organizationId, label: query.slice(0, 200), query, kind: input.kind, country: (input.country || 'in').toLowerCase() })
      .returning();
    return this.refreshWatch(organizationId, row.id);
  }

  async removeWatch(organizationId: string, id: string) {
    await this.db.delete(reviewWatches).where(and(eq(reviewWatches.id, id), eq(reviewWatches.organizationId, organizationId)));
    return { ok: true };
  }

  /** Google Maps (the listing, once) → Maps Reviews (newest first): rating and new 1–2★ reviews, no reviewer names. */
  async refreshWatch(organizationId: string, id: string) {
    const [w] = await this.db.select().from(reviewWatches).where(and(eq(reviewWatches.id, id), eq(reviewWatches.organizationId, organizationId))).limit(1);
    if (!w) throw new NotFoundException('Review watch not found');
    const sd = await this.client(organizationId, 'review_watch');
    const spent = { credits: 0 };
    try {
      let dataId = w.dataId;
      let place = w.place as Record<string, unknown> | null;
      let label = w.label;
      if (!dataId) {
        const maps = await soft(() => sd.mapsSearch(w.query, { country: w.country }), spent);
        const p = pickPlace(maps?.search_results ?? [], w.query);
        if (!p?.data_id) throw new BadRequestException(APP_ERRORS.notOnMaps);
        dataId = p.data_id;
        label = (p.title || w.query).slice(0, 200);
        place = { name: p.title ?? w.query, rating: p.rating ?? null, reviews: p.reviews ?? null, address: p.address ?? null, type: p.type ?? null, mapsUrl: mapsLink(p.title ?? w.query) };
      }
      const rev = await soft(() => sd.mapsReviews(dataId!, { sort_by: 'newestFirst' }), spent);
      const reviews: MapsReview[] = rev?.reviews_results ?? [];
      const rated = reviews.filter((r) => typeof r?.rating === 'number');
      const low = rated
        .filter((r) => (r.rating as number) <= 2 && (r.snippet || '').trim().length > 10)
        .slice(0, 5)
        .map((r) => ({ rating: r.rating, text: r.snippet!.replace(/<br\s*\/?>/gi, ' ').trim().replace(/\s+/g, ' ').slice(0, 280), date: r.date ?? null, link: r.link ?? null }));
      const avg = rated.length ? rated.reduce((a, r) => a + (r.rating as number), 0) / rated.length : null;
      const last = { read: reviews.length, recentAverage: avg != null ? Math.round(avg * 10) / 10 : null, low, credits: spent.credits };
      const [saved] = await this.db
        .update(reviewWatches)
        .set({ dataId, place, label, last, checkedAt: new Date() })
        .where(eq(reviewWatches.id, w.id))
        .returning();
      return saved;
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      this.rethrow(err);
    }
  }
}
