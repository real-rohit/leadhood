import api from '@/utils/api';

export type GateMethod = 'pin' | 'otp' | 'pin_otp';

export interface GateStatus {
  available: boolean;
  reason: string;
  method: GateMethod;
  sessionMinutes: number;
  needsPin?: boolean;
  needsOtp?: boolean;
  otp?: { ready: boolean; phoneHint: string | null; reason?: string } | null;
  lockedUntil?: string | null;
  triesLeft?: number;
  elevation?: { id: string; expiresAt: string } | null;
  mcpElevation?: { expiresAt: string } | null;
}

export interface GatePerson {
  userId: string;
  name: string;
  email: string;
  role: string;
  profilePhone: string | null;
  verifiedPhone: string | null;
  verifiedAt: string | null;
  otpReady: boolean;
}

export interface GateSession {
  id: string;
  userId: string;
  name: string;
  method: string;
  channel: 'web' | 'mcp' | string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string | null;
}

export interface GateSettingsView {
  enabled: boolean;
  method: GateMethod;
  methods: GateMethod[];
  organizationId: string | null;
  gateOrganization: { id: string; name: string | null } | null;
  usesVentaiqOrgDefault: boolean;
  roles: string[];
  roleOptions: string[];
  sessionMinutes: number;
  pinSet: boolean;
  pinSetAt: string | null;
  otpTemplateName: string;
  otpTemplateLanguage: string;
  otpSender: { id: string; name: string; provider: string; status: string } | null;
  people: GatePerson[];
  activeSessions: GateSession[];
}

export interface GateAuditRow {
  id: string;
  createdAt: string;
  event: string;
  ok: boolean;
  userId: string | null;
  userName: string | null;
  organizationId: string | null;
  elevationId: string | null;
  httpMethod: string | null;
  path: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
}

export const SuperAdminGateService = {
  status: () => api.get<GateStatus>('/super-admin-gate/status'),
  requestOtp: () => api.post<{ sent: boolean; to: string | null; expiresAt: string }>('/super-admin-gate/otp'),
  unlock: (body: { pin?: string; code?: string; alsoMcp?: boolean }) =>
    api.post<{ token: string; expiresAt: string; elevationId: string; mcp: boolean }>('/super-admin-gate/unlock', body),
  exit: () => api.post<{ exited: boolean }>('/super-admin-gate/exit'),

  // System Console
  settings: () => api.get<GateSettingsView>('/admin/super-admin-gate'),
  updateSettings: (patch: Partial<Pick<GateSettingsView, 'enabled' | 'method' | 'organizationId' | 'roles' | 'sessionMinutes' | 'otpTemplateName' | 'otpTemplateLanguage'>>) =>
    api.put<GateSettingsView>('/admin/super-admin-gate', patch),
  setPin: (pin: string) => api.put<{ pinSet: boolean }>('/admin/super-admin-gate/pin', { pin }),
  clearPin: () => api.delete<{ pinSet: boolean }>('/admin/super-admin-gate/pin'),
  setPhone: (userId: string, phone: string | null) =>
    api.put<GateSettingsView>(`/admin/super-admin-gate/people/${userId}/phone`, { phone }),
  revoke: (elevationId: string | null) =>
    api.post<{ revoked: number }>('/admin/super-admin-gate/sessions/revoke', elevationId ? { elevationId } : {}),
  audit: (params: { limit?: number; before?: string; event?: string }) =>
    api.get<{ items: GateAuditRow[]; nextBefore: string | null }>('/admin/super-admin-gate/audit', params),
};
