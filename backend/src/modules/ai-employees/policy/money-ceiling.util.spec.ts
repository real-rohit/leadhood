import {
  T5_AUTO_MAX_INR,
  discountsOf,
  proformaAmountOf,
  t5AmountOf,
  t5AutoCheck,
} from './money-ceiling.util.js';

const base = {
  tool: 'create_proforma',
  spend: false,
  discounts: [] as number[],
  limits: {},
  authority: { autoApprovalDiscountPercent: '5', approvalRequiredAmount: null },
};

describe('P5 money ceilings', () => {
  it('estimates a proforma high: GST 28% when a line has no rate, plus charges', () => {
    expect(proformaAmountOf({ items: [{ qty: 10, rate: 100 }] })).toBe(1280);
    expect(
      proformaAmountOf({
        items: [{ qty: 10, rate: 100, taxRatePct: 18, discountPct: 10 }],
      }),
    ).toBe(1062);
    expect(
      proformaAmountOf({
        items: [{ qty: 1, rate: 100, taxRatePct: 0 }],
        charges: [{ amount: 100 }],
      }),
    ).toBe(228);
    expect(proformaAmountOf({ items: [{ qty: 'x', rate: 1 }] })).toBeNull();
    expect(proformaAmountOf({})).toBeNull();
  });

  it('takes the highest known amount (own figure, data, stored total)', () => {
    expect(
      t5AmountOf(
        {
          total: 100,
          data: { items: [{ qty: 1, rate: 1000, taxRatePct: 0 }] },
        },
        50,
      ),
    ).toBe(1000);
    expect(t5AmountOf({ proformaId: 'p' }, 4200)).toBe(4200);
    expect(t5AmountOf({}, null)).toBeNull();
  });

  it('runs a proforma at or under ₹5,000 on Auto; above, unknown or spend is a hold', () => {
    expect(t5AutoCheck({ ...base, amountInr: 4999 })).toBeNull();
    expect(t5AutoCheck({ ...base, amountInr: T5_AUTO_MAX_INR + 1 })?.kind).toBe(
      'hold.over_ceiling',
    );
    expect(t5AutoCheck({ ...base, amountInr: null })?.kind).toBe(
      'hold.over_ceiling',
    );
    expect(t5AutoCheck({ ...base, amountInr: 10, spend: true })?.kind).toBe(
      'hold.real_spend',
    );
    expect(
      t5AutoCheck({ ...base, tool: 'create_pricing_rule', amountInr: 10 })
        ?.kind,
    ).toBe('hold.ask_mode');
  });

  it('a lower grant ceiling or authority "approval above" amount wins', () => {
    expect(
      t5AutoCheck({
        ...base,
        amountInr: 3000,
        limits: { amountCeilingInr: 2000 },
      })?.kind,
    ).toBe('hold.over_ceiling');
    expect(
      t5AutoCheck({
        ...base,
        amountInr: 3000,
        authority: { approvalRequiredAmount: '2500' },
      })?.kind,
    ).toBe('hold.over_ceiling');
  });

  it('a discount above the auto-approval discount is a hold; no authority = no discount on Auto', () => {
    expect(
      t5AutoCheck({ ...base, amountInr: 1000, discounts: [5] }),
    ).toBeNull();
    expect(
      t5AutoCheck({ ...base, amountInr: 1000, discounts: [6] })?.kind,
    ).toBe('hold.over_ceiling');
    expect(
      t5AutoCheck({ ...base, amountInr: 1000, discounts: [1], authority: null })
        ?.kind,
    ).toBe('hold.over_ceiling');
    expect(
      discountsOf({ discountPct: 3, data: { items: [{ discountPct: 7 }] } }),
    ).toEqual([3, 7]);
  });
});
