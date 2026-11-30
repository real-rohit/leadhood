import { checkPrivacy } from '../privacy/privacy-filter.util.js';
import { acceptText, counterText, vendorAskText, vendorCounterText } from './negotiation-text.util.js';

describe('negotiation wording', () => {
  it('writes counters with MESO options', () => {
    const t = counterText(178, 'sqft', [
      { key: 'base', rate: 178, advancePct: 50, deliveryDays: 5, qty: 2000, marginPerUnit: 23, note: null },
      { key: 'more_qty', rate: 175, advancePct: 50, deliveryDays: 5, qty: 2500, marginPerUnit: 23, note: 'add 500 sqft and freight drops ₹3/sqft' },
      { key: 'full_advance', rate: 177, advancePct: 100, deliveryDays: 5, qty: 2000, marginPerUnit: 22, note: null },
    ]);
    expect(t).toBe(
      'I checked with the team. The best rate I can do is ₹178 per sqft.\nOption 2: ₹175 per sqft for 2500 sqft (add 500 sqft and freight drops ₹3/sqft).\nOption 3: ₹177 per sqft with 100% advance.',
    );
    expect(checkPrivacy({ text: t }).ok).toBe(true);
  });

  it('never invents urgency, stock or buyers', () => {
    const all = [counterText(178, 'sqft'), acceptText(175, 'sqft'), vendorAskText(134, 'sqft', 'Alaska White', 146), vendorCounterText(138, 'sqft')].join(' ');
    expect(all).not.toMatch(/last (piece|lot)|only today|another (buyer|customer)|hurry|limited/i);
    expect(vendorAskText(134, 'sqft', 'Alaska White', null)).toBe('For Alaska White, can you do ₹134 per sqft?');
    expect(vendorAskText(134, 'sqft', 'Alaska White', 146)).toContain('another offer at ₹146 per sqft');
  });
});
