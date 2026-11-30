import { executeRecordVendorOffering } from './record-vendor-offering.handler.js';

describe('executeRecordVendorOffering', () => {
  const ctx = { organizationId: 'org', leadId: 'lead', inboundMedia: [{ url: 'https://x/a.jpg', mediaType: 'image' }] };

  it('passes items, company/city and media to the service and reports what was recorded', async () => {
    const recordOfferingsFromAi = jest.fn().mockResolvedValue({
      vendorId: 'v1',
      company: 'ANAY Premium Stone',
      recorded: ['Dholpur Sandstone', 'Gwalior Mint Stone'],
      skipped: [],
    });
    const res = await executeRecordVendorOffering(
      { vendors: { recordOfferingsFromAi } },
      ctx,
      JSON.stringify({
        company: 'ANAY Premium Stone',
        city: 'Dholpur',
        items: [{ name: 'Dholpur Sandstone, Gwalior Mint Stone', thickness: '20mm', rate: '₹45 per sqft' }],
      }),
    );
    expect(res.success).toBe(true);
    expect(recordOfferingsFromAi).toHaveBeenCalledWith(
      'org',
      'lead',
      [expect.objectContaining({ name: 'Dholpur Sandstone, Gwalior Mint Stone', thickness: '20mm', rate: '₹45 per sqft' })],
      expect.objectContaining({ company: 'ANAY Premium Stone', city: 'Dholpur', media: [{ url: 'https://x/a.jpg', storageKey: undefined, mediaType: 'image' }] }),
    );
    expect((res as any).message).toContain('Recorded 2 offering(s) for ANAY Premium Stone');
    expect((res as any).message).toContain('Do not promise');
  });

  it('accepts a single flat item and rejects empty input', async () => {
    const recordOfferingsFromAi = jest.fn().mockResolvedValue({ vendorId: 'v', company: null, recorded: ['Katni Beige'], skipped: [] });
    const ok = await executeRecordVendorOffering({ vendors: { recordOfferingsFromAi } }, ctx, JSON.stringify({ name: 'Katni Beige' }));
    expect(ok.success).toBe(true);
    const empty = await executeRecordVendorOffering({ vendors: { recordOfferingsFromAi } }, ctx, JSON.stringify({ items: [] }));
    expect(empty.success).toBe(false);
    const bad = await executeRecordVendorOffering({ vendors: { recordOfferingsFromAi } }, ctx, '{not json');
    expect(bad.success).toBe(false);
  });

  it('fails soft when the vendors service is missing or throws', async () => {
    const none = await executeRecordVendorOffering({ vendors: null }, ctx, JSON.stringify({ items: [{ name: 'x' }] }));
    expect(none.success).toBe(false);
    const warn = jest.fn();
    const boom = await executeRecordVendorOffering(
      { vendors: { recordOfferingsFromAi: jest.fn().mockRejectedValue(new Error('db down')) }, logger: { warn } },
      ctx,
      JSON.stringify({ items: [{ name: 'Granite' }] }),
    );
    expect(boom).toEqual({ success: false, error: 'db down' });
    expect(warn).toHaveBeenCalled();
  });
});
