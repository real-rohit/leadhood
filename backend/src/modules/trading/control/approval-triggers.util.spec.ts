import { evaluateApprovalTriggers } from './approval-triggers.util.js';

const S = { approvalValueLimit: 200000, rateIndexDeviationPct: 25, qcPhotoMatchMin: 80 };
const triggers = (input: Parameters<typeof evaluateApprovalTriggers>[0]) => evaluateApprovalTriggers(input, S).map((h) => h.trigger);

describe('evaluateApprovalTriggers', () => {
  it('needs nothing for a clean step', () => {
    expect(triggers({ marginPerUnit: 25, minMarginPerUnit: 20, totalValue: 150000, rate: 140, rateIndexMedian: 135, qcMatchPct: 91 })).toEqual([]);
  });

  it('flags margin below the minimum', () => {
    const [hit] = evaluateApprovalTriggers({ marginPerUnit: 17, minMarginPerUnit: 20 }, S);
    expect(hit).toEqual({ trigger: 'low_margin', reason: 'margin ₹17 (min ₹20)' });
  });

  it('flags value above ₹2,00,000 but not at it', () => {
    expect(triggers({ totalValue: 200000 })).toEqual([]);
    expect(triggers({ totalValue: 200001 })).toEqual(['high_value']);
  });

  it('flags first vendor deal, credit, rate change, shadow quote', () => {
    expect(triggers({ firstDealWithVendor: true, customerAsksCredit: true, vendorRateChanged: true, shadowQuote: true })).toEqual([
      'first_vendor_deal',
      'credit',
      'vendor_rate_changed',
      'shadow_quote',
    ]);
  });

  it('flags a rate more than 25% from the Rate Index', () => {
    expect(triggers({ rate: 126, rateIndexMedian: 100 })).toEqual(['unusual_rate']);
    expect(triggers({ rate: 74, rateIndexMedian: 100 })).toEqual(['unusual_rate']);
    expect(triggers({ rate: 125, rateIndexMedian: 100 })).toEqual([]);
    expect(triggers({ rate: 200, rateIndexMedian: null })).toEqual([]);
  });

  it('flags QC match under 80% and an unknown match', () => {
    expect(triggers({ qcMatchPct: 79 })).toEqual(['qc_low_match']);
    expect(triggers({ qcMatchPct: null })).toEqual(['qc_low_match']);
    expect(triggers({ qcMatchPct: 80 })).toEqual([]);
  });

  it('flags vendor advance above customer advance received', () => {
    expect(triggers({ vendorAdvance: 50000, customerAdvanceReceived: 40000 })).toEqual(['unbacked_exposure']);
    expect(triggers({ vendorAdvance: 40000, customerAdvanceReceived: 40000 })).toEqual([]);
    expect(triggers({ vendorAdvance: 0, customerAdvanceReceived: 0 })).toEqual([]);
  });

  it('flags max rounds', () => {
    expect(triggers({ roundsUsed: 3, maxRounds: 3 })).toEqual(['max_rounds']);
    expect(triggers({ roundsUsed: 2, maxRounds: 3 })).toEqual([]);
  });
});
