export type HuntStatus = 'draft' | 'building' | 'ready' | 'paused' | 'failed';

export interface HuntConfig {
  query: string;
  country: string;
  maxCompanies: number;
  creditBudget: number;
  summary?: string | null;
  lastCredits?: number;
  lastCalls?: number;
}

export interface HuntMonitor {
  everyHours: number;
  minScore: number;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string;
  lastNewCount: number;
}

export interface HuntRow {
  id: string;
  name: string;
  status: HuntStatus;
  hunt: HuntConfig | null;
  lastError: string | null;
  companies: number;
  hotCompanies: number;
  topScore: number;
  monitor: HuntMonitor | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  /** A read-only demo hunt (Leadhood's own live run), shown to every account. */
  sample?: boolean;
}

export interface HuntEvent {
  seq: number;
  kind: 'plan' | 'thought' | 'tool' | 'tool_result' | 'company' | 'signal' | 'error' | 'done';
  tool: string | null;
  text: string;
  at: string;
}

export interface Signal {
  id: string;
  type: string;
  text: string;
  sourceUrl: string | null;
  endpoint: string;
  points: number;
}

export interface HuntContact {
  id: string;
  name: string;
  title: string | null;
  team: boolean;
  email: string | null;
  profileUrl: string | null;
  opener: string | null;
  openerSignalId: string | null;
  outreachStatus: 'draft' | 'approved' | 'rejected' | 'sent' | null;
}

export interface HuntCompany {
  id: string;
  name: string;
  website: string | null;
  domain: string | null;
  phone: string | null;
  address: string | null;
  industry: string | null;
  rating: number | null;
  reviewCount: number | null;
  companySize: string | null;
  linkedinUrl: string | null;
  intentScore: number;
  email: string | null;
  audit: { issues?: string[]; title?: string; words?: number } | null;
  signals: Signal[];
  contacts: HuntContact[];
}

export interface Usage {
  days: number;
  demoMode: boolean;
  /** Credits per app: hunts, lead_enrich, website_check, review_watch. */
  byFeature?: Array<{ feature: string; calls: number; credits: number }>;
  byEndpoint: Array<{ endpoint: string; calls: number; live: number; cacheHits: number; errors: number; credits: number; avgMs: number; creditsPerCall: number | null }>;
  totals: {
    calls: number;
    live: number;
    cacheHits: number;
    errors: number;
    credits: number;
    leads: number;
    hotLeads: number;
    creditsPerLead: number | null;
    creditsPerHotLead: number | null;
    cacheHitRate: number;
    savedCredits: number;
  };
}

/** Score bands, the same as the backend's HOT_SCORE / WARM_SCORE (intent.util.ts). */
export const HOT_SCORE = 40;
export const WARM_SCORE = 25;

/** Intent score colour: hot green, warm yellow, the rest neutral. */
export const scoreColor = (n: number) => (n >= HOT_SCORE ? 'success' : n >= WARM_SCORE ? 'caution' : 'neutral');

/** Scrapingdog endpoint → the API's name as Scrapingdog calls it (product names, not translated). */
export const ENDPOINT_NAME: Record<string, string> = {
  google_maps: 'Google Maps',
  google_maps_reviews: 'Google Maps Reviews',
  google: 'Google Search',
  google_ai_overview: 'Google AI Overview',
  google_ai_mode: 'Google AI Mode',
  google_jobs: 'Google Jobs',
  google_news: 'Google News',
  company_profile: 'Company Profile',
  scrape: 'Web Scraping',
  // Older usage rows only: Leadhood no longer calls the Screenshot API.
  screenshot: 'Screenshot',
  account: 'Account',
};

/** Tool name → the endpoint it calls (for the step log). */
export const TOOL_ENDPOINT: Record<string, string> = {
  google_maps_search: 'google_maps',
  scrape_website: 'scrape',
  google_search: 'google',
  google_ai_overview: 'google_ai_overview',
  google_ai_mode: 'google_ai_mode',
  google_jobs: 'google_jobs',
  google_news: 'google_news',
  company_profile: 'company_profile',
  find_decision_makers: 'google',
  google_maps_reviews: 'google_maps_reviews',
  competitor_reviews: 'google_maps_reviews',
};
