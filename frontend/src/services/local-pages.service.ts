import api from '@/utils/api';

export type LocalIssue =
  | { kind: 'few_words'; words: number; need: number }
  | { kind: 'no_local_proof' }
  | { kind: 'copy_of'; title: string; overlap: number };

export type LocalPage = {
  id: string;
  city: string;
  productId: string | null;
  productName: string | null;
  slug: string;
  path: string;
  title: string;
  intro: string;
  localWork: string;
  deliveryNote: string;
  faqs: { q: string; a: string }[];
  status: 'draft' | 'published';
  publishedAt: string | null;
  updatedAt: string;
  proof: { enquiries: number; customers: number };
  indexable: boolean;
  issues: LocalIssue[];
  ownWords: number;
  views: number;
  whatsappClicks: number;
  enquiries: number;
};

export type LocalOverview = {
  cities: string[];
  limit: { perMonth: number; madeThisMonth: number };
  cityNumbers: { city: string; enquiries: number; customers: number }[];
  pages: LocalPage[];
};

export type LocalInput = Partial<Pick<LocalPage, 'title' | 'intro' | 'localWork' | 'deliveryNote' | 'faqs'>>;

/** G9.5: cities served and their local pages. */
export const LocalPagesService = {
  overview: () => api.get<LocalOverview>('/sites/me/local'),
  setCities: (cities: string[]) => api.put<{ cities: string[] }>('/sites/me/local/cities', { cities }),
  create: (city: string, productId: string | null) => api.post<LocalPage>('/sites/me/local/pages', { city, ...(productId ? { productId } : {}) }),
  get: (id: string) => api.get<LocalPage>(`/sites/me/local/pages/${id}`),
  update: (id: string, input: LocalInput) => api.patch<LocalPage>(`/sites/me/local/pages/${id}`, input),
  publish: (id: string) => api.post<LocalPage>(`/sites/me/local/pages/${id}/publish`, {}),
  unpublish: (id: string) => api.post<LocalPage>(`/sites/me/local/pages/${id}/unpublish`, {}),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/sites/me/local/pages/${id}`),
};
