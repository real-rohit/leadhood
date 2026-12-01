import { buildChainPayload, type ChainValues } from './proforma-chain.util.js';

const values: ChainValues = {
  number: 'SRS/PI/26-27/0009',
  buyerName: 'Eldeco',
  buyerPhone: '+91 98765 43210',
  buyerGstin: null,
  grandTotal: 141600,
  advanceAmount: 42480,
  currency: 'INR',
  itemsSummary: 'Marble – 1000 SQFT @ 120',
  totalQty: 1000,
  poRef: 'PO-7',
  leadName: 'Meena',
};

describe('buildChainPayload', () => {
  it('fills the Order Booking start form by guessing from labels', () => {
    const { payload, missing } = buildChainPayload(
      [
        { key: 'order_no', label: 'PI no. (order)', type: 'text', required: true },
        { key: 'customer_name', label: 'Customer / party name', type: 'text', required: true },
        { key: 'customer_phone', label: 'Customer phone', type: 'phone' },
        { key: 'pi_amount', label: 'PI total amount', type: 'number' },
        { key: 'advance_amount', label: 'Advance amount (as per PI)', type: 'number' },
        { key: 'items', label: 'Maal (items, qty, rate)', type: 'textarea' },
        { key: 'po_ref', label: 'PO ref', type: 'text' },
      ] as any,
      {},
      values,
      'order_no',
    );
    expect(missing).toEqual([]);
    expect(payload).toEqual({
      order_no: 'SRS/PI/26-27/0009',
      customer_name: 'Eldeco',
      customer_phone: '9876543210',
      pi_amount: 141600,
      advance_amount: 42480,
      items: 'Marble – 1000 SQFT @ 120',
      po_ref: 'PO-7',
    });
  });

  it('uses the owner map first and reports missing required fields', () => {
    const { payload, missing } = buildChainPayload(
      [
        { key: 'x', label: 'Anything', type: 'text' },
        { key: 'block', label: 'Block no.', type: 'text', required: true },
      ] as any,
      { x: 'leadName' },
      values,
    );
    expect(payload).toEqual({ x: 'Meena' });
    expect(missing).toEqual(['Block no.']);
  });
});
