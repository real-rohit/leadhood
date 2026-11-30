import api from '@/utils/api';

export type SiteKeyCount = { key: string; visits: number; visitors: number };
export type SiteSection = { id: string; visits: number; reachPct: number; avgSeconds: number };
export type SiteClick = { name: string; detail: string | null; section: string | null; clicks: number; visits: number };
export type SiteJourney = {
  firstSeen: string;
  source: string;
  medium: string | null;
  campaign: string | null;
  landingPath: string | null;
  device: string | null;
  lang: string | null;
  visits: number;
  sections: { id: string; seconds: number }[];
  clicks: { name: string; detail: string | null; section: string | null; count: number }[];
};
export type SiteDemoLead = {
  leadId: string;
  name: string | null;
  phone: string | null;
  company: string | null;
  city: string | null;
  stage: string | null;
  requestedAt: string | null;
  journey: SiteJourney | null;
};
export type SiteFunnelStep = {
  step: 'visited' | 'reached_pricing' | 'clicked_signup_or_demo' | 'demo_submitted' | 'registered';
  visitors: number;
};

export interface SiteAnalytics {
  days: number;
  settings: { enabled: boolean };
  totals: { visitors: number; visits: number; pageviews: number };
  trend: { day: string; visitors: number; visits: number }[];
  sources: SiteKeyCount[];
  mediums: SiteKeyCount[];
  campaigns: SiteKeyCount[];
  devices: SiteKeyCount[];
  languages: SiteKeyCount[];
  landingPages: SiteKeyCount[];
  sections: SiteSection[];
  clicks: SiteClick[];
  scroll: { p25: number; p50: number; p75: number; p100: number };
  funnel: SiteFunnelStep[];
  demoLeads: SiteDemoLead[];
}

export const siteAnalyticsService = {
  access: () => api.get<{ allowed: boolean }>('/site-analytics/access'),
  stats: (days: number) => api.get<SiteAnalytics>(`/site-analytics?days=${days}`),
  saveSettings: (enabled: boolean) => api.put<{ enabled: boolean }>('/site-analytics/settings', { enabled }),
};
