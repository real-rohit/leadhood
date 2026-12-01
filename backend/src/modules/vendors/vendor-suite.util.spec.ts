import {
  csvCell,
  decodeVendorCursor,
  encodeVendorCursor,
  groundedInCorpus,
  groupDuplicates,
  mergeAiOffering,
  mergeEvidence,
  mergeMediaRefs,
  nextStatusForVerdict,
  normalizeVerdictOutput,
  toCsv,
  vendorPreFilterRules,
  type OfferingMergeExisting,
  type OfferingMergeIncoming,
} from './vendor-suite.util.js';

const existing = (over: Partial<OfferingMergeExisting> = {}): OfferingMergeExisting => ({
  status: 'ai_draft',
  reviewedAt: null,
  grade: null,
  sizes: null,
  thickness: null,
  quantity: null,
  rate: null,
  rateUnit: null,
  currency: null,
  notes: null,
  categoryLabel: null,
  quotedAt: null,
  evidence: [],
  mediaRefs: [],
  sourceMessageId: null,
  confidence: null,
  ...over,
});
const incoming = (over: Partial<OfferingMergeIncoming> = {}): OfferingMergeIncoming => ({
  grade: null,
  sizes: null,
  thickness: null,
  quantity: null,
  rate: null,
  rateUnit: null,
  currency: null,
  notes: null,
  quotedAt: null,
  evidence: null,
  mediaRefs: [],
  sourceMessageId: null,
  confidence: null,
  ...over,
});

describe('mergeEvidence', () => {
  it('dedupes by kind+ref and keeps the newest excerpt last', () => {
    const out = mergeEvidence(
      [{ kind: 'message', ref: 'a', excerpt: 'old' }, { kind: 'call', ref: 'c' }],
      [{ kind: 'message', ref: 'a', excerpt: 'new' }],
    );
    expect(out).toEqual([
      { kind: 'call', ref: 'c', excerpt: null },
      { kind: 'message', ref: 'a', excerpt: 'new' },
    ]);
  });
  it('keeps at most max, newest', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ kind: 'message' as const, ref: String(i) }));
    const out = mergeEvidence([], many, 10);
    expect(out).toHaveLength(10);
    expect(out[0].ref).toBe('5');
  });
});

describe('mergeMediaRefs', () => {
  it('never duplicates the same storage key', () => {
    const a = [{ storageKey: 'k1' }, { url: 'https://x/1' }];
    expect(mergeMediaRefs(a, [{ storageKey: 'k1' }, { storageKey: 'k2' }])).toHaveLength(3);
  });
});

describe('mergeAiOffering', () => {
  it('only adds evidence to a confirmed offering', () => {
    const p = mergeAiOffering(
      existing({ status: 'confirmed', rate: '100' }),
      incoming({ rate: '120', quotedAt: new Date(), grade: 'A', evidence: { kind: 'message', ref: 'm1' } }),
    );
    expect(p).toEqual({ evidence: [{ kind: 'message', ref: 'm1', excerpt: null }] });
  });
  it('treats a reviewed draft as locked', () => {
    const p = mergeAiOffering(existing({ reviewedAt: new Date() }), incoming({ grade: 'A' }));
    expect(p.grade).toBeUndefined();
  });
  it('fills empty fields on a draft', () => {
    const p = mergeAiOffering(existing({ grade: 'B' }), incoming({ grade: 'A', sizes: '8x4', rate: '110' }));
    expect(p.grade).toBeUndefined();
    expect(p.sizes).toBe('8x4');
    expect(p.rate).toBe('110');
  });
  it('takes a newer rate with its date', () => {
    const old = new Date('2026-10-01T00:00:00Z');
    const now = new Date('2026-11-01T00:00:00Z');
    const p = mergeAiOffering(
      existing({ rate: '100', rateUnit: 'sqft', quotedAt: old }),
      incoming({ rate: '120', quotedAt: now }),
    );
    expect(p).toMatchObject({ rate: '120', quotedAt: now });
    expect(p.rateUnit).toBeUndefined();
  });
  it('ignores an older rate', () => {
    const p = mergeAiOffering(
      existing({ rate: '100', quotedAt: new Date('2026-11-01T00:00:00Z') }),
      incoming({ rate: '90', quotedAt: new Date('2026-10-01T00:00:00Z') }),
    );
    expect(p.rate).toBeUndefined();
  });
});

describe('nextStatusForVerdict', () => {
  it.each([
    ['active', 'buyer', 'suggested_remove'],
    ['needs_check', 'goods_vendor', 'active'],
    ['active', 'unclear', 'needs_check'],
    ['removed', 'goods_vendor', 'removed'],
    ['suggested_remove', 'service_vendor', 'active'],
  ] as const)('%s + %s → %s', (cur, v, want) => {
    expect(nextStatusForVerdict(cur, v)).toBe(want);
  });
});

