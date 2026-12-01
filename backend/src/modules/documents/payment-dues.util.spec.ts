import {
  bucketFor,
  checkGstin,
  daysBetween,
  isUpiId,
  reminderText,
  summarizeDues,
  upiPayLink,
} from './payment-dues.util.js';

const row = (o: Record<string, unknown>) =>
  ({
    id: typeof o.id === 'string' ? o.id : 'p1',
    kind: 'proforma',
    status: 'accepted',
    currency: 'INR',
    grandTotal: 1000,
    receivedTotal: 0,
    ...o,
  }) as never;

describe('payment-dues.util', () => {
  it('ages and buckets', () => {
    expect(daysBetween('2026-11-01', '2026-11-18')).toBe(17);
    expect(daysBetween('2026-11-20', '2026-11-18')).toBe(0);
    expect(bucketFor(0)).toBe('0-7');
    expect(bucketFor(8)).toBe('8-30');
    expect(bucketFor(45)).toBe('31-60');
    expect(bucketFor(61)).toBe('60+');
  });

  it('owed = accepted with balance; waiting = sent/viewed; paid and packing lists drop out', () => {
    const s = summarizeDues(
      [
        row({
          id: 'a',
          number: 'PI-1',
          acceptedAt: '2026-10-01T10:00:00Z',
          receivedTotal: 400,
          buyerName: 'Mehta Builders',
        }),
        row({ id: 'b', acceptedAt: '2026-11-15T10:00:00Z' }),
        row({
          id: 'paid',
          acceptedAt: '2026-10-01T10:00:00Z',
          receivedTotal: 1000,
        }),
        row({
          id: 'pack',
          kind: 'packing_list',
          acceptedAt: '2026-10-01T10:00:00Z',
        }),
        row({ id: 'q', status: 'sent', sentAt: '2026-11-10T10:00:00Z' }),
        row({ id: 'draft', status: 'draft' }),
        row({
          id: 'usd',
          currency: 'usd',
          acceptedAt: '2026-11-17T10:00:00Z',
          grandTotal: 50,
        }),
      ],
      '2026-11-18',
    );
    expect(s.owed.map((d) => d.proformaId)).toEqual(['a', 'b', 'usd']);
    expect(s.owed[0]).toMatchObject({
      balance: 600,
      ageDays: 48,
      bucket: '31-60',
      customer: 'Mehta Builders',
    });
    expect(s.waiting.map((d) => d.proformaId)).toEqual(['q']);
    expect(s.totals.INR).toEqual({
      owed: 1600,
      count: 2,
      byBucket: { '0-7': 1000, '8-30': 0, '31-60': 600, '60+': 0 },
    });
    expect(s.totals.USD.owed).toBe(50);
  });

  it('minAgeDays keeps only older dues', () => {
    const s = summarizeDues(
      [
        row({ id: 'a', acceptedAt: '2026-10-01' }),
        row({ id: 'b', acceptedAt: '2026-11-17' }),
      ],
      '2026-11-18',
      { minAgeDays: 7 },
    );
    expect(s.owed.map((d) => d.proformaId)).toEqual(['a']);
  });

  it('builds a UPI pay link only for a valid UPI ID, INR and a positive amount', () => {
    expect(isUpiId('shop@okhdfcbank')).toBe(true);
    expect(isUpiId('not a vpa')).toBe(false);
    expect(
      upiPayLink({
        upiId: 'Shop@OKHDFCBANK',
        payeeName: 'Shree Ram & Co',
        amount: 1234.5,
        note: 'PI-7',
      }),
    ).toBe(
      'upi://pay?pa=shop%40okhdfcbank&pn=Shree%20Ram%20%26%20Co&am=1234.50&cu=INR&tn=PI-7',
    );
    expect(
      upiPayLink({ upiId: 'shop@okhdfcbank', amount: 10, currency: 'USD' }),
    ).toBeNull();
    expect(upiPayLink({ upiId: 'shop@okhdfcbank', amount: 0 })).toBeNull();
    expect(upiPayLink({ upiId: null, amount: 10 })).toBeNull();
  });

  it('writes a reminder with the links it has', () => {
    const t = reminderText({
      customer: 'Ravi',
      number: 'PI-9',
      balance: 5000,
      currency: 'INR',
      ageDays: 12,
      firmName: 'Stone Co',
      upiLink: 'upi://pay?pa=a@b',
      tone: 'firm',
    });
    expect(t).toContain('Hello Ravi,');
    expect(t).toContain('PI-9');
    expect(t).toContain('(12 days)');
    expect(t).toContain('Pay by UPI: upi://pay?pa=a@b');
    expect(t).not.toContain('Bank transfer');
    expect(t.endsWith('Stone Co')).toBe(true);
  });

  it('checks a GSTIN offline', () => {
    expect(checkGstin('27aapfu0939f1zv')).toMatchObject({
      valid: true,
      stateCode: '27',
      stateName: 'Maharashtra',
      pan: 'AAPFU0939F',
    });
    expect(checkGstin('27AAPFU0939F1ZA')).toMatchObject({
      valid: false,
      reason: 'checksum',
    });
    expect(checkGstin('')).toMatchObject({ valid: false, reason: 'empty' });
  });
});
