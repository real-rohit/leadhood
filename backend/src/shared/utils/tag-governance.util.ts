/**
 * Who may coin new lead tags / chat labels, and the quick-note presets agents
 * pick from instead of typing call remarks into the tag box.
 *
 * Owner and admin can create tags. Everyone else can only pick tags that are
 * already in the org's tag list (or already on the record) — removing is free.
 */

import { isSystemLeadTag, normalizeTagList } from './labels-tags-sync.util.js';

const TAG_CREATOR_ROLES = new Set(['owner', 'admin', 'super_admin']);

export function canCreateTags(role: string | null | undefined): boolean {
  return TAG_CREATOR_ROLES.has(String(role ?? '').toLowerCase());
}

/**
 * Keep the tags a non-admin may set: ones already on the record, ones in the
 * org tag list, and system source tags. Everything else is returned as rejected.
 */
export function keepAllowedTags(
  previous: string[] | null | undefined,
  next: string[] | null | undefined,
  catalog: string[] | null | undefined,
): { tags: string[]; rejected: string[] } {
  const allowed = new Set(
    [...(previous ?? []), ...(catalog ?? [])].map((t) => String(t).trim().toLowerCase()),
  );
  const tags: string[] = [];
  const rejected: string[] = [];
  for (const t of normalizeTagList(next)) {
    if (allowed.has(t.toLowerCase()) || isSystemLeadTag(t)) tags.push(t);
    else rejected.push(t);
  }
  return { tags, rejected };
}

// Keep in sync with kDefaultQuickNotes in mobile/lib/features/inbox/widgets/quick_note_button.dart.
export const DEFAULT_QUICK_NOTES = [
  'Call not received',
  'Call not connected',
  'Call disconnected',
  'Number busy',
  'Number switched off',
  'Switched off / not reachable',
  'Out of coverage',
  'Cut the call after intro',
  'Asked to call back later',
  'No requirement right now',
  'Not interested',
  'Already talking to another supplier',
  'Language issue',
  'Wrong number',
  'Will visit the factory',
  'Asked for price / photos on WhatsApp',
];

const MAX_QUICK_NOTES = 40;
const MAX_QUICK_NOTE_LENGTH = 200;

/** Trim, drop empties and case-insensitive duplicates, cap count and length. */
export function normalizeQuickNotes(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  return normalizeTagList(
    list.map((n) => (typeof n === 'string' ? n.slice(0, MAX_QUICK_NOTE_LENGTH) : '')),
  ).slice(0, MAX_QUICK_NOTES);
}
