import {
  answerDate,
  draftFromFormEntry,
  isRepeatSale,
  itemsValue,
  num,
  proformaToStatus,
  resolveSalesSettings,
  tradeStageToStatus,
  valueStandingOf,
} from './contracts.js';

describe('sales ledger rules', () => {
  it('reads money in the ways people type it', () => {
    expect(num('₹1,25,000')).toBe(125000);
    expect(num('Rs. 450')).toBe(450);
    expect(num(' 12.5 ')).toBe(12.5);
    expect(num('')).toBeNull();
    expect(num('abc')).toBeNull();
    expect(num({ a: 1 })).toBeNull();
  });

  it('value standing: exact, estimated, missing', () => {
    expect(valueStandingOf(1000)).toBe('exact');
    expect(valueStandingOf(1000, true)).toBe('estimated');
    expect(valueStandingOf(0)).toBe('missing');
    expect(valueStandingOf(null)).toBe('missing');
  });

  it('item value = amount, else quantity × rate; nothing known = null', () => {
    expect(itemsValue([{ amount: 500 }, { quantity: 10, rate: 25 }])).toBe(750);
    expect(itemsValue([{ quantity: 10 }])).toBeNull();
    expect(itemsValue([])).toBeNull();
  });

  it('dates from forms: ISO and dd/mm/yyyy', () => {
    expect(answerDate('2026-11-03T10:00:00Z')).toBe('2026-11-03');
    expect(answerDate('3/11/2026')).toBe('2026-11-03');
    expect(answerDate('tomorrow')).toBeNull();
  });

  it('a form entry through its mapping', () => {
    const d = draftFromFormEntry(
      {
        c: 'Mr A',
        p: '98765 43210',
        prod: 'Statuario',
        q: '120',
        r: '450',
        dt: '01/11/2026',
        s: 'Ravi',
      },
      {
        customerName: 'c',
        phone: 'p',
        product: 'prod',
        quantity: 'q',
        rate: 'r',
        date: 'dt',
        salesperson: 's',
        fixedUnit: 'sqft',
        status: 'dispatched',
      },
      '2026-11-05T00:00:00Z',
    );
    expect(d).toMatchObject({
      saleDate: '2026-11-01',
      value: 54000,
      customerName: 'Mr A',
      customerPhone: '98765 43210',
      salespersonName: 'Ravi',
      status: 'dispatched',
    });
    expect(d.items).toEqual([
      expect.objectContaining({
        name: 'Statuario',
        quantity: 120,
        unit: 'sqft',
        rate: 450,
      }),
    ]);
  });

  it('a form entry with no amount has no value and the entry date', () => {
    const d = draftFromFormEntry(
      { x: 'Lot 7' },
      { product: 'x' },
      '2026-11-05T20:00:00Z',
    );
    expect(d.value).toBeNull();
    expect(d.saleDate).toBe('2026-11-06'); // India time
    expect(d.status).toBe('booked');
  });

  it('trade deal and proforma statuses', () => {
    expect(tradeStageToStatus('NEGOTIATING')).toBeNull();
    expect(tradeStageToStatus('AGREED')).toBe('booked');
    expect(tradeStageToStatus('DELIVERED')).toBe('dispatched');
    expect(tradeStageToStatus('LOST')).toBe('cancelled');
    expect(
      proformaToStatus({ status: 'sent', grandTotal: 100, receivedTotal: 0 }),
    ).toBeNull();
    expect(
      proformaToStatus({
        status: 'accepted',
        grandTotal: 100,
        receivedTotal: 0,
      }),
    ).toBe('booked');
    expect(
      proformaToStatus({ status: 'sent', grandTotal: 100, receivedTotal: 40 }),
    ).toBe('booked');
    expect(
      proformaToStatus({
        status: 'accepted',
        grandTotal: 100,
        receivedTotal: 100,
      }),
    ).toBe('paid');
    expect(
      proformaToStatus({
        status: 'cancelled',
        grandTotal: 100,
        receivedTotal: 0,
      }),
    ).toBe('cancelled');
  });

  it('repeat sale only on a won deal whose other sales are far away', () => {
    const base = { saleDate: '2026-11-20', gapDays: 30 };
    expect(
      isRepeatSale({
        ...base,
        leadStageKind: 'open',
        otherSaleDates: ['2026-01-01'],
      }),
    ).toBe(false);
    expect(
      isRepeatSale({ ...base, leadStageKind: 'won', otherSaleDates: [] }),
    ).toBe(false);
    expect(
      isRepeatSale({
        ...base,
        leadStageKind: 'won',
        otherSaleDates: ['2026-11-10'],
      }),
    ).toBe(false);
    expect(
      isRepeatSale({
        ...base,
        leadStageKind: 'won',
        otherSaleDates: ['2026-08-01'],
      }),
    ).toBe(true);
    expect(
      isRepeatSale({
        ...base,
        leadStageKind: 'won',
        otherSaleDates: ['2026-08-01', '2026-11-15'],
      }),
    ).toBe(false);
  });

  it('settings: safe defaults and limits', () => {
    expect(resolveSalesSettings(undefined)).toEqual({
      autoMarkWon: false,
      repeatSaleGapDays: 30,
      defaultCurrency: 'INR',
      wonNoticeOn: true,
      wonNoticeTo: 'owner',
      wonNoticeChannel: 'inapp_whatsapp',
    });
    expect(
      resolveSalesSettings({
        autoMarkWon: 'yes',
        repeatSaleGapDays: 900,
        defaultCurrency: 'usd',
        wonNoticeOn: 'no',
        wonNoticeTo: 'everyone',
        wonNoticeChannel: 'sms',
      }),
    ).toEqual({
      autoMarkWon: false,
      repeatSaleGapDays: 365,
      defaultCurrency: 'INR',
      wonNoticeOn: true,
      wonNoticeTo: 'owner',
      wonNoticeChannel: 'inapp_whatsapp',
    });
    expect(
      resolveSalesSettings({
        wonNoticeOn: false,
        wonNoticeTo: 'owner_admins',
        wonNoticeChannel: 'inapp',
      }),
    ).toMatchObject({
      wonNoticeOn: false,
      wonNoticeTo: 'owner_admins',
      wonNoticeChannel: 'inapp',
    });
  });
});
