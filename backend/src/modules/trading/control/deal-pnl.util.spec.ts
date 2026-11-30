import { dealPnl, pnlTotals } from './deal-pnl.util.js';

describe('dealPnl', () => {
  it('customer − vendor − freight − other − message cost = margin', () => {
    expect(
      dealPnl({ dealNo: 212, qty: '2000', customerRate: '172', vendorRate: '140', freightRate: '15', otherCostRate: '1.5', messageCost: '12.40' }),
    ).toEqual({
      dealNo: 212,
      customerAmount: 344000,
      vendorAmount: 280000,
      freight: 30000,
      other: 3000,
      messageCost: 12.4,
      margin: 30987.6,
      marginPct: 9.01,
    });
  });

  it('uses the shipment transport total when there is no freight rate', () => {
    const p = dealPnl({ dealNo: 1, qty: 100, customerRate: 100, vendorRate: 80, freightRate: null, transportTotal: 500 });
    expect(p.freight).toBe(500);
    expect(p.margin).toBe(1500);
  });

  it('handles empty deals', () => {
    expect(dealPnl({ dealNo: 2 })).toMatchObject({ customerAmount: 0, margin: 0, marginPct: null });
  });
});

describe('pnlTotals', () => {
  it('adds the rows', () => {
    const t = pnlTotals([dealPnl({ dealNo: 1, qty: 10, customerRate: 100, vendorRate: 80 }), dealPnl({ dealNo: 2, qty: 10, customerRate: 50, vendorRate: 45 })]);
    expect(t).toEqual({ deals: 2, customerAmount: 1500, vendorAmount: 1250, freight: 0, other: 0, messageCost: 0, margin: 250, marginPct: 16.67 });
  });
});
