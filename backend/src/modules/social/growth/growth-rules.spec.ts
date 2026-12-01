import {
  bestHours,
  formatFactors,
  learnedWeights,
  outcomeScore,
  type PostOutcome,
} from './growth-learning.util.js';
import {
  auditFindings,
  auditScore,
  templateBrief,
  weekStartUtc,
  type AuditInput,
  type BriefMetrics,
} from './growth-audit.util.js';
import { writerUserPrompt } from '../content/content-prompt.util.js';

const post = (format: string, o: Partial<PostOutcome> = {}): PostOutcome => ({
  format,
  enquiries: 0,
  won: 0,
  saves: 0,
  shares: 0,
  reach: 0,
  ...o,
});

describe('planner learning (G1.4)', () => {
  it('ranks a sale over an enquiry over saves over reach', () => {
    expect(outcomeScore(post('x', { won: 1 }))).toBeGreaterThan(
      outcomeScore(post('x', { enquiries: 2 })),
    );
    expect(outcomeScore(post('x', { enquiries: 1 }))).toBeGreaterThan(
      outcomeScore(post('x', { saves: 5 })),
    );
    expect(outcomeScore(post('x', { reach: 10_000_000 }))).toBe(250); // capped
  });

  it('learns nothing from too few posts', () => {
    expect(formatFactors([post('a', { enquiries: 5 }), post('b')])).toEqual({});
  });

  it('boosts formats that brought customers, within bounds, and needs 2 posts per format', () => {
    const factors = formatFactors([
      post('customer_story', { enquiries: 4, won: 1 }),
      post('customer_story', { enquiries: 3 }),
      post('offer'),
      post('offer'),
      post('how_to', { saves: 2 }),
      post('how_to'),
      post('myth_fact', { enquiries: 9 }), // single post: ignored
    ]);
    expect(factors.customer_story).toBeGreaterThan(1);
    expect(factors.customer_story).toBeLessThanOrEqual(1.8);
    expect(factors.offer).toBeLessThan(1);
    expect(factors.offer).toBeGreaterThanOrEqual(0.6);
    expect(factors.myth_fact).toBeUndefined();
  });

  it('never revives a format the owner switched off', () => {
    expect(
      learnedWeights(
        { offer: 0, how_to: 2 },
        { offer: 1.8, how_to: 1.5, faq: 0.6 },
      ),
    ).toEqual({
      offer: 0,
      how_to: 3,
      faq: 0.6,
    });
  });

  it('suggests best hours only with enough posts', () => {
    expect(bestHours([{ hour: 19, reach: 900 }])).toEqual([]);
    const posts = [
      ...[800, 1000, 900].map((reach) => ({ hour: 19, reach })),
      ...[300, 200].map((reach) => ({ hour: 10, reach })),
      ...[500, 700].map((reach) => ({ hour: 13, reach })),
      { hour: 7, reach: 5000 }, // one post: not enough
    ];
    expect(bestHours(posts, 2)).toEqual([
      { hour: 19, avgReach: 900, posts: 3 },
      { hour: 13, avgReach: 600, posts: 2 },
    ]);
  });

  it('shows the writer the posts that brought customers', () => {
    const prompt = writerUserPrompt(
      {
        businessName: 'Stone Expert',
        industry: null,
        description: null,
        audience: null,
        tone: null,
        strategy: { hashtags: [] } as any,
        bannedPhrases: [],
        voiceExamples: [],
        feedback: [],
        recentCaptions: [],
        facts: [],
        media: [],
        topPosts: ['Fresh Statuario just landed — 18 mm, cut to size.'],
      },
      [],
    );
    expect(prompt).toContain('POSTS THAT BROUGHT CUSTOMERS');
    expect(prompt).toContain('Fresh Statuario just landed');
  });
});

const baseAudit: AuditInput = {
  channels: [{ channel: 'facebook', name: 'Page', connected: true }],
  trackedLinks: true,
  linkNumber: '919876543210',
  publishedLast30: 10,
  videoPostsLast30: 2,
  socialProofPostsLast30: 1,
  failedLast7: 0,
  waitingApprovalOver48h: 0,
  productsWithPhoto: 5,
  approvedReviews: 3,
  marketingPhotos: 6,
  profileFilled: true,
  websitePublished: true,
  aiConfigured: true,
  aiPostsEver: 4,
  igFollowerGain30: 12,
};

