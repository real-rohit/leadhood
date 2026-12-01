/** One entry the AI found in a draft's messages: its source ids and, for a shared photo, which part it is. */
export type EntryGroup = { ids: string[]; focus: string };

/** Most entries one draft is split into (a full register page). */
export const MAX_SPLIT_ENTRIES = 30;

/**
 * The AI's entriesJson → entry groups. Unknown source ids are dropped. Entries that share a source id
 * (one photo holding several entries) keep only when each names its part (focus); otherwise the
 * shared id stays with its first entry, as before.
 */
export function entryGroups(raw: unknown, known: Set<string>): EntryGroup[] {
  const list = Array.isArray(raw) ? raw : [];
  const parsed = list
    .map((e) => {
      const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
      const ids = Array.isArray(o.sourceIds) ? [...new Set(o.sourceIds.map(String).filter((id) => known.has(id)))] : [];
      const focus = typeof o.focus === 'string' ? o.focus.trim().slice(0, 200) : '';
      return { ids, focus };
    })
    .filter((g) => g.ids.length > 0);
  const shared = parsed.some((g, i) => parsed.some((h, j) => j !== i && h.ids.some((id) => g.ids.includes(id))));
  if (shared && parsed.every((g) => g.focus)) return parsed.slice(0, MAX_SPLIT_ENTRIES);
  const used = new Set<string>();
  return parsed
    .map((g) => {
      const ids = g.ids.filter((id) => !used.has(id));
      ids.forEach((id) => used.add(id));
      return { ids, focus: '' };
    })
    .filter((g) => g.ids.length > 0)
    .slice(0, MAX_SPLIT_ENTRIES);
}

/** The "is this post for this form at all?" question, only for groups that fill several forms. */
export function draftFormsNote(d: { formNames?: string[] }): string {
  if (!d.formNames || d.formNames.length < 2) return '"no"';
  return `"yes" when the messages / photos hold NO value for this form at all: they are only for the group's other forms (${d.formNames.map((n) => `"${n}"`).join(', ')}) or are plain chat. "no" when at least one value of this form is written or shown.`;
}

/**
 * Did the AI read any value of this form from the post itself? Values that come only from the
 * group's rules (defaults such as the next stage) do not count. Used so a "not this form" answer
 * never drops a post the AI did read values from.
 */
export function hasPostValues(answers: Record<string, unknown>, evidence: Record<string, unknown>): boolean {
  return Object.entries(answers || {}).some(([key, value]) => {
    if (value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length)) return false;
    const ev = (evidence || {})[key] as { sourceIds?: unknown } | undefined;
    const ids = Array.isArray(ev?.sourceIds) ? ev!.sourceIds.map(String) : [];
    return !ids.length || ids.some((id) => id !== 'group-rules');
  });
}
