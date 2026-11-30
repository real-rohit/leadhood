import type Anthropic from '@anthropic-ai/sdk';
import { extractPage, type PageFacts } from '../../website-check/page-extract.util.js';
import { cacheKey, type MapsPlace, type ScrapingdogClient } from '../providers/scrapingdog.client.js';
import { ProviderError } from '../providers/provider-error.js';
import {
  aiAnswerSignals,
  auditIssues,
  competitorPainSignals,
  domainOf,
  hiringSignals,
  isDecider,
  linkedinCompanyId,
  newsSignals,
  personFromLinkedinResult,
  profileMatches,
  profileSignals,
  reviewSignals,
  searchSignals,
  websiteSignals,
  type NewSignal,
} from './intent.util.js';

/** What the toolbox needs from the database (the hunt service implements it; tests fake it). */
export interface HuntCompany {
  id: string;
  name: string;
  website: string | null;
  domain: string | null;
  phone: string | null;
  rating: number | null;
  reviewCount: number | null;
  address: string | null;
  mapsDataId: string | null;
  linkedinId: string | null;
}

export interface HuntRepo {
  upsertCompany(place: {
    name: string;
    website: string | null;
    phone: string | null;
    rating: number | null;
    reviewCount: number | null;
    address: string | null;
    mapsDataId: string | null;
    industry: string | null;
  }): Promise<{ id: string; isNew: boolean } | null>;
  company(id: string): Promise<HuntCompany | null>;
  companyCount(): Promise<number>;
  updateCompany(id: string, patch: Record<string, unknown>): Promise<void>;
  /** Stores the signals (duplicates in the hunt are skipped) and rescores the company; returns how many were new. */
  addSignals(companyId: string | null, signals: NewSignal[]): Promise<number>;
  addPerson(companyId: string, person: { name: string; title: string | null; url: string | null; email: string | null; team?: boolean }): Promise<boolean>;
}

export interface ToolOutcome {
  /** One line for the step log on screen. */
  summary: string;
  /** What the model reads back (kept small). */
  result: unknown;
  isError?: boolean;
}

const company_id = { type: 'string', description: 'A company_id returned by google_maps_search' } as const;
const company_ids = {
  type: 'array',
  items: { type: 'string' },
  description: 'company_ids (from google_maps_search) to check against this one search, up to 20',
} as const;

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[]): Anthropic.Tool {
  return {
    name,
    description,
    input_schema: { type: 'object', properties, required, additionalProperties: false } as Anthropic.Tool.InputSchema,
    strict: true,
  } as Anthropic.Tool;
}

