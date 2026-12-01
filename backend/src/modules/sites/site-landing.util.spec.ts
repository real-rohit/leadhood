import { campaignLink, landingBlocks, landingSlug, normalizeCampaign } from './site-landing.util.js';

const FORM = '22222222-2222-4222-8222-222222222222';

describe('landing pages (workstream D)', () => {
  it('cleans campaign settings', () => {
    expect(normalizeCampaign({ goal: ' Diwali enquiries ', formId: 'nope', utmSource: 'Face Book!', utmCampaign: 'diwali-2026' })).toEqual({
      goal: 'Diwali enquiries',
      utmSource: 'face_book',
      utmCampaign: 'diwali-2026',
    });
  });

  it('makes a short address', () => {
    expect(landingSlug('Kitchen Granite Offer for Jaipur this Diwali season')).toBe('kitchen-granite-offer-for-jaipur-this');
  });

  it('builds a focused page around the form', () => {
    const blocks = landingBlocks('Granite kitchen tops in Jaipur', FORM, {}, { whatsapp: '919800000000', phone: '+91 98' });
    expect(blocks.map((b) => b.type)).toEqual(['hero', 'form', 'cta_buttons']);
    expect(blocks[0]).toMatchObject({ heading: 'Granite kitchen tops in Jaipur', primaryCta: { action: 'form', formId: FORM } });
    expect(blocks[1]).toMatchObject({ formId: FORM });
    const withCopy = landingBlocks('x goal', FORM, { heroHeading: 'Tops', benefits: [{ title: 'Fast', text: '2 days' }], faq: [{ q: 'Q?', a: 'A.' }] });
    expect(withCopy.map((b) => b.type)).toEqual(['hero', 'features', 'form', 'faq']);
  });

  it('adds the campaign tags to the link', () => {
    expect(campaignLink('https://shop.ventaiq.test', 'diwali', { utmSource: 'qr', utmCampaign: 'diwali' })).toBe(
      'https://shop.ventaiq.test/diwali?utm_source=qr&utm_campaign=diwali',
    );
    expect(campaignLink('https://ventaiq.ai/site/shop', 'diwali', {})).toBe('https://ventaiq.ai/site/shop/diwali');
  });
});
