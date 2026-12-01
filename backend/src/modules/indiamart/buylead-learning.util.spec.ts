import {
  coachSuggestions,
  daysLeftInWeek,
  orderBand,
  overrideExamples,
  pacedDailyLimit,
  productGroup,
  repeatBuyerSkip,
  repeatKey,
  startOfIndiaWeek,
  suggestionPatch,
  summarizeOutcomes,
  type OutcomeRow,
} from './buylead-learning.util.js';

const row = (o: Partial<OutcomeRow> = {}): OutcomeRow => ({
  title: 'Italian Marble Slabs',
  state: 'Rajasthan',
  orderValueText: 'Rs. 50,000 to 1 Lakh',
  boughtAt: new Date('2026-11-04T05:00:00Z'),
  hour: 10,
  inCrm: true,
  replied: false,
  stageKind: 'open',
  value: 0,
  ...o,
});

describe('outcome summary', () => {
  it('groups products and bands', () => {
    expect(productGroup('Italian Marble Slabs 18mm')).toBe('italian marble');
    expect(productGroup('Need Granite')).toBe('granite');
    expect(productGroup('12')).toBe('other');
    expect(orderBand('Rs. 10,000 - 20,000')).toBe('under 25k');
    expect(orderBand('Rs. 50,000 to 1 Lakh')).toBe('25k to 1 lakh');
    expect(orderBand('Rs. 2 to 3 Lakh')).toBe('1 to 5 lakh');
    expect(orderBand('Rs. 1 Crore')).toBe('above 5 lakh');
    expect(orderBand(null)).toBe('unknown');
  });

  it('counts replies, wins, money and cost per win', () => {
    const rows = [
      row({ replied: true, stageKind: 'won', value: 120_000 }),
      row({ replied: true, stageKind: 'lost' }),
      row({}),
      row({ inCrm: false, stageKind: null }),
    ];
    const s = summarizeOutcomes(rows, 100);
    expect(s.totals).toMatchObject({
      bought: 4,
      inCrm: 3,
      replied: 2,
      replyRatePct: 50,
      won: 1,
      lost: 1,
      winRatePct: 25,
      revenue: 120_000,
      spend: 400,
      costPerLead: 100,
      costPerReply: 200,
      costPerWin: 400,
      roi: 300,
    });
    expect(s.byState[0]).toMatchObject({ key: 'rajasthan', bought: 4, replied: 2 });
  });

  it('shows no money when the credit price is unknown', () => {
    const s = summarizeOutcomes([row({ replied: true })], 0);
    expect(s.totals).toMatchObject({ spend: 0, costPerLead: null, costPerWin: null, roi: null });
  });
});

describe('rule coach', () => {
  const none = { excludeStates: [] as string[], excludeWords: [] as string[], minOrderValue: 0 };

  it('suggests skipping a state or product that was bought 5 times with no reply', () => {
    const rows = [
      ...Array.from({ length: 5 }, () => row({ state: 'Kerala', title: 'Ceramic Tiles' })),
      ...Array.from({ length: 6 }, () => row({ replied: true })),
    ];
    const sug = coachSuggestions(summarizeOutcomes(rows, 0), [], none);
    expect(sug.map((x) => x.id)).toEqual(['excludeStates:add:kerala', 'excludeWords:add:ceramic tiles']);
    expect(sug[0].safe).toBe(true);
    expect(sug[1].safe).toBe(false);
    // Already on the skip list: nothing to suggest.
    expect(coachSuggestions(summarizeOutcomes(rows, 0), [], { ...none, excludeStates: ['Kerala'] }).map((x) => x.id)).toEqual([
      'excludeWords:add:ceramic tiles',
    ]);
  });

  it('needs enough leads before it says anything', () => {
    const rows = Array.from({ length: 4 }, () => row({ state: 'Kerala' }));
    expect(coachSuggestions(summarizeOutcomes(rows, 0), [], none)).toEqual([]);
  });

  it('suggests a higher minimum when low orders rarely reply', () => {
    const rows = [
      ...Array.from({ length: 10 }, () => row({ orderValueText: 'Rs. 10,000 - 20,000' })),
      ...Array.from({ length: 10 }, () => row({ replied: true })),
    ];
    const sug = coachSuggestions(summarizeOutcomes(rows, 0), [], none).filter((x) => x.field === 'minOrderValue');
    expect(sug).toHaveLength(1);
    expect(sug[0]).toMatchObject({ action: 'set', value: 25_000, safe: false });
  });

  it('suggests removing a skip word the owner keeps overriding', () => {
    const o = Array.from({ length: 3 }, () => ({ kind: 'bought_despite_skip' as const, title: 'Granite Tiles', state: 'Gujarat' }));
    const sug = coachSuggestions(summarizeOutcomes([], 0), o, { ...none, excludeWords: ['tiles'], excludeStates: ['Gujarat'] });
    expect(sug.map((x) => x.id).sort()).toEqual(['excludeStates:remove:gujarat', 'excludeWords:remove:tiles']);
    expect(sug.every((x) => x.safe)).toBe(true);
  });

  it('turns a suggestion into a settings patch', () => {
    expect(suggestionPatch(none, { id: 'a', field: 'excludeStates', action: 'add', value: 'kerala', reason: '', safe: true })).toEqual({
      excludeStates: ['kerala'],
    });
    expect(
      suggestionPatch({ ...none, excludeWords: ['Tiles', 'x'] }, { id: 'a', field: 'excludeWords', action: 'remove', value: 'tiles', reason: '', safe: true }),
    ).toEqual({ excludeWords: ['x'] });
    expect(suggestionPatch(none, { id: 'a', field: 'minOrderValue', action: 'set', value: 25000, reason: '', safe: false })).toEqual({
      minOrderValue: 25000,
    });
  });
});

