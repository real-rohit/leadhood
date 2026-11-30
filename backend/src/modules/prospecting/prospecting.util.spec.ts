import {
  apolloSearchQuery,
  cleanDomain,
  cleanEmail,
  cleanFilters,
  cleanLinkedinUrl,
  costEstimate,
  enrichedFromApollo,
  hasAnyFilter,
  isUsable,
  keyHint,
  mapApolloEmailStatus,
  mapZeroBounceStatus,
  searchPersonFromApollo,
  toCsv,
  cleanLinkedinPerson,
  companyFromHeadline,
} from './prospecting.util.js';
import { ApolloClient } from './providers/apollo.client.js';
import { ZeroBounceClient } from './providers/zerobounce.client.js';
import { ProviderError } from './providers/provider-error.js';

const fakeFetch = (status: number, body: unknown) => {
  const calls: { url: string; init: any }[] = [];
  const fn = (async (url: string, init: any) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    };
  }) as unknown as typeof fetch;
  return { fn, calls };
};

describe('prospecting filters', () => {
  it('keeps known values, splits text, dedupes and drops unknown ranges / seniorities', () => {
    const f = cleanFilters({
      titles: 'Purchase Head, purchase head\nDirector',
      seniorities: ['director', 'wizard'],
      employeeRanges: ['51,100', '3,7'],
      companyDomains: ['https://www.Acme.com/about', 'not a domain'],
      keywords: '  marble  ',
      junk: 'x',
    });
    expect(f).toEqual({
      titles: ['Purchase Head', 'Director'],
      seniorities: ['director'],
      employeeRanges: ['51,100'],
      companyDomains: ['acme.com'],
      keywords: 'marble',
    });
    expect(hasAnyFilter(f)).toBe(true);
    expect(hasAnyFilter(cleanFilters({ titles: '  ', seniorities: ['wizard'] }))).toBe(false);
  });

  it('builds the Apollo search query with array params and a capped page size', () => {
    const q = new URLSearchParams(
      apolloSearchQuery({ titles: ['CEO'], locations: ['Pune, India'], keywords: 'tiles' }, 2, 500),
    );
    expect(q.getAll('person_titles[]')).toEqual(['CEO']);
    expect(q.get('include_similar_titles')).toBe('true');
    expect(q.getAll('person_locations[]')).toEqual(['Pune, India']);
    expect(q.get('q_keywords')).toBe('tiles');
    expect(q.get('page')).toBe('2');
    expect(q.get('per_page')).toBe('100');
  });
});

describe('prospecting provider rows', () => {
  it('reads a search person (hidden last name, has_email)', () => {
    expect(
      searchPersonFromApollo({
        id: 'a1',
        first_name: 'Asha',
        last_name_obfuscated: 'Pa***l',
        title: 'Head of Purchase',
        has_email: true,
        organization: { name: 'Acme Builders' },
      }),
    ).toEqual({ ref: 'a1', name: 'Asha Pa***l', title: 'Head of Purchase', company: 'Acme Builders', hasEmail: true });
    expect(searchPersonFromApollo({ first_name: 'No id' })).toBeNull();
  });

  it('reads an enriched person and maps the provider email status', () => {
    const p = enrichedFromApollo({
      id: 'a1',
      first_name: 'Asha',
      last_name: 'Patel',
      email: 'Asha@Acme.com',
      email_status: 'verified',
      linkedin_url: 'http://www.linkedin.com/in/Asha-Patel-12',
      city: 'Pune',
      country: 'India',
      organization: { name: 'Acme', primary_domain: 'acme.com' },
    });
    expect(p).toMatchObject({
      name: 'Asha Patel',
      email: 'asha@acme.com',
      providerStatus: 'valid',
      profileUrl: 'https://www.linkedin.com/in/asha-patel-12/',
      companyDomain: 'acme.com',
    });
    expect(enrichedFromApollo({ id: 'b', email: null })?.providerStatus).toBe('invalid');
    expect(mapApolloEmailStatus('extrapolated')).toBe('unknown');
    expect(mapApolloEmailStatus('unavailable')).toBe('invalid');
  });

  it('maps ZeroBounce statuses and decides what is usable', () => {
    expect(mapZeroBounceStatus('valid')).toBe('valid');
    expect(mapZeroBounceStatus('catch-all')).toBe('risky');
    expect(mapZeroBounceStatus('spamtrap')).toBe('invalid');
    expect(mapZeroBounceStatus('unknown')).toBe('unknown');
    expect(isUsable('valid', false)).toBe(true);
    expect(isUsable('risky', false)).toBe(false);
    expect(isUsable('risky', true)).toBe(true);
    expect(isUsable('unknown', true)).toBe(false);
  });

  it('cleans emails, links and domains', () => {
    expect(cleanEmail(' A@B.co ')).toBe('a@b.co');
    expect(cleanEmail('nope')).toBeNull();
    expect(cleanLinkedinUrl('https://in.linkedin.com/in/raj?x=1')).toBe('https://www.linkedin.com/in/raj/');
    expect(cleanLinkedinUrl('https://linkedin.com/company/x')).toBeNull();
    expect(cleanDomain('acme')).toBeNull();
  });

  it('hides keys, estimates cost and writes safe CSV', () => {
    expect(keyHint('abcdef123456')).toBe('…3456');
    expect(keyHint(null)).toBeNull();
    expect(costEstimate(50, 'none')).toEqual({ enrichments: 50, emailChecks: 0 });
    expect(costEstimate(50, 'zerobounce')).toEqual({ enrichments: 50, emailChecks: 50 });
    expect(toCsv(['a', 'b'], [['=1+1', 'x,"y"']])).toBe('a,b\n\'=1+1,"x,""y"""\n');
  });
});

