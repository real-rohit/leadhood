import {
  isFundingTitle,
  profileMatches,
  aiAnswerSignals,
  auditIssues,
  competitorPainSignals,
  domainOf,
  hiringSignals,
  intentScore,
  linkedinCompanyId,
  nameKey,
  newsSignals,
  personFromLinkedinResult,
  profileSignals,
  reviewSignals,
  searchSignals,
  websiteSignals,
} from './intent.util.js';

const glow = { name: 'Glow & Co. Pvt Ltd', domain: 'glowco.in' };

describe('intent score', () => {
  it('caps each signal type and the total', () => {
    expect(intentScore([])).toBe(0);
    expect(intentScore([{ type: 'hiring', points: 15 }, { type: 'hiring', points: 15 }, { type: 'hiring', points: 15 }])).toBe(30);
    expect(intentScore([{ type: 'competitor_pain', points: 50 }])).toBe(0);
    const all = (['hiring', 'funding', 'expansion', 'weak_website', 'no_website', 'not_in_search', 'not_in_ai_answers', 'reviews_pain', 'low_rating', 'company_size'] as const).map((type) => ({ type, points: 100 }));
    expect(intentScore(all)).toBe(100);
  });

  it('normalises names and domains', () => {
    expect(nameKey('Glow & Co. Pvt Ltd')).toBe('glow');
    expect(nameKey('The Skin Story LLP')).toBe('skin story');
    expect(domainOf('https://www.GlowCo.in/shop')).toBe('glowco.in');
    expect(domainOf('glowco.in')).toBe('glowco.in');
    expect(domainOf('')).toBeNull();
  });
});

