import { creditFieldsFor } from './convert-spend-caps-to-credits';

describe('convert-spend-caps-to-credits', () => {
  it('adds credit caps for USD-only caps at the given rate', () => {
    expect(
      creditFieldsFor({ dailySpendCapUsd: 5, monthlySpendCapUsd: '30', serviceDailyCapUsd: { replies: 1.5, bogus: 2 } }, 264),
    ).toEqual({ dailySpendCapCredits: 1320, monthlySpendCapCredits: 7920, serviceDailyCapCredits: { replies: 396 } });
  });
  it('leaves caps already in credits alone (safe to run twice)', () => {
    expect(
      creditFieldsFor({ dailySpendCapUsd: 5, dailySpendCapCredits: 500, serviceDailyCapUsd: { replies: 1 }, serviceDailyCapCredits: { replies: 100 } }, 264),
    ).toEqual({});
  });
  it('keeps existing service credit caps when it adds a missing one', () => {
    expect(creditFieldsFor({ serviceDailyCapUsd: { replies: 1, tasks: 0.5 }, serviceDailyCapCredits: { replies: 100 } }, 100)).toEqual({
      serviceDailyCapCredits: { replies: 100, tasks: 50 },
    });
  });
  it('does nothing without caps or without a rate', () => {
    expect(creditFieldsFor({}, 264)).toEqual({});
    expect(creditFieldsFor({ dailySpendCapUsd: 5 }, 0)).toEqual({});
  });
});