describe('ApolloClient', () => {
  it('searches with the key header and reads total + people', async () => {
    const { fn, calls } = fakeFetch(200, {
      total_entries: 42,
      people: [{ id: 'p1', first_name: 'Ravi', last_name_obfuscated: 'S***h', has_email: true }],
    });
    const out = await new ApolloClient('key-1', fn).search({ titles: ['CEO'] }, 1, 10);
    expect(out.total).toBe(42);
    expect(out.people[0]).toMatchObject({ ref: 'p1', name: 'Ravi S***h' });
    expect(calls[0].url).toContain('/mixed_people/api_search?');
    expect(calls[0].init.headers['x-api-key']).toBe('key-1');
  });

  it('enriches by id without personal emails or phones', async () => {
    const { fn, calls } = fakeFetch(200, { matches: [{ id: 'p1', name: 'Ravi Shah', email: 'ravi@x.com', email_status: 'verified' }] });
    const out = await new ApolloClient('k', fn).enrich(['p1', 'p2']);
    expect(out).toHaveLength(1);
    expect(calls[0].url).toContain('reveal_personal_emails=false');
    expect(calls[0].url).toContain('reveal_phone_number=false');
    expect(JSON.parse(calls[0].init.body)).toEqual({ details: [{ id: 'p1' }, { id: 'p2' }] });
  });

  it('turns HTTP errors into codes', async () => {
    await expect(new ApolloClient('k', fakeFetch(401, 'no').fn).search({}, 1, 1)).rejects.toMatchObject({ code: 'bad_key' });
    await expect(new ApolloClient('k', fakeFetch(429, 'slow').fn).search({}, 1, 1)).rejects.toMatchObject({ code: 'rate_limited' });
    await expect(new ApolloClient('k', fakeFetch(422, 'insufficient credits').fn).enrich(['a'])).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('ZeroBounceClient', () => {
  it('maps the status and the in-body errors', async () => {
    expect(await new ZeroBounceClient('k', fakeFetch(200, { status: 'catch-all' }).fn).check('a@b.co')).toBe('risky');
    await expect(
      new ZeroBounceClient('k', fakeFetch(200, { error: 'Invalid API Key or your account ran out of credits' }).fn).check('a@b.co'),
    ).rejects.toMatchObject({ code: 'bad_key' });
  });
});

describe('people saved from LinkedIn', () => {
  it('keeps name, headline, company and place, keyed by the profile', () => {
    expect(
      cleanLinkedinPerson({
        name: ' Asha  Patel ',
        headline: 'Head of Purchase at Shree Builders | Pune',
        location: 'Pune, Maharashtra, India',
        profileUrl: 'https://www.linkedin.com/in/Asha-Patel-12?miniProfileUrn=x',
      }),
    ).toEqual({
      ref: 'li:asha-patel-12',
      name: 'Asha Patel',
      title: 'Head of Purchase at Shree Builders | Pune',
      company: 'Shree Builders',
      city: 'Pune, Maharashtra, India',
      profileUrl: 'https://www.linkedin.com/in/asha-patel-12/',
    });
  });

  it('skips hidden members and rows without a profile link', () => {
    expect(cleanLinkedinPerson({ name: 'LinkedIn Member', profileUrl: 'https://www.linkedin.com/in/x/' })).toBeNull();
    expect(cleanLinkedinPerson({ name: 'Ravi', profileUrl: 'https://www.linkedin.com/company/x/' })).toBeNull();
  });

  it('reads the company from "… at …" or "… @ …"', () => {
    expect(companyFromHeadline('Director @ Acme Stones – marble and granite')).toBe('Acme Stones');
    expect(companyFromHeadline('Founder')).toBeNull();
  });
});
