/**
 * Lead search for the AI Agent directive screens (GET /leads?search=…, the same list the
 * Leads page uses) plus a small in-memory name cache, so leads picked in the composer
 * show by name on the directives page without another request.
 */
import api from '@/utils/api';

export type LeadPick = { id: string; name: string; phone?: string | null; stage?: string | null };

type LeadListItem = { id: string; name?: string | null; phone?: string | null; stage?: string | null };

const cache = new Map<string, LeadPick>();

export function rememberLeads(list: Array<LeadPick | null | undefined>) {
  for (const l of list) if (l?.id && l.name) cache.set(l.id, l);
}

export function knownLead(id: string): LeadPick | undefined {
  return cache.get(id);
}

export async function searchLeads(search: string, limit = 20): Promise<LeadPick[]> {
  const res = await api.get<{ items?: LeadListItem[] }>('/leads', {
    search: search.trim() || undefined,
    limit,
  });
  const items: LeadPick[] = (res.items ?? []).map((l) => ({
    id: l.id,
    name: (l.name || '').trim() || l.phone || '',
    phone: l.phone ?? null,
    stage: l.stage ?? null,
  }));
  rememberLeads(items);
  return items;
}
