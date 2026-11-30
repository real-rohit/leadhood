import { approvalStep, suggestPromotions, type PromotionApprovalRow } from './autonomy-promotion.util.js';

const rows = (n: number, row: PromotionApprovalRow) => Array.from({ length: n }, () => ({ ...row }));

describe('suggestPromotions', () => {
  const assisted = () => 'assisted' as const;

  it('suggests auto at ≥95% unedited with enough samples', () => {
    const list = [
      ...rows(19, { trigger: 'shadow_quote', payloadKind: 'send_customer_quote', status: 'approved' }),
      ...rows(1, { trigger: 'shadow_quote', payloadKind: 'send_customer_quote', status: 'countered', counterValue: '170' }),
    ];
    expect(suggestPromotions(list, assisted)).toEqual([
      { step: 'customer_quote', current: 'assisted', suggested: 'auto', approvals: 20, unedited: 19, uneditedPct: 95 },
    ]);
  });

  it('does not suggest below 95%, under the sample size, or when already auto', () => {
    const low = [...rows(9, { trigger: 'max_rounds', payloadKind: 'send_counter', status: 'approved' }), ...rows(1, { trigger: 'max_rounds', payloadKind: 'send_counter', status: 'rejected' })];
    expect(suggestPromotions(low, assisted)).toEqual([]);
    expect(suggestPromotions(rows(5, { trigger: 'x', payloadKind: 'send_rfq', status: 'approved' }), assisted)).toEqual([]);
    expect(suggestPromotions(rows(12, { trigger: 'x', payloadKind: 'send_rfq', status: 'approved' }), () => 'auto')).toEqual([]);
  });

  it('never counts low margin, pending or expired approvals', () => {
    const list = [
      ...rows(12, { trigger: 'low_margin', payloadKind: 'send_customer_quote', status: 'approved' }),
      ...rows(12, { trigger: 'shadow_quote', payloadKind: 'send_customer_quote', status: 'pending' }),
    ];
    expect(suggestPromotions(list, assisted)).toEqual([]);
  });
});

describe('approvalStep', () => {
  it('maps payload kinds and triggers to steps', () => {
    expect(approvalStep('high_value', 'close_deal')).toBe('close');
    expect(approvalStep('qc_low_match', null)).toBe('qc_dispatch');
    expect(approvalStep('credit', null)).toBeNull();
  });
});
