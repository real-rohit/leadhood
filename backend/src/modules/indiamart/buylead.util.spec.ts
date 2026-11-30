import { BUYLEAD_DEFAULTS, decisionFingerprint, hardFilterSkip, normalizeBuyLeadSettings, parseAgeHours, parseOrderValue, productOverlap, startOfIndiaDay, type BuyLeadCard, autopilotView, buyLeadLevel, isPaused, levelToSettings, pauseAfterFailure, withinBuyingHours } from './buylead.util.js';

const card = (over: Partial<BuyLeadCard> = {}): BuyLeadCard => ({
  key: 'k1',
  title: 'Makrana White Marble',
  city: 'Rewa',
  state: 'Madhya Pradesh',
  postedAgo: '3 hrs ago',
  details: { Quantity: '1000 Sq ft', 'Order Value': 'Rs. 50,000 to 1 Lakh' },
  gstVerified: true,
  ...over,
});

describe('parseOrderValue', () => {
  it.each([
    ['Rs. 50,000 to 1 Lakh', 50000, 100000],
    ['Rs. 68,000 - 75,000', 68000, 75000],
    ['Rs. 18,000 - 24,000', 18000, 24000],
    ['Rs. 1 to 2 Crore', 1e7, 2e7],
  ])('%s', (text, min, max) => {
    expect(parseOrderValue(text)).toEqual({ min, max });
  });
  it('unknown → null', () => expect(parseOrderValue('Ask buyer')).toBeNull());
});

describe('parseAgeHours', () => {
  it.each([
    ['52 mins ago', 52 / 60],
    ['3 hrs ago', 3],
    ['Yesterday', 24],
    ['2 days ago', 48],
  ])('%s', (text, h) => expect(parseAgeHours(text)).toBeCloseTo(h));
  it('unknown → null', () => expect(parseAgeHours('')).toBeNull());
});

describe('hardFilterSkip', () => {
  const s = (over = {}) =>
    normalizeBuyLeadSettings({ ...BUYLEAD_DEFAULTS, ...over });

  it('passes a good card with default settings', () => {
    expect(hardFilterSkip(card(), s())).toBeNull();
  });
  it('states list and excluded states', () => {
    expect(hardFilterSkip(card(), s({ states: ['Rajasthan'] }))).toMatch(
      /not in your list/,
    );
    expect(
      hardFilterSkip(card(), s({ states: ['madhya pradesh'] })),
    ).toBeNull();
    expect(
      hardFilterSkip(card(), s({ excludeStates: ['Madhya Pradesh'] })),
    ).toMatch(/excluded/);
  });
  it('product words', () => {
    expect(
      hardFilterSkip(
        card({ title: 'Ceramic Tiles' }),
        s({ excludeWords: ['tiles'] }),
      ),
    ).toMatch(/excluded word/);
    expect(hardFilterSkip(card(), s({ includeWords: ['granite'] }))).toMatch(
      /none of your product words/,
    );
    expect(
      hardFilterSkip(card(), s({ includeWords: ['granite', 'marble'] })),
    ).toBeNull();
  });
  it('catalog view, GST, age, order value', () => {
    expect(hardFilterSkip(card({ catalogView: true }), s())).toMatch(
      /catalog view/,
    );
    expect(
      hardFilterSkip(
        card({ catalogView: true }),
        s({ skipCatalogViews: false }),
      ),
    ).toBeNull();
    expect(
      hardFilterSkip(card({ gstVerified: false }), s({ gstOnly: true })),
    ).toMatch(/GST/);
    expect(hardFilterSkip(card({ postedAgo: '3 days ago' }), s())).toMatch(
      /older than 48/,
    );
    expect(hardFilterSkip(card(), s({ minOrderValue: 200000 }))).toMatch(
      /below/,
    );
    expect(hardFilterSkip(card(), s({ minOrderValue: 80000 }))).toBeNull();
  });
  it('missing info never skips (except GST only)', () => {
    expect(
      hardFilterSkip(
        card({ state: null, postedAgo: null, details: {} }),
        s({ states: ['Rajasthan'], minOrderValue: 1e5 }),
      ),
    ).toBeNull();
  });
});

