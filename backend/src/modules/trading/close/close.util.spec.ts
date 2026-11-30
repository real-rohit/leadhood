import { createHmac } from 'node:crypto';
import { isValidRazorpayWebhook } from '../../billing/razorpay.client.js';
import {
  advanceAmount,
  hsnGstForForm,
  materialTitle,
  parseRazorpayPaymentLinkEvent,
  piSpecLines,
  razorpayEventId,
  reconfirmChanged,
  vendorAdvanceDue,
} from './close.util.js';

describe('hsnGstForForm', () => {
  it('block → 2515 5%, slab / tile / unknown → 6802 18%', () => {
    expect(hsnGstForForm('block')).toEqual({ hsn: '2515', gstPct: 5 });
    expect(hsnGstForForm('slab')).toEqual({ hsn: '6802', gstPct: 18 });
    expect(hsnGstForForm('tile')).toEqual({ hsn: '6802', gstPct: 18 });
    expect(hsnGstForForm(undefined)).toEqual({ hsn: '6802', gstPct: 18 });
  });
});

describe('PI lines', () => {
  it('builds the title and measurable spec lines', () => {
    expect(materialTitle('Alaska White', { size: '9x5 ft', thicknessMm: 18, finish: 'Polished' })).toBe('Alaska White · 9x5 ft · 18 mm · Polished');
    expect(piSpecLines({ thicknessMm: 18, thicknessToleranceMm: 0.5, finish: 'Polished', resinAllowed: false, breakagePct: 1 }, { lotNo: 'L-77' })).toEqual([
      'Thickness: 18 mm ± 0.5 mm',
      'Lot: L-77 (material is supplied from this lot only)',
      'Finish: Polished',
      'Resin: no resin treatment',
      'Breakage allowance: up to 1% of quantity',
      'Claims for breakage or mismatch must reach us within 48 hours of delivery, with photos.',
    ]);
  });
});

describe('money', () => {
  it('advance and vendor advance', () => {
    expect(advanceAmount(405920.4, 50)).toBe(202960);
    expect(advanceAmount(0, 50)).toBe(0);
    expect(vendorAdvanceDue('advance', 140, 2000, 50)).toBe(140000);
    expect(vendorAdvanceDue('after_qc', 140, 2000, 50)).toBe(0);
  });

  it('reconfirm change check', () => {
    expect(reconfirmChanged(140, 140.5, 2000, 2500)).toEqual({ rateChanged: false, stockShort: false });
    expect(reconfirmChanged(140, 145, 2000, null)).toEqual({ rateChanged: true, stockShort: false });
    expect(reconfirmChanged(140, null, 2000, 1500)).toEqual({ rateChanged: false, stockShort: true });
  });
});

describe('Razorpay webhook', () => {
  const body = {
    event: 'payment_link.paid',
    payload: {
      payment_link: { entity: { id: 'plink_1', amount_paid: 20296000, status: 'paid', reference_id: 'trade_abc' } },
      payment: { entity: { id: 'pay_9', amount: 20296000 } },
    },
  };

  it('parses payment_link.paid in INR', () => {
    expect(parseRazorpayPaymentLinkEvent(body)).toEqual({
      event: 'payment_link.paid',
      linkId: 'plink_1',
      referenceId: 'trade_abc',
      paymentId: 'pay_9',
      amountPaid: 202960,
      linkStatus: 'paid',
    });
    expect(parseRazorpayPaymentLinkEvent({ event: 'payment.captured' })).toBeNull();
  });

  it('uses the header event id, else event + payment id', () => {
    const p = parseRazorpayPaymentLinkEvent(body)!;
    expect(razorpayEventId('evt_123', p)).toBe('evt_123');
    expect(razorpayEventId(undefined, p)).toBe('payment_link.paid:pay_9');
  });

  it('checks HMAC-SHA256 over the raw body', () => {
    const raw = Buffer.from(JSON.stringify(body));
    const sig = createHmac('sha256', 'whsec').update(raw).digest('hex');
    expect(isValidRazorpayWebhook(raw, sig, 'whsec')).toBe(true);
    expect(isValidRazorpayWebhook(Buffer.from(JSON.stringify({ ...body, x: 1 })), sig, 'whsec')).toBe(false);
    expect(isValidRazorpayWebhook(raw, sig, '')).toBe(false);
  });
});
