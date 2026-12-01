import {
  applySenderAsVendor,
  buildVendorPayload,
  cleanVendorPhone,
  linksFromTexts,
  normalizeOfferings,
  silentVendorOutcome,
  vendorPhoneFromTexts,
  vendorQuestion,
  vendorSavedText,
  vendorSummaryText,
} from './group-vendor-intake.util.js';

describe('vendor intake helpers', () => {
  describe('applySenderAsVendor (open market group)', () => {
    const empty = buildVendorPayload({}, []);
    it("uses the poster's full number, with its country code", () => {
      expect(applySenderAsVendor(empty, { phone: '919440710168', name: 'Sai Granites' }).vendorPhone).toBe('+919440710168');
      expect(applySenderAsVendor(empty, { phone: '989118303014@s.whatsapp.net', name: 'Reza' }).vendorPhone).toBe('+989118303014');
      expect(applySenderAsVendor(empty, { phone: '9440710168' }).vendorPhone).toBe('9440710168');
      expect(applySenderAsVendor(empty, { phone: '' }).vendorPhone).toBe('');
    });
    it('keeps a number and contact written in the post', () => {
      const written = { ...empty, vendorPhone: '+971501234567', contactName: 'Imran' };
      const out = applySenderAsVendor(written, { phone: '919440710168', name: 'Sai Granites' });
      expect([out.vendorPhone, out.contactName]).toEqual(['+971501234567', 'Imran']);
    });
    it('uses the sender name, but not a phone-only label or "Ji"', () => {
      expect(applySenderAsVendor(empty, { phone: '919440710168', name: 'Sai Granites' }).contactName).toBe('Sai Granites');
      expect(applySenderAsVendor(empty, { phone: '919440710168', name: '+91 9440710168' }).contactName).toBeNull();
      expect(applySenderAsVendor(empty, { phone: '919440710168', name: 'Ji' }).contactName).toBeNull();
    });
  });

  it('finds the vendor phone in common written forms', () => {
    expect(vendorPhoneFromTexts(['Rolex Marbles 98290 12345'])).toBe('9829012345');
    expect(vendorPhoneFromTexts(['call 98290-12345 now'])).toBe('9829012345');
    expect(vendorPhoneFromTexts(['phone 919829012345'])).toBe('919829012345');
    expect(vendorPhoneFromTexts(['+971 50 123 4567 Dubai'])).toBe('+971501234567');
  });

  it('does not take rates, sizes or short numbers as a phone', () => {
    expect(vendorPhoneFromTexts(['Alaska Gold 600x600 rate 120 per sqft, 1500 boxes'])).toBe('');
    expect(vendorPhoneFromTexts(['rate 1200.50 per ton'])).toBe('');
  });

  it('cleans phones', () => {
    expect(cleanVendorPhone('+91 98290 12345')).toBe('+919829012345');
    expect(cleanVendorPhone('12345')).toBe('');
  });

  it('keeps the AI phone first, falls back to the texts, then to the earlier read', () => {
    expect(buildVendorPayload({ vendorPhone: '98290 12345', offeringsJson: '[]' }, ['x']).vendorPhone).toBe('9829012345');
    expect(buildVendorPayload({ vendorPhone: '', offeringsJson: '[]' }, ['Ph 91234 56789']).vendorPhone).toBe('9123456789');
    expect(buildVendorPayload({ vendorPhone: '', offeringsJson: '[]' }, ['ok'], { vendorPhone: '9829012345' }).vendorPhone).toBe('9829012345');
  });

  it('normalizes offerings: dedupes, drops nameless, accepts JSON text', () => {
    const list = normalizeOfferings('[{"name":"Alaska Gold","rate":"120","rateUnit":"sqft"},{"name":"alaska gold"},{"rate":"5"}]');
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('Alaska Gold');
    expect(normalizeOfferings('not json')).toEqual([]);
  });

  it('keeps earlier products when a correction has none', () => {
    const prev = { offerings: [{ name: 'Kashmir White' }], vendorPhone: '9829012345' };
    const p = buildVendorPayload({ vendorPhone: '', offeringsJson: '[]', city: 'Kishangarh' }, ['city is Kishangarh'], prev);
    expect(p.offerings.map((o) => o.name)).toEqual(['Kashmir White']);
    expect(p.city).toBe('Kishangarh');
  });

  it('ignores WhatsApp links and caps links at 2', () => {
    expect(linksFromTexts(['https://wa.me/919829012345 https://a.com/x https://b.com https://c.com'])).toEqual(['https://a.com/x', 'https://b.com']);
  });

  it('asks for the phone, then for products, else nothing', () => {
    const base = { vendorPhone: '', company: null, contactName: null, city: null, offerings: [], links: [] };
    expect(vendorQuestion('Ravi', base, { photos: 0, pdfs: 0 })).toMatch(/phone number/);
    expect(vendorQuestion('Ravi', { ...base, vendorPhone: '9829012345' }, { photos: 0, pdfs: 0 })).toMatch(/what does this vendor sell/);
    expect(vendorQuestion('Ravi', { ...base, vendorPhone: '9829012345' }, { photos: 2, pdfs: 0 })).toBeNull();
  });

  it('writes English summary and saved lines', () => {
    const p = {
      vendorPhone: '9829012345',
      company: 'Rolex Marbles',
      contactName: null,
      city: 'Kishangarh',
      offerings: [{ name: 'Alaska Gold', rate: '120', rateUnit: 'sqft' }],
      links: [],
    };
    const s = vendorSummaryText(p, { photos: 2, pdfs: 0 });
    expect(s).toContain('Rolex Marbles');
    expect(s).toContain('Alaska Gold');
    expect(s).toContain('2 photos');
    expect(vendorSavedText('Rolex Marbles', { products: 3, photos: 5, catalogues: 0, created: false })).toBe(
      '✅ Saved 3 products and 5 photos for Rolex Marbles.',
    );
  });

  describe('silent group (vendor posts in their own group)', () => {
    const base = { vendorPhone: '', company: null, contactName: null, city: null, offerings: [], links: [] };
    const offer = { name: 'Velvet poshak no. 1', rate: '350' };

    it('takes the poster as the vendor and the group name as the company', () => {
      const out = silentVendorOutcome({ ...base, offerings: [offer] }, { photos: 2, pdfs: 0 }, '9716673704', 'Keshav Creation');
      expect(out).toMatchObject({ payload: { vendorPhone: '919716673704', company: 'Keshav Creation' } });
    });

    it('keeps a phone and company written in the post', () => {
      const out = silentVendorOutcome(
        { ...base, vendorPhone: '9829012345', company: 'Radhika Handicraft', offerings: [offer] },
        { photos: 0, pdfs: 0 },
        '9716673704',
        'Group name',
      );
      expect(out).toMatchObject({ payload: { vendorPhone: '9829012345', company: 'Radhika Handicraft' } });
    });

    it('keeps photos without a rate (photo library) but ignores plain chat', () => {
      expect(silentVendorOutcome(base, { photos: 3, pdfs: 0 }, '9716673704', 'G')).toHaveProperty('payload');
      expect(silentVendorOutcome(base, { photos: 0, pdfs: 0 }, '9716673704', 'G')).toEqual({ ignore: true });
      expect(silentVendorOutcome(base, { photos: 0, pdfs: 0 }, '9716673704', 'G', 'yes')).toEqual({ ignore: true });
    });

    it('never asks a question', () => {
      const out = silentVendorOutcome({ ...base, offerings: [offer] }, { photos: 0, pdfs: 0 }, '', null);
      expect(out).toEqual({ ignore: true });
    });
  });
});
