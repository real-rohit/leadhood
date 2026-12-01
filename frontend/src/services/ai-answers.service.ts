import api from '@/utils/api';

/** G12.4: where a tracked question came from. */
export type AiQuestionSource = 'owner' | 'inbox' | 'search' | 'suggested';

export type AiAnswerCheck = {
  checkedAt: string;
  /** Why the question could not be asked this time. */
  error: string | null;
  mentioned: boolean;
  /** 1 = named first among the businesses in the answer. */
  rank: number | null;
  cited: boolean;
  competitors: string[];
  sources: { title: string; url: string; domain: string }[];
  answer: string | null;
};

export type AiAnswers = {
  engine: 'gemini';
  limit: number;
  everyDays: number;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  running: boolean;
  hosts: string[];
  summary: { questions: number; answered: number; namedPct: number | null; citedPct: number | null; firstPct: number | null };
  weeks: { week: string; asked: number; namedPct: number | null; citedPct: number | null }[];
  questions: { id: string; question: string; source: AiQuestionSource; latest: AiAnswerCheck | null }[];
  competitors: { name: string; answers: number }[];
  citedSites: { name: string; answers: number }[];
};

export type AiQuestionSuggestion = { question: string; source: AiQuestionSource };

export const AiAnswersService = {
  overview: () => api.get<AiAnswers>('/sites/me/ai-answers'),
  suggestions: () => api.get<AiQuestionSuggestion[]>('/sites/me/ai-answers/suggestions'),
  add: (questions: { question: string; source?: AiQuestionSource }[]) => api.post<AiAnswers>('/sites/me/ai-answers/questions', { questions }),
  remove: (id: string) => api.delete<AiAnswers>(`/sites/me/ai-answers/questions/${id}`),
  checkNow: () => api.post<{ started: boolean }>('/sites/me/ai-answers/check', {}),
};

/** G12.5: the AI readiness of the business's own website (from the latest website check). */
export type AiFix = 'robots_blocks_search' | 'firewall_blocks' | 'no_llms_txt' | 'no_business_schema' | 'no_faq_schema' | 'no_article_schema';
export type WebsiteAi = {
  running: boolean;
  check: { id: string; url: string; checkedAt: string | null } | null;
  ai: {
    checkedAt: string;
    bots: { agent: string; engine: string; allowed: boolean }[];
    training: { agent: string; allowed: boolean }[];
    firewall: { agent: string; status: number; blocked: boolean }[];
    llmsTxt: boolean;
    schema: { business: boolean; faq: number; article: number };
    fixes: AiFix[];
    score: number;
    llms: string | null;
  } | null;
  platform: string | null;
  siteUrl: string | null;
};

/** G12.6: the business on a site AI answers read. */
export type AiListing = {
  site: string;
  name: string;
  kind: 'standard' | 'cited';
  addUrl: string | null;
  aiCited: number;
  status: 'todo' | 'listed' | 'skip';
  url: string | null;
  check: { checkedAt: string; reachable: boolean; httpStatus: number; name: boolean | null; phone: boolean | null; city: boolean | null } | null;
};
export type AiListings = {
  nap: { name: string | null; phones: string[]; city: string | null };
  summary: { listed: number; todo: number; mismatches: number };
  items: AiListing[];
};

export const AiWebsiteService = {
  status: () => api.get<WebsiteAi>('/website-checks/ai'),
  check: (url: string) => api.post<unknown>('/website-checks', { url }),
  listings: () => api.get<AiListings>('/sites/me/ai-answers/listings'),
  setListing: (site: string, input: { url?: string | null; status?: AiListing['status'] }) =>
    api.put<AiListings>(`/sites/me/ai-answers/listings/${encodeURIComponent(site)}`, input),
  checkListings: () => api.post<AiListings>('/sites/me/ai-answers/listings/check', {}),
};