/** One tool per Scrapingdog endpoint, plus finish. Credits in the description so the agent can budget. */
export const HUNT_TOOLS: Anthropic.Tool[] = [
  tool(
    'google_maps_search',
    'Scrapingdog Google Maps search (5 credits). Finds businesses for a query like "D2C skincare brands in Jaipur" and saves each one as a company with name, website, phone, rating and review count. Returns company_ids. Start every hunt here. page 0 = first 20 results, 20 = next 20.',
    { query: { type: 'string' }, page: { type: 'integer', enum: [0, 20, 40] } },
    ['query', 'page'],
  ),
  tool(
    'scrape_website',
    "Scrapingdog Web Scraping API (1 credit, 5 if render_js). Reads the company's home page and audits it (title, description, mobile viewport, headings, contact options, structured data). A weak or missing site is a buying signal for marketing and web services.",
    { company_id, render_js: { type: 'boolean', description: 'Render JavaScript; use only when a plain read came back nearly empty' } },
    ['company_id', 'render_js'],
  ),
  tool(
    'google_search',
    'Scrapingdog Google Search API (5 credits). Runs one buyer search (e.g. "best skincare brand Jaipur") and checks which of the given companies appear in the top results. One search checks up to 20 companies, so batch them. Also tells you if Google showed an AI Overview for it.',
    { query: { type: 'string' }, company_ids },
    ['query', 'company_ids'],
  ),
  tool(
    'google_ai_overview',
    "Scrapingdog Google AI Overview API (5 credits). Reads Google's AI Overview for a query you just ran with google_search (only when it said an AI Overview exists; the link expires in 2 minutes) and checks which companies the AI answer names or cites.",
    { query: { type: 'string' }, company_ids },
    ['query', 'company_ids'],
  ),
  tool(
    'google_ai_mode',
    'Scrapingdog Google AI Mode API (10 credits). Asks Google AI Mode a buyer question and checks which of the companies the AI names or cites. Companies the AI leaves out are invisible to AI-led buyers.',
    { query: { type: 'string' }, company_ids },
    ['query', 'company_ids'],
  ),
  tool(
    'google_jobs',
    'Scrapingdog Google Jobs API (5 credits). Finds open roles at the company. Hiring, above all for marketing, sales or growth roles, means budget and a need now.',
    { company_id, role_hint: { type: 'string', description: 'Optional role words, e.g. "marketing"; empty for all roles' } },
    ['company_id', 'role_hint'],
  ),
  tool(
    'google_news',
    'Scrapingdog Google News API (5 credits). Finds recent news about the company: funding, expansion, launches, new stores.',
    { company_id },
    ['company_id'],
  ),
  tool(
    'company_profile',
    "Scrapingdog Company Profile API (10 credits, plus 5 for a Google search when the LinkedIn page is not known). Reads the company's LinkedIn profile: size, industry, headquarters.",
    { company_id },
    ['company_id'],
  ),
  tool(
    'find_decision_makers',
    'Scrapingdog Google Search API (5 credits). Finds founders, owners and heads at the company from public LinkedIn results, and saves them as contacts.',
    { company_id, roles: { type: 'string', description: 'Roles to look for, e.g. "founder OR CEO OR head of marketing"' } },
    ['company_id', 'roles'],
  ),
  tool(
    'google_maps_reviews',
    "Scrapingdog Google Maps Reviews API (5 credits). Reads the company's recent Google reviews. Complaints and a low rating are pain the seller may solve.",
    { company_id },
    ['company_id'],
  ),
  tool(
    'competitor_reviews',
    "Scrapingdog Google Maps search + Reviews APIs (10 credits). Finds a competitor of the SELLER on Google Maps and reads its 1-2 star reviews: its unhappy customers, and the pains the seller's openers can speak to.",
    { competitor_query: { type: 'string', description: 'The seller competitor to look up, e.g. "Brand X digital agency Jaipur"' } },
    ['competitor_query'],
  ),
  tool(
    'finish',
    'End the hunt. Call it once you have checked the most promising companies (or the credit budget is nearly spent).',
    { summary: { type: 'string', description: 'Two or three sentences: what you found and which companies look most ready to buy' } },
    ['summary'],
  ),
];

/** Start of the error that stops a hunt when Scrapingdog cannot be reached. */
export const SCRAPINGDOG_DOWN = 'Scrapingdog not reachable';

/** AI Overview links expire 2 minutes after the search; refuse a stale one rather than pay for an error. */
const AI_OVERVIEW_TTL_MS = 110_000;

export class HuntToolbox {
  private readonly overviewLinks = new Map<string, { url: string; at: number }>();
  /** Credits spent by this run (live calls only). */
  credits = 0;
  calls = 0;
  /** Network failures in a row (Scrapingdog not reachable / timed out); 3 stop the hunt. */
  private netFails = 0;

  constructor(
    private readonly sd: ScrapingdogClient,
    private readonly repo: HuntRepo,
    private readonly opts: { country: string; maxCompanies: number },
  ) {}

  private async sdCall<T>(fn: () => Promise<{ data: T; credits: number; cached: boolean }>): Promise<{ data: T; cached: boolean }> {
    const r = await fn();
    this.credits += r.credits;
    this.calls++;
    return { data: r.data, cached: r.cached };
  }

  async run(name: string, input: any): Promise<ToolOutcome> {
    return this.runOnce(name, input);
  }

