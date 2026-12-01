import {
  LINKEDIN_DEFAULTS,
  NOTE_MAX,
  cleanLinkedinMessages,
  cleanLinkedinNotes,
  cleanPersonRow,
  cleanProfileLink,
  limitReached,
  linkedinPersonPrompt,
  linkedinSearchUrl,
  mergeLinkedinSettings,
  readLinkedinSettings,
  startOfIndiaDay,
} from './linkedin-outreach.util';

describe('cleanProfileLink', () => {
  it('makes one clean link per profile', () => {
    expect(cleanProfileLink('https://in.linkedin.com/in/Ravi-Shah-12ab/?trk=public')).toEqual({
      url: 'https://www.linkedin.com/in/ravi-shah-12ab/',
      slug: 'ravi-shah-12ab',
    });
    expect(cleanProfileLink('linkedin.com/in/ravi-shah-12ab')?.slug).toBe('ravi-shah-12ab');
    expect(cleanProfileLink('https://www.linkedin.com/in/ravi-shah-12ab/details/experience/')?.slug).toBe(
      'ravi-shah-12ab',
    );
  });

  it('refuses company pages, posts and other sites', () => {
    expect(cleanProfileLink('https://www.linkedin.com/company/dlf/')).toBeNull();
    expect(cleanProfileLink('https://www.linkedin.com/feed/update/urn:li:activity:1/')).toBeNull();
    expect(cleanProfileLink('https://evil.com/in/ravi')).toBeNull();
    expect(cleanProfileLink('https://notlinkedin.com/in/ravi')).toBeNull();
    expect(cleanProfileLink('')).toBeNull();
    expect(cleanProfileLink(42)).toBeNull();
  });
});

describe('settings', () => {
  it('defaults and clamps to LinkedIn-safe limits', () => {
    expect(readLinkedinSettings(undefined)).toEqual(LINKEDIN_DEFAULTS);
    const s = readLinkedinSettings({ dailyLimit: 99, weeklyLimit: 500, pauseSeconds: 1, createLeads: false });
    expect(s).toMatchObject({ dailyLimit: 30, weeklyLimit: 100, pauseSeconds: 20, createLeads: false });
  });

  it('keeps the weekly limit at least the daily limit', () => {
    expect(readLinkedinSettings({ dailyLimit: 25, weeklyLimit: 10 }).weeklyLimit).toBe(25);
  });

  it('a partial update changes only the given keys', () => {
    const saved = { dailyLimit: 15, weeklyLimit: 60, guidance: 'Makrana marble' };
    const next = mergeLinkedinSettings(saved, { pauseSeconds: 90 });
    expect(next).toMatchObject({ dailyLimit: 15, weeklyLimit: 60, pauseSeconds: 90, guidance: 'Makrana marble' });
  });
});

describe('cleanPersonRow', () => {
  it('reads loose CSV / Apollo column names', () => {
    const p = cleanPersonRow({
      'First Name': 'Ravi',
      'Last Name': 'Shah',
      Title: 'Director',
      'Company Name': 'Shah Builders',
      City: 'Ahmedabad',
      'Person Linkedin Url': 'http://www.linkedin.com/in/ravishah',
    }, 'apollo');
    expect(p).toMatchObject({
      name: 'Ravi Shah',
      title: 'Director',
      company: 'Shah Builders',
      city: 'Ahmedabad',
      source: 'apollo',
      profile: { slug: 'ravishah' },
    });
  });

  it('keeps a RERA row with no profile link, and its project', () => {
    const p = cleanPersonRow({ name: 'Anil Gupta', builder: 'Gupta Infra', project: 'Green Heights', source: 'rera' });
    expect(p).toMatchObject({ name: 'Anil Gupta', company: 'Gupta Infra', project: 'Green Heights', source: 'rera', profile: null });
  });

  it('needs a name and a company or a profile', () => {
    expect(cleanPersonRow({ company: 'X' })).toBeNull();
    expect(cleanPersonRow({ name: 'Only Name' })).toBeNull();
    expect(cleanPersonRow(null)).toBeNull();
  });
});

describe('AI drafts', () => {
  it('drops notes with prices, links, phones or emails and keeps two', () => {
    const notes = cleanLinkedinNotes({
      fit: true,
      reason: '',
      notes: [
        'Hi Ravi, saw Shah Builders is launching in Ahmedabad. We quarry Makrana marble and would like to connect.',
        'Our marble is ₹120 per sq ft, call us',
        'Visit www.example.com',
        'Mail me at a@b.co',
        '"Hello Ravi 😀, keen to connect about stone for Green Heights. #marble"',
        'A third good note that should not be kept.',
      ],
    });
    expect(notes).toHaveLength(2);
    expect(notes![0]).toMatch(/^Hi Ravi/);
    expect(notes![1]).toBe('Hello Ravi, keen to connect about stone for Green Heights.');
  });

  it('cuts long notes to LinkedIn\'s 300 characters', () => {
    const long = `${'We supply marble to builders across Rajasthan. '.repeat(10)}`;
    const [n] = cleanLinkedinNotes({ fit: true, reason: '', notes: [long] })!;
    expect(n.length).toBeLessThanOrEqual(NOTE_MAX);
    expect(n.endsWith('.')).toBe(true);
  });

  it('null when the AI says not a fit, or a note repeats a recent one', () => {
    expect(cleanLinkedinNotes({ fit: false, notes: ['x'], reason: 'student' })).toBeNull();
    expect(cleanLinkedinNotes({ fit: true, notes: ['Same note'], reason: '' }, ['same note'])).toBeNull();
  });

  it('messages are cleaned the same way', () => {
    expect(cleanLinkedinMessages({ messages: ['Thanks for connecting, Ravi.', 'Call +91 98290 12345'] })).toEqual([
      'Thanks for connecting, Ravi.',
    ]);
    expect(cleanLinkedinMessages(null)).toEqual([]);
  });

  it('the prompt carries the person and the recent notes', () => {
    const p = linkedinPersonPrompt(
      { name: 'Ravi', title: 'Director', company: 'Shah Builders', city: 'Pune', project: null, notes: null },
      ['old note'],
    );
    expect(p).toContain('Company: Shah Builders');
    expect(p).toContain('- old note');
  });
});

describe('limits and helpers', () => {
  it('weekly limit wins over daily', () => {
    const s = { dailyLimit: 20, weeklyLimit: 100 };
    expect(limitReached(s, 3, 100)?.reason).toBe('weekly_limit');
    expect(limitReached(s, 20, 40)?.reason).toBe('limit');
    expect(limitReached(s, 19, 99)).toBeNull();
  });

  it('search link for people without a profile', () => {
    expect(linkedinSearchUrl({ name: 'Ravi Shah', company: 'Shah Builders' })).toBe(
      'https://www.linkedin.com/search/results/people/?keywords=Ravi%20Shah%20Shah%20Builders',
    );
  });

  it('India day starts at 18:30 UTC', () => {
    expect(startOfIndiaDay(new Date('2026-11-10T20:00:00Z')).toISOString()).toBe('2026-11-10T18:30:00.000Z');
  });
});
