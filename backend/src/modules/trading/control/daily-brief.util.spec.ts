import { dailyBriefText, isBriefHour } from './daily-brief.util.js';

describe('dailyBriefText', () => {
  it('lists yesterday, approvals and the top 3 stuck deals', () => {
    expect(
      dailyBriefText({
        dayKey: '2026-11-17',
        enquiries: 5,
        rfqsSent: 12,
        quotesIn: 8,
        customerQuotes: 3,
        dealsWon: 2,
        margin: 34500.4,
        approvalsPending: 1,
        stuck: [
          { dealNo: 212, stage: 'NEGOTIATING', hours: 50 },
          { dealNo: 9, stage: 'SOURCING', hours: 5.4 },
          { dealNo: 3, stage: 'PI_SENT', hours: 30 },
          { dealNo: 4, stage: 'PI_SENT', hours: 3 },
        ],
      }),
    ).toBe(
      [
        'Trading brief for 2026-11-17',
        'Enquiries: 5 · RFQs sent: 12 · Vendor quotes: 8 · Customer quotes: 3',
        'Deals won: 2 · Margin: ₹34,500',
        'Approvals waiting: 1',
        'Stuck: #212 NEGOTIATING 2 days, #9 SOURCING 5 h, #3 PI_SENT 30 h',
      ].join('\n'),
    );
  });

  it('skips the stuck line when nothing is stuck; brief hour is 9', () => {
    expect(dailyBriefText({ dayKey: 'd', enquiries: 0, rfqsSent: 0, quotesIn: 0, customerQuotes: 0, dealsWon: 0, margin: 0, approvalsPending: 0, stuck: [] })).not.toMatch(/Stuck/);
    expect(isBriefHour(9)).toBe(true);
    expect(isBriefHour(10)).toBe(false);
  });
});
