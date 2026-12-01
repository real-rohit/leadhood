import api from '@/utils/api';

export const KnowledgeSourcesService = {
  // Testimonials (Customer Reviews)
  getTestimonials: () => api.get<any>('/v1/knowledge-sources/testimonials'),
  createTestimonial: (data: any) => api.post<any>('/v1/knowledge-sources/testimonials', data),
  updateTestimonial: (id: string, data: any) => api.put<any>(`/v1/knowledge-sources/testimonials/${id}`, data),
  deleteTestimonial: (id: string) => api.delete<any>(`/v1/knowledge-sources/testimonials/${id}`),

  // Case Studies (Past Projects)
  getCaseStudies: () => api.get<any>('/v1/knowledge-sources/case-studies'),
  createCaseStudy: (data: any) => api.post<any>('/v1/knowledge-sources/case-studies', data),
  updateCaseStudy: (id: string, data: any) => api.put<any>(`/v1/knowledge-sources/case-studies/${id}`, data),
  deleteCaseStudy: (id: string) => api.delete<any>(`/v1/knowledge-sources/case-studies/${id}`),

  // Battlecards (FAQs & Pushbacks)
  getBattlecards: () => api.get<any>('/v1/knowledge-sources/battlecards'),
  createBattlecard: (data: any) => api.post<any>('/v1/knowledge-sources/battlecards', data),
  updateBattlecard: (id: string, data: any) => api.put<any>(`/v1/knowledge-sources/battlecards/${id}`, data),
  deleteBattlecard: (id: string) => api.delete<any>(`/v1/knowledge-sources/battlecards/${id}`),
};
