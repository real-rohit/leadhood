import api from '@/utils/api';
import type { WebsiteChange } from '@/services/website-check.service';

export type SearchTotals = { clicks: number; impressions: number; ctr: number; position: number | null };
export type SearchKeyTotals = SearchTotals & { key: string };
export type SearchDrop = { key: string; clicks: number; previousClicks: number };

export type SearchOverview = {
  endDate: string | null;
  current: SearchTotals;
  previous: SearchTotals;
  daily: { date: string; clicks: number; impressions: number }[];
  topQueries: SearchKeyTotals[];
  topPages: SearchKeyTotals[];
  lowClickPages: (SearchKeyTotals & { expectedCtr: number; missedClicks: number })[];
  nearPageOne: SearchKeyTotals[];
  drops: { site: SearchDrop | null; pages: SearchDrop[] };
};

export type SearchConnection = {
  googleEmail: string | null;
  siteUrl: string | null;
  status: 'pending' | 'connected' | 'expired';
  lastError: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
};

export type SearchStatus = {
  ready: boolean;
  redirectUri: string;
  connection: SearchConnection | null;
  overview: SearchOverview | null;
  /** G9.6: 'platform' = numbers for the Leadhood address from Leadhood's own Search Console. */
  source?: 'own' | 'platform' | null;
};

export type TitleSuggestion = {
  url: string;
  current: { title: string; description: string };
  title: string;
  description: string;
  queries: { query: string; impressions: number; clicks: number }[];
  source: 'ai' | 'template';
};

/** G7.4 Google Search Console: the business's own search numbers. */
export const SearchConsoleService = {
  overview: () => api.get<SearchStatus>('/search-console'),
  connect: () => api.post<{ url: string }>('/search-console/connect', {}),
  properties: () => api.get<{ siteUrl: string; permissionLevel: string }[]>('/search-console/properties'),
  chooseProperty: (siteUrl: string) => api.put<Omit<SearchStatus, 'overview'>>('/search-console/property', { siteUrl }),
  disconnect: () => api.delete<{ ok: boolean }>('/search-console'),
  sync: () => api.post<SearchStatus>('/search-console/sync', {}),
  suggest: (url: string) => api.post<TitleSuggestion>('/search-console/suggest', { url }),
  apply: (url: string, title: string, description: string) =>
    api.post<WebsiteChange[]>('/search-console/apply', { url, title, description }),
};
