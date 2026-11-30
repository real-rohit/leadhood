import {
  LINKING_DEFAULTS,
  applyTieBreak,
  bandOf,
  decide,
  nameSimilarity,
  nameTokens,
  productTermsOf,
  readGroupAnswer,
  resolveLinkingSettings,
  scoreCandidate,
  type CandidateFacts,
  type MatchSubject,
} from './linking.contracts.js';
import { tradeWordForms } from './linking.contracts.js';
import { buildBusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.util.js';
import {
  FURNITURE_VOCAB_INPUT,
  seedVocabulary,
} from '../../products/business-vocabulary/testing/seed-vocab.js';

const st = LINKING_DEFAULTS;
const subject = (o: Partial<MatchSubject> = {}): MatchSubject => ({
  customerName: 'Ramesh Gupta',
  phoneLast10: null,
  city: 'Jaipur',
  salespersonId: 'sp-1',
  saleDate: '2026-11-20',
  productTerms: ['JSR-10/2514'],
  ...o,
});
const lead = (o: Partial<CandidateFacts> = {}): CandidateFacts => ({
  leadId: 'l1',
  name: 'Ramesh Gupta',
  company: null,
  phone: null,
  city: 'Jaipur',
  stage: 'New',
  stageKind: 'open',
  assignedUserId: null,
  phoneMatch: false,
  ...o,
});

describe('sale linking rules', () => {
  it('reads names without honorifics, trade words or the city', () => {
    expect(nameTokens('Shri Ramesh ji')).toEqual(['ramesh']);
    // Trade words are the business's own kind words (Stone eXpert: marble, granite).
    const trade = tradeWordForms(seedVocabulary('stone-expert').kindWords);
    expect(nameTokens('M/s Gupta Marbles Pvt Ltd', trade)).toEqual(['gupta']);
    expect(nameTokens('Marble House', trade)).toEqual(['marble', 'house']);
    expect(
      nameSimilarity('Govindam marble Kishangarh', 'Govindam Marbles', [
        'Kishangarh',
        ...trade,
      ]),
    ).toBe(1);
    // Another business: its own trade word drops, a stone word does not.
    const sofa = tradeWordForms(
      buildBusinessVocabulary(FURNITURE_VOCAB_INPUT).kindWords,
    );
    expect(nameTokens('Sharma Tables Pvt Ltd', sofa)).toEqual(['sharma']);
    expect(nameTokens('Gupta Marbles', sofa)).toEqual(['gupta', 'marbles']);
    expect(nameSimilarity('Ramesh Gupta', 'Gupta Ramesh')).toBe(1);
    expect(nameSimilarity('Ramesh Guptha', 'Ramesh Gupta')).toBeGreaterThan(
      0.8,
    );
    expect(nameSimilarity('Ram', 'Ramesh Gupta')).toBeLessThan(0.5);
    expect(nameSimilarity('Anil Sharma', 'Ramesh Gupta')).toBe(0);
  });

  it('a phone match is high and clear', () => {
    const c = scoreCandidate(
      subject({ phoneLast10: '9876543210' }),
      lead({ phoneMatch: true, samePhoneLeads: 1 }),
    );
    expect(c.confidence).toBeGreaterThanOrEqual(0.95);
    expect(c.reasons.map((r) => r.code)).toEqual(['phone', 'phone_shared']);
    const d = decide([c, { ...c, leadId: 'l2', confidence: 0.9 }], st);
    expect(d.autoLink).toBe(true);
    expect(d.band).toBe('high');
  });

  it('name + city + salesperson links by itself; the name alone is only a likely match', () => {
    const strong = scoreCandidate(subject(), lead({ assignedUserId: 'sp-1' }));
    expect(strong.confidence).toBeGreaterThanOrEqual(0.85);
    expect(strong.reasons.map((r) => r.code)).toEqual([
      'name_exact',
      'city',
      'salesperson',
    ]);
    expect(decide([strong], st).autoLink).toBe(true);

    const nameOnly = scoreCandidate(
      subject({ city: null, salespersonId: null }),
      lead({ city: null }),
    );
    expect(bandOf(nameOnly.confidence, st)).toBe('medium');
    expect(decide([nameOnly], st).autoLink).toBe(false);
  });

  it('a different city or a different phone lowers it; city alone never matches', () => {
    const other = scoreCandidate(
      subject(),
      lead({ city: 'Udaipur', assignedUserId: 'sp-1' }),
    );
    expect(other.reasons.some((r) => r.code === 'city_differs')).toBe(true);
    expect(other.confidence).toBeLessThan(0.85);
    const phone = scoreCandidate(
      subject({ phoneLast10: '9000000001' }),
      lead({ phone: '+91 90000 00002', assignedUserId: 'sp-1' }),
    );
    expect(phone.confidence).toBeLessThanOrEqual(0.8);
    expect(phone.reasons.some((r) => r.code === 'phone_differs')).toBe(true);
    const noName = scoreCandidate(
      subject({ customerName: 'Zzz' }),
      lead({ assignedUserId: 'sp-1' }),
    );
    expect(noName.confidence).toBeLessThanOrEqual(0.2);
  });

  it('chat about the lot and recent work add up, with plain reasons', () => {
    const c = scoreCandidate(
      subject({ city: null }),
      lead({
        city: null,
        productChatAt: '2026-11-15T10:00:00Z',
        productTerm: 'JSR-10/2514',
        lastChatDaysBefore: 2,
        salespersonTouchDays: 3,
      }),
    );
    const codes = c.reasons.map((r) => r.code);
    expect(codes).toEqual(
      expect.arrayContaining(['product_chat', 'recent_chat', 'recent_visit']),
    );
    expect(c.reasons.find((r) => r.code === 'product_chat')?.text).toContain(
      'JSR-10/2514',
    );
    expect(c.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('two close candidates ask for a tie-break and never link by themselves', () => {
    const a = scoreCandidate(subject(), lead({ leadId: 'a' }));
    const b = scoreCandidate(
      subject(),
      lead({ leadId: 'b', name: 'Ramesh Gupta' }),
    );
    const d = decide([a, b], st);
    expect(d.autoLink).toBe(false);
    expect(d.needsTieBreak).toBe(true);
    const broken = decide(
      applyTieBreak(d.candidates, 'b', 'Talked about the same block'),
      st,
      { tieBroken: true },
    );
    expect(broken.best?.leadId).toBe('b');
    expect(broken.best?.reasons.at(-1)?.code).toBe('ai_tiebreak');
  });

  it('settings are clamped and the likely level never passes the link level', () => {
    expect(
      resolveLinkingSettings({
        autoLinkAt: 2,
        suggestAt: 0.99,
        aiTieBreak: false,
      }),
    ).toEqual({
      ...LINKING_DEFAULTS,
      autoLinkAt: 0.99,
      suggestAt: 0.95,
      aiTieBreak: false,
    });
    expect(resolveLinkingSettings(null)).toEqual(LINKING_DEFAULTS);
  });

  it('reads the group answer: phone, a listed number, "new", or nothing', () => {
    expect(readGroupAnswer('+91 98765 43210', 3)).toEqual({
      kind: 'phone',
      last10: '9876543210',
      raw: '+91 98765 43210',
    });
    expect(readGroupAnswer('2', 3)).toEqual({ kind: 'choice', index: 1 });
    expect(readGroupAnswer('2 wala', 3)).toEqual({ kind: 'choice', index: 1 });
    expect(readGroupAnswer('4', 3)).toEqual({ kind: 'none' });
    expect(readGroupAnswer('naya customer', 0)).toEqual({ kind: 'new' });
    expect(readGroupAnswer('kal dispatch hoga', 3)).toEqual({ kind: 'none' });
  });

  it('product terms skip plain numbers and short words', () => {
    expect(
      productTermsOf([
        { name: 'Alaska Pink', lotRef: '2514' },
        { name: 'abc', lotRef: 'JSR-10/2514' },
      ]),
    ).toEqual(['Alaska Pink', 'JSR-10/2514']);
  });
});
