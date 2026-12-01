import { checkPrivacy } from '../privacy/privacy-filter.util.js';
import { buildRfqText, isWarmVendor, itemLine, rfqGapSeconds, rfqReminderText, rfqSchedule, rfqTemplateValues } from './rfq.util.js';

describe('RFQ rules', () => {
  const input = {
    material: 'Alaska White',
    spec: { thicknessMm: 18, finish: 'polished' },
    requirement: { city: 'Jaipur', qty: 2000, unit: 'sqft', notes: 'for Mr Sharma' },
  };

  it('writes the RFQ without any customer detail', () => {
    expect(itemLine(input)).toBe('Alaska White, 18 mm, polished, 2000 sqft');
    const text = buildRfqText(input);
    expect(text).toContain('Alaska White, 18 mm, polished, 2000 sqft');
    expect(text).not.toMatch(/Jaipur|Sharma/);
    expect(checkPrivacy({ text, blockedNames: ['Sharma', 'Jaipur'] }).ok).toBe(true);
    expect(rfqReminderText(input)).toBe('Reminder: please share your rate and stock for Alaska White, 18 mm, polished, 2000 sqft.');
    expect(itemLine({})).toBe('this material');
  });

  it('spaces RFQs 30–90 s apart', () => {
    expect(rfqGapSeconds(30, 90, () => 0)).toBe(30);
    expect(rfqGapSeconds(30, 90, () => 1)).toBe(90);
    expect(rfqGapSeconds(30, 90, () => 0.5)).toBe(60);
    expect(rfqSchedule(3, 30, 90, () => 0.5)).toEqual([0, 60000, 120000]);
    expect(rfqSchedule(0, 30, 90)).toEqual([]);
  });

  it('counts a vendor as warm only after a reply inside warmDays', () => {
    const now = new Date('2026-11-18T00:00:00Z');
    expect(isWarmVendor('2026-10-01T00:00:00Z', now, 90)).toBe(true);
    expect(isWarmVendor('2026-07-01T00:00:00Z', now, 90)).toBe(false);
    expect(isWarmVendor(null, now, 90)).toBe(false);
  });

  it('offers template values by common names', () => {
    expect(rfqTemplateValues(input)).toMatchObject({ product: 'Alaska White', quantity: '2000 sqft', unit: 'sqft', size: '-' });
  });
});
