import { api } from '../utils/api';

export const BusinessRulesService = {
  // --- Business Profile ---
  getBusinessProfile: () => api.get<Record<string, any>>('v1/business-rules/profile'),
  upsertBusinessProfile: (data: Record<string, any>) => api.put('v1/business-rules/profile', data),

  // --- Pricing Rules ---
  getPricingRules: () => api.get<any[]>('v1/business-rules/pricing'),
  createPricingRule: (data: any) => api.post('v1/business-rules/pricing', data),
  updatePricingRule: (id: string, data: any) => api.put(`v1/business-rules/pricing/${id}`, data),
  deletePricingRule: (id: string) => api.delete(`v1/business-rules/pricing/${id}`),



  // --- Escalation Rules ---
  getEscalationRules: () => api.get<any[]>('v1/business-rules/escalation'),
  createEscalationRule: (data: any) => api.post('v1/business-rules/escalation', data),
  updateEscalationRule: (id: string, data: any) => api.put(`v1/business-rules/escalation/${id}`, data),
  deleteEscalationRule: (id: string) => api.delete(`v1/business-rules/escalation/${id}`),

  // --- Negotiation Rules ---
  getNegotiationRule: () => api.get<Record<string, any>>('v1/business-rules/negotiation'),
  upsertNegotiationRule: (data: Record<string, any>) => api.put('v1/business-rules/negotiation', data),

  // --- Objection Playbooks ---
  getObjectionPlaybooks: () => api.get<any[]>('v1/business-rules/playbooks'),
  upsertObjectionPlaybook: (data: any) => api.put('v1/business-rules/playbooks', data),
  deleteObjectionPlaybook: (id: string) => api.delete(`v1/business-rules/playbooks/${id}`),

  // --- Custom Intents ---
  getCustomIntents: () => api.get<any[]>('v1/business-rules/custom-intents'),
  createCustomIntent: (data: any) => api.post('v1/business-rules/custom-intents', data),
  updateCustomIntent: (id: string, data: any) => api.put(`v1/business-rules/custom-intents/${id}`, data),
  deleteCustomIntent: (id: string) => api.delete(`v1/business-rules/custom-intents/${id}`),
  seedCustomIntents: () => api.post('v1/business-rules/custom-intents/seed', {}),
  testCustomIntent: (text: string) => api.post<{intent: string, score: number, confidence: number}>('v1/business-rules/custom-intents/test', { text }),
  
  // --- AI Generation ---
  generateRule: (type: string, prompt: string, existingContent?: any) => 
    api.post<{ data: any }>('v1/business-rules/generate', { type, prompt, existingContent }),
};
