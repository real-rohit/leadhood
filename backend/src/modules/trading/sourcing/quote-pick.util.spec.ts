import { autoPick, nextWaveStep, pickBlockers, readyToCompare, type QuoteForPick } from './quote-pick.util.js';

const q = (over: Partial<QuoteForPick>): QuoteForPick => ({
  quoteId: 'q',
  vendorLeadId: 'v',
  landed: 165,
  rate: 150,
  grade: 'B',
  photoMatchPct: 90,
  flags: [],
  replyMinutes: 10,
  ...over,
});

describe('auto-pick', () => {
  it('picks the lowest landed from grade B+ with photo match over 80 %', () => {
    const r = autoPick([
      q({ quoteId: 'cheap-c', landed: 150, grade: 'C' }),
      q({ quoteId: 'cheap-photo', landed: 152, photoMatchPct: 80 }),
      q({ quoteId: 'ok', landed: 160 }),
      q({ quoteId: 'dear', landed: 170, grade: 'A' }),
    ]);
    expect(r).toEqual({ quoteId: 'ok', reason: 'lowest landed cost' });
  });

  it('breaks a tie with the faster reply', () => {
    expect(autoPick([q({ quoteId: 'slow', replyMinutes: 25 }), q({ quoteId: 'fast', replyMinutes: 4 })])).toEqual({
      quoteId: 'fast',
      reason: 'tie on landed cost, faster reply',
    });
  });

  it('never auto-picks unclear, unusual, watermarked or short-stock quotes', () => {
    expect(pickBlockers(q({ flags: ['unit_unclear'] }), 80)).toEqual(['unit_unclear']);
    expect(pickBlockers(q({ flags: ['unusual_rate', 'watermark'] }), 80)).toEqual(['unusual_rate', 'watermark']);
    expect(pickBlockers(q({ stockQty: 1000, qtyNeeded: 2000 }), 80)).toEqual(['short_stock']);
    expect(pickBlockers(q({ landed: null, rate: null, photoMatchPct: null }), 80)).toEqual(['no_rate', 'photo_match_low']);
    expect(autoPick([q({ flags: ['contact_in_photo'] })])).toBeNull();
  });

  it('waits for 3 valid quotes or 30 minutes, then compares, runs wave 2 or escalates', () => {
    expect(readyToCompare(3, 5, 3, 30)).toBe(true);
    expect(readyToCompare(1, 29, 3, 30)).toBe(false);
    const base = { waitQuotes: 3, waitMinutes: 30, maxWaves: 2 };
    expect(nextWaveStep({ ...base, validQuotes: 1, minutesSinceSent: 10, wave: 1 })).toBe('wait');
    expect(nextWaveStep({ ...base, validQuotes: 1, minutesSinceSent: 30, wave: 1 })).toBe('compare');
    expect(nextWaveStep({ ...base, validQuotes: 0, minutesSinceSent: 60, wave: 1 })).toBe('wave2');
    expect(nextWaveStep({ ...base, validQuotes: 0, minutesSinceSent: 60, wave: 2 })).toBe('escalate');
  });
});