describe('vendorPreFilterRules', () => {
  const base = { labels: [], segmentSlug: null, customerTexts: [], ownTexts: [] };
  it('auto-reply label', () => {
    expect(vendorPreFilterRules({ ...base, labels: ['Auto-Reply'] })?.verdict).toBe('auto_reply');
    expect(vendorPreFilterRules({ ...base, labels: ['Greeting Sender'] })?.verdict).toBe('auto_reply');
  });
  it('junk label', () => {
    expect(vendorPreFilterRules({ ...base, labels: ['Type: Junk'] })?.verdict).toBe('spam');
    expect(vendorPreFilterRules({ ...base, labels: ['Non-Stone Business'] })?.verdict).toBe('spam');
  });
  it('auto_reply_bot type', () => {
    expect(vendorPreFilterRules({ ...base, segmentSlug: 'auto_reply_bot' })?.verdict).toBe('auto_reply');
  });
  it('a busy chat is never judged by a label or type alone', () => {
    const busyTexts = ['B D Biyani', 'italiyan Factary', 'rate 120', 'Kashmir white 18mm'];
    expect(vendorPreFilterRules({ ...base, labels: ['Greeting Sender'], customerTexts: busyTexts })).toBeNull();
    expect(vendorPreFilterRules({ ...base, labels: ['Type: Junk'], customerMediaCount: 5 })).toBeNull();
    expect(vendorPreFilterRules({ ...base, segmentSlug: 'auto_reply_bot', customerMediaCount: 2 })).toBeNull();
    expect(vendorPreFilterRules({ ...base, labels: ['Auto-Reply'], customerTexts: ['hi', 'hello'], customerMediaCount: 1 })?.verdict).toBe(
      'auto_reply',
    );
  });
  it('same text three times', () => {
    const t = 'Thank you for contacting Laxmi Enterprises. We will reply soon.';
    expect(vendorPreFilterRules({ ...base, customerTexts: [t, t, t] })?.verdict).toBe('auto_reply');
    expect(vendorPreFilterRules({ ...base, customerTexts: [t, t, t, 'We sell Alaska Gold slabs at 110'] })).toBeNull();
  });
  it('bot echo', () => {
    const own = 'Hello Priyanka, thank you for your interest in our marble collection';
    const r = vendorPreFilterRules({ ...base, customerTexts: [own], ownTexts: [own] });
    expect(r?.verdict).toBe('peer_business');
    expect(r?.reason).toMatch(/bot echo/);
  });
  it('a real vendor passes', () => {
    expect(vendorPreFilterRules({ ...base, customerTexts: ['Kashmir white 18mm available', 'rate 95 per sqft'] })).toBeNull();
  });
});

describe('normalizeVerdictOutput', () => {
  it('maps junk to unclear and clamps confidence', () => {
    expect(normalizeVerdictOutput({ verdict: 'maybe', confidence: 7 })).toMatchObject({ verdict: 'unclear', confidence: 0.07 });
    expect(normalizeVerdictOutput({ verdict: 'Buyer', confidence: 0.912, reason: ' asks  rate ' })).toEqual({
      verdict: 'buyer',
      confidence: 0.91,
      reason: 'asks rate',
    });
  });
});

describe('groundedInCorpus', () => {
  it('needs a word from the sources', () => {
    expect(groundedInCorpus('Alaska Gold', 'we have alaska gold slabs')).toBe(true);
    expect(groundedInCorpus('Black Galaxy', 'we have alaska gold slabs')).toBe(false);
  });
});

describe('groupDuplicates', () => {
  it('joins by phone and chat transitively', () => {
    const g = groupDuplicates([
      { id: 'a', phoneKey: '9876543210', conversationId: 'c1' },
      { id: 'b', phoneKey: '9876543210', conversationId: 'c2' },
      { id: 'c', phoneKey: null, conversationId: 'c2' },
      { id: 'd', phoneKey: '1111111111', conversationId: 'c9' },
    ]);
    expect(g).toHaveLength(1);
    expect(g[0].items.map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
    expect(g[0].key).toBe('phone:9876543210');
  });
});

describe('csv', () => {
  it('escapes quotes, commas and formulas', () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(toCsv([[1, null]], ['A', 'B'])).toBe('A,B\r\n1,\r\n');
  });
});

describe('vendor cursor', () => {
  it('round-trips and rejects junk', () => {
    const c = { v: '2026-11-04 10:00:00+00', id: '0b5c8f0e-9a6e-4d7e-8f43-3c1f2a9d1e77' };
    expect(decodeVendorCursor(encodeVendorCursor(c))).toEqual(c);
    expect(decodeVendorCursor(encodeVendorCursor({ o: 50 }))).toEqual({ o: 50 });
    expect(decodeVendorCursor('not-a-cursor')).toBeNull();
  });
});
