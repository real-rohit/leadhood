import type { MetaAdsReferralPayload } from '../../modules/meta-ads/meta-ads.types.js';

/**
 * Extract Meta Click-to-Messenger / IG referral attribution from a messaging item.
 * Referral may live on the message, or as a top-level messaging_referrals payload.
 */
export function extractMetaAdsReferral(
  messagingItem: any,
): MetaAdsReferralPayload | null {
  if (!messagingItem || typeof messagingItem !== 'object') return null;

  const referral =
    messagingItem.referral ||
    messagingItem.message?.referral ||
    null;

  if (!referral || typeof referral !== 'object') return null;

  const adsContext = referral.ads_context_data || {};
  const adId =
    (typeof referral.ad_id === 'string' && referral.ad_id) ||
    (typeof adsContext.ad_id === 'string' && adsContext.ad_id) ||
    null;

  const payload: MetaAdsReferralPayload = {
    adId,
    adTitle:
      (typeof adsContext.ad_title === 'string' && adsContext.ad_title) || null,
    source: typeof referral.source === 'string' ? referral.source : null,
    type: typeof referral.type === 'string' ? referral.type : null,
    ref: typeof referral.ref === 'string' ? referral.ref : null,
    postId:
      (typeof adsContext.post_id === 'string' && adsContext.post_id) || null,
    photoUrl:
      (typeof adsContext.photo_url === 'string' && adsContext.photo_url) || null,
    videoUrl:
      (typeof adsContext.video_url === 'string' && adsContext.video_url) || null,
    raw: referral,
  };

  if (!payload.adId && !payload.ref && payload.source !== 'ADS') {
    return null;
  }

  return payload;
}
