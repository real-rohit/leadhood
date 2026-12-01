import api from '@/utils/api';
import { browserApiBase } from '@/lib/site-public';

export const PITCH_CONFIG_KEY = ['pitches', 'config'] as const;
export const PITCHES_KEY = ['pitches', 'list'] as const;
export const pitchKey = (id: string) => ['pitches', 'one', id] as const;

export type PitchStatus = 'draft' | 'live' | 'archived';

/** One section of the page; its fields depend on `type` (block catalog: GET /pitches/block-types). */
export type PitchBlock = { id: string; type: string; hidden?: boolean } & Record<string, unknown>;

export type PitchTheme = { accent?: string };

export type PitchListItem = {
  id: string;
  slug: string;
  title: string;
  clientName: string;
  businessType: string | null;
  status: PitchStatus;
  leadId: string | null;
  viewCount: number;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
  blockCount: number;
  /** The pitch is its own HTML page (blocks are not shown). */
  hasHtml: boolean;
  createdAt: string;
  updatedAt: string;
  url: string;
};

export type Pitch = Omit<PitchListItem, 'blockCount' | 'hasHtml'> & {
  theme: PitchTheme;
  blocks: PitchBlock[];
  html: string | null;
  /** Sender shown on the page (the organization's company name). */
  from: string;
};

/** What a pitch link shows without login. */
export type PublicPitch = {
  slug: string;
  title: string;
  clientName: string;
  from: string;
  theme: PitchTheme;
  html: string | null;
  blocks: PitchBlock[];
};

/** GET /pitches/:id/analytics — how visitors read the pitch. */
export type PitchAnalytics = {
  pitchId: string;
  opens: number;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
  totals: {
    visits: number;
    visitors: number;
    totalActiveMs: number;
    avgActiveMs: number;
    avgScroll: number;
    lastVisitAt: string | null;
  };
  sections: { key: string; label: string; reached: number; reachedPct: number; totalMs: number; avgMs: number }[];
  clicks: { label: string; section: string | null; sectionLabel: string | null; count: number; visits: number }[];
  visits: {
    id: string;
    visitorId: string;
    device: string | null;
    referrer: string | null;
    startedAt: string;
    lastSeenAt: string;
    activeMs: number;
    maxScroll: number;
    topSection: string | null;
    sectionsRead: number;
    clicks: { label: string; section: string | null; t: number }[];
  }[];
};

/** Running totals of one visit, sent by the public page. */
export type PitchBeacon = {
  sessionId: string;
  visitorId: string;
  device: string;
  referrer: string;
  activeMs: number;
  maxScroll: number;
  sections: Record<string, { label: string; ms: number; o: number }>;
  clicks: { label: string; section: string | null; t: number }[];
};

export type PitchField =
  | { k: 'str'; max: number; hint: string }
  | { k: 'num'; hint: string }
  | { k: 'bool'; hint: string }
  | { k: 'enum'; values: string[]; hint: string }
  | { k: 'href'; hint: string }
  | { k: 'strs'; max: number; items: number; hint: string }
  | { k: 'rows'; rows: number; cols: number; max: number; hint: string }
  | { k: 'list'; items: number; fields: Record<string, PitchField>; hint: string };

export type PitchBlockTypes = Record<string, { use: string; fields: Record<string, PitchField> }>;

/** GET /pitches/block-types: fields every block has, and each type's own fields. */
export type PitchBlockCatalog = { common: Record<string, PitchField>; types: PitchBlockTypes };

export type PitchPatch = Partial<{
  clientName: string;
  title: string;
  businessType: string | null;
  status: PitchStatus;
  theme: PitchTheme;
  blocks: PitchBlock[];
  html: string | null;
  leadId: string | null;
}>;

export const PitchService = {
  config: () => api.get<{ enabled: boolean }>('/pitches/config'),
  blockTypes: () => api.get<PitchBlockCatalog>('/pitches/block-types'),
  list: (params: { search?: string; status?: PitchStatus; cursor?: string }) =>
    api.get<{ items: PitchListItem[]; nextCursor: string | null }>('/pitches', params),
  get: (id: string) => api.get<Pitch>(`/pitches/${id}`),
  create: (data: { clientName: string; title?: string; businessType?: string }) => api.post<Pitch>('/pitches', data),
  /** Reads the client's website and lets the AI write the page (a draft). Takes up to a minute. */
  createFromWebsite: (data: { url: string; clientName?: string; offer?: string; contact?: string }) =>
    api.post<Pitch>('/pitches/from-website', data, { timeout: 180_000 }),
  update: (id: string, patch: PitchPatch) => api.patch<Pitch>(`/pitches/${id}`, patch),
  duplicate: (id: string) => api.post<Pitch>(`/pitches/${id}/duplicate`),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/pitches/${id}`),
  analytics: (id: string, days?: number) =>
    api.get<PitchAnalytics>(`/pitches/${id}/analytics`, days ? { days } : undefined),

  /** Counts one open of the public page. Plain fetch: no auth header, errors ignored. */
  recordView: (slug: string) =>
    fetch(`${browserApiBase()}/pitches/public/${encodeURIComponent(slug)}/view`, {
      method: 'POST',
      credentials: 'omit',
      keepalive: true,
    }).catch(() => undefined),

  /** Sends a visit's running totals. keepalive lets the last one leave while the tab closes. */
  track: (slug: string, beacon: PitchBeacon) =>
    fetch(`${browserApiBase()}/pitches/public/${encodeURIComponent(slug)}/track`, {
      method: 'POST',
      credentials: 'omit',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(beacon),
    }).catch(() => undefined),
};
