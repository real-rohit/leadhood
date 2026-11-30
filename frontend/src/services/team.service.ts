import { api } from '../utils/api';

export interface User {
  id: string;
  /** Null for a login made from a phone invite. */
  email: string | null;
  phone?: string | null;
  name: string;
  role: string;
  status: string;
  createdAt: string;
}

export interface InviteResult {
  inviteUrl?: string;
  token?: string;
  email?: string | null;
  phone?: string | null;
  /** Phone invite: queued = sent from the org's WhatsApp; no_number = forward shareUrl by hand. */
  whatsapp?: 'queued' | 'no_number' | 'failed';
  shareUrl?: string;
}

export interface AuditLog {
  id: string;
  action: string;
  resource: string;
  metadata: any;
  createdAt: string;
  user: {
    name: string;
    email: string;
  };
}

export const TeamService = {
  listUsers: () => api.get<User[]>('team'),
  /** Invite by phone (link goes to their WhatsApp) or by email. */
  inviteUser: (input: { role: string; email?: string; phone?: string; name?: string }) =>
    api.post<InviteResult>('team/invite', input),
  updateRole: (userId: string, role: string) => api.patch(`team/${userId}/role`, { role }),
  suspendUser: (userId: string) => api.patch(`team/${userId}/suspend`),
  listActivity: () => api.get<AuditLog[]>('team/activity'),
};
