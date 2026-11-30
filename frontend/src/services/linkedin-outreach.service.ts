import api from '@/utils/api';

export type LinkedinStatus = 'new' | 'claimed' | 'sent' | 'accepted' | 'messaged' | 'skipped';
export type LinkedinSource = 'rera' | 'credai' | 'import' | 'apollo' | 'research' | 'manual' | 'extension';

export interface LinkedinPerson {
  id: string;
  name: string;
  title: string | null;
  company: string | null;
  city: string | null;
  project: string | null;
  source: LinkedinSource;
  notes: string | null;
  profileUrl: string | null;
  openUrl: string;
  drafts: string[];
  messageDrafts: string[];
  status: LinkedinStatus;
  finalNote: string | null;
  sentAt: string | null;
  sentByName?: string | null;
  acceptedAt: string | null;
  leadId: string | null;
  finalMessage: string | null;
  messagedAt: string | null;
  skipReason: string | null;
  createdAt: string;
}

export interface LinkedinSettings {
  dailyLimit: number;
  weeklyLimit: number;
  pauseSeconds: number;
  createLeads: boolean;
  guidance: string;
}

export interface LinkedinOverview {
  settings: LinkedinSettings;
  queue: Record<LinkedinStatus, number>;
  sentThisWeek: number;
  sentLast30: number;
  acceptedLast30: number;
  leadsCreated: number;
  today: { userId: string; name: string; sent: number }[];
}

export interface LinkedinImportResult {
  added: number;
  updated: number;
  alreadyQueued: number;
  skipped: number;
  skippedRows: { row: number; reason: string }[];
}

/** Social Media → LinkedIn (backend social/linkedin-outreach). */
export const LinkedinOutreachService = {
  overview: () => api.get<LinkedinOverview>('/social/linkedin'),
  list: (status: LinkedinStatus | null, q: string, limit = 100) =>
    api.get<{ items: LinkedinPerson[] }>(
      `/social/linkedin/items?limit=${limit}${status ? `&status=${status}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`,
    ),
  saveSettings: (data: Partial<LinkedinSettings>) => api.patch<LinkedinSettings>('/social/linkedin/settings', data),
  add: (data: { name: string; profileUrl?: string; title?: string; company?: string; city?: string; project?: string }) =>
    api.post<{ added: boolean; updated: boolean; item: LinkedinPerson }>('/social/linkedin/items', data),
  importRows: (rows: Record<string, string>[], source: LinkedinSource) =>
    api.post<LinkedinImportResult>('/social/linkedin/import', { rows, source }),
  mark: (id: string, result: 'skipped' | 'accepted') =>
    api.post<{ ok: boolean; item: LinkedinPerson }>(`/social/linkedin/items/${id}/mark`, { result }),
  draftMessage: (id: string) =>
    api.post<{ item: LinkedinPerson; draftError?: string }>(`/social/linkedin/items/${id}/message-drafts`, {}),
};

/** A small CSV reader (quotes, commas and new lines inside quotes): first row = column names. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  const delim = (src.split('\n')[0].match(/;/g)?.length ?? 0) > (src.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ',';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}
