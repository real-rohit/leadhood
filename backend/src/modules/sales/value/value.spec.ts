import { draftFromFormEntry } from '../contracts.js';
import {
  resolveSalesValueSettings,
  settingsPatchError,
  SALES_VALUE_DEFAULTS,
} from './contracts.js';
import { digestDue } from './sales-value-digest.service.js';
import { formatMoney, shouldAsk } from './sales-value-ask.service.js';
import {
  basisText,
  completeItem,
  convertTotals,
  estimateSale,
  normalizeUnit,
  priceAtDate,
  sumByCurrency,
} from './value-estimate.util.js';
import { isAmountOnlyMessage, parseAmountAnswer } from './value-parse.util.js';

describe('S3 amount answers (Indian formats)', () => {
  const cases: Array<[string, 'rate' | 'amount', number]> = [
    ['210 rate', 'rate', 210],
    ['rate 210', 'rate', 210],
    ['Rate 210/sqft', 'rate', 210],
    ['@210', 'rate', 210],
    ['₹210 per sqft', 'rate', 210],
    ['3.5 lakh', 'amount', 350000],
    ['3.5L', 'amount', 350000],
    ['3.5 lac', 'amount', 350000],
    ['₹3,50,000', 'amount', 350000],
    ['total 3,50,000', 'amount', 350000],
    ['amount 185000/-', 'amount', 185000],
    ['1.2 cr', 'amount', 12000000],
    ['2 crore', 'amount', 20000000],
    ['35k', 'amount', 35000],
    ['dhai lakh', 'amount', 250000],
    ['dedh lakh', 'amount', 150000],
    ['saade teen lakh', 'amount', 350000],
    ['sava do lakh', 'amount', 225000],
    ['paune do lakh', 'amount', 175000],
    ['2 lakh 50 hazaar', 'amount', 250000],
    ['साढ़े तीन लाख', 'amount', 350000],
    ['३.५ लाख', 'amount', 350000],
    ['Rs. 4500', 'rate', 4500],
  ];
  it.each(cases)('%s', (text, kind, value) => {
    const p = parseAmountAnswer(text);
    expect(p).not.toBeNull();
    expect(p!.kind).toBe(kind);
    expect(p!.value).toBe(value);
  });

  it('no amount in the text', () => {
    expect(parseAmountAnswer('kal bhejta hoon')).toBeNull();
    expect(parseAmountAnswer('')).toBeNull();
    expect(parseAmountAnswer('do slab aur')).toBeNull(); // a spoken number needs a scale word
  });

  it('a bare number: the reading closest to the known unit price wins', () => {
    expect(
      parseAmountAnswer('210', { quantity: 875, unitPrice: 219 })!.kind,
    ).toBe('rate');
    expect(
      parseAmountAnswer('185000', { quantity: 875, unitPrice: 219 })!.kind,
    ).toBe('amount');
    expect(
      parseAmountAnswer('185000', { quantity: 875, unitPrice: 219 })!.decidedBy,
    ).toBe('size');
    // no price: by size
    expect(parseAmountAnswer('210', { quantity: 875 })!.kind).toBe('rate');
    expect(parseAmountAnswer('185000')!.kind).toBe('amount');
  });

  it('currency named in the answer', () => {
    expect(parseAmountAnswer('$4.5 per sqft')).toMatchObject({
      kind: 'rate',
      value: 4.5,
      currency: 'USD',
    });
    expect(parseAmountAnswer('3.5 lakh')!.currency).toBeNull();
  });

  it('only-an-amount messages (answer without quoting)', () => {
    expect(isAmountOnlyMessage('210 rate')).toBe(true);
    expect(isAmountOnlyMessage('3.5 lakh ji')).toBe(true);
    expect(isAmountOnlyMessage('total 3,50,000 hai')).toBe(true);
    expect(isAmountOnlyMessage('Kal 2 slab aur bhejo')).toBe(false);
    expect(isAmountOnlyMessage('Block 8/2320 ka photo bhejo')).toBe(false);
    expect(isAmountOnlyMessage('hello')).toBe(false);
  });
});