describe('normalizeBuyLeadSettings', () => {
  it('defaults and bounds', () => {
    expect(normalizeBuyLeadSettings(undefined)).toEqual(BUYLEAD_DEFAULTS);
    expect(
      normalizeBuyLeadSettings({ dailyLimit: 9999, mode: 'x' }),
    ).toMatchObject({ dailyLimit: 500, mode: 'approve' });
  });
});

describe('productOverlap', () => {
  it('matches a pulled lead product to the bought card', () => {
    expect(
      productOverlap('Makrana White Marble', 'Makrana White Marble Slab'),
    ).toBe(1);
    expect(
      productOverlap('P White Granite Slabs', 'Black Granite'),
    ).toBeCloseTo(1 / 3);
  });
});

describe('startOfIndiaDay', () => {
  it('is 18:30 UTC of the previous day', () => {
    expect(
      startOfIndiaDay(new Date('2026-11-04T10:00:00Z')).toISOString(),
    ).toBe('2026-11-03T18:30:00.000Z');
    expect(
      startOfIndiaDay(new Date('2026-11-04T20:00:00Z')).toISOString(),
    ).toBe('2026-11-04T18:30:00.000Z');
  });
});

describe('decisionFingerprint', () => {
  const base = normalizeBuyLeadSettings({
    rules: 'Italian marble, min 2000 sq ft',
    minOrderValue: 200000,
  });
  it('changes when rules or filters change', () => {
    expect(decisionFingerprint({ ...base, rules: 'Granite only' })).not.toBe(
      decisionFingerprint(base),
    );
    expect(decisionFingerprint({ ...base, minOrderValue: 100000 })).not.toBe(
      decisionFingerprint(base),
    );
    expect(decisionFingerprint({ ...base, excludeWords: ['tiles'] })).not.toBe(
      decisionFingerprint(base),
    );
  });
  it('ignores on/off, mode, daily limit and word order / case', () => {
    expect(
      decisionFingerprint({
        ...base,
        enabled: true,
        mode: 'auto',
        dailyLimit: 5,
      }),
    ).toBe(decisionFingerprint(base));
    expect(
      decisionFingerprint({ ...base, states: ['Rajasthan', 'Delhi'] }),
    ).toBe(decisionFingerprint({ ...base, states: ['delhi', 'RAJASTHAN'] }));
  });
});

