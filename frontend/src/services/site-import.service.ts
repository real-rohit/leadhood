import api from '@/utils/api';

export type OwnershipProof = 'cms' | 'search_console' | 'widget' | 'meta_tag';

export type SiteImportReport = {
  pages: { oldUrl: string; newPath: string; title: string; sections: number; action: 'added' | 'updated' }[];
  photos: { copied: number; skipped: number };
  skippedPages: { url: string; reason: 'not_needed' | 'unreadable' | 'empty' | 'limit' }[];
  createdSite: boolean;
  contactFilled: string[];
};

export type SiteImport = {
  id: string;
  url: string;
  status: 'running' | 'done' | 'failed' | 'undone';
  proof: OwnershipProof;
  report: SiteImportReport | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

/** G7.6: bring the business's existing website into its Leadhood site. */
export const SiteImportService = {
  latest: () => api.get<SiteImport | null>('/site-imports/latest'),
  ownership: (url: string) =>
    api.get<{ url: string; verified: boolean; proof: OwnershipProof | null; metaTag: string }>(
      `/site-imports/ownership?url=${encodeURIComponent(url)}`,
    ),
  start: (url: string, consent: boolean) => api.post<SiteImport>('/site-imports', { url, consent }),
  undo: (id: string) => api.post<SiteImport>(`/site-imports/${id}/undo`, {}),
};
