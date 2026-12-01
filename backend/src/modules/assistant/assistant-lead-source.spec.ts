import { lastCustomerText, packMessageFromRow, rateLineFromPricing } from './assistant-lead-source.js';
import { wsdPack } from './assistant-ws-d.fixture.js';

const pricing = (over: Record<string, unknown> = {}) =>
  ({
    type: 'pricing',
    lead: wsdPack().card,
    rows: [
      { productId: 'p1', name: 'Makrana White', unit: 'sqft', listPrice: 220, currency: 'INR' },
      { productId: 'p2', name: 'Black Galaxy', unit: 'sqft', listPrice: null, currency: 'INR', observed: { min: 140, max: 160, count: 3, lastAt: 'x', source: 'proforma' } },
    ],
    authority: null,
    configured: true,
    verdict: 'ok',
    ...over,
  }) as any;

describe('rateLineFromPricing (Include rate only after price_check ok)', () => {
  it('ok → list price, else the top of the recently quoted range', () => {
    expect(rateLineFromPricing(pricing())).toEqual({ verdict: 'ok', line: 'Makrana White: ₹220 /sqft; Black Galaxy: ₹160 /sqft' });
  });
  it('anything but ok → no line', () => {
    for (const verdict of ['needs_approval', 'below_floor', 'no_data']) expect(rateLineFromPricing(pricing({ verdict })).line).toBeNull();
    expect(rateLineFromPricing(null)).toEqual({ verdict: 'no_data', line: null });
  });
});

describe('pack messages', () => {
  it('voice notes carry their transcript, or say not transcribed', () => {
    expect(packMessageFromRow({ id: 'a', sender_type: 'customer', media_type: 'audio', metadata: { transcript: 'rate kya hai' }, created_at: '2026-11-03T09:00:00Z' })).toMatchObject({
      kind: 'voice',
      text: '[voice note] rate kya hai',
      from: 'customer',
    });
    expect(packMessageFromRow({ id: 'b', sender_type: 'customer', media_type: 'audio', metadata: {} }).text).toBe('[voice note, not transcribed]');
    expect(packMessageFromRow({ id: 'c', sender_type: 'customer', media_type: 'image', content: '' }).kind).toBe('photo');
  });

  it('lastCustomerText skips photos and untranscribed voice', () => {
    const msgs = (last: any) => ({ lastMessages: [{ id: '1', from: 'customer', at: '', text: 'hello', kind: 'text' }, last] }) as any;
    expect(lastCustomerText(msgs({ id: '2', from: 'customer', at: '', text: '[image]', kind: 'photo' }))).toBeNull();
    expect(lastCustomerText(msgs({ id: '2', from: 'customer', at: '', text: '[voice note] kitna', kind: 'voice' }))).toEqual({ id: '2', text: 'kitna' });
    expect(lastCustomerText(msgs({ id: '2', from: 'us', at: '', text: 'ok', kind: 'text' }))).toEqual({ id: '1', text: 'hello' });
  });
});