describe('autopilot', () => {
  const base = normalizeBuyLeadSettings({});

  it('maps the level to enabled + mode and back', () => {
    expect(levelToSettings('watch')).toEqual({ enabled: false, mode: 'approve' });
    expect(levelToSettings('approve')).toEqual({ enabled: true, mode: 'approve' });
    expect(levelToSettings('auto')).toEqual({ enabled: true, mode: 'auto' });
    expect(buyLeadLevel({ enabled: false, mode: 'auto' })).toBe('watch');
    expect(buyLeadLevel({ enabled: true, mode: 'auto' })).toBe('auto');
    expect(buyLeadLevel({ enabled: true, mode: 'approve' })).toBe('approve');
  });

  it('keeps old settings working (hours, schedule and pause default to off)', () => {
    expect(base).toMatchObject({ hoursOn: false, scheduleOn: false, pausedAt: null, pauseReason: null });
    const s = normalizeBuyLeadSettings({ hoursOn: true, hoursStart: 99, hoursEnd: 0, scheduleEveryMin: 1 });
    expect(s.hoursStart).toBe(23);
    expect(s.hoursEnd).toBe(24); // 0 = midnight
    expect(s.scheduleEveryMin).toBe(5);
    // A pause reason without a pause time is dropped; a bad date is ignored.
    expect(normalizeBuyLeadSettings({ pauseReason: 'credits' }).pauseReason).toBeNull();
    expect(normalizeBuyLeadSettings({ pausedAt: 'x', pauseReason: 'credits' }).pausedAt).toBeNull();
  });

  it('checks buying hours in India time, including hours that wrap midnight', () => {
    const day = { ...base, hoursOn: true, hoursStart: 9, hoursEnd: 19 };
    // 04:00 UTC = 09:30 IST; 14:00 UTC = 19:30 IST.
    expect(withinBuyingHours(day, new Date('2026-11-05T04:00:00Z'))).toBe(true);
    expect(withinBuyingHours(day, new Date('2026-11-05T14:00:00Z'))).toBe(false);
    expect(withinBuyingHours({ ...day, hoursOn: false }, new Date('2026-11-05T14:00:00Z'))).toBe(true);
    const night = { ...base, hoursOn: true, hoursStart: 22, hoursEnd: 6 };
    expect(withinBuyingHours(night, new Date('2026-11-05T17:30:00Z'))).toBe(true); // 23:00 IST
    expect(withinBuyingHours(night, new Date('2026-11-05T08:30:00Z'))).toBe(false); // 14:00 IST
  });

  it('knows when it is paused', () => {
    const now = new Date('2026-11-05T10:00:00Z');
    expect(isPaused(base, now)).toBe(false);
    expect(isPaused({ pausedAt: now.toISOString(), pausedUntil: null }, now)).toBe(true);
    expect(isPaused({ pausedAt: '2026-11-05T08:00:00Z', pausedUntil: '2026-11-05T09:00:00Z' }, now)).toBe(false);
    expect(isPaused({ pausedAt: '2026-11-05T08:00:00Z', pausedUntil: '2026-11-05T11:00:00Z' }, now)).toBe(true);
  });

  it('pauses on no credits, or after three failures in a row', () => {
    const now = new Date('2026-11-05T10:00:00Z');
    expect(pauseAfterFailure('You have no credits left. Please recharge', [], now)).toEqual({ reason: 'credits', until: null });
    expect(pauseAfterFailure('Something odd', ['failed', 'failed'], now)).toBeNull();
    expect(pauseAfterFailure('Something odd', ['failed', 'failed', 'failed'], now)).toEqual({
      reason: 'errors',
      until: '2026-11-05T12:00:00.000Z',
    });
    // A success in the last three breaks the streak.
    expect(pauseAfterFailure('Something odd', ['failed', 'bought', 'failed'], now)).toBeNull();
  });

  it('tells the extension what it may do now', () => {
    const on = { ...base, enabled: true, mode: 'auto' as const, scheduleOn: true, hoursOn: true };
    const inHours = new Date('2026-11-05T05:00:00Z');
    expect(autopilotView(on, inHours)).toMatchObject({ level: 'auto', canAutoBuy: true, shouldRun: true });
    expect(autopilotView({ ...on, pausedAt: inHours.toISOString(), pauseReason: 'credits' }, inHours)).toMatchObject({
      paused: true,
      canAutoBuy: false,
      shouldRun: false,
      pauseReason: 'credits',
    });
    expect(autopilotView({ ...on, enabled: false }, inHours)).toMatchObject({ level: 'watch', canAutoBuy: false, shouldRun: false });
    expect(autopilotView(on, new Date('2026-11-05T16:00:00Z'))).toMatchObject({ withinHours: false, canAutoBuy: false });
  });
});

describe('after-buy settings', () => {
  it('are off by default and clamp the minutes', () => {
    const d = normalizeBuyLeadSettings({});
    expect(d).toMatchObject({ afterBuyCallTask: false, afterBuyFillLead: false, afterBuySuggestOpener: false, afterBuyCallMinutes: 5 });
    expect(normalizeBuyLeadSettings({ afterBuyCallTask: true, afterBuyCallMinutes: 9999 })).toMatchObject({
      afterBuyCallTask: true,
      afterBuyCallMinutes: 240,
    });
  });
});

describe('buy-lead fixes (2026-11-13)', () => {
  it('end hour 0 means midnight, not 1:00', () => {
    const { normalizeBuyLeadSettings: n } = jest.requireActual('./buylead.util.js');
    expect(n({ hoursOn: true, hoursStart: 0, hoursEnd: 0 }).hoursEnd).toBe(24);
    expect(n({ hoursOn: true, hoursStart: 9, hoursEnd: 19 }).hoursEnd).toBe(19);
  });
  it('a catalogue view is named plainly for the AI', () => {
    const { cardForPrompt: c } = jest.requireActual('./buylead.util.js');
    expect(c({ key: 'k', title: 'Azul White Granite', catalogView: true })).toMatch(
      /catalogue view: YES \(the buyer viewed the catalogue of "Azul White Granite"/,
    );
    expect(c({ key: 'k', title: 'X', catalogView: false })).toMatch(/catalogue view: no/);
  });
});
