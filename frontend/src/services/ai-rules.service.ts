import { api } from '../utils/api';

export const AiRulesService = {
  getRules: () => api.get<any[]>('ai/rules'),
  createRule: (data: any) => api.post('ai/rules', data),
  updateRule: (id: string, data: any) => api.put(`ai/rules/${id}`, data),
  deleteRule: (id: string) => api.delete(`ai/rules/${id}`),

  getPendingReviews: () => api.get<any[]>('ai/rules/reviews/pending'),
  approveReview: (id: string) => api.post(`ai/rules/reviews/${id}/approve`, {}),
  rejectReview: (id: string) => api.post(`ai/rules/reviews/${id}/reject`, {}),
};