describe('credit pacing', () => {
  // Wednesday 2026-11-04 (IST): 5 days left including today.
  const wed = new Date('2026-11-04T06:00:00Z');

  it('counts days and the week start in India time', () => {
    expect(daysLeftInWeek(wed)).toBe(5);
    expect(daysLeftInWeek(new Date('2026-11-02T03:00:00Z'))).toBe(7); // Monday
    expect(daysLeftInWeek(new Date('2026-11-08T10:00:00Z'))).toBe(1); // Sunday
    expect(startOfIndiaWeek(wed).toISOString()).toBe('2026-11-01T18:30:00.000Z'); // Monday 00:00 IST
  });

  it('spreads the weekly budget over the days left, never above the daily limit', () => {
    const s = { dailyLimit: 25, weeklyCreditBudget: 50 };
    // 20 used before today, 0 today: 30 left over 5 days = 6.
    expect(pacedDailyLimit(s, 20, 0, wed)).toBe(6);
    // 5 of today's already used: the allowance for today does not shrink as it is spent.
    expect(pacedDailyLimit(s, 25, 5, wed)).toBe(6);
    expect(pacedDailyLimit({ dailyLimit: 4, weeklyCreditBudget: 50 }, 0, 0, wed)).toBe(4);
    expect(pacedDailyLimit({ dailyLimit: 25, weeklyCreditBudget: 0 }, 99, 0, wed)).toBe(25);
    expect(pacedDailyLimit(s, 60, 0, wed)).toBe(0);
  });
});

describe('buyer memory and examples', () => {
  it('skips a similar BuyLead from the same city bought lately', () => {
    const keys = new Set([repeatKey({ title: 'Italian Marble Slabs', city: 'Jaipur' })]);
    expect(repeatBuyerSkip({ title: 'italian marble 20mm', city: 'jaipur' }, keys)).toMatch(/Already bought a similar BuyLead from jaipur/);
    expect(repeatBuyerSkip({ title: 'Italian Marble Slabs', city: 'Delhi' }, keys)).toBeNull();
    expect(repeatBuyerSkip({ title: 'Italian Marble Slabs', city: null }, keys)).toBeNull();
  });

  it('writes the owner choices for the AI', () => {
    const text = overrideExamples([
      { kind: 'bought_despite_skip', title: 'Granite Tiles', state: 'Gujarat', reason: null, orderValue: 'Rs. 1 Lakh' },
      { kind: 'declined_pick', title: 'Marble Powder', state: null, reason: null },
    ]);
    expect(text).toContain('BOUGHT these although the AI had said skip');
    expect(text).toContain('- Granite Tiles (Gujarat), order Rs. 1 Lakh');
    expect(text).toContain('DECLINED these although the AI had said buy');
    expect(overrideExamples([])).toBe('');
  });
});
