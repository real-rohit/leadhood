import type { MetaAdsReferralPayload } from '../../modules/meta-ads/meta-ads.types.js';
import { extractMetaAdsReferral } from './meta-ads-referral.util.js';

describe('extractMetaAdsReferral', () => {
  it('extracts ad referral from message.referral', () => {
    const result = extractMetaAdsReferral({
      sender: { id: '1' },
      message: {
        mid: 'm1',
        text: 'hi',
        referral: {
          source: 'ADS',
          type: 'OPEN_THREAD',
          ad_id: '123',
          ads_context_data: { ad_title: 'Granite Ad' },
        },
      },
    });

    expect(result).toMatchObject({
      adId: '123',
      adTitle: 'Granite Ad',
      source: 'ADS',
      type: 'OPEN_THREAD',
    } satisfies Partial<MetaAdsReferralPayload>);
  });

  it('extracts top-level messaging_referrals payload', () => {
    const result = extractMetaAdsReferral({
      sender: { id: '1' },
      referral: {
        source: 'ADS',
        ad_id: '999',
        ads_context_data: { ad_title: 'Marble' },
      },
    });
    expect(result?.adId).toBe('999');
    expect(result?.adTitle).toBe('Marble');
  });

  it('returns null when no referral', () => {
    expect(
      extractMetaAdsReferral({
        sender: { id: '1' },
        message: { mid: 'm1', text: 'hello' },
      }),
    ).toBeNull();
  });
});