  private async runOnce(name: string, input: any): Promise<ToolOutcome> {
    try {
      const out = await this.dispatch(name, input);
      this.netFails = 0;
      return out;
    } catch (err: any) {
      // Key and credit problems stop the whole hunt; so do 3 network failures in a row.
      if (err instanceof ProviderError && (err.code === 'bad_key' || err.code === 'no_credits')) throw err;
      const msg = String(err?.message || err).slice(0, 200);
      if (/not reachable|timed out/i.test(msg) && ++this.netFails >= 3)
        throw new ProviderError('failed', `${SCRAPINGDOG_DOWN}: ${msg}`);
      return { summary: `${name} failed: ${msg}`, result: { error: msg }, isError: true };
    }
  }

  private async dispatch(name: string, input: any): Promise<ToolOutcome> {
    {
      switch (name) {
        case 'google_maps_search':
          return await this.mapsSearch(String(input?.query || ''), Number(input?.page) || 0);
        case 'scrape_website':
          return await this.scrapeWebsite(String(input?.company_id || ''), !!input?.render_js);
        case 'google_search':
          return await this.googleSearch(String(input?.query || ''), ids(input?.company_ids));
        case 'google_ai_overview':
          return await this.aiOverview(String(input?.query || ''), ids(input?.company_ids));
        case 'google_ai_mode':
          return await this.aiMode(String(input?.query || ''), ids(input?.company_ids));
        case 'google_jobs':
          return await this.jobs(String(input?.company_id || ''), String(input?.role_hint || ''));
        case 'google_news':
          return await this.news(String(input?.company_id || ''));
        case 'company_profile':
          return await this.profile(String(input?.company_id || ''));
        case 'find_decision_makers':
          return await this.deciders(String(input?.company_id || ''), String(input?.roles || ''));
        case 'google_maps_reviews':
          return await this.reviews(String(input?.company_id || ''));
        case 'competitor_reviews':
          return await this.competitorReviews(String(input?.competitor_query || ''));
        default:
          return { summary: `Unknown tool ${name}`, result: { error: `Unknown tool ${name}` }, isError: true };
      }
    }
  }

  private async need(id: string): Promise<HuntCompany> {
    const c = id ? await this.repo.company(id) : null;
    if (!c) throw new Error(`No company with id ${id}. Use a company_id from google_maps_search.`);
    return c;
  }

  private async signals(companyId: string | null, s: NewSignal[]): Promise<number> {
    return s.length ? this.repo.addSignals(companyId, s) : 0;
  }

  private async mapsSearch(query: string, page: number): Promise<ToolOutcome> {
    if (!query.trim()) throw new Error('query is empty');
    const room = this.opts.maxCompanies - (await this.repo.companyCount());
    if (room <= 0) return { summary: 'Company limit reached; no more Maps searches', result: { error: 'The hunt already has its maximum number of companies. Research the ones you have.' }, isError: true };
    const { data, cached } = await this.sdCall(() => this.sd.mapsSearch(query, { country: this.opts.country, page: page || undefined }));
    const places = (data?.search_results ?? []).filter((p: MapsPlace) => p?.title).slice(0, room);
    const saved: any[] = [];
    let added = 0;
    for (const p of places) {
      const r = await this.repo.upsertCompany({
        name: p.title!.slice(0, 300),
        website: p.website || null,
        phone: p.phone || null,
        rating: typeof p.rating === 'number' ? p.rating : null,
        reviewCount: typeof p.reviews === 'number' ? p.reviews : null,
        address: p.address || null,
        mapsDataId: p.data_id || null,
        industry: p.type || null,
      });
      if (!r) continue;
      if (r.isNew) added++;
      if (!p.website) await this.signals(r.id, websiteSignals(null, null));
      if (typeof p.rating === 'number') await this.signals(r.id, reviewSignals({ rating: p.rating, reviews: p.reviews ?? null, mapsUrl: mapsUrl(p.data_id, p.title) }, []));
      saved.push({ company_id: r.id, name: p.title, website: p.website || null, rating: p.rating ?? null, reviews: p.reviews ?? null, type: p.type ?? null });
    }
    return {
      summary: `Google Maps: ${places.length} businesses for "${query}" (${added} new)${cached ? ' · cached' : ''}`,
      result: { companies: saved },
    };
  }

