import { callTaskContent, fallbackOpener, leadFieldsFromCard } from './buylead-after.util.js';
import type { BuyLeadCard } from './buylead.util.js';

const card: BuyLeadCard = {
  key: 'k1',
  title: 'Italian Marble Slabs',
  city: 'Jaipur',
  state: 'Rajasthan',
  postedAgo: '3 hrs ago',
  details: { Quantity: '500 Sq Ft', 'Order Value': 'Rs. 50,000 to 1 Lakh' },
  gstVerified: true,
  memberSince: 'Member since 9+ years',
};

describe('BuyLead after-buy helpers', () => {
  it('turns the card into lead fields', () => {
    const f = leadFieldsFromCard(card);
    expect(f.buyLead).toMatchObject({
      product: 'Italian Marble Slabs',
      quantity: '500 Sq Ft',
      orderValue: 'Rs. 50,000 to 1 Lakh',
      place: 'Jaipur, Rajasthan',
      gstVerified: true,
    });
    expect(f.value).toBe(50_000);
    expect(f.lines).toContain('Quantity: 500 Sq Ft');
    expect(f.lines).toContain('GST verified buyer');
  });

  it('leaves the value empty when the order value is unknown', () => {
    expect(leadFieldsFromCard({ ...card, details: { Quantity: '5' } }).value).toBeNull();
  });

  it('writes the call task with the facts and the opener', () => {
    const t = callTaskContent(card, 'Our product, clear quantity', 'Hello, thanks for your enquiry.');
    expect(t.title).toBe('Call buyer now: Italian Marble Slabs');
    expect(t.description).toContain('Why it was bought: Our product, clear quantity');
    expect(t.description).toContain('Suggested first message (not sent):\nHello, thanks for your enquiry.');
    expect(callTaskContent(card, null, null).description).not.toContain('Suggested first message');
  });

  it('has a plain opener without a price', () => {
    const o = fallbackOpener(card);
    expect(o).toContain('Italian Marble Slabs (500 Sq Ft)');
    expect(o).not.toMatch(/₹|Rs\./);
  });
});
