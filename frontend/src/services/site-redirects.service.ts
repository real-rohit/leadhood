import api from '@/utils/api';

export type SiteRedirect = {
  id: string;
  fromPath: string;
  toPath: string;
  source: 'manual' | 'import';
  hits: number;
  lastHitAt: string | null;
  createdAt: string;
};
export type NotFoundRow = { id: string; path: string; hits: number; lastSeenAt: string; suggestion: string | null };
export type RedirectsView = { redirects: SiteRedirect[]; notFound: NotFoundRow[]; livePaths: string[] };

/** G9.4: the site's redirects and the addresses visitors asked for that don't exist. */
export const SiteRedirectsService = {
  list: () => api.get<RedirectsView>('/sites/me/redirects'),
  add: (fromPath: string, toPath: string) =>
    api.post<{ id: string; fromPath: string; toPath: string; warning: 'not_live' | null }>('/sites/me/redirects', { fromPath, toPath }),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/redirects/${id}`),
  dismiss: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/redirects/not-found/${id}`),
};
