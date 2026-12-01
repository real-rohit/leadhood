/** Shapes of the superadmin API (docs/future-plans/admin-console-redesign.md). */

export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended' | 'pending_payment';
export type SubscriptionPlan = 'trial' | 'starter' | 'growth' | 'business' | 'custom';
export type MemberRole = 'owner' | 'admin' | 'manager' | 'agent';
export type UserStatus = 'active' | 'suspended';

export interface AdminSubscription {
  status: SubscriptionStatus;
  plan: SubscriptionPlan | string;
  trialEndsAt: string | null;
  paidUntil?: string | null;
  daysRemaining?: number | null;
  hoursRemaining?: number | null;
  notes?: string;
  [key: string]: unknown;
}

export type AttentionKind = 'trial_expiring' | 'expired' | 'whatsapp_disconnected' | 'inactive';

export interface AdminOverview {
  generatedAt: string;
  organizations: {
    total: number;
    active: number;
    trial: number;
    expired: number;
    suspended: number;
    newLast30Days: number;
  };
  users: { total: number; activeLast7Days: number; superAdmins: number };
  leads: { total: number; today: number; last7Days: number };
  messages: { last24h: number; last7Days: number };
  whatsapp: { total: number; connected: number; disconnected: number };
  ai: { costLast30Days: number; tokensLast30Days: number };
  signups: { date: string; organizations: number }[];
  attention: {
    organizationId: string;
    name: string;
    kind: AttentionKind | string;
    detail: string;
  }[];
}

export interface AdminOwner {
  id: string;
  name: string;
  email: string;
}

export interface AdminOrgRow {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  subscription?: AdminSubscription | null;
  owners: AdminOwner[];
  membersCount: number;
  leadsTotal: number;
  leads7d: number;
  messages7d: number;
  lastActivityAt: string | null;
  whatsapp: { total: number; connected: number };
  aiCost30d: number;
}

export interface AdminOrgMember {
  id: string;
  name: string;
  email: string;
  role: MemberRole | string;
  status: UserStatus | string;
  lastLoginAt: string | null;
  otherOrganizations: number;
}

export type WhatsappStatus = 'CONNECTED' | 'DISCONNECTED' | 'QR_REQUIRED' | 'CONNECTING' | 'ERROR';

export interface AdminWhatsappInstance {
  id: string;
  name: string;
  phoneNumber: string | null;
  status: WhatsappStatus | string;
  provider: string;
  lastSeenAt: string | null;
}

export interface AdminOrgDetail {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  timezone: string | null;
  subscription?: AdminSubscription | null;
  metrics: {
    membersCount: number;
    leadsTotal: number;
    leads7d: number;
    messages7d: number;
    lastActivityAt: string | null;
    whatsapp: { total: number; connected: number };
    aiCost30d: number;
    mcpConnections: number;
  };
  members: AdminOrgMember[];
  whatsappInstances: AdminWhatsappInstance[];
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  status: UserStatus | string;
  isSuperAdmin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  organizations: { id: string; name: string; role: MemberRole | string }[];
}

export interface AdminUsersResponse {
  total: number;
  users: AdminUserRow[];
}

/** Body of POST /admin/organizations/:id/subscription. */
export interface SubscriptionUpdate {
  plan?: SubscriptionPlan;
  status?: SubscriptionStatus;
  trialDays?: number;
  notes?: string;
}
