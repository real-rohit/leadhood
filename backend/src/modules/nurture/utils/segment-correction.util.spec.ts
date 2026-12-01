import { buildSegmentCorrection, pickCorrectionExcerpt } from './segment-correction.util.js';

describe('buildSegmentCorrection', () => {
  const NOW = new Date('2026-11-02T08:30:00Z');
  const base = {
    organizationId: 'org',
    leadId: 'lead-1',
    conversationId: 'conv-1',
    prevSlug: 'home_buyer',
    prevLabel: 'Home Buyer',
    nextSlug: 'dealer',
    nextLabel: 'Dealer',
    nextSegmentId: 'seg-dealer',
    aiConfidence: 0.8765,
    aiEvidence: 'for my home',
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    customerMessages: ['hi', 'x'.repeat(500), 'meri shop hai', 'dealer price?'],
    now: NOW,
  };

  it('bounds evidence to the last 3 messages × 200 chars; the excerpt is the longest substantive line (≤ 300)', () => {
    const m = buildSegmentCorrection(base);
    const parts = m.evidence!.split(' | ');
    expect(parts).toHaveLength(3);
    expect(parts[0].length).toBeLessThanOrEqual(200);
    expect(parts[2]).toBe('dealer price?');
    // "meri shop hai" / "dealer price?" are under 25 chars; the 500-char line is clipped to 300.
    expect((m.metadata as any).excerpt).toBe(`${'x'.repeat(299)}…`);
  });

  it('is idempotent per lead / target / day and clusters by the slug pair', () => {
    const m = buildSegmentCorrection(base);
    expect(m.dedupeKey).toBe('segment:lead-1:seg-dealer:20261102');
    expect(m.clusterKey).toBe('segment:home-buyer-dealer');
    expect(m.kind).toBe('segment');
    expect(m.source).toBe('segment_correction');
    expect(m.description).toBe('Customer type corrected by staff: AI had Home Buyer (0.88), staff set Dealer');
    expect(m.metadata).toMatchObject({ leadId: 'lead-1', aiSlug: 'home_buyer', humanSlug: 'dealer', provider: 'gemini' });
  });

  it('handles a rejection (no next type) and no previous guess', () => {
    const m = buildSegmentCorrection({ ...base, nextSlug: null, nextLabel: null, nextSegmentId: null, prevSlug: null, prevLabel: null, aiConfidence: null, customerMessages: [] });
    expect(m.dedupeKey).toBe('segment:lead-1:none:20261102');
    expect(m.clusterKey).toBe('segment:none-none');
    expect(m.evidence).toBeNull();
    expect((m.metadata as any).humanSlug).toBe('none');
    expect(m.description).toContain('AI had none (0.00), staff set none');
  });

  describe('pickCorrectionExcerpt', () => {
    it('skips greetings, thanks and media placeholders — empty when nothing qualifies', () => {
      expect(pickCorrectionExcerpt(['ok ji', 'thanks', '[Image]', 'good morning sir ji'])).toBe('');
      expect(pickCorrectionExcerpt(['good morning sir ji namaste'])).toBe('');
    });

    it('takes the two longest substantive lines of the last 10, newest-last order not required', () => {
      const msgs = [
        'hum Kishangarh se white marble supply karte hain, 200 ton monthly',
        'ok',
        'aapke factory ka address bhej dijiye please',
        'thanks',
      ];
      expect(pickCorrectionExcerpt(msgs)).toBe(
        'hum Kishangarh se white marble supply karte hain, 200 ton monthly | aapke factory ka address bhej dijiye please',
      );
    });

    it('prefers the AI\'s own stored evidence quote when it is a real customer line', () => {
      const quote = 'hum Kishangarh se white marble supply karte hain';
      const out = pickCorrectionExcerpt(['ok', `${quote}, 200 ton monthly`, 'aapke factory ka address bhej dijiye please'], quote);
      expect(out.startsWith(quote)).toBe(true);
      expect(out).toContain('aapke factory ka address');
      // Markers are not quotes.
      expect(pickCorrectionExcerpt(['ok'], 'label:Type: Vendor')).toBe('');
      expect(pickCorrectionExcerpt(['ok'], 'phone country code')).toBe('');
    });

    it('only looks at the last 10 lines', () => {
      const old = 'this older line is long enough to qualify as an excerpt here';
      const msgs = [old, ...Array.from({ length: 10 }, () => 'ok')];
      expect(pickCorrectionExcerpt(msgs)).toBe('');
    });
  });
});