  private async scrapeWebsite(id: string, renderJs: boolean): Promise<ToolOutcome> {
    const c = await this.need(id);
    if (!c.website) return { summary: `${c.name}: no website to read`, result: { website: null, note: 'No website on Maps (already a signal).' } };
    const { data, cached } = await this.sdCall(() => this.sd.scrape(c.website!, { dynamic: renderJs }));
    const html = typeof data === 'string' ? data : '';
    let facts: PageFacts | null = null;
    try {
      facts = extractPage(html, c.website, 200);
    } catch {
      facts = null;
    }
    const issues = facts ? auditIssues(facts) : ['the page could not be read'];
    const emails = siteEmails(html, c.domain);
    await this.repo.updateCompany(c.id, {
      audit: facts
        ? { title: facts.title, description: facts.description, words: facts.words, viewport: facts.viewport, form: facts.form, whatsapp: facts.whatsapp, tel: facts.tel.slice(0, 3), schemaTypes: facts.schemaTypes, issues, renderedJs: renderJs }
        : { issues },
      ...(emails[0] ? { generalEmail: emails[0] } : {}),
    });
    if (emails[0]) await this.repo.addPerson(c.id, { name: `${c.name} team`, title: null, url: c.website, email: emails[0], team: true });
    const added = await this.signals(c.id, websiteSignals(facts, c.website));
    return {
      summary: `Website audit, ${c.name}: ${issues.length ? issues.slice(0, 3).join(', ') : 'looks solid'}${added ? ' · signal' : ''}${cached ? ' · cached' : ''}`,
      result: { words: facts?.words ?? 0, issues, email_found: !!emails[0], nearly_empty: (facts?.words ?? 0) < 40 && !renderJs },
    };
  }

  private async companies(idList: string[]): Promise<HuntCompany[]> {
    const out: HuntCompany[] = [];
    for (const id of idList.slice(0, 20)) {
      const c = await this.repo.company(id);
      if (c) out.push(c);
    }
    if (!out.length) throw new Error('No known company_ids given.');
    return out;
  }

  private async googleSearch(query: string, idList: string[]): Promise<ToolOutcome> {
    if (!query.trim()) throw new Error('query is empty');
    const cs = await this.companies(idList);
    const { data, cached } = await this.sdCall(() => this.sd.serp(query, { country: this.opts.country }));
    const overview = data?.ai_overview?.url || data?.ai_overview?.scrapingdog_link;
    if (overview) this.overviewLinks.set(query, { url: overview, at: Date.now() });
    const missing: string[] = [];
    for (const c of cs) {
      const s = searchSignals(data, query, { name: c.name, domain: c.domain });
      if (s.length) {
        missing.push(c.name);
        await this.signals(c.id, s);
      }
    }
    const top = (data?.organic_results ?? []).slice(0, 5).map((r) => ({ title: r.title, domain: domainOf(r.link) }));
    return {
      summary: `Google: "${query}": ${cs.length - missing.length} of ${cs.length} companies in the top results${overview ? ' · AI Overview shown' : ''}${cached ? ' · cached' : ''}`,
      result: { not_found: missing, top_results: top, ai_overview_available: !!overview },
    };
  }

  private async aiOverview(query: string, idList: string[]): Promise<ToolOutcome> {
    const link = this.overviewLinks.get(query);
    if (!link) return { summary: `No AI Overview link for "${query}"`, result: { error: 'Run google_search for this exact query first; Google showed no AI Overview link for it yet.' }, isError: true };
    // In demo mode or on a cache hit the link's age does not matter: the answer is already stored.
    const cs = await this.companies(idList);
    const stale = Date.now() - link.at > AI_OVERVIEW_TTL_MS;
    const { data, cached } = await this.sdCall(() => this.sd.aiOverview(link.url)).catch((err) => {
      if (stale) throw new Error('The AI Overview link expired (2 minutes). Run google_search again, then this tool right after.');
      throw err;
    });
    return this.aiCheck('google_ai_overview', 'AI Overview', query, cs, data, cached);
  }

  private async aiMode(query: string, idList: string[]): Promise<ToolOutcome> {
    if (!query.trim()) throw new Error('query is empty');
    const cs = await this.companies(idList);
    const { data, cached } = await this.sdCall(() => this.sd.aiMode(query, { country: this.opts.country }));
    return this.aiCheck('google_ai_mode', 'AI Mode', query, cs, data, cached);
  }