describe('S3 amount arithmetic', () => {
  it('two of quantity / rate / amount give the third', () => {
    expect(completeItem({ quantity: 875, rate: 210 }).amount).toBe(183750);
    expect(completeItem({ quantity: 875, amount: 183750 }).rate).toBe(210);
    expect(completeItem({ rate: 210, amount: 183750 }).quantity).toBe(875);
    expect(completeItem({ quantity: 875.5, rate: 219.25 }).amount).toBe(
      191953.38,
    );
    // a given amount is kept as it is
    expect(completeItem({ quantity: 10, rate: 10, amount: 99 }).amount).toBe(
      99,
    );
    // one value alone: nothing to work out
    expect(completeItem({ quantity: 10 })).toEqual({ quantity: 10 });
  });

  it('a form entry with quantity and amount gets its rate; with quantity and rate its total', () => {
    const map = {
      quantity: 'q',
      rate: 'r',
      amount: 'a',
      fixedUnit: 'sqft',
      fixedCurrency: 'INR',
    };
    const d1 = draftFromFormEntry({ q: '875', a: '183750' }, map, '2026-11-20');
    expect(d1.items![0].rate).toBe(210);
    expect(d1.value).toBe(183750);
    expect(d1.currency).toBe('INR');
    const d2 = draftFromFormEntry({ q: 875, r: 210 }, map, '2026-11-20');
    expect(d2.value).toBe(183750);
    expect(d2.items![0].amount).toBe(183750);
    // currency question wins over the fixed one
    const d3 = draftFromFormEntry(
      { q: 1, a: 5, c: 'usd' },
      { ...map, currency: 'c' },
      '2026-11-20',
    );
    expect(d3.currency).toBe('USD');
    // nothing about money: no value, no currency forced
    const d4 = draftFromFormEntry({ q: 875 }, { quantity: 'q' }, '2026-11-20');
    expect(d4.value).toBeNull();
    expect(d4.currency).toBeUndefined();
  });

  it('units are compared by one spelling', () => {
    expect(normalizeUnit('Sq Ft')).toBe('sqft');
    expect(normalizeUnit('sft')).toBe('sqft');
    expect(normalizeUnit('Nos')).toBe('pcs');
    expect(normalizeUnit('MT')).toBe('ton');
    expect(normalizeUnit('')).toBeNull();
  });
});

describe('S3 estimate rules and standings', () => {
  const product = (rate: number, unit = 'sqft', currency = 'INR') => ({
    source: 'product' as const,
    rate,
    currency,
    unit,
    productName: 'Cappuccino White',
    priceDate: '2026-11-20',
  });

  it('quantity × the price, marked estimated, with the basis in words', () => {
    const out = estimateSale(
      [{ lotRef: '5/211', quantity: 875, unit: 'sqft' }],
      [product(219)],
    );
    expect(out.standing).toBe('estimated');
    if (out.standing !== 'estimated') throw new Error();
    expect(out.value).toBe(191625);
    expect(out.currency).toBe('INR');
    expect(out.basis).toBe(
      'Estimated: 875 sqft × INR 219 (price of Cappuccino White on 2026-11-20)',
    );
  });

  it('a proforma rate names the proforma', () => {
    const out = estimateSale(
      [{ name: 'Statuario', quantity: 100, unit: 'sqft' }],
      [
        {
          source: 'proforma',
          rate: 650,
          currency: 'INR',
          unit: 'sqft',
          proformaNumber: 'PI-0042',
          priceDate: '2026-11-01',
        },
      ],
    );
    expect(out.standing === 'estimated' && out.basis).toBe(
      'Estimated: 100 sqft × INR 650 (rate on proforma PI-0042 of 2026-11-01)',
    );
  });

  it('never an estimate when the price is on request, the quantity is unknown, or no price is found', () => {
    expect(estimateSale([{ quantity: 875 }], [product(0)])).toMatchObject({
      standing: 'missing',
      reason: 'price_on_request',
    });
    expect(estimateSale([{ name: 'X' }], [product(219)])).toMatchObject({
      standing: 'missing',
      reason: 'no_quantity',
    });
    expect(estimateSale([{ quantity: 10 }], [null])).toMatchObject({
      standing: 'missing',
      reason: 'no_price',
    });
    expect(estimateSale([], [])).toMatchObject({
      standing: 'missing',
      reason: 'no_items',
    });
  });

  it('units that differ or mixed currencies stay missing; every item must be priced', () => {
    expect(
      estimateSale([{ quantity: 3, unit: 'slab' }], [product(219, 'sqft')]),
    ).toMatchObject({ reason: 'unit_mismatch' });
    expect(
      estimateSale(
        [
          { quantity: 1, unit: 'sqft' },
          { quantity: 1, unit: 'sqft' },
        ],
        [product(10, 'sqft', 'INR'), product(10, 'sqft', 'USD')],
      ),
    ).toMatchObject({ reason: 'mixed_currency' });
    expect(
      estimateSale(
        [
          { quantity: 1, unit: 'sqft' },
          { quantity: 1, unit: 'sqft' },
        ],
        [product(10), null],
      ),
    ).toMatchObject({
      reason: 'no_price',
      itemIndex: 1,
    });
    // a quantity with no unit: only for products sold per piece ("1" of a lot priced per sqft is not 1 sqft)
    expect(estimateSale([{ quantity: 1 }], [product(5)])).toMatchObject({
      reason: 'unit_unknown',
    });
    const out = estimateSale([{ quantity: 2 }], [product(5, 'pcs')]);
    expect(out.standing === 'estimated' && out.lines[0].unit).toBe('pcs');
  });

  it('the price at the sale date comes from the price history', () => {
    const changes = [
      { at: '2026-11-10T06:00:00Z', from: 200, to: 210 },
      { at: '2026-11-22T06:00:00Z', from: 210, to: 219 },
    ];
    expect(priceAtDate(219, changes, '2026-11-01')).toBe(200);
    expect(priceAtDate(219, changes, '2026-11-15')).toBe(210);
    expect(priceAtDate(219, changes, '2026-11-23')).toBe(219);
    expect(priceAtDate(219, [], '2026-11-01')).toBe(219);
  });

  it('basis text joins several items', () => {
    expect(
      basisText([
        {
          name: 'A',
          quantity: 1,
          unit: null,
          rate: 5,
          amount: 5,
          currency: 'INR',
          source: 'product',
          productName: 'A',
          proformaNumber: null,
          priceDate: null,
        },
        {
          name: 'B',
          quantity: 2,
          unit: 'kg',
          rate: 3,
          amount: 6,
          currency: 'INR',
          source: 'product',
          productName: 'B',
          proformaNumber: null,
          priceDate: null,
        },
      ]),
    ).toBe('Estimated: 1 × INR 5 (price of A) + 2 kg × INR 3 (price of B)');
  });
});

