import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, gte } from 'drizzle-orm';
import * as schema from '../../../core/database/schema/index.js';
import { ScrapingdogService } from '../scrapingdog.service.js';
import { ProspectingService } from '../prospecting.service.js';
import { HuntService } from './hunt.service.js';
import type { HuntLlm } from './hunt.agent.js';
import { cachedLlm } from './llm-cache.js';

// Needs a migrated local DB (STATUS_TEST_DATABASE_URL). Claude and Scrapingdog are fakes here:
// the LLM follows a fixed script and every Scrapingdog URL is answered from the fixtures below.
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
/** A country code no real hunt uses, so fixture answers and real cached answers never share a cache key. */
const TEST_COUNTRY = 'zz';

const FIXTURES: Record<string, (q: URLSearchParams) => unknown> = {
  '/google_maps': (q) =>
    q.get('query')?.includes('competitor')
      ? { search_results: [{ title: 'Big Agency', data_id: '0xcomp', rating: 3.9, reviews: 210 }] }
      : {
          search_results: [
            { title: 'Glow Co', website: 'https://glowco.in/', phone: '+91 98290 00000', rating: 3.4, reviews: 48, data_id: '0xglow', type: 'Skin care products', address: 'C-Scheme, Jaipur' },
            { title: 'Rose Botanics', website: 'https://rosebotanics.in/', rating: 4.7, reviews: 320, data_id: '0xrose', type: 'Cosmetics' },
            { title: 'Pink City Naturals', rating: 4.2, reviews: 12, data_id: '0xpink', type: 'Cosmetics' },
          ],
        },
  '/google': (q) =>
    q.get('query')?.startsWith('site:linkedin.com/company')
      ? { organic_results: [{ title: 'Glow Co | LinkedIn', link: 'https://in.linkedin.com/company/glow-co' }] }
      : q.get('query')?.startsWith('site:linkedin.com/in')
        ? { organic_results: [{ title: 'Priya Shah - Founder - Glow Co | LinkedIn', link: 'https://in.linkedin.com/in/priyashah' }] }
        : { organic_results: [{ title: 'Rose Botanics: natural skincare', link: 'https://rosebotanics.in/' }, { title: 'Top 10 brands', link: 'https://blog.example/top' }] },
  '/google/ai_mode': () => ({ text_blocks: [{ snippet: 'Popular Jaipur brands include Rose Botanics.' }], references: [{ title: 'Rose Botanics', link: 'https://rosebotanics.in/' }] }),
  '/google_jobs': (q) =>
    q.get('query')?.includes('Glow')
      ? { jobs_results: [{ title: 'Digital Marketing Manager', company_name: 'Glow Co', location: 'Jaipur', apply_links: [{ link: 'https://jobs.example/glow-dmm' }] }] }
      : { jobs_results: [] },
  '/google_news/v2': (q) =>
    q.get('query')?.includes('Glow') ? { news_results: [{ title: 'Glow Co raises ₹8 crore seed round', link: 'https://news.example/glow-seed', source: 'Inc42', date: new Date(Date.now() - 3 * 86_400_000).toISOString() }] } : { news_results: [] },
  '/scrape': () => '<html><head><title></title></head><body><p>Welcome</p><a href="mailto:hello@glowco.in">mail</a></body></html>',
  '/profile': () => ({ company_name: 'Glow Co', company_size: '11-50 employees', industry: 'Personal Care', headquarters: 'Jaipur' }),
  '/google_maps/reviews': () => ({ reviews_results: [{ rating: 1, snippet: 'Agency missed every deadline and never answered calls.', user: { name: 'Someone' } }] }),
};

