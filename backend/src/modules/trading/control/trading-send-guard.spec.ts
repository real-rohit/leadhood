import { extractSendChecks, isSendGuardTool } from '../../ai-employees/send-guard/send-guard-recipients.util.js';

describe('send guard: trading tools', () => {
  it('guards the trading send tools', () => {
    for (const t of ['reconfirm_vendor', 'close_deal', 'update_trade_shipment']) expect(isSendGuardTool(t)).toBe(true);
  });

  it('resolves the vendor or customer of the deal', () => {
    expect(extractSendChecks('reconfirm_vendor', { dealId: 'd1' })).toEqual([
      { tool: 'reconfirm_vendor', channel: 'vendor_outreach', recipients: [], text: null, lookup: { kind: 'trade_deal_vendor', id: 'd1' } },
    ]);
    expect(extractSendChecks('close_deal', { dealId: 'd1' })[0].lookup).toEqual({ kind: 'trade_deal_customer', id: 'd1' });
    expect(extractSendChecks('update_trade_shipment', { dealId: 'd1', action: 'request_qc' })[0].lookup?.kind).toBe('trade_deal_vendor');
    expect(extractSendChecks('update_trade_shipment', { dealId: 'd1', action: 'dispatch' })[0].lookup?.kind).toBe('trade_deal_customer');
  });

  it('sends nothing for records only', () => {
    expect(extractSendChecks('reconfirm_vendor', { dealId: 'd1', vendorReply: { confirmed: true } })).toEqual([]);
    expect(extractSendChecks('update_trade_shipment', { dealId: 'd1', action: 'transport' })).toEqual([]);
    expect(extractSendChecks('update_trade_shipment', { dealId: 'd1', action: 'tracking' })).toEqual([]);
  });

  it('transport RFQ reaches the named transporters', () => {
    expect(extractSendChecks('update_trade_shipment', { dealId: 'd1', action: 'transport_rfq', transporterLeadIds: ['t1', 't2'] })[0].recipients).toEqual([{ leadId: 't1' }, { leadId: 't2' }]);
  });
});
