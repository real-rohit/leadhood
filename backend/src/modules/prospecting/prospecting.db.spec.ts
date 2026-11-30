import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { ProspectingService } from './prospecting.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { PROSPECTING_ERRORS, type ProspectingJob } from './prospecting.constants.js';
import { ProviderError } from './providers/provider-error.js';
import { ScrapingdogService } from './scrapingdog.service.js';
import type { ApolloClient } from './providers/apollo.client.js';
import type { ZeroBounceClient } from './providers/zerobounce.client.js';
import type { FinderDeps } from './providers/email-finder.client.js';

// Needs a migrated scratch/local DB (STATUS_TEST_DATABASE_URL), like the other *.db.spec.ts files.
// Apollo, ZeroBounce, the queue and the LinkedIn queue are fakes: no provider is ever called.
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

/** 25 people; every 5th has no email at the provider; p3 gets a guessed email, p7 a blocked one. */
const PEOPLE = Array.from({ length: 25 }, (_, i) => ({
  id: `p${i}`,
  first_name: `Person${i}`,
  last_name_obfuscated: 'X***',
  title: 'Head of Purchase',
  has_email: i % 5 !== 4,
  organization: { name: `Builder ${i}` },
}));

class TestService extends ProspectingService {
  apolloCalls = { search: 0, enrich: 0 };
  checks: string[] = [];
  failEnrichWith: ProviderError | null = null;
  protected apollo(): ApolloClient {
    return {
      search: async (_f: unknown, page: number, perPage: number) => {
        this.apolloCalls.search++;
        const people = PEOPLE.slice((page - 1) * perPage, page * perPage).map((p) => ({
          ref: p.id,
          name: `${p.first_name} ${p.last_name_obfuscated}`,
          title: p.title,
          company: p.organization.name,
          hasEmail: p.has_email,
        }));
        return { total: PEOPLE.length, people };
      },
      enrich: async (refs: string[]) => {
        this.apolloCalls.enrich++;
        if (this.failEnrichWith) throw this.failEnrichWith;
        return refs.map((ref) => {
          const n = Number(ref.slice(1));
          return {
            ref,
            name: `Person${n} Full`,
            title: 'Head of Purchase',
            company: `Builder ${n}`,
            companyDomain: `builder${n}.com`,
            city: 'Pune',
            country: 'India',
            profileUrl: n % 2 === 0 ? `https://www.linkedin.com/in/person${n}/` : null,
            email: n === 2 ? null : n === 7 ? 'blocked@builder7.com' : `person${n}@builder${n}.com`,
            providerStatus: n === 3 ? ('unknown' as const) : ('valid' as const),
          };
        });
      },
    } as unknown as ApolloClient;
  }
  fetched: string[] = [];
  protected finderDeps(): FinderDeps {
    return {
      fetchPage: async (url: string) => {
        this.fetched.push(url);
        if (url === 'https://shreebuilders.in/')
          return { finalUrl: url, status: 200, body: '<title>Shree Builders, Pune</title><h1>Shree Builders</h1><a href="/contact-us">Contact</a>' };
        if (url === 'https://shreebuilders.in/contact-us')
          return { finalUrl: url, status: 200, body: 'Write to sales@shreebuilders.in or rahul.mehta@shreebuilders.in' };
        return null;
      },
      takesMail: async (domain: string) => domain === 'shreebuilders.in',
    };
  }
  protected zeroBounce(): ZeroBounceClient {
    return {
      check: async (email: string) => {
        this.checks.push(email);
        return email.startsWith('person1@') ? 'risky' : 'valid';
      },
    } as unknown as ZeroBounceClient;
  }
}

