import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';

export type LeadSourceKind = 'source' | 'whatsapp' | 'instagram' | 'messenger';

export interface LeadSourceItem {
  id: string;
  label: string;
  kind: LeadSourceKind;
  count: number | null;
}

/**
 * The org's real lead sources (Manual / Import / IndiaMART that exist, plus
 * each WhatsApp number, Instagram account and Messenger page separately).
 * Built by the backend from data, already labelled and ordered — use as-is
 * for every "Lead Source" filter.
 */
export const useLeadSources = () => {
  const { data, ...rest } = useQuery<{ items: LeadSourceItem[] }>({
    queryKey: ['leadSources'],
    queryFn: () => api.get('/leads/sources'),
    staleTime: 60_000,
  });
  return { ...rest, data, items: data?.items ?? [] };
};
