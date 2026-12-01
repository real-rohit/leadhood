import api from '@/utils/api';
import type { OrgSubscription } from '@/services/onboarding.service';
import type { BillingInterval } from '@/services/billing.service';

export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  subscription: OrgSubscription;
  locked: boolean;
  owner: { name: string; email: string; phone: string | null } | null;
  billing: { plan: string | null; status: string | null; customPlanName: string | null; customPlanWaiting: boolean } | null;
  openRequests: number;
  lastRequestAt: string | null;
}

export interface TenantRequestRow {
  id: string;
  organizationId: string;
  organizationName: string;
  kind: string;
  message: string;
  status: 'open' | 'done';
  note: string | null;
  leadId: string | null;
  createdAt: string;
  handledAt: string | null;
  handledBy: string | null;
  from: { name: string; email: string | null; phone: string | null } | null;
}

export interface MyContactRequest {
  request: { id: string; createdAt: string; status: string } | null;
}

export const tenantsService = {
  access: () => api.get<{ allowed: boolean }>('/tenants/access'),
  list: () => api.get<{ tenants: TenantRow[] }>('/tenants'),
  requests: (status: 'open' | 'done' | 'all') =>
    api.get<{ requests: TenantRequestRow[] }>('/tenants/requests', { status }),
  extendTrial: (id: string, days: number, note?: string) =>
    api.post<{ id: string; subscription: OrgSubscription }>(`/tenants/${id}/trial`, { days, note }),
  endTrial: (id: string, note?: string) =>
    api.post<{ id: string; subscription: OrgSubscription }>(`/tenants/${id}/end-trial`, { note }),
  customPlan: (
    id: string,
    body: { name: string; price: number; interval: BillingInterval; users?: number | null; whatsappNumbers?: number | null },
  ) => api.post<{ paymentLink: string | null; amountWithGst: number }>(`/tenants/${id}/custom-plan`, body),
  closeRequest: (id: string, note?: string) => api.post(`/tenants/requests/${id}/close`, { note }),
  // The locked workspace's side.
  myContactRequest: () => api.get<MyContactRequest>('/billing/contact-request'),
  contactVentaiq: (message?: string) =>
    api.post<MyContactRequest & { repeated: boolean }>('/billing/contact-request', { message }),
};
