import api from '@/utils/api';

export type CatalogVisit = {
  id: string;
  catalogId: string;
  catalogName?: string;
  leadId: string | null;
  leadName: string | null;
  senderName: string | null;
  anotherDevice: boolean;
  device: string | null;
  startedAt: string;
  activeMs: number;
  topProducts: { id: string; name: string }[];
  searches?: string[];
};

export type RankedProduct = {
  id: string;
  name: string;
  image: string | null;
  score: number;
  rank: number;
  trendPct: number | null;
  visits: number;
  viewRatePct: number;
  leads: number;
  avgMs: number;
  opens: number;
  media: number;
  catalogIds: string[];
};

export type CatalogAnalytics = {
  catalogId: string;
  catalogName: string;
  days: number | null;
  totals: {
    linksSent: number;
    linksOpened: number;
    openRatePct: number;
    visits: number;
    visitors: number;
    leadsReached: number;
    avgActiveMs: number;
    shares: number;
    prints: number;
    lastVisitAt: string | null;
  };
  products: { id: string; name: string; visits: number; visitsPct: number; avgMs: number; opens: number; media: number }[];
  unseenProducts: { id: string; name: string }[];
  searches: { term: string; count: number }[];
  categories: { term: string; count: number }[];
  visits: CatalogVisit[];
};

export type CatalogOverview = {
  days: number | null;
  totals: Omit<CatalogAnalytics['totals'], 'lastVisitAt'>;
  series: { day: string; visits: number; linksSent: number }[];
  catalogs: {
    catalogId: string;
    name: string;
    linksSent: number;
    linksOpened: number;
    openRatePct: number;
    visits: number;
    avgActiveMs: number;
    topProduct: { id: string; name: string } | null;
  }[];
  agents: { userId: string; name: string; linksSent: number; linksOpened: number; openRatePct: number; avgActiveMs: number }[];
  recentVisits: CatalogVisit[];
  truncated: boolean;
};

export type ProductInterestList = {
  days: number | null;
  sort: string;
  visits: number;
  items: RankedProduct[];
  searchedButMissing: { term: string; count: number }[];
};

export type ProductCatalogInterest = {
  productId: string;
  score: number;
  rank: number | null;
  ofProducts: number;
  trendPct: number | null;
  visits: number;
  viewRatePct: number;
  avgMs: number;
  opens: number;
  media: number;
  catalogs: { id: string; name: string; visits: number }[];
  leads: { id: string; name: string; ms: number; opens: number; lastSeenAt: string }[];
};

export type LeadCatalogViews = {
  leadId: string;
  totals: { visits: number; totalActiveMs: number; lastVisitAt: string | null; anotherDevice: boolean };
  likedProducts: { id: string; name: string; image: string | null; score: number; ms: number; opens: number }[];
  visits: {
    id: string;
    catalogId: string;
    catalogName: string;
    device: string | null;
    startedAt: string;
    activeMs: number;
    anotherDevice: boolean;
    searches: string[];
    topProducts: { id: string; name: string }[];
    summary: string;
  }[];
};

export type AnalyticsFilters = {
  days?: number | null;
  from?: string;
  to?: string;
  catalogId?: string;
  senderId?: string;
  trackedOnly?: boolean;
};

const params = (f: AnalyticsFilters & { sort?: string }) => {
  const out: Record<string, string> = {};
  if (f.days) out.days = String(f.days);
  if (f.from) out.from = f.from;
  if (f.to) out.to = f.to;
  if (f.catalogId) out.catalogId = f.catalogId;
  if (f.senderId) out.senderId = f.senderId;
  if (f.trackedOnly) out.trackedOnly = 'true';
  if (f.sort) out.sort = f.sort;
  return out;
};

export const CatalogAnalyticsService = {
  catalog: (id: string, f: AnalyticsFilters) => api.get<CatalogAnalytics>(`/catalogs/${id}/analytics`, params(f)),
  overview: (f: AnalyticsFilters) => api.get<CatalogOverview>('/catalogs/analytics/overview', params(f)),
  products: (f: AnalyticsFilters & { sort?: string }) =>
    api.get<ProductInterestList>('/catalogs/analytics/products', params(f)),
  product: (id: string, f: AnalyticsFilters) =>
    api.get<ProductCatalogInterest>(`/products/${id}/catalog-interest`, params(f)),
  lead: (leadId: string) => api.get<LeadCatalogViews>(`/leads/${leadId}/catalog-views`),
  /** One tracked link for a send. */
  shareLink: (catalogId: string, body: { conversationId?: string; leadId?: string; source?: string }) =>
    api.post<{ token: string; url: string; leadId: string | null }>(`/catalogs/${catalogId}/share-links`, body),
};

/** "45s", "2m 05s". */
export function fmtDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  return m < 60 ? `${m}m ${String(total % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
