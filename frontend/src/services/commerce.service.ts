import api from '@/utils/api';

/** Catalog + order in chat (backend: modules/commerce). */

export type CommerceState = {
  catalogId: string | null;
  connected: boolean;
  cartEnabled: boolean;
  catalogVisible: boolean;
  connectedAt: string | null;
  lastError: string | null;
};

export type CommerceNumber = {
  instanceId: string;
  providerInstanceId: string;
  name: string;
  phoneNumber: string | null;
  connected: boolean;
  commerce: CommerceState;
  shopLink: string | null;
};

export type CommerceStatus = { catalogId: string | null; numbers: CommerceNumber[] };

export type CartItem = {
  retailerId: string;
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number | null;
  currency: string | null;
  unit?: string | null;
};

export type CartOrderStatus =
  | 'new'
  | 'cancelled'
  | 'proforma_draft'
  | 'waiting_approval'
  | 'proforma_ready'
  | 'proforma_sent'
  | 'accepted'
  | 'part_paid'
  | 'paid'
  | 'closed';

export type LeadCart = {
  id: string;
  leadId: string;
  conversationId: string | null;
  source: 'whatsapp_order' | 'manual';
  status: 'open' | 'converted' | 'cancelled';
  orderStatus: CartOrderStatus;
  items: CartItem[];
  note: string | null;
  currency: string | null;
  total: number;
  proforma: { id: string; number: string | null; status: string; currency: string; grandTotal: number; received: number } | null;
  createdAt: string;
  updatedAt: string;
};

export type SendCatalogBody = {
  productIds?: string[];
  catalog?: boolean;
  body?: string;
  header?: string;
  footer?: string;
  providerInstanceId?: string;
};

export const CommerceService = {
  status: () => api.get<CommerceStatus>('/commerce/whatsapp'),
  connect: (instanceId: string, body: { cartEnabled?: boolean; catalogVisible?: boolean }) =>
    api.post<CommerceNumber>(`/commerce/whatsapp/${instanceId}/connect`, body),
  disconnect: (instanceId: string) => api.post<CommerceNumber>(`/commerce/whatsapp/${instanceId}/disconnect`, {}),
  availability: (conversationId: string) =>
    api.get<{ available: boolean; reason: string | null }>(`/commerce/conversations/${conversationId}/availability`),
  send: (conversationId: string, body: SendCatalogBody) =>
    api.post<{ ok: boolean; id: string; kind: string; products: number }>(`/commerce/conversations/${conversationId}/send`, body),
  carts: (leadId: string) => api.get<LeadCart[]>('/commerce/carts', { leadId }),
  updateCart: (id: string, body: { items?: Partial<CartItem>[]; note?: string; status?: 'open' | 'cancelled' }) =>
    api.patch<LeadCart>(`/commerce/carts/${id}`, body),
  convert: (id: string) => api.post<{ cart: LeadCart; proformaId: string }>(`/commerce/carts/${id}/proforma`, {}),
};
