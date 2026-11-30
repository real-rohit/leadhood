import {
  applyBuyingSignal,
  buyingSignalTier,
  matchBuyingSignal,
  scoreFromHits,
  normalizeUnitConfidence,
  BUYING_SIGNAL_MIN_CONFIDENCE,
} from './buying-signals.util';

const signals = [
  { intentName: 'FACTORY_VISIT', scoreWeight: 30, isActive: true },
  { intentName: 'PRICE_ASK', scoreWeight: 30, isActive: true },
  { intentName: 'DEMO_REQUEST', scoreWeight: 30, isActive: false },
];

describe('buying signals', () => {
  it('matches active signals case-insensitively and respects confidence', () => {
    expect(matchBuyingSignal('factory_visit', 0.9, signals)).toEqual({ intentName: 'FACTORY_VISIT', weight: 30 });
    expect(matchBuyingSignal('FACTORY_VISIT', 0.4, signals)).toBeNull();
    expect(matchBuyingSignal('DEMO_REQUEST', 0.9, signals)).toBeNull();
    expect(matchBuyingSignal('GREETING', 0.9, signals)).toBeNull();
    expect(matchBuyingSignal(null, 1, signals)).toBeNull();
  });

  it('counts each signal once per lead and caps the score at 100', () => {
    const at = new Date('2026-09-27T10:00:00Z');
    const first = applyBuyingSignal([], { intentName: 'FACTORY_VISIT', weight: 30 }, at)!;
    expect(first.score).toBe(30);
    expect(applyBuyingSignal(first.hits, { intentName: 'factory_visit', weight: 30 }, at)).toBeNull();
    const second = applyBuyingSignal(first.hits, { intentName: 'PRICE_ASK', weight: 30 }, at)!;
    expect(second.score).toBe(60);
    expect(scoreFromHits([...second.hits, { intent: 'X', weight: 80, at: '' }])).toBe(100);
  });

  it('tiers: hot ≥ 60, warm ≥ 30, else cold', () => {
    expect(buyingSignalTier(60)).toBe('hot');
    expect(buyingSignalTier(30)).toBe('warm');
    expect(buyingSignalTier(29)).toBe('cold');
    expect(buyingSignalTier(undefined)).toBe('cold');
  });
});

describe('normalizeUnitConfidence (message analysis → buying signals)', () => {
  it('maps NaN to undefined, percent to a fraction, and clamps', () => {
    expect(normalizeUnitConfidence('x')).toBeUndefined();
    expect(normalizeUnitConfidence(undefined)).toBeUndefined();
    expect(normalizeUnitConfidence(0.7)).toBe(0.7);
    expect(normalizeUnitConfidence(85)).toBe(0.85);
    expect(normalizeUnitConfidence(1)).toBe(1);
    expect(normalizeUnitConfidence(-2)).toBe(0);
    expect(normalizeUnitConfidence(150)).toBe(1);
  });

  it('keeps BUYING_SIGNAL_MIN_CONFIDENCE working with the message-analysis scale', () => {
    const signals = [{ intentName: 'SITE_VISIT', scoreWeight: 20 }];
    expect(matchBuyingSignal('SITE_VISIT', normalizeUnitConfidence(0.9), signals)).toEqual({ intentName: 'SITE_VISIT', weight: 20 });
    expect(matchBuyingSignal('SITE_VISIT', normalizeUnitConfidence(90), signals)).toEqual({ intentName: 'SITE_VISIT', weight: 20 });
    expect(matchBuyingSignal('SITE_VISIT', normalizeUnitConfidence(BUYING_SIGNAL_MIN_CONFIDENCE - 0.1), signals)).toBeNull();
    expect(matchBuyingSignal('SITE_VISIT', normalizeUnitConfidence('nope'), signals)).toEqual({ intentName: 'SITE_VISIT', weight: 20 });
  });
});
