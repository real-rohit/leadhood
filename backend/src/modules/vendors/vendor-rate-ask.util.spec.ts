import { RATE_ASK_MAX_PRODUCTS, buildRateAskMessage, rateAskDue, withinRateAskHours } from './vendor-rate-ask.util.js';

describe('vendor rate ask', () => {
  it('names each product with its details and asks for the rate with the unit', () => {
    const m = buildRateAskMessage('Rolex Marbles', [
      { name: 'Alaska Gold', sizes: '600x600', thickness: '18mm' },
      { name: 'Kashmir White' },
    ]);
    expect(m).toContain('Hello Rolex Marbles');
    expect(m).toContain('- Alaska Gold (600x600, 18mm)');
    expect(m).toContain('- Kashmir White');
    expect(m).toMatch(/rate for each, with the unit/);
  });

  it('has no emoji and falls back to "there" without a name', () => {
    const m = buildRateAskMessage(null, [{ name: 'Alaska Gold' }]);
    expect(m).toContain('Hello there');
    expect(/\p{Extended_Pictographic}/u.test(m)).toBe(false);
  });

  it('names at most 8 products per message', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `Stone ${i}` }));
    const lines = buildRateAskMessage('A', many).split('\n').filter((l) => l.startsWith('- '));
    expect(lines).toHaveLength(RATE_ASK_MAX_PRODUCTS);
  });

  it('sends only between 9:00 and 20:00 in the org time zone', () => {
    // 04:30 UTC = 10:00 in Kolkata, 14:30 UTC = 20:00, 17:00 UTC = 22:30.
    expect(withinRateAskHours(new Date('2026-11-13T04:30:00Z'), 'Asia/Kolkata')).toBe(true);
    expect(withinRateAskHours(new Date('2026-11-13T14:30:00Z'), 'Asia/Kolkata')).toBe(false);
    expect(withinRateAskHours(new Date('2026-11-13T17:00:00Z'), 'Asia/Kolkata')).toBe(false);
    expect(withinRateAskHours(new Date('2026-11-13T02:00:00Z'), 'Asia/Kolkata')).toBe(false);
  });

  it('asks again only after 3 days and at most 3 times', () => {
    const now = new Date('2026-11-13T10:00:00Z');
    expect(rateAskDue(0, null, now)).toBe(true);
    expect(rateAskDue(1, new Date('2026-11-12T10:00:00Z'), now)).toBe(false);
    expect(rateAskDue(1, new Date('2026-11-10T09:00:00Z'), now)).toBe(true);
    expect(rateAskDue(3, new Date('2026-10-01T00:00:00Z'), now)).toBe(false);
  });
});
