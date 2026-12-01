import {
  campaignMessage,
  campaignResult,
  campaignTotals,
} from './marketing-campaigns.util.js';

describe('offline campaigns (G8.1)', () => {
  it('fills in a natural WhatsApp message for each kind of campaign', () => {
    expect(campaignMessage('newspaper', 'Stone Expert')).toBe(
      'Hi Stone Expert, I saw your newspaper ad and would like to know more',
    );
    expect(campaignMessage('exhibition', null)).toBe(
      'Hi, I saw your stall at the exhibition and would like to know more',
    );
  });

  it('works out what each rupee brought back, and stays empty without a cost or results', () => {
    expect(
      campaignResult(8000, {
        scans: 40,
        enquiries: 10,
        won: 2,
        revenue: 180000,
      }),
    ).toEqual({
      scans: 40,
      enquiries: 10,
      won: 2,
      revenue: 180000,
      costPerEnquiry: 800,
      costPerSale: 4000,
      returnPerRupee: 22.5,
      scanToEnquiry: 0.25,
    });
    expect(
      campaignResult(0, { scans: 0, enquiries: 0, won: 0, revenue: 0 }),
    ).toMatchObject({
      costPerEnquiry: null,
      costPerSale: null,
      returnPerRupee: null,
      scanToEnquiry: null,
    });
    // A visitor can scan once and message twice from the same scan: never over 100%.
    expect(
      campaignResult(100, { scans: 1, enquiries: 2, won: 0, revenue: 0 })
        .scanToEnquiry,
    ).toBe(1);
  });

  it('adds campaigns up before dividing', () => {
    expect(
      campaignTotals([
        {
          costInr: 5000,
          numbers: { scans: 20, enquiries: 5, won: 1, revenue: 60000 },
        },
        {
          costInr: 3000,
          numbers: { scans: 10, enquiries: 3, won: 0, revenue: 0 },
        },
      ]),
    ).toMatchObject({
      costInr: 8000,
      enquiries: 8,
      won: 1,
      costPerEnquiry: 1000,
      costPerSale: 8000,
      returnPerRupee: 7.5,
    });
  });
});
