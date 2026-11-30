import {
  applyEvidenceGate,
  evidenceQuoteFound,
  normalizeForQuoteMatch,
} from './classification-evidence.util.js';

const CHAT = [
  'CUSTOMER: Hi, meri Jaipur mein marble ki shop hai 🙏',
  'CUSTOMER: dealer price list bhejo, 500 sqft monthly lete hain.',
  'AGENT (our side): Sure, sharing the dealer rate list.',
].join('\n');

describe('classification-evidence.util', () => {
  it('normalizes punctuation, emoji and case', () => {
    expect(normalizeForQuoteMatch('Meri, Shop!! 🙏  hai')).toBe('meri shop hai');
  });

  it('finds an exact quote', () => {
    expect(evidenceQuoteFound('dealer price list bhejo', CHAT)).toBe(true);
  });

  it('tolerates Hinglish punctuation and emoji differences', () => {
    expect(evidenceQuoteFound('meri jaipur mein marble ki shop hai', CHAT)).toBe(true);
    expect(evidenceQuoteFound('"dealer price list bhejo, 500 sqft monthly lete hain"', CHAT)).toBe(true);
  });

  it('accepts words in order within a window when a small token was dropped', () => {
    expect(evidenceQuoteFound('dealer price bhejo 500 sqft monthly', CHAT)).toBe(true);
  });

  it('rejects a paraphrase', () => {
    expect(evidenceQuoteFound('the customer owns a marble store and wants wholesale rates', CHAT)).toBe(false);
  });

  it('rejects a short quote', () => {
    expect(evidenceQuoteFound('shop', CHAT)).toBe(false);
    expect(evidenceQuoteFound('', CHAT)).toBe(false);
    expect(evidenceQuoteFound(null, CHAT)).toBe(false);
  });

  it('caps the confidence below provisional when the quote is missing', () => {
    expect(
      applyEvidenceGate({
        confidence: 0.92,
        evidence: 'owns a store',
        haystack: CHAT,
        provisionalThreshold: 0.6,
        requireEvidence: true,
      }),
    ).toEqual({ confidence: 0.59, evidenceFound: false });
  });

  it('passes through when the quote is found or the gate is off', () => {
    expect(
      applyEvidenceGate({
        confidence: 0.92,
        evidence: 'dealer price list bhejo',
        haystack: CHAT,
        provisionalThreshold: 0.6,
        requireEvidence: true,
      }),
    ).toEqual({ confidence: 0.92, evidenceFound: true });
    expect(
      applyEvidenceGate({
        confidence: 0.92,
        evidence: 'owns a store',
        haystack: CHAT,
        provisionalThreshold: 0.6,
        requireEvidence: false,
      }),
    ).toEqual({ confidence: 0.92, evidenceFound: false });
  });
});
