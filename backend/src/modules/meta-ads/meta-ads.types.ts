export type MetaLeadField = {
  name: string;
  values: string[];
};

export type MetaLeadAdsLead = {
  id: string;
  created_time?: string;
  ad_id?: string;
  ad_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  form_id?: string;
  field_data?: MetaLeadField[];
  /** fb | ig */
  platform?: string;
  /** True when the form was not opened from an ad (shared form link, Meta's lead testing tool). */
  is_organic?: boolean;
};

export type MetaLeadgenForm = {
  id: string;
  name?: string;
  status?: string;
};

export type MetaInsightRow = {
  date_start: string;
  date_stop: string;
  spend?: string;
  impressions?: string;
  clicks?: string;
  campaign_id?: string;
  campaign_name?: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
};

export type MetaAdsReferralPayload = {
  adId?: string | null;
  adTitle?: string | null;
  source?: string | null;
  type?: string | null;
  ref?: string | null;
  postId?: string | null;
  photoUrl?: string | null;
  videoUrl?: string | null;
  raw?: Record<string, any>;
};

export function extractPhoneFromMetaFieldData(
  fieldData: MetaLeadField[] | undefined,
): string | null {
  if (!Array.isArray(fieldData)) return null;
  const phoneField = fieldData.find((f) => {
    const n = (f.name || '').toLowerCase();
    return (
      n === 'phone_number' ||
      n === 'phone' ||
      n.includes('phone') ||
      n.includes('mobile')
    );
  });
  const raw = phoneField?.values?.[0];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

export function normalizeAdAccountId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  return trimmed.startsWith('act_') ? trimmed : `act_${trimmed}`;
}
