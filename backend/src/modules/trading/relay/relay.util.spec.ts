import { answerFromQuote, asksForIdentity, questionSimilarity, relayTimeoutStep, relayTopic, vendorQuestionText } from './relay.util.js';

describe('relay rules', () => {
  it('spots questions about the supplier and never relays them', () => {
    expect(asksForIdentity('Which vendor is this from?')).toBe(true);
    expect(asksForIdentity('supplier ka number do')).toBe(true);
    expect(asksForIdentity("Send the supplier's number")).toBe(true);
    expect(asksForIdentity('kaun si factory ka maal hai')).toBe(true);
    expect(asksForIdentity('where is the factory?')).toBe(true);
    expect(asksForIdentity('What is the thickness?')).toBe(false);
  });

  it('answers from the quote data first', () => {
    const q = { size: '300x180 cm', thicknessMm: 18, finish: 'polished', stockQty: 2400, unit: 'sqft', lotNo: 'L-12' };
    expect(relayTopic('thickness kitni hai?')).toBe('thickness');
    expect(answerFromQuote('What is the thickness?', q)).toBe('The thickness is 18 mm.');
    expect(answerFromQuote('size?', q)).toBe('The size is 300x180 cm.');
    expect(answerFromQuote('stock available?', q)).toBe('About 2400 sqft is in stock right now.');
    expect(answerFromQuote('is it polished?', q)).toBe('The finish is polished.');
    expect(answerFromQuote('can I get a video?', q)).toBeNull();
    expect(answerFromQuote('size?', { size: null })).toBeNull();
    expect(answerFromQuote('size?', null)).toBeNull();
  });

  it('frames the vendor question as ours', () => {
    expect(vendorQuestionText('  Is it  resin free? ', 'Alaska White, 18 mm')).toBe('About Alaska White, 18 mm: Is it resin free?');
  });

  it('matches a question asked before', () => {
    expect(questionSimilarity('Is the slab resin free?', 'resin free slab?')).toBeGreaterThanOrEqual(0.66);
    expect(questionSimilarity('Is the slab resin free?', 'delivery days?')).toBe(0);
  });

  it('reminds the vendor at 20 min, then another vendor or escalate at 45 min', () => {
    expect(relayTimeoutStep(10, 0, true)).toBe('wait');
    expect(relayTimeoutStep(20, 0, true)).toBe('remind_vendor');
    expect(relayTimeoutStep(30, 1, true)).toBe('wait');
    expect(relayTimeoutStep(45, 1, true)).toBe('other_vendor');
    expect(relayTimeoutStep(45, 1, false)).toBe('escalate');
  });
});
