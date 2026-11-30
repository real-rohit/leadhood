import { useQuery } from '@tanstack/react-query';
import { api } from '../utils/api';

/**
 * Lead Fields — the org's dictionary of what a lead can know (backend: lead-fields.util.ts).
 * Edited in AI Orchestration → Lead Fields; stage exit criteria and customer-type fields pick
 * their keys from it.
 */

export type LeadFieldType = 'string' | 'number' | 'boolean' | 'enum' | 'date';
export type LeadFieldRole =
  | 'city'
  | 'state'
  | 'country'
  | 'material'
  | 'quantity'
  | 'budget'
  | 'timeline'
  | 'project_type';
export type LeadFieldStorage = 'facts' | 'name' | 'phone' | 'email' | 'company';

export interface LeadFieldDef {
  key: string;
  label: string;
  description?: string;
  type: LeadFieldType;
  options?: string[];
  aliases: string[];
  role?: LeadFieldRole;
  storage: LeadFieldStorage;
}

export interface LeadSignalDef {
  key: string;
  label: string;
  description: string;
}

export interface LeadFieldsView {
  /** false = nothing saved yet; `fields` is a proposal built from the org's current setup. */
  saved: boolean;
  fields: LeadFieldDef[];
  signals: LeadSignalDef[];
  roles: string[];
  savedAt?: string;
  savedBy?: string;
}

export const LEAD_FIELD_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

export const LeadFieldsService = {
  get: () => api.get<LeadFieldsView>('/ai/lead-fields'),
  save: (fields: LeadFieldDef[]) => api.put<LeadFieldsView>('/ai/lead-fields', { fields }),
};

export const LEAD_FIELDS_QUERY_KEY = ['lead-fields'] as const;

/** The org's dictionary, fetched once and shared by every panel on the page. */
export function useLeadFields() {
  return useQuery<LeadFieldsView>({
    queryKey: LEAD_FIELDS_QUERY_KEY,
    queryFn: () => LeadFieldsService.get(),
    staleTime: 5 * 60_000,
  });
}

export type ResolvedLeadKey =
  | { kind: 'field'; field: LeadFieldDef; viaAlias: boolean }
  | { kind: 'signal'; signal: LeadSignalDef }
  | { kind: 'unknown' };

/** What a stored key means in the dictionary — a field (by key or alias), a signal, or nothing. */
export function resolveLeadKey(view: LeadFieldsView | undefined, key: string): ResolvedLeadKey {
  const k = key.trim().toLowerCase();
  if (!view || !k) return { kind: 'unknown' };
  for (const field of view.fields) {
    if (field.key.toLowerCase() === k) return { kind: 'field', field, viaAlias: false };
  }
  for (const field of view.fields) {
    if (field.aliases.some((a) => a.toLowerCase() === k)) return { kind: 'field', field, viaAlias: true };
  }
  const signal = view.signals.find((s) => s.key.toLowerCase() === k);
  return signal ? { kind: 'signal', signal } : { kind: 'unknown' };
}

type PickerItem = { value: string; label: string };
type PickerGroup = { group: string; items: PickerItem[] };

/**
 * Select data for a key picker: dictionary fields (label + key), optionally signals, plus any keys
 * already in use that are aliases or not in the dictionary — so nothing silently disappears.
 */
export function buildLeadKeyPickerData(
  view: LeadFieldsView | undefined,
  opts: { includeSignals: boolean; fieldFilter?: (f: LeadFieldDef) => boolean; currentKeys: string[] },
): PickerGroup[] {
  const fields = (view?.fields || []).filter(opts.fieldFilter || (() => true));
  const taken = new Set<string>();
  const fieldItems: PickerItem[] = fields.map((f) => {
    taken.add(f.key);
    return { value: f.key, label: `${f.label} (${f.key})` };
  });
  const signalItems: PickerItem[] = opts.includeSignals
    ? (view?.signals || []).map((s) => {
        taken.add(s.key);
        return { value: s.key, label: `${s.label} (${s.key})` };
      })
    : [];
  const otherItems: PickerItem[] = [];
  for (const raw of opts.currentKeys) {
    const key = raw.trim();
    if (!key || taken.has(key)) continue;
    taken.add(key);
    const r = resolveLeadKey(view, key);
    otherItems.push({
      value: key,
      label:
        r.kind === 'field'
          ? r.viaAlias
            ? `${key} — old name of ${r.field.label} (${r.field.key})`
            : `${r.field.label} (${key})`
          : r.kind === 'signal'
            ? `${key} — signal: ${r.signal.label}`
            : `${key} — not in Lead Fields`,
    });
  }
  const groups: PickerGroup[] = [{ group: 'Lead Fields', items: fieldItems }];
  if (signalItems.length) groups.push({ group: 'Signals', items: signalItems });
  if (otherItems.length) groups.push({ group: 'Already used', items: otherItems });
  return groups;
}

// ── A lead's values, resolved through the dictionary (backend: resolvedLeadFields) ──────────────

/** Where a lead value came from: agent-entered, AI-extracted, or the lead record / an import. */
export type LeadFieldSource = 'human' | 'ai' | 'extracted' | 'import' | 'memory' | 'record';

/** One field with a value on a lead (GET /leads/:id → `leadFields`, inbox conversation → `lead.leadFields`). */
export interface LeadFieldValue {
  key: string;
  label: string;
  value: unknown;
  display: string;
  role?: LeadFieldRole;
  /** 'facts' or the lead column it is: name / phone / email / company. */
  storage: LeadFieldStorage;
  source: LeadFieldSource;
}

/** Role field values per lead (lead list items / inbox rows → `fieldRoles`). */
export type LeadFieldRoleValues = Partial<Record<LeadFieldRole, { key: string; label: string; value: string }>>;

/** GET /leads/:id → `qualification`: the role fields shown in the lead's qualification row. */
export type LeadQualificationKey =
  | 'quantity_sqft'
  | 'timeline'
  | 'budget'
  | 'project_type'
  | 'material_type'
  | 'city';
export type LeadQualification = Partial<
  Record<LeadQualificationKey, { value: string; from: 'agent' | 'ai' | 'lead'; key: string } | null>
>;

/** Short marker for a value's source: "agent" (confirmed by a person), "AI", or nothing (lead record). */
export function leadFieldSourceMarker(source: LeadFieldSource | 'agent' | 'lead'): 'agent' | 'AI' | null {
  if (source === 'human' || source === 'agent') return 'agent';
  if (source === 'ai' || source === 'extracted' || source === 'memory') return 'AI';
  return null;
}

/**
 * Agent sets / clears lead fields by dictionary key (null or '' clears). Column fields
 * (name/phone/email/company) update the lead; the rest are saved agent-confirmed.
 */
export const LeadFieldValuesService = {
  update: <T = unknown>(leadId: string, values: Record<string, unknown>) =>
    api.patch<T>(`/leads/${leadId}/fields`, { values }),
  /** Pick one side of a form/chat conflict (audit R7). */
  resolveConflict: <T = unknown>(leadId: string, key: string, pick: 'kept' | 'proposed' | 'dismiss') =>
    api.post<T>(`/leads/${leadId}/field-conflicts/resolve`, { key, pick }),
};

/**
 * GET /leads/:id → `fieldConflicts`: a form or a person set the field, and the chat (AI extraction)
 * said something else. The AI value was not saved; the agent picks one.
 */
export interface LeadFieldConflict {
  key: string;
  label: string;
  kept: { value: unknown; display: string; source: 'form' | 'person' };
  proposed: { value: unknown; display: string; source: 'chat' | 'form' };
  at: string;
}
