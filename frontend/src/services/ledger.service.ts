import { api } from '@/utils/api';

/**
 * Experience ledger (chat brain v3 P1; backend/src/modules/ledger: ledger.controller.ts, contracts.ts).
 * Settings live in organizations.settings.ledger; the log itself is read per lead.
 */

export const LEDGER_RETENTION_MIN = 6;
export const LEDGER_RETENTION_MAX = 120;

export type LedgerSettings = {
  enabled: boolean;
  retentionMonths: number;
  archiveEnabled: boolean;
  /** Event counts per type over the last 30 days. */
  last30Days?: Record<string, number>;
};

export type LedgerSettingsPatch = Partial<Pick<LedgerSettings, 'enabled' | 'retentionMonths' | 'archiveEnabled'>>;

export type LedgerEvent = {
  id: string;
  at: string;
  type: string;
  actorKind: 'customer' | 'ai' | 'staff' | 'owner' | 'system' | null;
  actorId: string | null;
  channel: string | null;
  sourceRef: string | null;
  turnId: string | null;
  agentVersionId: string | null;
  conversationId: string | null;
  payload: Record<string, unknown>;
  hashOk: boolean | null;
};

export const LEDGER_KEYS = {
  settings: ['ledger', 'settings'] as const,
  lead: (leadId: string) => ['ledger', 'lead', leadId] as const,
};

export const LedgerService = {
  settings: () => api.get<LedgerSettings>('/ledger/settings'),
  updateSettings: (patch: LedgerSettingsPatch) => api.patch<LedgerSettings>('/ledger/settings', patch),
  leadEvents: (leadId: string, params: { types?: string; actorKinds?: string; before?: string; limit?: number } = {}) =>
    api.get<{ leadId: string; items: LedgerEvent[]; nextBefore: string | null; ledgerOn: boolean }>(
      `/ledger/leads/${encodeURIComponent(leadId)}/events`,
      params,
    ),
};