describe('signals', () => {
  it('counts growth roles at the company more, and ignores other companies', () => {
    const s = hiringSignals(
      [
        { title: 'Performance Marketing Manager', company_name: 'Glow Co', location: 'Jaipur', apply_links: [{ link: 'https://jobs.example/1' }] },
        { title: 'Warehouse Associate', company_name: 'Glow & Co', location: 'Jaipur' },
        { title: 'SEO Lead', company_name: 'Other Brand' },
      ],
      glow,
    );
    expect(s.map((x) => [x.type, x.points, x.sourceUrl])).toEqual([
      ['hiring', 15, 'https://jobs.example/1'],
      ['hiring', 8, null],
    ]);
    expect(s[0].text).toBe('Hiring: Performance Marketing Manager (Jaipur)');
  });

  it('reads funding and expansion from recent news that names the company', () => {
    const now = new Date('2026-11-30T00:00:00Z');
    const s = newsSignals(
      [
        { title: 'Glow Co raises ₹12 crore in Series A', link: 'https://news.example/a', source: { name: 'Inc42' }, date: '2 days ago' },
        { title: 'Glow Co opens new store in Pune', link: 'https://news.example/b', source: 'ET Retail', date: '2026-09-01T07:00:00.000Z' },
        { title: 'Skincare market grows 20%', link: 'https://news.example/c' },
      ],
      glow,
      now,
    );
    expect(s.map((x) => [x.type, x.points])).toEqual([
      ['funding', 25],
      ['expansion', 15],
    ]);
    expect(s[0].text).toBe('Glow Co raises ₹12 crore in Series A (Inc42, 2 days ago)');
    expect(s[1].text).toBe('Glow Co opens new store in Pune (ET Retail, 2026-09-01)');
  });

  it('does not read "raises a cup" as funding, and drops news older than a year (seen live)', () => {
    const now = new Date('2026-11-30T00:00:00Z');
    const mf = { name: 'Maverick & Farmer Coffee', domain: null };
    expect(
      newsSignals([{ title: 'Maverick & Farmer Coffee Raises a Cup to Rohan Bopanna', source: 'HospiBuz', date: '2026-10-31T08:00:00.000Z' }], mf, now)[0],
    ).toMatchObject({ type: 'news', points: 3 });
    expect(
      newsSignals([{ title: 'Maverick & Farmer Coffee launches brew sessions', date: '2023-07-27T07:00:00.000Z' }], mf, now),
    ).toEqual([]);
    expect(isFundingTitle('Blue Tokai bags $30 million in Series C')).toBe(true);
    expect(isFundingTitle('Third Wave Coffee secures ₹290 crore funding')).toBe(true);
    expect(isFundingTitle('Brand X raises the bar for coffee')).toBe(false);
    // An undated article can be read, but never as a funding or expansion moment.
    expect(newsSignals([{ title: 'Glow Co raises ₹12 crore in Series A' }], glow, now)[0]).toMatchObject({ type: 'news' });
  });

  it('turns a weak or missing website into a signal', () => {
    expect(websiteSignals(null, null)[0]).toMatchObject({ type: 'no_website', points: 15 });
    const facts: any = { url: 'https://glowco.in/', status: 200, title: '', description: '', viewport: false, h1: [], words: 80, form: false, whatsapp: false, tel: [], schemaTypes: [], images: 0, imagesWithoutAlt: 0 };
    expect(auditIssues(facts)).toEqual(expect.arrayContaining(['no page title', 'not mobile friendly (no viewport)', 'thin home page (80 words)']));
    expect(websiteSignals(facts, 'https://glowco.in/')[0]).toMatchObject({ type: 'weak_website', points: 15, sourceUrl: 'https://glowco.in/' });
    const good: any = { ...facts, title: 'Glow', description: 'd', viewport: true, h1: ['Glow'], words: 900, form: true, schemaTypes: ['Organization'] };
    expect(websiteSignals(good, 'https://glowco.in/')).toEqual([]);
  });

  it('flags a company missing from Google and from AI answers', () => {
    const serp = { organic_results: [{ title: 'Best skincare Jaipur', link: 'https://big.example' }] };
    expect(searchSignals(serp, 'skincare brands Jaipur', glow)[0]).toMatchObject({ type: 'not_in_search', points: 10 });
    expect(searchSignals({ organic_results: [{ link: 'https://www.glowco.in/' }] }, 'q', glow)).toEqual([]);
    const ai = { text_blocks: [{ snippet: 'Top brands are Minimalist and Plum.' }], references: [{ title: 'Minimalist', link: 'https://beminimalist.co' }] };
    expect(aiAnswerSignals(ai, 'skincare brands Jaipur', glow, 'google_ai_mode')[0]).toMatchObject({ type: 'not_in_ai_answers', endpoint: 'google_ai_mode' });
    expect(aiAnswerSignals({ text_blocks: [{ snippet: 'Glow Co is popular' }] }, 'q', glow, 'google_ai_overview')).toEqual([]);
  });

  it('reads a low rating and complaints, without reviewer names', () => {
    const s = reviewSignals({ rating: 3.2, reviews: 40, mapsUrl: 'https://maps.example/g' }, [
      { rating: 1, snippet: 'Delivery took three weeks and nobody answered the phone.', user: { name: 'Asha' } },
      { rating: 5, snippet: 'Great' },
    ]);
    expect(s.map((x) => x.type)).toEqual(['low_rating', 'reviews_pain']);
    expect(JSON.stringify(s)).not.toContain('Asha');
    const c = competitorPainSignals('Plum', [{ rating: 2, snippet: 'Customer support never replied to my refund request.', user: { name: 'Ravi' } }], null);
    expect(c[0]).toMatchObject({ type: 'competitor_pain', points: 0 });
    expect(JSON.stringify(c)).not.toContain('Ravi');
  });

  it('reads company size and LinkedIn ids and people', () => {
    expect(profileSignals({ company_size: '11-50 employees', industry: 'Cosmetics' }, 'https://linkedin.com/company/glowco')[0]).toMatchObject({ points: 5, text: 'LinkedIn: 11-50 employees, Cosmetics' });
    expect(profileSignals({ company_size: '10,001+ employees' }, null)[0].points).toBe(0);
    expect(linkedinCompanyId('https://in.linkedin.com/company/glow-co/about')).toBe('glow-co');
    expect(personFromLinkedinResult({ title: 'Priya Shah - Founder - Glow Co | LinkedIn', link: 'https://in.linkedin.com/in/priyashah?trk=x' })).toEqual({
      name: 'Priya Shah',
      title: 'Founder',
      url: 'https://in.linkedin.com/in/priyashah',
    });
    expect(personFromLinkedinResult({ title: 'Glow Co', link: 'https://linkedin.com/company/glow' })).toBeNull();
  });
});

describe('LinkedIn profile match', () => {
  const jaipur = { name: 'Me and Earth', domain: 'meandearth.in', address: 'C-Scheme, Jaipur, Rajasthan 302001' };
  it('takes a profile only when the domain or the city fits', () => {
    expect(profileMatches(jaipur, { company_name: 'Me and Earth', website: 'https://meandearth.in', headquarters: 'Jaipur' })).toBe(true);
    expect(profileMatches(jaipur, { company_name: 'Me and Earth', website: 'https://meandearth.com', headquarters: 'Long Island City, New York' })).toBe(false);
    expect(profileMatches({ ...jaipur, domain: null }, { company_name: 'Me and Earth', headquarters: 'Long Island City, New York City' })).toBe(false);
    expect(profileMatches({ ...jaipur, domain: null }, { company_name: 'Me and Earth', headquarters: 'Jaipur, Rajasthan' })).toBe(true);
    expect(profileMatches({ name: 'Glow Co', domain: null, address: null }, { company_name: 'Glow Co.' })).toBe(true);
    expect(profileMatches({ name: 'Glow Co', domain: null, address: null }, { company_name: 'Glowing Skin Ltd' })).toBe(false);
  });
});