describe('S3 per-currency totals', () => {
  it('values are summed per currency, never across', () => {
    const parts = sumByCurrency([
      { currency: 'INR', value: 100 },
      { currency: 'USD', value: 10 },
      { currency: 'INR', value: 50.5 },
      { currency: null, value: 1 },
    ]);
    expect(parts).toEqual([
      { currency: 'INR', value: 151.5, sales: 3 },
      { currency: 'USD', value: 10, sales: 1 },
    ]);
  });

  it('conversion only at the owner’s rates; currencies without a rate stay apart', () => {
    const parts = [
      { currency: 'INR', value: 1000, sales: 1 },
      { currency: 'USD', value: 10, sales: 1 },
      { currency: 'AED', value: 5, sales: 1 },
    ];
    expect(convertTotals(parts, null, { USD: 84 })).toBeNull();
    expect(convertTotals(parts, 'INR', { USD: 84 })).toEqual({
      value: 1840,
      currency: 'INR',
      unconverted: [{ currency: 'AED', value: 5, sales: 1 }],
    });
  });
});

describe('S3 settings, reminder and the ask-once rule', () => {
  it('everything is off by default (= S1 behaviour)', () => {
    expect(resolveSalesValueSettings(undefined)).toEqual(SALES_VALUE_DEFAULTS);
    expect(SALES_VALUE_DEFAULTS).toMatchObject({
      estimateMissing: false,
      askInGroup: false,
      digest: 'off',
      reportingCurrency: null,
    });
  });

  it('bad stored values fall back; bad patches are refused in plain words', () => {
    expect(
      resolveSalesValueSettings({
        digest: 'hourly',
        reportingCurrency: 'rupee',
        fxRates: { usd: 2, USD: -1, EUR: 90 },
      }),
    ).toMatchObject({
      digest: 'off',
      reportingCurrency: null,
      fxRates: { EUR: 90 },
    });
    expect(settingsPatchError({ digest: 'hourly' as never })).toBe(
      'The reminder must be off, daily or weekly',
    );
    expect(settingsPatchError({ fxRates: { USD: 0 } })).toBe(
      'An exchange rate must be a number above 0',
    );
    expect(settingsPatchError({ reportingCurrency: 'inr' })).toBe(
      'Currency must be a three-letter code such as INR',
    );
    expect(
      settingsPatchError({ reportingCurrency: null, digest: 'weekly' }),
    ).toBeNull();
  });

  it('the reminder is due from 9:00 India time, weekly on Mondays', () => {
    // 2026-11-23 is a Monday. 03:30Z = 09:00 IST.
    expect(digestDue('daily', new Date('2026-11-24T03:29:00Z'))).toBe(false);
    expect(digestDue('daily', new Date('2026-11-24T03:31:00Z'))).toBe(true);
    expect(digestDue('weekly', new Date('2026-11-24T05:00:00Z'))).toBe(false);
    expect(digestDue('weekly', new Date('2026-11-23T05:00:00Z'))).toBe(true);
    expect(digestDue('off', new Date('2026-11-23T05:00:00Z'))).toBe(false);
  });

  it('asks once: only group form entries without an exact value, never twice, never with the setting off', () => {
    const sale = {
      source: 'form_entry',
      status: 'booked',
      valueStanding: 'missing',
      metadata: {},
    } as any;
    expect(shouldAsk(sale, true)).toBe(true);
    expect(shouldAsk(sale, false)).toBe(false);
    expect(shouldAsk({ ...sale, valueStanding: 'estimated' }, true)).toBe(true);
    expect(shouldAsk({ ...sale, valueStanding: 'exact' }, true)).toBe(false);
    expect(shouldAsk({ ...sale, source: 'proforma' }, true)).toBe(false);
    expect(shouldAsk({ ...sale, status: 'cancelled' }, true)).toBe(false);
    expect(
      shouldAsk({ ...sale, metadata: { valueAsk: { state: 'silent' } } }, true),
    ).toBe(false);
    expect(shouldAsk(null, true)).toBe(false);
  });

  it('money reads the Indian way', () => {
    expect(formatMoney(183750, 'INR')).toBe('₹1,83,750');
    expect(formatMoney(4.5, 'USD')).toBe('$4.5');
  });
});
