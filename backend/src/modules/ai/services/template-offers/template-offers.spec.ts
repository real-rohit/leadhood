import {
  buildActiveOfferPromptBlock,
  summarizeOfferProduct,
} from './template-offer-prompt.util.js';
import {
  TemplateOffersService,
  isSandboxProviderInstance,
  isWithinReplyWindow,
} from './template-offers.service.js';

const breccia = {
  id: 'o1',
  templateName: 'breccia',
  title: 'Breccia broadcast stock',
  brief:
    'Size 114 × 45 in, 16 mm, 105 slabs. Regular ₹295/sqft, offer ₹245/sqft (immediate booking).',
  validUntil: null,
  productIds: ['p1'],
};

describe('template offer prompt (§10ak)', () => {
  it('summarizes a real product row (price, offer, slabs, finish, first photo)', () => {
    const s = summarizeOfferProduct({
      id: 'p1',
      name: 'Lasa White (Italian Marble - Block KS-676/7)',
      basePrice: '550.00',
      currency: 'INR',
      unit: 'sqft',
      images: ['https://easystone.co.in/uploads/block-images/17837607252.jpg'],
      metadata: {
        total_slabs: 61,
        finish: 'Polished',
        has_offer: true,
        offer_price: 499,
      },
    });
    expect(s).toMatchObject({
      price: 550,
      offerPrice: 499,
      totalSlabs: 61,
      finish: 'Polished',
      imageUrl: expect.stringContaining('17837607252'),
    });
  });

  it('treats price 0 as "price on request" and ignores offer_price without has_offer', () => {
    const s = summarizeOfferProduct({
      id: 'p',
      name: 'X',
      basePrice: '0.00',
      metadata: { offer_price: 100 },
    });
    expect(s.price).toBeNull();
    expect(s.offerPrice).toBeNull();
  });

  it('builds a block with the brief as authorized facts and products listed as preferred', () => {
    const block = buildActiveOfferPromptBlock(
      breccia,
      {
        templateName: 'breccia',
        templateLanguage: 'en',
        bodyText: 'Breccia available',
        sentAt: '2026-09-20T10:00:00Z',
        providerMessageId: 'm',
      },
      [
        summarizeOfferProduct({
          id: 'p1',
          name: 'Breccia (Italian Marble - Block 792)',
          basePrice: 295,
          currency: 'INR',
          unit: 'sqft',
          metadata: { total_slabs: 105 },
        }),
      ],
    );
    expect(block).toContain(
      '[ACTIVE OFFER — the customer is replying to the "breccia" broadcast (sent 2026-09-20)]',
    );
    expect(block).toContain('NOT fabricating');
    expect(block).toContain('OVERRIDE any conflicting general rule');
    expect(block).toContain('offer ₹245/sqft');
    expect(block).toContain('PREFERRED PRODUCTS');
    expect(block).toContain(
      '- Breccia (Italian Marble - Block 792) — price ₹295/sqft, 105 slabs',
    );
    expect(block).toContain('full catalog is still available');
  });

  it('export buyer: offer products in FOB USD/sqm and no ₹ figure from the brief', () => {
    const block = buildActiveOfferPromptBlock(
      breccia,
      null,
      [
        summarizeOfferProduct({
          id: 'p1',
          name: 'Breccia (Italian Marble - Block 792)',
          basePrice: 295,
          currency: 'INR',
          unit: 'sqft',
          metadata: { total_slabs: 105 },
        }),
      ],
      [],
      {
        enabled: true,
        homeCountryCode: '91',
        addPerUnit: 45,
        unitFactor: 10.76,
        exchangeRate: 90,
        currency: 'USD',
        unit: 'sqm',
        term: 'FOB',
      },
    );
    expect(block).toContain(
      '- Breccia (Italian Marble - Block 792) — price 40.65 USD/sqm FOB, 105 slabs',
    );
    expect(block).toContain('Size 114 × 45 in, 16 mm, 105 slabs.');
    expect(block).not.toContain('₹');
  });

  it('omits the product section when no products are linked', () => {
    expect(
      buildActiveOfferPromptBlock({ ...breccia, productIds: [] }),
    ).not.toContain('PREFERRED PRODUCTS');
  });
});

describe('TemplateOffersService.findActiveOffer (§10ak)', () => {
  const row = (over: Record<string, unknown>) => ({
    id: 'x',
    organizationId: 'org',
    templateName: 'breccia',
    title: 't',
    brief: 'b',
    productIds: [],
    isActive: true,
    validUntil: null,
    whatsappInstanceId: null,
    ...over,
  });
  const svc = (rows: any[]) =>
    new TemplateOffersService({
      db: { select: () => ({ from: () => ({ where: async () => rows }) }) },
    } as any);
  const now = new Date('2026-09-26T12:00:00Z');

  it('prefers the number-specific offer over the org-wide one', async () => {
    const s = svc([
      row({ id: 'all' }),
      row({ id: 'num', whatsappInstanceId: 'wa-1' }),
    ]);
    expect((await s.findActiveOffer('org', 'wa-1', 'breccia', now))?.id).toBe(
      'num',
    );
  });

  it('ignores expired offers and offers for another number', async () => {
    const s = svc([
      row({ id: 'old', validUntil: new Date('2026-09-01') }),
      row({ id: 'other', whatsappInstanceId: 'wa-2' }),
    ]);
    expect(await s.findActiveOffer('org', 'wa-1', 'breccia', now)).toBeNull();
  });

  it('returns the org-wide offer with its product ids', async () => {
    const s = svc([
      row({
        id: 'all',
        productIds: ['p1', 'p2'],
        validUntil: new Date('2026-10-01'),
      }),
    ]);
    expect(
      await s.findActiveOffer('org', 'wa-1', 'breccia', now),
    ).toMatchObject({ id: 'all', productIds: ['p1', 'p2'] });
  });

  it('in the AI Sandbox (anyNumber) matches an offer tied to another number, still skipping expired ones', async () => {
    const s = svc([
      row({ id: 'old', validUntil: new Date('2026-09-01') }),
      row({ id: 'num', whatsappInstanceId: 'wa-2' }),
    ]);
    expect(
      (await s.findActiveOffer('org', 'sandbox-wa', 'breccia', now, true))?.id,
    ).toBe('num');
  });

  it('recognises only the sandbox dummy instance as the sandbox', () => {
    expect(isSandboxProviderInstance('playground_instance_org-1')).toBe(true);
    expect(isSandboxProviderInstance('real-instance')).toBe(false);
    expect(isSandboxProviderInstance(null)).toBe(false);
  });
});

describe('isWithinReplyWindow (§10ak)', () => {
  const now = new Date('2026-09-26T12:00:00Z');
  const t = (sentAt: string | null) => ({
    templateName: 'breccia',
    templateLanguage: null,
    bodyText: null,
    sentAt,
    providerMessageId: null,
  });
  it('accepts a template sent within 14 days', () =>
    expect(isWithinReplyWindow(t('2026-09-20T00:00:00Z'), now)).toBe(true));
  it('rejects one older than 14 days, one without a send time, or none', () => {
    expect(isWithinReplyWindow(t('2026-09-01T00:00:00Z'), now)).toBe(false);
    expect(isWithinReplyWindow(t(null), now)).toBe(false);
    expect(isWithinReplyWindow(undefined, now)).toBe(false);
  });
});
