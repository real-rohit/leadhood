/** Split comma-separated query params (`International Buyer,Dukandar`). */
export function parseCsvQueryParam(raw?: string | null): string[] {
  if (raw == null || raw === '') return [];
  return String(raw)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

const QUERY_FILTER_KEYS = [
  'search',
  'stageId',
  'assignedUserId',
  'priority',
  'productId',
  'tag',
  'startDate',
  'endDate',
  'hasBudget',
  'instanceId',
  'filters',
  'segmentId',
  'engagementStatusId',
  'intentId',
  'nurtureDeliveryState',
  'metaAdId',
  'metaCampaignId',
  'metaMatched',
  'adIntent',
  'leadType',
  'phoneCountryCode',
] as const;

export function hasLeadQueryFilters(query?: {
  [key: string]: unknown;
} | null): boolean {
  if (!query) return false;
  return QUERY_FILTER_KEYS.some((key) => {
    const val = query[key];
    return val != null && String(val).trim() !== '';
  });
}