describe('account check (G1.3)', () => {
  it('scores a well set-up account 100', () => {
    expect(auditFindings(baseAudit)).toEqual([]);
    expect(auditScore([])).toBe(100);
  });

  it('flags what to fix, most serious first in score', () => {
    const findings = auditFindings({
      ...baseAudit,
      channels: [{ channel: 'instagram', name: 'Shop IG', connected: false }],
      linkNumber: null,
      publishedLast30: 1,
      productsWithPhoto: 0,
      websitePublished: null,
      igFollowerGain30: -5,
    });
    const ids = findings.map((f) => f.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'no_accounts',
        'account_disconnected',
        'no_link_number',
        'no_product_photos',
        'no_website',
      ]),
    );
    expect(ids).not.toContain('post_more'); // nothing connected to post to yet
    expect(
      findings.find((f) => f.id === 'account_disconnected')?.params,
    ).toEqual({ name: 'Shop IG', channel: 'instagram' });
    expect(auditScore(findings)).toBeLessThan(40);
  });

  it('asks for video and customer stories only once the account posts regularly', () => {
    const ids = auditFindings({
      ...baseAudit,
      videoPostsLast30: 0,
      socialProofPostsLast30: 0,
    }).map((f) => f.id);
    expect(ids).toEqual(['no_video', 'no_social_proof']);
    expect(
      auditFindings({
        ...baseAudit,
        publishedLast30: 2,
        videoPostsLast30: 0,
      }).map((f) => f.id),
    ).toEqual(['post_more']);
  });
});

describe('weekly brief wording without AI', () => {
  const totals = {
    posts: 4,
    reach: 2000,
    interactions: 90,
    clicks: 12,
    enquiries: 3,
    won: 1,
    revenue: 245000,
  };
  const metrics: BriefMetrics = {
    current: totals,
    previous: { ...totals, enquiries: 1, reach: 1500 },
    topPost: {
      caption: 'Fresh Statuario slabs just arrived at our yard',
      enquiries: 2,
      won: 1,
      reach: 900,
    },
    bestChannel: { channel: 'facebook', enquiries: 2, reach: 0 },
    bestFormat: { label: 'Customer story', enquiries: 2 },
    bestHours: [19],
    website: { enquiries: 1, won: 0, revenue: 0 },
  };

  it('states real numbers and gives three actions', () => {
    const brief = templateBrief(metrics, ['Add 2–3 customer reviews.']);
    expect(brief.headline).toBe(
      'This week your posts brought 3 enquiries (up from 1 last week) and 1 sale worth ₹2,45,000.',
    );
    expect(brief.worked[0]).toContain('Fresh Statuario slabs');
    expect(brief.actions).toEqual([
      'Make another "Customer story" post — it brought the most enquiries.',
      'Add 2–3 customer reviews.',
      'Post around 19:00 — when your posts reach the most people.',
    ]);
  });

  it('says plainly when nothing came in', () => {
    const quiet = templateBrief(
      {
        ...metrics,
        current: { ...totals, enquiries: 0, won: 0, revenue: 0, clicks: 4 },
        topPost: null,
        bestFormat: null,
      },
      [],
    );
    expect(quiet.headline).toContain('no enquiries yet');
    expect(quiet.improve).toContain(
      'People clicked your WhatsApp links but didn’t message — make the next step clearer.',
    );
  });

  it('adds Google search when Search Console is connected (G7.4)', () => {
    const up = templateBrief(
      {
        ...metrics,
        search: {
          clicks: 40,
          previousClicks: 31,
          impressions: 900,
          topQuery: 'statuario marble price',
          droppedPages: [],
        },
      },
      [],
    );
    expect(up.worked[1]).toBe(
      '40 visits from Google search (up from 31 last week); top search: "statuario marble price".',
    );
    const down = templateBrief(
      {
        ...metrics,
        search: {
          clicks: 12,
          previousClicks: 30,
          impressions: 500,
          topQuery: null,
          droppedPages: ['https://stone.test/'],
        },
      },
      [],
    );
    expect(down.worked.join(' ')).not.toContain('Google');
    expect(down.improve[0]).toBe(
      'Clicks from Google fell to 12 (from 30). See Website → Google search.',
    );
  });

  it('keys briefs by the Monday of the week', () => {
    expect(weekStartUtc(new Date('2026-10-23T10:00:00Z'))).toBe('2026-10-19'); // Friday → Monday
    expect(weekStartUtc(new Date('2026-10-19T00:30:00Z'))).toBe('2026-10-19');
    expect(weekStartUtc(new Date('2026-10-25T23:00:00Z'))).toBe('2026-10-19'); // Sunday
  });
});
