import {
  acceptOrCounter,
  decideAfterVendor,
  decideCustomerOffer,
  decideVendorCounter,
  mesoPackages,
  stepDown,
  type NegotiationParams,
  type NegotiationState,
} from './negotiation-engine.util.js';

const P: NegotiationParams = {
  freight: 15,
  otherCosts: 0,
  minMargin: 20,
  maxCustomerRounds: 3,
  maxVendorRounds: 2,
  maxDiscountPerRoundPct: 3,
  bufferPct: 2,
  approvalValueLimit: 0,
};

describe('negotiation engine (spec section 11)', () => {
  it('runs the worked example: ₹190 quote, customer ₹170 → ask vendor ~₹135, vendor ₹140 → counter ₹178, customer ₹175 → deal, margin ₹20', () => {
    const s1: NegotiationState = { vendorRate: 150, ourLastCustomerRate: 190, customerRound: 1, vendorRounds: 0 };
    const ask = decideCustomerOffer(s1, 170, P);
    expect(ask.action).toBe('ask_vendor');
    if (ask.action !== 'ask_vendor') throw new Error('expected ask');
    expect(ask.askVendor).toBeGreaterThanOrEqual(133);
    expect(ask.askVendor).toBeLessThanOrEqual(136);
    expect(ask.leverageRate).toBeNull();

    const counter = decideAfterVendor(s1, 170, 140, P);
    expect(counter).toMatchObject({ action: 'counter', rate: 178, landed: 155, approval: [] });

    const s2: NegotiationState = { vendorRate: 140, ourLastCustomerRate: 178, customerRound: 2, vendorRounds: 1 };
    const deal = decideCustomerOffer(s2, 175, P);
    expect(deal).toMatchObject({ action: 'accept', rate: 175, margin: 20, approval: [] });
  });

  it('escalates after the max customer rounds', () => {
    const s: NegotiationState = { vendorRate: 150, ourLastCustomerRate: 185, customerRound: 4, vendorRounds: 1 };
    expect(decideCustomerOffer(s, 160, P)).toEqual({ action: 'escalate', reason: 'max rounds' });
  });

  it('stops asking the vendor after the max vendor rounds and holds at the floor', () => {
    const s: NegotiationState = { vendorRate: 150, ourLastCustomerRate: 186, customerRound: 3, vendorRounds: 2 };
    const d = decideCustomerOffer(s, 170, P);
    expect(d.action).toBe('counter');
    if (d.action !== 'counter') throw new Error('expected counter');
    // floor = 150 + 15 + 20 = 185; the 3 % step from 186 is 180.42 → the floor wins
    expect(d.rate).toBe(185);
    expect(d.margin).toBe(20);
  });

  it('steps down at most 3 % per round when the offer already covers the floor', () => {
    const s: NegotiationState = { vendorRate: 150, ourLastCustomerRate: 200, customerRound: 1, vendorRounds: 0 };
    const d = decideCustomerOffer(s, 186, P); // vendor target 151 ≥ 150
    expect(d).toMatchObject({ action: 'counter', rate: 194 }); // 200 × 0.97
    const d2 = decideCustomerOffer({ ...s, ourLastCustomerRate: 194, customerRound: 2 }, 189, P);
    expect(d2).toMatchObject({ action: 'accept', rate: 189 }); // 194 × 0.97 = 188.18 ≤ 189
  });

  it('a vendor that does not answer in time: counter with the old vendor rate and the plain 3 % step', () => {
    const s: NegotiationState = { vendorRate: 150, ourLastCustomerRate: 190, customerRound: 1, vendorRounds: 1 };
    expect(decideAfterVendor(s, 170, null, P)).toMatchObject({ action: 'counter', rate: 185 }); // floor 185 > 184.3
  });

  it('asks for approval below the min margin or above the value limit', () => {
    const lowMargin = acceptOrCounter(190, 175, 150, { ...P, minMargin: 0 });
    expect(lowMargin.approval).toEqual([]);
    expect(acceptOrCounter(180, 180, 150, P)).toMatchObject({ action: 'accept', rate: 180, approval: ['low_margin'] });
    const big = decideAfterVendor({ vendorRate: 150, ourLastCustomerRate: 190, customerRound: 1, vendorRounds: 1 }, 170, 140, {
      ...P,
      qty: 2000,
      approvalValueLimit: 200000,
    });
    expect(big.approval).toEqual(['high_value']);
  });

  it("uses another vendor's real lower quote as leverage (never invented)", () => {
    const s: NegotiationState = { vendorRate: 150, ourLastCustomerRate: 190, customerRound: 1, vendorRounds: 0, otherVendorRate: 146 };
    const d = decideCustomerOffer(s, 170, P);
    expect(d).toMatchObject({ action: 'ask_vendor', leverageRate: 146 });
    expect(decideCustomerOffer({ ...s, otherVendorRate: 155 }, 170, P)).toMatchObject({ leverageRate: null });
  });

  it('never accepts above our own last rate and never counters below the offer', () => {
    expect(acceptOrCounter(190, 195, 150, P)).toMatchObject({ action: 'accept', rate: 190 });
    expect(stepDown(190, 175, 3, 177.33)).toBe(177.33);
    expect(stepDown(190, 186, 3, 177.33)).toBe(186);
  });

  it('takes a vendor counter at or under the ask, else meets halfway once', () => {
    expect(decideVendorCounter(134, 134, 1, 2)).toEqual({ action: 'take', rate: 134 });
    expect(decideVendorCounter(134, 142, 1, 2)).toEqual({ action: 'counter_vendor', rate: 138 });
    expect(decideVendorCounter(134, 142, 2, 2)).toEqual({ action: 'keep', rate: 142 });
  });

  it('rejects an offer it cannot read', () => {
    expect(decideCustomerOffer({ vendorRate: 150, ourLastCustomerRate: 190, customerRound: 1, vendorRounds: 0 }, 0, P).action).toBe('escalate');
  });
});

describe('MESO packages', () => {
  const base = { rate: 190, landed: 165, minMargin: 15, qty: 2000, advancePct: 50, deliveryDays: 5 };

  it('offers base, freight-break and full-advance packages, all above the min margin', () => {
    const pk = mesoPackages({ ...base, freightTiers: [{ minQty: 0, rate: 15 }, { minQty: 2500, rate: 12 }] });
    expect(pk.map((p) => p.key)).toEqual(['base', 'more_qty', 'full_advance']);
    expect(pk[1]).toMatchObject({ rate: 187, qty: 2500, marginPerUnit: 25, note: 'add 500 sqft and freight drops ₹3/sqft' });
    expect(pk[2].advancePct).toBe(100);
    expect(pk[2].rate).toBeLessThan(190);
    for (const p of pk) expect(p.marginPerUnit).toBeGreaterThanOrEqual(15);
  });

  it('keeps at most 3 and skips packages that would break the min margin', () => {
    const pk = mesoPackages({
      ...base,
      rate: 181,
      freightTiers: [{ minQty: 0, rate: 15 }, { minQty: 2500, rate: 12 }],
      slowDelivery: { extraDays: 7, discountPerUnit: 2 },
    });
    expect(pk.length).toBeLessThanOrEqual(3);
    for (const p of pk) expect(p.marginPerUnit).toBeGreaterThanOrEqual(15);
    expect(mesoPackages({ ...base, advancePct: 100 }).map((p) => p.key)).toEqual(['base']);
  });
});