describeDb('Prospecting (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const orgId = randomUUID();
  const owner = { organizationId: orgId, userId: null, role: 'owner' };
  const agent = { organizationId: orgId, userId: null, role: 'agent' };
  const queued: ProspectingJob[] = [];
  const queue = { add: jest.fn(async (_n: string, data: ProspectingJob) => queued.push(data)) };
  const imported: any[] = [];
  const linkedin = {
    importPeople: jest.fn(async (_o: string, _u: string, rows: any[], _source?: string) => {
      imported.push(...rows);
      return { added: rows.length, updated: 0, alreadyQueued: 0, skipped: 0 };
    }),
  };
  const leadUpdates: any[] = [];
  const leadsFake = { update: jest.fn(async (_o: string, _u: string, id: string, patch: any) => leadUpdates.push({ id, patch })) };
  const moduleRef = { get: (cls: unknown) => (cls === LeadsService ? leadsFake : linkedin) } as any;
  const scrapingdog = new ScrapingdogService(database);
  const service = new TestService(database, moduleRef, queue as any, scrapingdog);

  /** Runs queued steps until the list stops queuing. */
  const drain = async () => {
    for (let i = 0; i < 100 && queued.length; i++) await service.runStep(queued.shift()!);
  };

  beforeAll(async () => {
    await db.insert(schema.organizations).values({ id: orgId, name: 'Prospecting test', slug: `pt-${orgId.slice(0, 8)}` } as any);
    await db.insert(schema.emailSuppressions).values({ organizationId: orgId, address: 'blocked@builder7.com', reason: 'manual' } as any);
  });

  afterAll(async () => {
    await db.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
    await client.end();
  });

  it('keeps keys secret, and only the owner or an admin changes them', async () => {
    await expect(service.updateSettings(agent, { apolloApiKey: 'k' })).rejects.toThrow('Only the owner');
    const s = await service.updateSettings(owner, { apolloApiKey: 'apollo-key-1234', verifier: 'zerobounce' });
    expect(s).toMatchObject({ apolloKeySet: true, apolloKeyHint: '…1234', verifier: 'zerobounce', verifierKeySet: false, ready: false });
    expect(JSON.stringify(s)).not.toContain('apollo-key-1234');
    const [raw]: any = await db.execute(sql`select apollo_api_key from prospecting_settings where organization_id = ${orgId}`);
    expect(raw.apollo_api_key).not.toBe('apollo-key-1234');
  });

  it('keeps the Scrapingdog key secret and tests it with the free Account call', async () => {
    const s = await service.updateSettings(owner, { scrapingdogApiKey: 'sd-secret-9876', outreachMode: 'auto', autoDailyCap: 15 });
    expect(s).toMatchObject({ scrapingdogKeySet: true, scrapingdogKeyHint: '…9876', scrapingdogKeySource: 'org', outreachMode: 'auto', autoDailyCap: 15 });
    expect(JSON.stringify(s)).not.toContain('sd-secret-9876');
    await expect(service.updateSettings(owner, { outreachMode: 'spam' })).rejects.toThrow('outreachMode');
    const realFetch = global.fetch;
    const seen: string[] = [];
    global.fetch = (async (u: string) => {
      seen.push(String(u));
      return new Response(JSON.stringify({ requestLimit: 1000, requestUsed: 250, pack: 'Lite', apiKey: 'sd-secret-9876', email: 'x@y.z' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as any;
    try {
      const r = await service.testConnection(orgId, 'scrapingdog');
      expect(r).toEqual({ ok: true, source: 'org', plan: 'Lite', creditsLimit: 1000, creditsUsed: 250, creditsLeft: 750 });
      expect(JSON.stringify(r)).not.toContain('sd-secret-9876');
      expect(new URL(seen[0]).pathname).toBe('/account');
    } finally {
      global.fetch = realFetch;
    }
    await service.updateSettings(owner, { scrapingdogApiKey: '', outreachMode: 'approve' });
  });

  it('does not start without the checker key the settings ask for', async () => {
    const list = await service.createList(owner, { name: 'Pune builders', filters: { titles: 'Head of Purchase' }, maxPeople: 15 });
    await expect(service.start(orgId, list.id)).rejects.toThrow(PROSPECTING_ERRORS.noVerifierKey);
    await service.updateSettings(owner, { verifierApiKey: 'zb-key-9999' });
  });

  it('builds a list: search, enrich, check; caps people; skips blocked and saves checks', async () => {
    const preview = await service.preview(orgId, { titles: ['Head of Purchase'] }, 15);
    expect(preview).toMatchObject({ total: 25, maxPeople: 15, estimate: { enrichments: 15, emailChecks: 15 } });
    expect(preview.sample).toHaveLength(10);

    const { lists } = await service.lists(orgId);
    const id = lists[0].id;
    await service.start(orgId, id);
    await expect(service.start(orgId, id)).rejects.toThrow('already');
    await drain();

    const list = await service.getList(orgId, id);
    expect(list.status).toBe('ready');
    // 25 people, 5 without email at the provider → 20 kept, capped at 15.
    expect(list.total).toBe(15);
    expect(list.enrichCalls).toBe(15);
    expect(list.counts).toMatchObject({ no_email: 1, skipped: 1 });
    // p3 (guessed) and the rest are checked; person1 is catch-all → not usable.
    expect(service.checks).toHaveLength(13);
    expect(list.verifyCalls).toBe(13);
    expect(list.counts.invalid).toBe(1);
    expect(list.counts.verified).toBe(12);

    const { people } = await service.people(orgId, id, { stage: 'verified' });
    expect(people[0].name).toMatch(/ Full$/);
    expect((await service.people(orgId, id, { q: 'person1@' })).people[0].emailStatus).toBe('risky');
  });

  it('reuses saved checks for the same address in a second list', async () => {
    const before = service.checks.length;
    const second = await service.createList(owner, { name: 'Again', filters: { titles: 'Head of Purchase' }, maxPeople: 5 });
    await service.start(orgId, second.id);
    await drain();
    expect(service.checks.length).toBe(before);
    expect((await service.getList(orgId, second.id)).verifyCalls).toBe(0);
  });

  it('pauses on a refused key and ignores steps from an older run', async () => {
    const list = await service.createList(owner, { name: 'Bad key', filters: { titles: 'CEO' }, maxPeople: 5 });
    service.failEnrichWith = new ProviderError('bad_key', 'nope');
    await service.start(orgId, list.id);
    await drain();
    const paused = await service.getList(orgId, list.id);
    expect(paused).toMatchObject({ status: 'paused', lastError: PROSPECTING_ERRORS.apolloBadKey });

    service.failEnrichWith = null;
    await service.start(orgId, list.id);
    const stale = { ...queued[0], runId: randomUUID() };
    const calls = service.apolloCalls.enrich;
    await service.runStep(stale);
    expect(service.apolloCalls.enrich).toBe(calls);
    await drain();
    expect((await service.getList(orgId, list.id)).status).toBe('ready');
  });

  it('sends people with a profile to the LinkedIn queue once, and exports usable emails', async () => {
    const { lists } = await service.lists(orgId);
    const first = lists.find((l) => l.name === 'Pune builders')!;
    const r = await service.sendToLinkedin(owner, first.id);
    expect(r.people).toBeGreaterThan(0);
    expect(imported.every((p) => p.profileUrl?.startsWith('https://www.linkedin.com/in/'))).toBe(true);
    expect((await service.sendToLinkedin(owner, first.id)).people).toBe(0);

    const out = await service.exportCsv(orgId, first.id);
    expect(out.filename).toBe('pune-builders.csv');
    expect(out.rows).toBe(12);
    expect(out.csv.split('\n')[0]).toBe('Name,Title,Company,Website,City,Country,Email,Email status,Email from,Company email,LinkedIn,Stage');
    expect(out.csv).not.toContain('blocked@builder7.com');
  });

  it('saves people from a LinkedIn search page: new list, no duplicates, 150 a day per person, nothing to start', async () => {
    const userId = randomUUID();
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${userId}, ${'li-' + userId + '@team.test'}, 'x', 'Saver')`;
    const saver = { organizationId: orgId, userId, role: 'manager' };
    const person = (i: number) => ({ name: `Builder Owner ${i}`, headline: `Director at Shree Builders ${i}`, location: 'Pune', profileUrl: `https://www.linkedin.com/in/owner-${i}/` });
    try {
      await expect(service.saveFromLinkedin(saver, { people: [person(0)] })).rejects.toThrow('Pick a list or give a new list name.');
      const first = await service.saveFromLinkedin(saver, {
        listName: 'Pune from LinkedIn',
        people: [person(0), person(1), { name: 'LinkedIn Member', profileUrl: 'https://www.linkedin.com/in/hidden/' }],
      });
      expect(first).toMatchObject({ added: 2, invalid: 1, savedToday: 2, dailyLimit: 150 });
      // Same name → same list; a person already in it is not added again.
      const again = await service.saveFromLinkedin(saver, { listName: 'Pune from LinkedIn', people: [person(1), person(2)] });
      expect(again).toMatchObject({ listId: first.listId, added: 1, alreadyInList: 1 });
      await expect(service.saveFromLinkedin(saver, { listId: first.listId, people: Array.from({ length: 26 }, (_, i) => person(i)) })).rejects.toThrow('at most 25');
      // Daily limit: 3 saved; fill up to 150 and the rest is refused.
      for (let b = 0; b < 6; b++) {
        await service.saveFromLinkedin(saver, { listId: first.listId, people: Array.from({ length: 25 }, (_, i) => person(100 + b * 25 + i)) });
      }
      const over = await service.saveFromLinkedin(saver, { listId: first.listId, people: [person(900), person(901)] });
      expect(over).toMatchObject({ added: 0, overDailyLimit: 2, savedToday: 150 });

      const list = await service.getList(orgId, first.listId);
      expect(list).toMatchObject({ source: 'linkedin', status: 'ready', total: 150 });
      expect(list.counts.no_email).toBe(150);
      await expect(service.start(orgId, first.listId)).rejects.toThrow('nothing to start');
      expect((await service.linkedinLists(saver)).lists.map((l) => l.id)).toContain(first.listId);
      const { people } = await service.people(orgId, first.listId, { q: 'Owner 0' });
      expect(people[0]).toMatchObject({ company: 'Shree Builders 0', city: 'Pune' });

      imported.length = 0;
      linkedin.importPeople.mockClear();
      const sent = await service.sendToLinkedin(saver, first.listId);
      expect(sent.people).toBe(150);
      expect(linkedin.importPeople.mock.calls[0][3]).toBe('extension');
    } finally {
      await db.delete(schema.prospectLists).where(eq(schema.prospectLists.organizationId, orgId));
      await client`DELETE FROM users WHERE id = ${userId}`;
    }
  });

  it('finds emails for free on a LinkedIn list: published with the name, else a guess; one site lookup per company; checked when a checker is set', async () => {
    const userId = randomUUID();
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${userId}, ${'ef-' + userId + '@team.test'}, 'x', 'Finder')`;
    const saver = { organizationId: orgId, userId, role: 'manager' };
    try {
      const saved = await service.saveFromLinkedin(saver, {
        listName: 'Find emails test',
        people: [
          { name: 'Rahul Mehta', headline: 'Director at Shree Builders', profileUrl: 'https://www.linkedin.com/in/rahul-m/' },
          { name: 'Asha Patel', headline: 'Head of Purchase at Shree Builders', profileUrl: 'https://www.linkedin.com/in/asha-p/' },
          { name: 'Ravi Kumar', headline: 'Owner at Nowhere Traders', profileUrl: 'https://www.linkedin.com/in/ravi-k/' },
        ],
      });
      const apolloList = await service.createList(saver, { name: 'Apollo list', filters: { titles: 'CEO' } });
      await expect(service.findEmails(orgId, apolloList.id)).rejects.toThrow('lists saved from LinkedIn');
      service.fetched = [];
      service.checks = [];
      await service.findEmails(orgId, saved.listId);
      await drain();

      const list = await service.getList(orgId, saved.listId);
      expect(list.status).toBe('ready');
      const { people } = await service.people(orgId, saved.listId);
      const by = (n: string) => people.find((p) => p.name === n)!;
      expect(by('Rahul Mehta')).toMatchObject({ email: 'rahul.mehta@shreebuilders.in', emailSource: 'website', companyEmail: 'sales@shreebuilders.in', companyDomain: 'shreebuilders.in' });
      expect(by('Asha Patel')).toMatchObject({ email: 'asha.patel@shreebuilders.in', emailSource: 'guess', companyEmail: 'sales@shreebuilders.in' });
      expect(by('Ravi Kumar')).toMatchObject({ email: null, stage: 'no_email' });
      // This org has ZeroBounce set (earlier test): both found emails were checked afterwards.
      expect(service.checks.sort()).toEqual(['asha.patel@shreebuilders.in', 'rahul.mehta@shreebuilders.in']);
      expect(by('Asha Patel')).toMatchObject({ emailStatus: 'valid', stage: 'verified' });
      // Shree Builders' site was read once for both people (home + contact), never per person.
      expect(service.fetched.filter((u) => u.startsWith('https://shreebuilders.in/'))).toEqual([
        'https://shreebuilders.in/',
        'https://shreebuilders.in/contact-us',
      ]);
      // Tried once: running it again reads nothing.
      service.fetched = [];
      await service.findEmails(orgId, saved.listId);
      await drain();
      expect(service.fetched).toEqual([]);
    } finally {
      await db.delete(schema.prospectLists).where(eq(schema.prospectLists.organizationId, orgId));
      await client`DELETE FROM users WHERE id = ${userId}`;
    }
  });

  it('saves the email a LinkedIn connection shares under Contact info, only for people Leadhood has', async () => {
    const userId = randomUUID();
    const leadId = randomUUID();
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${userId}, ${'ci-' + userId + '@team.test'}, 'x', 'Seller')`;
    const seller = { organizationId: orgId, userId, role: 'manager' };
    try {
      const saved = await service.saveFromLinkedin(seller, {
        listName: 'Contact info test',
        people: [{ name: 'Meera Kulkarni', headline: 'Owner at Kulkarni Infra', profileUrl: 'https://www.linkedin.com/in/meera-k/' }],
      });
      await db.insert(schema.leads).values({ id: leadId, organizationId: orgId, name: 'Meera Kulkarni', phone: '9876500000' } as any);
      await db.insert(schema.linkedinTargets).values({
        organizationId: orgId, name: 'Meera Kulkarni', source: 'extension', profileSlug: 'meera-k',
        profileUrl: 'https://www.linkedin.com/in/meera-k/', status: 'accepted', leadId,
      } as any);

      const r = await service.saveLinkedinContact(seller, {
        profileUrl: 'https://www.linkedin.com/in/Meera-K/overlay/contact-info/',
        emails: ['Meera@KulkarniInfra.in'],
        phones: ['+91 98765 43210'],
      });
      expect(r).toMatchObject({ known: true, email: 'meera@kulkarniinfra.in', phone: '+919876543210', prospectsUpdated: 1, leadUpdated: ['email'] });
      // The lead had a phone already: only the empty email is filled.
      expect(leadUpdates).toEqual([{ id: leadId, patch: { email: 'meera@kulkarniinfra.in' } }]);
      const { people } = await service.people(orgId, saved.listId);
      expect(people[0]).toMatchObject({ email: 'meera@kulkarniinfra.in', emailSource: 'linkedin', emailStatus: 'valid', stage: 'verified' });

      const unknown = await service.saveLinkedinContact(seller, { profileUrl: 'https://www.linkedin.com/in/nobody-here/', emails: ['x@y.in'] });
      expect(unknown).toMatchObject({ known: false, prospectsUpdated: 0, leadUpdated: [] });
      await expect(service.saveLinkedinContact(seller, { profileUrl: 'https://example.com/x' })).rejects.toThrow('profile link');
    } finally {
      await db.delete(schema.linkedinTargets).where(eq(schema.linkedinTargets.organizationId, orgId));
      await db.delete(schema.leads).where(eq(schema.leads.id, leadId));
      await db.delete(schema.prospectLists).where(eq(schema.prospectLists.organizationId, orgId));
      await client`DELETE FROM users WHERE id = ${userId}`;
    }
  });
});