  private async aiCheck(endpoint: 'google_ai_overview' | 'google_ai_mode', label: string, query: string, cs: HuntCompany[], data: any, cached: boolean): Promise<ToolOutcome> {
    const missing: string[] = [];
    for (const c of cs) {
      const s = aiAnswerSignals(data, query, { name: c.name, domain: c.domain }, endpoint);
      if (s.length) {
        missing.push(c.name);
        await this.signals(c.id, s);
      }
    }
    const cited = (data?.references ?? []).slice(0, 6).map((r: any) => r?.title || domainOf(r?.link)).filter(Boolean);
    return {
      summary: `${label}: "${query}": ${cs.length - missing.length} of ${cs.length} companies named or cited${cached ? ' · cached' : ''}`,
      result: { not_mentioned: missing, ai_cites: cited },
    };
  }

  private async jobs(id: string, roleHint: string): Promise<ToolOutcome> {
    const c = await this.need(id);
    const q = `${roleHint.trim() ? `${roleHint.trim()} ` : ''}${c.name}`.slice(0, 200);
    const { data, cached } = await this.sdCall(() => this.sd.jobs(q, { country: this.opts.country }));
    const s = hiringSignals(data?.jobs_results, { name: c.name, domain: c.domain });
    await this.signals(c.id, s);
    return {
      summary: `Google Jobs, ${c.name}: ${s.length ? s.map((x) => x.text.replace(/^Hiring: /, '')).slice(0, 2).join('; ') : 'no open roles found'}${cached ? ' · cached' : ''}`,
      result: { roles: s.map((x) => x.text) },
    };
  }

  private async news(id: string): Promise<ToolOutcome> {
    const c = await this.need(id);
    const { data, cached } = await this.sdCall(() => this.sd.news(`"${c.name}"`, { country: this.opts.country }));
    const s = newsSignals(data?.news_results, { name: c.name, domain: c.domain });
    await this.signals(c.id, s);
    return {
      summary: `Google News, ${c.name}: ${s.length ? s[0].text.slice(0, 90) : 'nothing recent'}${cached ? ' · cached' : ''}`,
      result: { news: s.map((x) => ({ type: x.type, text: x.text })) },
    };
  }

  private async profile(id: string): Promise<ToolOutcome> {
    const c = await this.need(id);
    let linkedinId = c.linkedinId;
    if (!linkedinId) {
      const { data } = await this.sdCall(() => this.sd.serp(`site:linkedin.com/company "${c.name}"`, { country: this.opts.country }));
      linkedinId = (data?.organic_results ?? []).map((r) => linkedinCompanyId(r.link)).find(Boolean) ?? null;
      if (!linkedinId) return { summary: `${c.name}: no LinkedIn company page found`, result: { linkedin: null } };
      await this.repo.updateCompany(c.id, { linkedinId });
    }
    const { data, cached } = await this.sdCall(() => this.sd.companyProfile(linkedinId!));
    const p = Array.isArray(data) ? data[0] : data;
    if (!profileMatches({ name: c.name, domain: c.domain, address: c.address }, p ?? null)) {
      await this.repo.updateCompany(c.id, { linkedinId: null });
      return {
        summary: `${c.name}: the LinkedIn page found is a different company${p?.headquarters ? ` (${p.headquarters})` : ''}; not used${cached ? ' · cached' : ''}`,
        result: { linkedin: null, note: 'Search found a LinkedIn page for another company with a similar name.' },
      };
    }
    const url = `https://www.linkedin.com/company/${linkedinId}/`;
    await this.repo.updateCompany(c.id, {
      ...(p?.company_size ? { companySize: String(p.company_size).slice(0, 80) } : {}),
      ...(p?.industry ? { industry: String(p.industry).slice(0, 200) } : {}),
      ...(!c.website && p?.website ? { website: String(p.website) } : {}),
    });
    await this.signals(c.id, profileSignals(p ?? null, url));
    return {
      summary: `LinkedIn profile, ${c.name}: ${[p?.company_size, p?.industry, p?.headquarters].filter(Boolean).join(', ') || 'no details'}${cached ? ' · cached' : ''}`,
      result: { size: p?.company_size ?? null, industry: p?.industry ?? null, headquarters: p?.headquarters ?? null, founded: p?.founded ?? null },
    };
  }

