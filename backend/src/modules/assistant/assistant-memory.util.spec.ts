import {
  canPin,
  evictionsFor,
  inferMemoryKind,
  memoryGroup,
  normalizeMemoryText,
  scrubContact,
  takeUsedMarkers,
  whyLine,
} from './assistant-memory.util.js';

describe('scrubContact', () => {
  it('replaces phone numbers in every common shape', () => {
    expect(scrubContact('Call Sharma ji at +91 98765 43210 after 11')).toBe('Call Sharma ji at [number removed] after 11');
    expect(scrubContact('number 9876543210')).toBe('number [number removed]');
    expect(scrubContact('(0141) 234-5678 works')).toBe('[number removed] works');
  });

  it('replaces e-mail addresses', () => {
    expect(scrubContact('mail him on ravi.k@example.co.in today')).toBe('mail him on [email removed] today');
  });

  it('keeps short numbers, quantities and years', () => {
    expect(scrubContact('wants 2000 sqft by 2026, budget 45 lakh')).toBe('wants 2000 sqft by 2026, budget 45 lakh');
    expect(scrubContact('order #12345')).toBe('order #12345');
  });

  it('uses the viewer language for the placeholder', () => {
    expect(scrubContact('9876543210', 'hindi')).not.toContain('9876543210');
    expect(scrubContact('9876543210', 'hindi')).not.toBe('[number removed]');
  });
});

describe('kinds and caps', () => {
  it('infers customer from a leadId and other otherwise', () => {
    expect(inferMemoryKind(undefined, 'lead-1')).toBe('customer');
    expect(inferMemoryKind(undefined, null)).toBe('other');
    expect(inferMemoryKind('rule', 'lead-1')).toBe('rule');
    expect(inferMemoryKind('bogus', null)).toBe('other');
  });

  it('groups rules / customers / others', () => {
    expect(memoryGroup('rule')).toBe('rules');
    expect(memoryGroup('customer')).toBe('customers');
    expect(memoryGroup('habit')).toBe('others');
  });

  it('never evicts rules or pinned items; evicts lowest confidence, oldest first', () => {
    const live = Array.from({ length: 40 }, (_, i) => ({
      id: `m${i}`,
      kind: 'preference',
      pinned: i === 0,
      confidence: i === 5 ? 0.2 : 0.7,
      updatedAt: new Date(2026, 0, 1 + i),
    }));
    expect(evictionsFor('rules', live)).toEqual([]);
    const out = evictionsFor('others', live, 2);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe('m5');
    expect(out[1]).toBe('m1');
    expect(out).not.toContain('m0');
  });

  it('caps pins outside rules at 10', () => {
    expect(canPin('rule', 99)).toBe(true);
    expect(canPin('habit', 9)).toBe(true);
    expect(canPin('habit', 10)).toBe(false);
  });

  it('normalizes text to one line of at most 240 chars', () => {
    expect(normalizeMemoryText('  a \n b  ')).toBe('a b');
    expect(normalizeMemoryText('x'.repeat(300))).toHaveLength(240);
  });
});

describe('whyLine', () => {
  const base = { source: 'member_said', kind: 'habit', createdAt: new Date('2026-11-03T05:00:00Z'), sourceRef: { excerpt: 'main 11 ke baad call karta hoon' } };

  it('shows the excerpt to the member only', () => {
    expect(whyLine(base, { self: true, lang: 'english' })).toContain('main 11 ke baad');
    expect(whyLine(base, { self: false, lang: 'english' })).not.toContain('main 11');
    expect(whyLine(base, { self: false, lang: 'english' })).toMatch(/From their chat/);
  });

  it('names who added it and marks moved customers', () => {
    expect(whyLine({ ...base, source: 'owner_added', createdByName: 'Local Admin' }, { self: false, lang: 'english' })).toContain('Local Admin');
    expect(
      whyLine({ source: 'member_said', kind: 'customer', createdAt: new Date(), sourceRef: { leadId: 'l1', leadName: 'Sharma' } }, { self: true, lang: 'english', leadVisible: false }),
    ).toMatch(/moved/);
    expect(
      whyLine({ source: 'member_said', kind: 'customer', createdAt: new Date(), sourceRef: { leadId: 'l1', leadName: 'Sharma' } }, { self: true, lang: 'english', leadVisible: true }),
    ).toMatch(/Sharma/);
  });
});

describe('takeUsedMarkers', () => {
  const map = { M1: 'id-1', M2: 'id-2', M5: 'id-5' };

  it('strips the marker anywhere in the text and maps known ids', () => {
    const r = takeUsedMarkers('Sharma ji ko Statuario dikhao [used: M2,M5] aur call karo.', map);
    expect(r.text).toBe('Sharma ji ko Statuario dikhao aur call karo.');
    expect(r.ids.sort()).toEqual(['id-2', 'id-5']);
  });

  it('ignores unknown ids and leaves plain text alone', () => {
    expect(takeUsedMarkers('ok [used: M9]', map)).toEqual({ text: 'ok', ids: [] });
    expect(takeUsedMarkers('no marker here', map)).toEqual({ text: 'no marker here', ids: [] });
  });
});
