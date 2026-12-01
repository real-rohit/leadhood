import api from '@/utils/api';

export interface CustomerListItem {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  company: string | null;
  firstWonAt: string | null;
  lastWonAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  purchaseCount: number;
  lastPurchaseSummary: string | null;
  hasOpenDeal: boolean;
}

export interface CustomerListResponse {
  items: CustomerListItem[];
  total: number;
  page: number;
  limit: number;
}

export interface CustomerListQuery {
  search?: string;
  hasOpenDeal?: boolean;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface CustomerPurchase {
  id: string;
  customerId: string;
  leadId: string;
  closedAt: string;
  value: string;
  currency: string | null;
  products: Array<{ productId?: string; name?: string; quantity?: number }>;
  summary: string | null;
  createdAt: string;
}

export interface CustomerDeal {
  id: string;
  name: string;
  value: string;
  stageId: string | null;
  stageName: string | null;
  stageKind: 'open' | 'won' | 'lost' | 'future' | null;
  dealSequence: number;
  isOpen: boolean;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerConversation {
  id: string;
  customerPhone: string;
  activeLeadId: string | null;
  status: string;
}

export interface CustomerDetail {
  id: string;
  organizationId: string;
  name: string;
  phone: string;
  email: string | null;
  company: string | null;
  firstWonAt: string | null;
  lastWonAt: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  purchases: CustomerPurchase[];
  deals: CustomerDeal[];
  conversation: CustomerConversation | null;
}

export interface UpdateCustomerPayload {
  name?: string;
  email?: string | null;
  company?: string | null;
  notes?: string | null;
}

export const CustomersService = {
  list: (query: CustomerListQuery = {}) =>
    api.get<CustomerListResponse>('/customers', query as Record<string, any>),
  get: (id: string) => api.get<CustomerDetail>(`/customers/${id}`),
  update: (id: string, payload: UpdateCustomerPayload) =>
    api.patch<CustomerDetail>(`/customers/${id}`, payload),
};

export default CustomersService;
