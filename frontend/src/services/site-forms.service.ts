import api from '@/utils/api';
import type { SiteBlock } from '@/services/sites.service';

/** Website forms, landing pages, submissions and extra domains (workstream D). */

export type SiteFormFieldType = 'text' | 'textarea' | 'email' | 'phone' | 'number' | 'select' | 'checkbox' | 'date';
export type SiteFormField = {
  key: string;
  label: string;
  type: SiteFormFieldType;
  required: boolean;
  placeholder?: string;
  help?: string;
  options?: string[];
  /** name | phone | email | company | message | none | field:<lead field key> */
  mapTo: string;
};
export type SiteFormSettings = { submitLabel?: string; thankYouMessage?: string; redirectUrl?: string };
export type SiteFormRouting = {
  source?: 'website' | 'own_website' | 'manual';
  sourceLabel?: string;
  tags?: string[];
  stageId?: string;
  assign?: 'rules' | 'agent';
  agentId?: string;
  autoWhatsapp?: { enabled: boolean; text?: string };
  autoEmail?: { enabled: boolean; subject?: string; text?: string };
};
export type FormStats = { submissions: number; views: number; rate: number; pages: string[] };
export type SiteForm = {
  id: string;
  name: string;
  status: 'active' | 'archived';
  fields: SiteFormField[];
  settings: SiteFormSettings;
  routing: SiteFormRouting;
  createdAt: string;
  updatedAt: string;
  stats?: FormStats;
};
export type SiteFormInput = Partial<Pick<SiteForm, 'name' | 'fields' | 'settings' | 'routing' | 'status'>>;

export type Submission = {
  id: string;
  createdAt: string;
  formId: string | null;
  formName: string | null;
  path: string;
  pageId: string | null;
  outcome: 'new' | 'existing';
  answers: Record<string, string>;
  utm: { source?: string; medium?: string; campaign?: string; content?: string; term?: string };
  replies: Record<string, string>;
  host: string | null;
  leadId: string | null;
  leadName: string | null;
};
export type Conversion = {
  days: number;
  totals: { submissions: number; views: number; rate: number };
  forms: { formId: string; name: string; submissions: number; views: number; rate: number; pages: string[] }[];
  pages: { pageId: string; title: string; path: string; kind: string; live: boolean; views: number; submissions: number; rate: number }[];
};

export type LandingCampaign = { goal?: string; formId?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string };
export type LandingPage = {
  id: string;
  title: string;
  slug: string;
  path: string;
  live: boolean;
  hasChanges: boolean;
  campaign: LandingCampaign;
  blocks: SiteBlock[];
  seo: { title?: string; description?: string; noindex?: boolean };
  url: string;
  campaignUrl: string;
  publishedAt: string | null;
  updatedAt: string;
  stats?: { views: number; submissions: number; rate: number };
};

export type DnsRecords = {
  apex: boolean;
  host: string;
  cname: { name: string; value: string | null };
  a: { name: string; values: string[] };
  txt: { name: string; host: string; value: string };
};
export type ExtraDomain = {
  id: string;
  domain: string;
  status: 'waiting_dns' | 'certificate' | 'live';
  problem: string | null;
  checkedAt: string | null;
  liveAt: string | null;
  page: { id: string; title: string; path: string } | null;
  dns: DnsRecords;
};
export type DomainsView = {
  main: { domain: string | null; status: string | null; mode: 'host' | 'path' };
  extra: ExtraDomain[];
  max: number;
  certificatesOn: boolean;
};

export const SiteFormsService = {
  list: (days = 30) => api.get<{ forms: SiteForm[]; days: number }>(`/sites/me/forms?days=${days}`),
  get: (id: string) => api.get<{ form: SiteForm; placedOn: { id: string; title: string; path: string; kind: string }[] }>(`/sites/me/forms/${id}`),
  create: (input: SiteFormInput) => api.post<SiteForm>('/sites/me/forms', input),
  update: (id: string, input: SiteFormInput) => api.patch<SiteForm>(`/sites/me/forms/${id}`, input),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/forms/${id}`),
  conversion: (days = 30) => api.get<Conversion>(`/sites/me/submissions/conversion?days=${days}`),
  submissions: (q: { formId?: string; pageId?: string; days?: number; limit?: number; offset?: number } = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
    return api.get<{ rows: Submission[]; total: number; seeAll: boolean; days: number }>(`/sites/me/submissions?${p}`);
  },
};

export const LandingPagesService = {
  list: () => api.get<{ sitePublished: boolean; pages: LandingPage[] }>('/sites/me/landing-pages'),
  get: (id: string) => api.get<LandingPage>(`/sites/me/landing-pages/${id}`),
  create: (input: { title: string; campaign?: LandingCampaign }) => api.post<LandingPage>('/sites/me/landing-pages', input),
  generate: (input: { goal: string; title?: string; formId?: string; utmSource?: string; utmMedium?: string; utmCampaign?: string; useAi?: boolean }) =>
    api.post<LandingPage & { usedAi: boolean; formId: string }>('/sites/me/landing-pages/generate', input),
  update: (id: string, input: Partial<Pick<LandingPage, 'title' | 'slug' | 'blocks' | 'campaign' | 'seo'>>) =>
    api.patch<LandingPage>(`/sites/me/landing-pages/${id}`, input),
  publish: (id: string) => api.post<LandingPage>(`/sites/me/landing-pages/${id}/publish`),
  unpublish: (id: string) => api.post<LandingPage>(`/sites/me/landing-pages/${id}/unpublish`),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/landing-pages/${id}`),
};

export const SiteDomainsService = {
  list: () => api.get<DomainsView>('/sites/me/domains'),
  add: (domain: string, pageId?: string | null) => api.post<ExtraDomain>('/sites/me/domains', { domain, ...(pageId ? { pageId } : {}) }),
  check: (id: string) => api.post<ExtraDomain>(`/sites/me/domains/${id}/check`),
  setPage: (id: string, pageId: string | null) => api.patch<ExtraDomain>(`/sites/me/domains/${id}`, { pageId: pageId ?? '' }),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/domains/${id}`),
};

/** Pickers for form routing. */
export const FormRoutingOptions = {
  stages: () => api.get<{ id: string; name: string }[]>('/lead-stages'),
  agents: () => api.get<{ id: string; name: string | null }[]>('/organizations/assignable-agents'),
};
