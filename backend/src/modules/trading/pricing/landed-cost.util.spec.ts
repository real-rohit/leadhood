import { DEFAULT_MARGIN_POLICY } from '../trading.types.js';
import {
  freightForQty,
  gstAmount,
  hsnGstFor,
  landedCost,
  marginsFor,
  nextFreightBreak,
  priceQuote,
  roundUpTo,
} from './landed-cost.util.js';

describe('landed cost and customer rate', () => {
  it('adds vendor + freight + loading + other', () => {
    expect(landedCost({ vendorRate: 150, freight: 15 })).toBe(165);
    expect(landedCost({ vendorRate: 150, freight: 12.5, loading: 1.25, other: '0.25' as unknown as number })).toBe(164);
  });

  it('rounds the customer rate up to ₹5', () => {
    expect(roundUpTo(190)).toBe(190);
    expect(roundUpTo(190.01)).toBe(195);
    expect(roundUpTo(186)).toBe(190);
    expect(roundUpTo(181, 10)).toBe(190);
  });

  it('quotes the worked example: vendor ₹150 + freight ₹15, target margin ₹25 → ₹190, floor ₹180', () => {
    const q = priceQuote({ vendorRate: 150, freight: 15, policy: DEFAULT_MARGIN_POLICY });
    expect(q).toEqual({ landed: 165, minMargin: 15, targetMargin: 25, customerRate: 190, floor: 180, margin: 25 });
  });

  it('takes the % margin when it is higher than the per-unit one', () => {
    // landed 400: 8 % = 32 > 15, 12 % = 48 > 25
    expect(marginsFor(DEFAULT_MARGIN_POLICY, 400)).toEqual({ minMargin: 32, targetMargin: 48 });
    expect(priceQuote({ vendorRate: 380, freight: 20, policy: DEFAULT_MARGIN_POLICY }).customerRate).toBe(450);
  });

  it('picks HSN and GST by form: block 2515 at 5 %, slab / tile 6802 at 18 %', () => {
    expect(hsnGstFor('block')).toEqual({ hsn: '2515', gstPct: 5 });
    expect(hsnGstFor('slab')).toEqual({ hsn: '6802', gstPct: 18 });
    expect(hsnGstFor('tile')).toEqual({ hsn: '6802', gstPct: 18 });
    expect(hsnGstFor(null, 'Granite blocks 10 cbm')).toEqual({ hsn: '2515', gstPct: 5 });
    expect(hsnGstFor('other', 'Vitrified tiles')).toEqual({ hsn: '6802', gstPct: 18 });
    expect(hsnGstFor(undefined, 'Alaska White')).toEqual({ hsn: '6802', gstPct: 18 });
    expect(gstAmount(1000, 18)).toBe(180);
  });

  it('reads freight tiers and the next break', () => {
    const tiers = [{ minQty: 0, rate: 15 }, { minQty: 2500, rate: 12 }, { minQty: 5000, rate: 10 }];
    expect(freightForQty(tiers, 2000)).toBe(15);
    expect(freightForQty(tiers, 2600)).toBe(12);
    expect(nextFreightBreak(tiers, 2000)).toEqual({ minQty: 2500, rate: 12, saving: 3 });
    expect(nextFreightBreak(tiers, 6000)).toBeNull();
    expect(nextFreightBreak([], 100)).toBeNull();
  });
});
