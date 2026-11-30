import { compileTerms, customerLanguage, detectSignals, stateSignals, textSignals } from './assistant-signals.util.js';

const c = (text: string, at?: string) => ({ from: 'customer' as const, text, at: at ?? null });
const us = (text: string) => ({ from: 'us' as const, text });

describe('signals lexicon — Devanagari first', () => {
  it('reads a Hindi price ask', () => {
    expect(textSignals([c('रेट क्या है')])).toContain('price_ask');
  });

  it('reads a Hindi objection', () => {
    expect(textSignals([c('बहुत महंगा है')])).toContain('objection');
  });

  it('reads a Hindi stock ask', () => {
    expect(textSignals([c('लॉट बचा है?')])).toContain('stock_ask');
  });

  it('matches Devanagari words with Unicode boundaries (no ASCII \\b)', () => {
    const re = compileTerms(['रेट']);
    expect(re!.test('रेट क्या है')).toBe(true);
    expect(re!.test('क्यारेट')).toBe(false);
  });
});

describe('signals lexicon — Hinglish / English', () => {
  it('price, objection, buying, visit, sample, stock', () => {
    expect(textSignals([c('Makrana ka rate kya hai?')])).toContain('price_ask');
    expect(textSignals([c('bahut mehenga hai bhai')])).toContain('objection');
    expect(textSignals([c('ok final kar do, kab tak delivery?')])).toEqual(expect.arrayContaining(['buying_signal']));
    expect(textSignals([c('kal visit karenge')])).toContain('visit_ask');
    expect(textSignals([c('ek sample bhej do')])).toContain('sample_ask');
    expect(textSignals([c('18mm available hai abhi?')])).toContain('stock_ask');
  });

  it('"celebrate" and "irate" are never a price ask; "lots of" is never a stock ask', () => {
    expect(textSignals([c('we will celebrate the opening')])).not.toContain('price_ask');
    expect(textSignals([c('customer is irate')])).not.toContain('price_ask');
    expect(textSignals([c('lots of options please')])).not.toContain('stock_ask');
  });

  it('only the last 3 customer messages count; our messages never do', () => {
    const msgs = [c('rate kya hai'), c('ok'), c('ok'), c('ok'), us('rate ₹120')];
    expect(textSignals(msgs)).not.toContain('price_ask');
  });

  it('a transcribed voice note counts', () => {
    expect(textSignals([c('[voice note] bhai rate kya hai is marble ka')])).toContain('price_ask');
    expect(textSignals([c('[voice note, not transcribed]')])).toEqual([]);
  });

  it('competitor names come from the battlecards', () => {
    expect(textSignals([c('Rajasthan Marbles was cheaper')], ['Rajasthan Marbles'])).toContain('competitor');
    expect(textSignals([c('Rajasthan Marbles was cheaper')], [])).not.toContain('competitor');
  });
});

describe('state signals', () => {
  const now = new Date('2026-11-03T10:00:00Z');
  it('silent 3 days on an open stage', () => {
    expect(stateSignals([], { lastCustomerAt: '2026-10-30T09:00:00Z', stageKind: 'open', now })).toContain('silent_3d');
    expect(stateSignals([], { lastCustomerAt: '2026-11-02T09:00:00Z', stageKind: 'open', now })).not.toContain('silent_3d');
    expect(stateSignals([], { lastCustomerAt: '2026-10-20T09:00:00Z', stageKind: 'won', now })).not.toContain('silent_3d');
  });

  it('quote waiting = proforma sent and no customer message since', () => {
    expect(stateSignals([], { lastQuoteSentAt: '2026-11-01T09:00:00Z', lastCustomerAt: '2026-10-31T09:00:00Z', now })).toContain('quote_waiting');
    expect(stateSignals([], { lastQuoteSentAt: '2026-11-01T09:00:00Z', lastCustomerAt: '2026-11-02T09:00:00Z', now })).not.toContain('quote_waiting');
  });

  it('open promise task', () => {
    expect(detectSignals([c('ok')], { promiseOpen: true, now })).toContain('promise_open');
  });
});

describe('customerLanguage', () => {
  it('Devanagari → hindi, Roman Hindi → hinglish, else english, nothing → other', () => {
    expect(customerLanguage([c('रेट क्या है')])).toBe('hindi');
    expect(customerLanguage([c('rate kya hai bhai')])).toBe('hinglish');
    expect(customerLanguage([c('What is the rate?')])).toBe('english');
    expect(customerLanguage([us('hello')])).toBe('other');
  });
});