  private async deciders(id: string, roles: string): Promise<ToolOutcome> {
    const c = await this.need(id);
    const r = roles.trim() || 'founder OR owner OR CEO OR "head of marketing"';
    const { data, cached } = await this.sdCall(() => this.sd.serp(`site:linkedin.com/in "${c.name}" (${r})`, { country: this.opts.country }));
    const people = (data?.organic_results ?? [])
      .map((x) => personFromLinkedinResult(x))
      .filter((p): p is NonNullable<typeof p> => !!p && isDecider(p.title))
      .slice(0, 3);
    for (const p of people) await this.repo.addPerson(c.id, { name: p.name, title: p.title, url: p.url, email: null });
    return {
      summary: `Decision makers, ${c.name}: ${people.length ? people.map((p) => `${p.name} (${p.title})`).join(', ') : 'none found'}${cached ? ' · cached' : ''}`,
      result: { people: people.map((p) => ({ name: p.name, title: p.title })) },
    };
  }

  private async reviews(id: string): Promise<ToolOutcome> {
    const c = await this.need(id);
    if (!c.mapsDataId) return { summary: `${c.name}: not on Google Maps`, result: { error: 'This company has no Maps listing id.' }, isError: true };
    const { data, cached } = await this.sdCall(() => this.sd.mapsReviews(c.mapsDataId!));
    const reviews = data?.reviews_results ?? [];
    const s = reviewSignals({ rating: c.rating, reviews: c.reviewCount, mapsUrl: mapsUrl(c.mapsDataId, c.name) }, reviews).filter((x) => x.type === 'reviews_pain');
    await this.signals(c.id, s);
    return {
      summary: `Google reviews, ${c.name}: ${reviews.length} read${s.length ? `, ${s[0].text.slice(0, 80)}` : ', no complaints'}${cached ? ' · cached' : ''}`,
      result: { read: reviews.length, complaints: s.map((x) => x.text) },
    };
  }

  private async competitorReviews(query: string): Promise<ToolOutcome> {
    if (!query.trim()) throw new Error('competitor_query is empty');
    const { data } = await this.sdCall(() => this.sd.mapsSearch(query, { country: this.opts.country }));
    const top = (data?.search_results ?? []).find((p) => p?.data_id && p.title);
    if (!top) return { summary: `No competitor found for "${query}"`, result: { error: 'Nothing on Google Maps for that query.' }, isError: true };
    const { data: rv, cached } = await this.sdCall(() => this.sd.mapsReviews(top.data_id!));
    const s = competitorPainSignals(top.title!, rv?.reviews_results, mapsUrl(top.data_id, top.title));
    await this.signals(null, s);
    return {
      summary: `Competitor ${top.title}: ${s.length} unhappy customer review${s.length === 1 ? '' : 's'}${cached ? ' · cached' : ''}`,
      result: { competitor: top.title, rating: top.rating ?? null, complaints: s.map((x) => x.text) },
    };
  }
}

function ids(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 20) : [];
}

function mapsUrl(dataId: string | null | undefined, name: string | null | undefined): string | null {
  if (!name) return null;
  return `https://www.google.com/maps/search/${encodeURIComponent(name)}`;
}

/** Published addresses on the company's own domain (info@, sales@, hello@), first the buying ones. */
export function siteEmails(html: string, domain: string | null): string[] {
  if (!domain) return [];
  const found = new Set<string>();
  for (const m of html.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)) {
    const e = m[0].toLowerCase();
    if (e.endsWith(`@${domain}`) || e.endsWith(`.${domain}`)) found.add(e);
  }
  const rank = (e: string) => (/^(sales|business|partnerships?|marketing|hello|contact|info)@/.test(e) ? 0 : 1);
  return [...found].sort((a, b) => rank(a) - rank(b)).slice(0, 3);
}
