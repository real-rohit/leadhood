import { checkPrivacy } from '../privacy/privacy-filter.util.js';
import { customerQuoteText, quotePhotos, quoteValidTill } from './customer-quote.util.js';

describe('customer quote', () => {
  it('writes the quote with GST, delivery and the 48 h validity', () => {
    const t = customerQuoteText({ item: 'Alaska White, 18 mm', rate: 190, unit: 'sqft', gstPct: 18, hsn: '6802', includesFreight: true, validityHours: 48, stockQty: 2400 });
    expect(t).toBe(
      'Alaska White, 18 mm: ₹190 per sqft + 18% GST (HSN 6802), including delivery to your site. About 2400 sqft is in stock. This rate is valid for 48 hours.',
    );
    expect(checkPrivacy({ text: t }).ok).toBe(true);
  });

  it('sends 2–3 photos, never from a watermark / contact quote', () => {
    const p = [{ storageKey: 'a' }, { storageKey: 'b' }, { url: 'https://x/c.jpg' }, { storageKey: 'd' }, {}];
    expect(quotePhotos(p, [])).toHaveLength(3);
    expect(quotePhotos(p, ['watermark'])).toEqual([]);
    expect(quotePhotos(p, ['contact_in_photo'])).toEqual([]);
    expect(quotePhotos(p, ['low_photo_match'], 2)).toHaveLength(2);
    expect(quotePhotos(null, null)).toEqual([]);
  });

  it('is valid for 48 hours', () => {
    expect(quoteValidTill(new Date('2026-11-18T10:00:00Z'), 48).toISOString()).toBe('2026-11-20T10:00:00.000Z');
  });
});
