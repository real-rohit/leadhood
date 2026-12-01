import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { ProspectingService } from './prospecting.service.js';
import { ScrapingdogService } from './scrapingdog.service.js';
import { ResearchService } from './research.service.js';
import { PROSPECTING_ERRORS, type ProspectingJob } from './prospecting.constants.js';
import { LeadsService } from '../leads/leads.service.js';
import { LinkedinOutreachService } from '../social/linkedin-outreach/linkedin-outreach.service.js';
import { prospectReplyChannel } from '../email-marketing/utils/prospect-reply-channel.util.js';

// Needs a migrated scratch/local DB (STATUS_TEST_DATABASE_URL), like the other *.db.spec.ts files.
// The AI (target profile and Google-grounded search) and the queue are fakes.
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('AI prospect research (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const orgId = randomUUID();
  const owner = { organizationId: orgId, userId: null, role: 'owner' };
  const queued: ProspectingJob[] = [];
  const queue = { add: jest.fn(async (_n: string, data: ProspectingJob) => queued.push(data)) };
  const prompts: string[] = [];
  let searchFails = false;

  // Each search answers 3 companies for its city; "Hyderabad" pharma and food overlap on one.
  const fakeAi = {
    generateStructured: jest.fn(async (_o: string, _op: string, prompt: string) => prompt.startsWith('Seller:') ? ({
      openers: [...prompt.matchAll(/- id ([0-9a-f-]{36}): (.*)/g)].map((m) => ({
        id: m[1],
        opener: m[2].startsWith('the purchase team')
          ? 'Hi team, your new Hyderabad plant will need steady process water supply.'
          : m[2].includes('Managing Director')
            ? 'See https://example.com'
            : `Your plant in Hyderabad runs on process water, so ${m[2].split(',')[0]} may want a second supplier.`,
      })),
    }) : prompt.startsWith('Company:') ? ({
      people: [
        { name: 'Ravi Kumar', title: 'Managing Director', email: '', linkedin: '' },
        { name: 'Anita Rao', title: 'Head - Procurement', email: '', linkedin: '' },
        { name: 'Our Team', title: '', email: '', linkedin: '' },
      ],
      purchaseEmail: '',
      generalEmail: '',
    }) : ({
      country: 'India',
      industries: ['Pharmaceuticals', 'Food processing'],
      companyTypes: ['Manufacturer'],
      companySize: '200-5000 staff',
      cities: ['Hyderabad', 'Ahmedabad'],
      buyerTitles: ['Head of Procurement', 'Plant Head'],
      keywords: ['process water'],
      exclude: ['water filter distributors'],
    })),
    generateGroundedText: jest.fn(async (_o: string, _op: string, prompt: string) => {
      prompts.push(prompt);
      if (searchFails) throw new Error('Gemini API key required for web search');
      if (prompt.startsWith('Who at')) {
        return {
          text: '[{"name": "Suresh Iyer", "title": "Purchase Manager", "source_url": "https://in.linkedin.com/in/suresh-iyer"}]',
          sources: [{ title: 'Suresh Iyer - Purchase Manager', url: 'https://in.linkedin.com/in/suresh-iyer' }],
          model: 'gemini-test',
        };
      }
      const city = /in (\w+), India/.exec(prompt)?.[1] ?? 'India';
      const industry = /in "([^"]+)"/.exec(prompt)?.[1] ?? 'x';
      const rows = [1, 2, 3].map((i) => ({
        name: `${city} ${industry} Co ${i} Pvt Ltd`,
        website: `${city}${industry}${i}.in`.toLowerCase().replace(/\s+/g, ''),
        city,
        fit: 90 - i * 10,
        reason: `Plant in ${city} uses process water.`,
      }));
      if (city === 'Hyderabad' && industry === 'Food processing') rows[0] = { ...rows[0], name: 'Hyderabad Pharmaceuticals Co 1 Private Limited' };
      return {
        text: '```json\n' + JSON.stringify(rows) + '\n```',
        sources: [{ title: `${city} ${industry} Co 1 opens new plant`, url: `https://news.example.com/${city}-${industry}`.replace(/\s+/g, '-') }],
        model: 'gemini-test',
      };
    }),
  };

  let research: ResearchService;
  const queuedLinkedin: any[] = [];
  const linkedinFake = {
    importPeople: jest.fn(async (_o: string, _u: string, rows: any[], source: string) => {
      queuedLinkedin.push(...rows.map((r) => ({ ...r, source })));
      return { added: rows.length, updated: 0, alreadyQueued: 0, skipped: 0 };
    }),
  };
  const leadsFake = {
    create: jest.fn(async (organizationId: string, _u: string | null, dto: any) => {
      const [row] = await db
        .insert(schema.leads)
        .values({ organizationId, name: dto.name, email: dto.email, company: dto.company, source: dto.source, customerData: dto.customerData } as any)
        .returning({ id: schema.leads.id });
      return row;
    }),
  };
  const moduleRef = {
    get: (cls: unknown) =>
      cls === ResearchService ? research : cls === LeadsService ? leadsFake : cls === LinkedinOutreachService ? linkedinFake : {},
  } as any;
  const hunterChecks: string[] = [];
  class TestProspecting extends ProspectingService {
    protected hunter() {
      return {
        check: async (email: string) => {
          hunterChecks.push(email);
          if (email.startsWith('ravi.')) return 'opted_out' as const;
          return email.startsWith('purchase@') ? ('valid' as const) : ('risky' as const);
        },
      } as any;
    }
  }
  const prospecting = new TestProspecting(database, moduleRef, queue as any, new ScrapingdogService(database));
  const fetched: string[] = [];
  const SITE = 'https://hyderabadpharmaceuticals1.in/';
  class TestResearch extends ResearchService {
    protected ai() {
      return fakeAi as any;
    }
    protected finderDeps() {
      return {
        fetchPage: async (u: string) => {
          fetched.push(u);
          if (u === SITE) return { finalUrl: u, status: 200, body: '<h1>Hyderabad Pharmaceuticals</h1><a href="/leadership">Leadership</a><a href="/vendor-registration">Vendors</a>' };
          if (u === SITE + 'leadership') return { finalUrl: u, status: 200, body: '<p>Ravi Kumar, Managing Director</p><p>Anita Rao, Head - Procurement</p>' };
          if (u === SITE + 'vendor-registration') return { finalUrl: u, status: 200, body: '<p>New suppliers write to purchase@hyderabadpharmaceuticals1.in</p><a href="tel:+91%2040%201234%205678">Call</a>' };
          return null;
        },
        takesMail: async (d: string) => d === 'hyderabadpharmaceuticals1.in',
      };
    }
  }
  research = new TestResearch(database, moduleRef, prospecting);

  const drain = async () => {
    for (let i = 0; i < 50 && queued.length; i++) await prospecting.runStep(queued.shift()!);
  };

  beforeAll(async () => {
    await db.insert(schema.organizations).values({ id: orgId, name: 'Research test', slug: `rs-${orgId.slice(0, 8)}` } as any);
    await db.insert(schema.businessProfiles).values({ organizationId: orgId, companyName: 'AquaPure SG', industry: 'Water treatment' } as any);
  });

  afterAll(async () => {
    await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
    await client.end();
  });

  let listId = '';

  it('drafts a target profile from the goal and the business profile', async () => {
    await expect(research.draftTarget(orgId, 'filters')).rejects.toThrow('Say in a sentence');
    const d = await research.draftTarget(orgId, 'We are a Singapore maker of industrial water filters; we want buyers in India.');
    expect(d.brief).toMatchObject({ country: 'India', industries: ['Pharmaceuticals', 'Food processing'], buyerTitles: ['Head of Procurement', 'Plant Head'] });
    expect(d.searches).toBe(4);
    const prompt = (fakeAi.generateStructured.mock.calls[0] as any[])[2] as string;
    expect(prompt).toContain('Seller: AquaPure SG (Water treatment)');

    const list = await research.createList(owner, { name: 'India plants', brief: d.brief, maxCompanies: 10 });
    listId = list.id;
    expect(list).toMatchObject({ source: 'research', status: 'draft', maxPeople: 10, companies: { found: 0 } });
  });

  it('searches city × industry until the company cap, without duplicates, keeping the evidence', async () => {
    await prospecting.start(orgId, listId);
    await drain();
    const list = await prospecting.getList(orgId, listId);
    expect(list.status).toBe('ready');
    // 3 per search: Hyderabad pharma 3, Ahmedabad pharma 3, Hyderabad food 2 new (1 duplicate), Ahmedabad food 2 (cap 10).
    expect(list.companies).toMatchObject({ found: 10 });
    expect(prompts).toHaveLength(4);
    expect(prompts[2]).toMatch(/do not repeat\): .*Hyderabad Pharmaceuticals Co 1 Pvt Ltd/);
    const { companies } = await research.companies(orgId, listId);
    expect(companies[0]).toMatchObject({ fitScore: 80, status: 'found', country: 'India' });
    const top = companies.find((c) => c.name === 'Hyderabad Pharmaceuticals Co 1 Pvt Ltd')!;
    expect(top.evidence.map((e) => e.url)).toEqual(['https://hyderabadpharmaceuticals1.in/', 'https://news.example.com/Hyderabad-Pharmaceuticals']);
  });

  it('lets the owner approve or reject companies', async () => {
    const { companies } = await research.companies(orgId, listId, { minFit: 80 });
    // One fit-80 company per search; the Hyderabad food one was the duplicate.
    expect(companies.length).toBe(3);
    await expect(research.review(orgId, listId, [], 'approved')).rejects.toThrow('at least one');
    expect(await research.review(orgId, listId, companies.map((c) => c.id), 'approved')).toEqual({ updated: 3, status: 'approved' });
    expect((await prospecting.getList(orgId, listId)).companies).toMatchObject({ found: 7, approved: 3 });
  });

  it('finds decision makers at approved companies: from the site, else by web search; best buyer first', async () => {
    await expect(research.findPeople(orgId, (await research.createList(owner, { name: 'Empty', brief: (await prospecting.getList(orgId, listId)).brief })).id)).rejects.toThrow('Approve at least one company first.');
    const before = prompts.length;
    await research.findPeople(orgId, listId);
    await drain();
    const list = await prospecting.getList(orgId, listId);
    expect(list).toMatchObject({ status: 'ready', companies: { approved: 0, researched: 3 } });

    const { people } = await prospecting.people(orgId, listId);
    const site = people.filter((p) => p.companyDomain === 'hyderabadpharmaceuticals1.in');
    // The procurement head first; the team "name" dropped; emails guessed (the domain takes mail).
    expect(site.filter((p) => !p.team).map((p) => [p.name, p.roleMatch])).toEqual([['Anita Rao', 100], ['Ravi Kumar', 40]]);
    // R3: the purchase team's published address is a contact of its own, ranked as a buyer.
    const team = site.find((p) => p.team)!;
    expect(team).toMatchObject({
      name: 'Purchase team',
      email: 'purchase@hyderabadpharmaceuticals1.in',
      emailSource: 'website',
      stage: 'enriched',
      sourceUrl: SITE + 'vendor-registration',
    });
    expect(team.roleMatch).toBeGreaterThanOrEqual(60);
    expect(site.find((p) => p.name === 'Anita Rao')).toMatchObject({
      email: 'anita.rao@hyderabadpharmaceuticals1.in',
      emailSource: 'guess',
      emailStatus: 'unknown',
      stage: 'enriched',
      companyEmail: 'purchase@hyderabadpharmaceuticals1.in',
      sourceUrl: SITE + 'leadership',
    });
    // Companies without a site: the web search found their buyer, with the page (here LinkedIn).
    const searched = people.filter((p) => p.name === 'Suresh Iyer');
    expect(searched).toHaveLength(2);
    expect(searched[0]).toMatchObject({ roleMatch: 100, profileUrl: 'https://www.linkedin.com/in/suresh-iyer/', email: null, stage: 'no_email' });
    // The site's company had its buyer on the site: no web search for it.
    const searches = prompts.slice(before).filter((p) => p.startsWith('Who at'));
    expect(searches).toHaveLength(2);
    expect(searches.some((p) => p.includes('hyderabadpharmaceuticals1.in'))).toBe(false);
    const { companies } = await research.companies(orgId, listId, { status: 'researched' });
    expect(companies.find((c) => c.domain === 'hyderabadpharmaceuticals1.in')).toMatchObject({
      purchaseEmail: 'purchase@hyderabadpharmaceuticals1.in',
      phone: '+91 40 1234 5678',
    });
    expect(fetched.filter((u) => u.startsWith(SITE))).toEqual([SITE, SITE + 'leadership', SITE + 'vendor-registration']);
  });

  it('checks the unchecked emails with Hunter (R3); opted-out addresses are dropped', async () => {
    await expect(prospecting.checkEmails(orgId, listId)).rejects.toThrow(PROSPECTING_ERRORS.noChecker);
    await prospecting.updateSettings(owner, { verifier: 'hunter', verifierApiKey: 'test-hunter-key' });
    const before = (await prospecting.getList(orgId, listId)).counts.enriched;
    expect(before).toBe(3);
    await prospecting.checkEmails(orgId, listId);
    expect((await prospecting.getList(orgId, listId)).phase).toBe('check');
    await drain();
    const list = await prospecting.getList(orgId, listId);
    expect(list).toMatchObject({ status: 'ready', verifyCalls: 3, counts: { enriched: 0, verified: 1, invalid: 1, skipped: 1 } });
    const { people } = await prospecting.people(orgId, listId);
    expect(people.find((p) => p.team)).toMatchObject({ stage: 'verified', emailStatus: 'valid' });
    expect(people.find((p) => p.name === 'Ravi Kumar')).toMatchObject({ stage: 'skipped', email: null });
    expect(hunterChecks.sort()).toEqual([
      'anita.rao@hyderabadpharmaceuticals1.in',
      'purchase@hyderabadpharmaceuticals1.in',
      'ravi.kumar@hyderabadpharmaceuticals1.in',
    ]);
    await expect(prospecting.checkEmails(orgId, listId)).rejects.toThrow(PROSPECTING_ERRORS.nothingToCheck);
  });

  it('writes a personal opening line per contact from what research found (R4)', async () => {
    const calls = fakeAi.generateStructured.mock.calls.length;
    await research.writeOpeners(orgId, listId);
    expect((await prospecting.getList(orgId, listId)).phase).toBe('openers');
    await drain();
    expect((await prospecting.getList(orgId, listId)).status).toBe('ready');
    const prompts = fakeAi.generateStructured.mock.calls.slice(calls).map((c: any[]) => c[2] as string);
    // One call per company with contacts still usable; the skipped contact (opted out) is left out.
    const site = prompts.find((p) => p.includes('Hyderabad Pharmaceuticals Co 1'))!;
    expect(site).toContain('Seller: AquaPure SG');
    expect(site).toContain('Why they fit: Plant in Hyderabad uses process water.');
    expect(site).toContain('the purchase team (a shared address)');
    expect(site).not.toContain('Ravi Kumar');
    const { people } = await prospecting.people(orgId, listId);
    // The greeting the AI added is cut; a line with a link is dropped ('' = tried).
    expect(people.find((p) => p.team)?.opener).toBe('Your new Hyderabad plant will need steady process water supply.');
    expect(people.find((p) => p.name === 'Suresh Iyer')?.opener).toMatch(/^Your plant in Hyderabad runs on process water, so Suresh Iyer/);
    // Not usable emails (here Anita's, judged risky) get no line.
    expect(people.find((p) => p.name === 'Anita Rao')?.opener).toBeNull();
    await expect(research.writeOpeners(orgId, listId)).rejects.toThrow('already has an opening line');

    const suresh = people.find((p) => p.name === 'Suresh Iyer')!;
    await expect(prospecting.updateOpener(orgId, suresh.id, 'See www.x.com')).rejects.toThrow('without links');
    expect((await prospecting.updateOpener(orgId, suresh.id, '  Your Hyderabad plant expanded this year.  ')).opener).toBe('Your Hyderabad plant expanded this year.');
  });

  it('sends research contacts to the LinkedIn queue with why they fit and their opening line', async () => {
    await prospecting.sendToLinkedin(owner, listId);
    const suresh = queuedLinkedin.find((r) => r.name === 'Suresh Iyer');
    expect(suresh.source).toBe('research');
    expect(suresh.notes).toContain('Why them: Plant in');
  });

  it('turns a reply to a cold email into a lead with what research found (R4)', async () => {
    prospectReplyChannel.set((r) => prospecting.leadFromReply(r));
    const reply = {
      organizationId: orgId,
      prospectListId: listId,
      email: 'PURCHASE@hyderabadpharmaceuticals1.in',
      campaignName: 'Water filters',
      snippet: 'Send us your price list.',
    };
    expect(await prospectReplyChannel.emit({ ...reply, email: 'nobody@x.in' })).toBeNull();
    const leadId = await prospectReplyChannel.emit(reply);
    expect(leadId).toBeTruthy();
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, leadId!));
    expect(lead).toMatchObject({ name: 'Hyderabad Pharmaceuticals Co 1 Pvt Ltd purchase team', email: 'purchase@hyderabadpharmaceuticals1.in', source: 'email' });
    expect((lead.customerData as any).prospecting).toMatchObject({ reply: 'Send us your price list.', whyThem: 'Plant in Hyderabad uses process water.', companyPhone: '+91 40 1234 5678' });
    // A second reply joins the same lead.
    expect(await prospectReplyChannel.emit(reply)).toBe(leadId);
    expect(leadsFake.create).toHaveBeenCalledTimes(1);
    const { people } = await prospecting.people(orgId, listId);
    expect(people.find((p) => p.team)).toMatchObject({ leadId });
    expect(people.find((p) => p.team)?.repliedAt).toBeTruthy();
    prospectReplyChannel.set(null);
  });

  it('pauses with a reason when the web search does not work', async () => {
    const other = await research.createList(owner, { name: 'Second', brief: (await prospecting.getList(orgId, listId)).brief, maxCompanies: 5 });
    searchFails = true;
    await prospecting.start(orgId, other.id);
    await drain();
    expect(await prospecting.getList(orgId, other.id)).toMatchObject({ status: 'paused', lastError: PROSPECTING_ERRORS.researchFailed });
    searchFails = false;
    await prospecting.start(orgId, other.id);
    await drain();
    expect((await prospecting.getList(orgId, other.id)).companies?.found).toBe(5);
  });
});
