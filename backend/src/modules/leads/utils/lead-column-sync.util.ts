import { isFieldSentinel } from '../../ai/constants/field-sentinel.js';
import {
  extractPhoneFromExtractedData,
  isPlatformSenderId,
  shouldFillLeadPhoneGap,
  toStoredLeadPhone,
} from './phone.util.js';
import { shouldReplaceLeadName } from './lead-name.util.js';

export const SYNCABLE_LEAD_COLUMNS = [
  'phone',
  'name',
  'email',
  'company',
] as const;

export type SyncableLeadColumn = (typeof SYNCABLE_LEAD_COLUMNS)[number];

export function isSyncableLeadColumn(
  value: string,
): value is SyncableLeadColumn {
  return (SYNCABLE_LEAD_COLUMNS as readonly string[]).includes(value);
}

/**
 * Extracted-data keys that fill a leads column (name / phone). These are the keys the retired
 * process editor mapped with x-syncToLead; they keep syncing for every lead.
 */
export const EXTRACTED_FIELD_LEAD_COLUMNS: ReadonlyMap<string, SyncableLeadColumn> =
  new Map<string, SyncableLeadColumn>([
    ['customer_name', 'name'],
    ['customerName', 'name'],
    ['mobileNumber', 'phone'],
  ]);

function coerceLeadColumnValue(
  column: SyncableLeadColumn,
  value: unknown,
): string | null {
  if (isFieldSentinel(value)) return null;
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  if (column === 'phone') {
    if (isPlatformSenderId(trimmed)) return null;
    // Store WITH country code (91 for Indian mobiles) — see toStoredLeadPhone.
    const stored = toStoredLeadPhone(trimmed);
    return stored && stored.length >= 10 ? stored : null;
  }

  return trimmed;
}

function shouldOverwriteLeadColumn(
  column: SyncableLeadColumn,
  current: string | null | undefined,
  next: string,
): boolean {
  if (column === 'phone') {
    return shouldFillLeadPhoneGap(current, next);
  }

  if (column === 'name') {
    return shouldReplaceLeadName(current, next);
  }

  if (!current) return true;
  return current.trim() !== next;
}

/**
 * Customer phone is source of truth the moment we have it.
 * Promote any real phone from extraction aliases onto leads.phone —
 * independent of the field mappings above.
 */
export function promoteCustomerPhoneToLead(
  data: Record<string, unknown> | null | undefined,
  currentLeadPhone?: string | null,
): string | null {
  const phone = extractPhoneFromExtractedData(data);
  if (!phone) return null;
  if (!shouldFillLeadPhoneGap(currentLeadPhone, phone)) return null;
  return toStoredLeadPhone(phone) || phone;
}

/**
 * Build leads-table updates from an extracted payload using the given key → column mappings.
 * Only considers keys present in `payload` (the current tool call).
 * Always promotes a real customer phone onto leads.phone when present.
 */
export function buildLeadColumnUpdates(
  payload: Record<string, unknown>,
  mappings: ReadonlyMap<string, SyncableLeadColumn>,
  currentLead: {
    phone?: string | null;
    name?: string | null;
    email?: string | null;
    company?: string | null;
  },
): Partial<Record<SyncableLeadColumn, string>> {
  const updates: Partial<Record<SyncableLeadColumn, string>> = {};

  for (const [fieldKey, column] of mappings) {
    if (!(fieldKey in payload)) continue;

    const coerced = coerceLeadColumnValue(column, payload[fieldKey]);
    if (!coerced) continue;

    const current = currentLead[column];
    if (!shouldOverwriteLeadColumn(column, current, coerced)) continue;

    updates[column] = coerced;
  }

  const promotedPhone = promoteCustomerPhoneToLead(payload, currentLead.phone);
  if (promotedPhone) {
    updates.phone = promotedPhone;
  }

  return updates;
}

/**
 * Backfill: apply all mapped keys from the full extractedData (not just one payload).
 * Always promotes a real customer phone onto leads.phone when present.
 */
export function buildLeadColumnUpdatesFromExtractedData(
  extractedData: Record<string, unknown>,
  mappings: ReadonlyMap<string, SyncableLeadColumn>,
  currentLead: {
    phone?: string | null;
    name?: string | null;
    email?: string | null;
    company?: string | null;
  },
): Partial<Record<SyncableLeadColumn, string>> {
  const updates: Partial<Record<SyncableLeadColumn, string>> = {};

  for (const [fieldKey, column] of mappings) {
    const coerced = coerceLeadColumnValue(column, extractedData[fieldKey]);
    if (!coerced) continue;

    const current = currentLead[column];
    if (!shouldOverwriteLeadColumn(column, current, coerced)) continue;

    updates[column] = coerced;
  }

  const promotedPhone = promoteCustomerPhoneToLead(
    extractedData,
    currentLead.phone,
  );
  if (promotedPhone) {
    updates.phone = promotedPhone;
  }

  return updates;
}
