import api from '@/utils/api';

export interface PasskeyRow {
  id: string;
  name: string;
  rpId: string;
  deviceType: string | null;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** WebAuthn options from the server plus the id of the one-time challenge. */
export interface PasskeyOptions<T = any> {
  challengeId: string;
  options: T;
}

export interface DeviceRequest {
  userCode: string;
  status: 'pending' | 'approved' | 'denied' | 'used' | 'revoked' | 'expired';
  clientInfo: Record<string, string>;
  createdAt: string;
  expiresAt: string;
  isDeveloper: boolean;
  hasPasskey: boolean;
}

export type CoolifyStatus = 'none' | 'requested' | 'invited' | 'active' | 'remove_pending' | 'removed';

export interface DeveloperRow {
  userId: string;
  name: string;
  email: string;
  role: string | null;
  member: boolean;
  blocked: boolean;
  isDeveloper: boolean;
  markedAt: string | null;
  removedAt: string | null;
  passkeys: { id: string; name: string; rpId: string; createdAt: string; lastUsedAt: string | null }[];
  sshKeys: { id: string; fingerprint: string; comment: string | null; createdAt: string; lastSeenByHostAt: string | null }[];
  activeDevTokens: number;
  lastDevTokenAt: string | null;
  mcpConnections: number;
  coolify: { status: CoolifyStatus; updatedAt: string | null; inCoolifyTeam: boolean | null };
}

export interface DevelopersList {
  ventaiqOrganizationId: string | null;
  prodHost: string;
  coolifyUrl: string;
  coolifyMembersUrl: string;
  coolifyApi: { configured: boolean; error: string | null; canInvite: boolean };
  hostSyncConfigured: boolean;
  developers: DeveloperRow[];
}

export const passkeysService = {
  list: () => api.get<PasskeyRow[]>('/auth/passkeys'),
  registerOptions: () => api.post<PasskeyOptions>('/auth/passkeys/register/options'),
  registerVerify: (challengeId: string, response: unknown, name?: string) =>
    api.post<{ ok: boolean; id: string }>('/auth/passkeys/register/verify', { challengeId, response, name }),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/auth/passkeys/${id}`),
  loginOptions: () => api.post<PasskeyOptions>('/auth/passkeys/login/options'),
  loginVerify: (challengeId: string, response: unknown) => api.post<any>('/auth/passkeys/login/verify', { challengeId, response }),
};

export const devDeviceService = {
  describe: (code: string) => api.get<DeviceRequest>(`/dev-access/device/${encodeURIComponent(code)}`),
  options: (code: string) => api.post<PasskeyOptions>(`/dev-access/device/${encodeURIComponent(code)}/options`),
  approve: (code: string, challengeId: string, response: unknown) =>
    api.post<{ ok: boolean }>(`/dev-access/device/${encodeURIComponent(code)}/approve`, { challengeId, response }),
  deny: (code: string) => api.post<{ ok: boolean }>(`/dev-access/device/${encodeURIComponent(code)}/deny`),
};

/** A passkey answer the server checks before any CTO change. */
export type PasskeyProof = { challengeId: string; response: unknown };

export type UserStatus = 'active' | 'frozen' | 'deleted';

export interface PlatformUserRow {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: UserStatus;
  isSuperAdmin: boolean;
  isPlatformOwner: boolean;
  isDeveloper: boolean;
  coolifyStatus: CoolifyStatus;
  createdAt: string;
  lastSignInAt: string | null;
  orgs: { name: string; role: string; blocked: boolean }[];
  passkeys: number;
  sshKeys: number;
  devTokens: number;
}

export interface AuditEntry {
  id: string;
  action: string;
  at: string;
  actor: string | null;
  target: string | null;
  targetEmail: string | null;
  targetId: string;
  details: Record<string, unknown>;
}

const BASE = '/platform-owner/developers';

/** System Console → Developers (platform owner / CTO only). Every change carries a passkey proof. */
export const developersService = {
  list: () => api.get<DevelopersList>(BASE),
  users: (q: string, status: string) =>
    api.get<{ users: PlatformUserRow[] }>(`${BASE}/users?q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}`),
  audit: (action?: string) => api.get<{ entries: AuditEntry[] }>(`${BASE}/audit${action ? `?action=${encodeURIComponent(action)}` : ''}`),
  confirmOptions: () => api.post<PasskeyOptions>(`${BASE}/confirm/options`),
  mark: (userId: string, p: PasskeyProof) => api.post<{ ok: boolean }>(`${BASE}/${userId}/mark`, p),
  removeSshKey: (id: string, p: PasskeyProof) => api.post<{ ok: boolean }>(`${BASE}/ssh-keys/${id}/remove`, p),
  setCoolify: (userId: string, status: CoolifyStatus, p: PasskeyProof) =>
    api.post<{ ok: boolean }>(`${BASE}/${userId}/coolify`, { ...p, status }),
  removeAll: (userId: string, p: PasskeyProof) =>
    api.post<{ ok: boolean; sshKeysRemoved: string[]; devTokensRevoked: number; mcpConnectionsRevoked: number; next: string | null }>(
      `${BASE}/${userId}/remove-all`,
      p,
    ),
  freeze: (userId: string, reason: string, p: PasskeyProof) =>
    api.post<{ ok: boolean; next: string | null }>(`${BASE}/${userId}/freeze`, { ...p, reason }),
  unfreeze: (userId: string, p: PasskeyProof) => api.post<{ ok: boolean; note: string }>(`${BASE}/${userId}/unfreeze`, p),
  remove: (userId: string, reason: string, p: PasskeyProof) =>
    api.post<{ ok: boolean; next: string | null }>(`${BASE}/${userId}/delete`, { ...p, reason }),
};