function fakeFetch(seen: string[]) {
  return (async (u: string) => {
    const parsed = new URL(String(u));
    seen.push(parsed.pathname);
    const f = FIXTURES[parsed.pathname];
    if (!f) return new Response('not found', { status: 404 });
    const body = f(parsed.searchParams);
    return typeof body === 'string'
      ? new Response(body, { status: 200, headers: { 'content-type': 'text/html' } })
      : new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

/** Scripted agent: Maps → batch checks + per-company tools → finish. Openers cite the first signal offered. */
function scriptedLlm(): HuntLlm {
  return {
    create: async (params: any) => {
      if (params.output_config?.format) {
        const prompt = String(params.messages[0].content);
        const signal = prompt.match(/^- \[([0-9a-f-]{36})\] (\w+):/m);
        const contacts = [...prompt.matchAll(/^- \[([0-9a-f-]{36})\] .*$/gm)].map((m) => m[1]).filter((id) => !prompt.includes(`[${id}] `.replace(/ $/, '') + ' funding') && id !== signal?.[1]);
        const contactIds = prompt.split('Contacts:')[1].match(/[0-9a-f-]{36}/g) ?? contacts;
        return {
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify({ openers: contactIds.map((id) => ({ contact_id: id, signal_id: signal![1], opener: `Saw the ${signal![2]} news — congratulations.` })) }) }],
        } as any;
      }
      const turn = params.messages.filter((m: any) => m.role === 'assistant').length;
      if (turn === 0)
        return { stop_reason: 'tool_use', content: [{ type: 'text', text: 'Collecting skincare brands in Jaipur.' }, { type: 'tool_use', id: 't1', name: 'google_maps_search', input: { query: 'D2C skincare brands in Jaipur', page: 0 } }] } as any;
      if (turn === 1) {
        const result = JSON.parse(params.messages[2].content[0].content);
        const ids = result.companies.map((c: any) => c.company_id);
        const glow = result.companies.find((c: any) => c.name === 'Glow Co').company_id;
        return {
          stop_reason: 'tool_use',
          content: [
            { type: 'tool_use', id: 't2', name: 'google_search', input: { query: 'best skincare brand jaipur', company_ids: ids } },
            { type: 'tool_use', id: 't3', name: 'google_ai_mode', input: { query: 'best skincare brand jaipur', company_ids: ids } },
            { type: 'tool_use', id: 't4', name: 'google_jobs', input: { company_id: glow, role_hint: 'marketing' } },
            { type: 'tool_use', id: 't5', name: 'google_news', input: { company_id: glow } },
            { type: 'tool_use', id: 't6', name: 'scrape_website', input: { company_id: glow, render_js: false } },
            { type: 'tool_use', id: 't7', name: 'company_profile', input: { company_id: glow } },
            { type: 'tool_use', id: 't8', name: 'find_decision_makers', input: { company_id: glow, roles: 'founder' } },
            { type: 'tool_use', id: 't10', name: 'competitor_reviews', input: { competitor_query: 'competitor agency jaipur' } },
          ],
        } as any;
      }
      return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tf', name: 'finish', input: { summary: 'Glow Co is hiring a marketer and just raised a seed round.' } }] } as any;
    },
  };
}

describeDb('Leadhood hunts (DB)', () => {
  const client = postgres(url!, { max: 2 });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const orgId = randomUUID();
  const userId = randomUUID();
  const owner = { organizationId: orgId, userId, role: 'owner' };
  const seen: string[] = [];
  const realFetch = global.fetch;
  // Fake answers this spec caches must not stay in the shared cache, or a live hunt reads them.
  const startedAt = new Date();
  const env = { ...process.env };

  class TestHunts extends HuntService {
    llmCalls = 0;
    protected llm(): HuntLlm {
      // Same recording wrapper as production; the scripted model stands in for Claude.
      const live = scriptedLlm();
      const counting: HuntLlm = { create: async (p) => (this.llmCalls++, live.create(p)) };
      return cachedLlm(db, process.env.LEADHOOD_DEMO_MODE === 'true' ? null : counting);
    }
  }
  const scrapingdog = new ScrapingdogService(database);
  const notifications: any[] = [];
  const moduleRef = { get: () => ({ createNotification: async (...a: any[]) => notifications.push(a) }) } as any;
  const hunts = new TestHunts(database, scrapingdog, moduleRef, undefined);
  const prospecting = new ProspectingService(database, moduleRef, { add: async () => undefined } as any, scrapingdog);

  const waitDone = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const h = await hunts.get(orgId, id);
      if (h.status !== 'building') return h;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('hunt did not finish');
  };

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = 'test-not-real';
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    delete process.env.LEADHOOD_DEMO_MODE;
    global.fetch = fakeFetch(seen);
    await db.insert(schema.organizations).values({ id: orgId, name: 'Leadhood test', slug: `lh-${orgId.slice(0, 8)}` } as any);
    await db.insert(schema.users).values({ id: userId, email: `owner-${orgId.slice(0, 8)}@example.com`, passwordHash: 'x', name: 'Owner' } as any);
    await prospecting.updateSettings(owner, { scrapingdogApiKey: 'sd-test-key', outreachMode: 'auto', autoDailyCap: 1 });
  });

  afterAll(async () => {
    global.fetch = realFetch;
    process.env = env;
    await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
    await db.delete(schema.users).where(eq(schema.users.id, userId));
    await db.delete(schema.scrapingdogCache).where(gte(schema.scrapingdogCache.createdAt, startedAt));
    await client.end();
  });

  it('runs a hunt: companies, signals with sources, scores, step log, openers that cite a signal', async () => {
    await expect(hunts.create({ ...owner, role: 'agent' }, { query: 'D2C skincare brands in Jaipur hiring marketers' })).rejects.toThrow('Only the owner');
    const created = await hunts.create(owner, { query: 'D2C skincare brands in Jaipur hiring marketers', maxCompanies: 10, country: TEST_COUNTRY });
    const done = await waitDone(created.id);
    expect(done.status).toBe('ready');
    expect(done.hunt?.summary).toContain('Glow Co');
    expect(done.hunt?.lastCalls).toBeGreaterThanOrEqual(10);

    const { companies, insights } = await hunts.companies(orgId, created.id);
    expect(companies.map((c) => c.name)).toEqual(['Glow Co', 'Pink City Naturals', 'Rose Botanics']);
    const glow = companies[0];
    const types = glow.signals.map((s) => s.type).sort();
    expect(types).toEqual(expect.arrayContaining(['funding', 'hiring', 'low_rating', 'not_in_ai_answers', 'not_in_search', 'weak_website', 'company_size']));
    expect(glow.signals.find((s) => s.type === 'hiring')).toMatchObject({ sourceUrl: 'https://jobs.example/glow-dmm', endpoint: 'google_jobs', points: 15 });
    // hiring 15 + funding 25 + low rating 10 + not in AI 10 + not in search 10 + weak site 15 (7 issues, capped) + size 5
    expect(glow.intentScore).toBe(90);
    // Rose Botanics is first on Google and cited by AI Mode: no visibility signals.
    expect(companies.find((c) => c.name === 'Rose Botanics')!.signals).toEqual([]);
    expect(companies.find((c) => c.name === 'Pink City Naturals')!.signals.map((s) => s.type)).toContain('no_website');
    expect(glow.email).toBe('hello@glowco.in');
    expect(insights[0]).toMatchObject({ type: 'competitor_pain', points: 0 });
    expect(JSON.stringify(insights)).not.toContain('Someone');

    // Contacts: the founder from LinkedIn results and the team address from the website.
    expect(glow.contacts.map((c) => c.name).sort()).toEqual(['Glow Co team', 'Priya Shah']);
    // Each opener cites one of the company's own signals; auto mode approved only up to the cap (1).
    const withOpener = glow.contacts.filter((c) => c.opener);
    expect(withOpener.length).toBe(2);
    for (const c of withOpener) expect(glow.signals.map((s) => s.id)).toContain(c.openerSignalId);
    expect(withOpener.map((c) => c.outreachStatus).sort()).toEqual(['approved', 'draft']);

    const events = await hunts.events(orgId, created.id, 0);
    const kinds = events.events.map((e) => e.kind);
    expect(kinds[0]).toBe('plan');
    expect(kinds).toEqual(expect.arrayContaining(['thought', 'tool', 'tool_result', 'done']));
    expect(events.events.find((e) => e.tool === 'google_maps_search' && e.kind === 'tool_result')!.text).toContain('3 businesses');
    expect(JSON.stringify(events)).not.toContain('sd-test-key');

    // Every Scrapingdog call is recorded per endpoint.
    const usage = await scrapingdog.usage(orgId, { listId: created.id });
    expect(usage.byEndpoint.map((e) => e.endpoint)).toEqual(expect.arrayContaining(['google_maps', 'google', 'google_ai_mode', 'google_jobs', 'google_news', 'scrape', 'company_profile', 'google_maps_reviews']));
    expect(usage.totals.leads).toBe(3);
    expect(usage.totals.creditsPerLead).toBeGreaterThan(0);
  });

  it('approves openers only for the owner, and the cold email audience takes approved ones only', async () => {
    const [h] = await hunts.list(orgId);
    const { companies } = await hunts.companies(orgId, h.id);
    const draft = companies[0].contacts.find((c) => c.outreachStatus === 'draft')!;
    await expect(hunts.reviewOpeners({ ...owner, role: 'agent' }, h.id, [draft.id], 'approved')).rejects.toThrow('Only the owner');
    await expect(hunts.reviewOpeners(owner, h.id, [draft.id], 'approved')).resolves.toEqual({ updated: 1 });
    const after = (await hunts.brief(orgId, companies[0].id)).contacts.find((c) => c.id === draft.id)!;
    expect(after.outreachStatus).toBe('approved');
  });

  it('a second run hits the cache: no new Scrapingdog network calls for the same answers', async () => {
    const [h] = await hunts.list(orgId);
    const before = seen.length;
    await hunts.start(orgId, h.id);
    await waitDone(h.id);
    const usage = await scrapingdog.usage(orgId, { listId: h.id });
    expect(usage.totals.cacheHits).toBeGreaterThan(0);
    // Only the account-free, uncacheable or changed calls go out again; the Maps search does not.
    expect(seen.slice(before).filter((p) => p === '/google_maps').length).toBe(0);
  });

  it('a monitor run alerts on companies new in that run above the threshold', async () => {
    const [h] = await hunts.list(orgId);
    await hunts.saveMonitor(owner, h.id, { everyHours: 24, minScore: 30 });
    // Pretend Glow Co is new in the next run: clear its first-run marker so the run claims it.
    await db.update(schema.prospectCompanies).set({ firstRunId: null }).where(eq(schema.prospectCompanies.listId, h.id));
    await db.delete(schema.prospectCompanies).where(eq(schema.prospectCompanies.name, 'Glow Co'));
    await hunts.runMonitorNow(orgId, h.id);
    const done = await waitDone(h.id);
    expect(done.monitor?.lastNewCount).toBe(1);
    expect(notifications.at(-1)?.[2]).toContain('1 new hot lead');
    expect(notifications.at(-1)?.[4]).toBe('hunt_match');
  });

  it('demo mode replays a recorded hunt offline: no Scrapingdog fetch, no AI call', async () => {
    const [h] = await hunts.list(orgId);
    // Record a plain run first (the monitor run above changed the company set).
    await hunts.start(orgId, h.id);
    await waitDone(h.id);
    process.env.LEADHOOD_DEMO_MODE = 'true';
    const fetchesBefore = seen.length;
    const aiBefore = hunts.llmCalls;
    try {
      await hunts.start(orgId, h.id);
      const done = await waitDone(h.id);
      expect(done.status).toBe('ready');
      expect(seen.length).toBe(fetchesBefore);
      expect(hunts.llmCalls).toBe(aiBefore);
    } finally {
      delete process.env.LEADHOOD_DEMO_MODE;
    }
  });

  it('with no AI key, runs the fixed plan on Scrapingdog alone and writes template openers that cite a signal', async () => {
    class NoAiHunts extends HuntService {
      protected aiProvider() {
        return 'none' as const;
      }
      protected llm(): HuntLlm {
        throw new Error('no AI in this test');
      }
    }
    const noAi = new NoAiHunts(database, scrapingdog, moduleRef, undefined);
    const created = await noAi.create(owner, { query: 'D2C skincare brands in Jaipur hiring marketers', name: 'No AI hunt', maxCompanies: 10, country: TEST_COUNTRY });
    let done = await noAi.get(orgId, created.id);
    for (let i = 0; i < 200 && done.status === 'building'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      done = await noAi.get(orgId, created.id);
    }
    expect(done.status).toBe('ready');
    expect(done.hunt?.summary).toContain('Fixed plan');
    const { companies } = await noAi.companies(orgId, created.id);
    const glow = companies.find((c) => c.name === 'Glow Co')!;
    expect(glow.signals.map((s) => s.type)).toEqual(expect.arrayContaining(['hiring', 'funding', 'not_in_search', 'not_in_ai_answers']));
    const withOpener = glow.contacts.filter((c) => c.opener);
    expect(withOpener.length).toBeGreaterThan(0);
    for (const c of withOpener) expect(glow.signals.map((s) => s.id)).toContain(c.openerSignalId);
    const steps = (await noAi.events(orgId, created.id, 0)).events.map((e) => e.tool).filter(Boolean);
    expect(steps).toEqual(expect.arrayContaining(['google_maps_search', 'google_search', 'google_ai_mode', 'google_jobs', 'google_news', 'scrape_website', 'company_profile']));
  });

  it('demo mode serves cached answers only and fails a call that is not cached', async () => {
    process.env.LEADHOOD_DEMO_MODE = 'true';
    try {
      const sd = await scrapingdog.client(orgId);
      const before = seen.length;
      await expect(sd.mapsSearch('D2C skincare brands in Jaipur', { country: TEST_COUNTRY })).resolves.toMatchObject({ cached: true });
      await expect(sd.mapsSearch('never searched before', { country: TEST_COUNTRY })).rejects.toThrow('Demo mode');
      expect(seen.length).toBe(before);
    } finally {
      delete process.env.LEADHOOD_DEMO_MODE;
    }
  });
});
