/**
 * Bidirectional sync helpers for conversation.labels ↔ lead.tags.
 *
 * System source tags stay on the lead and are not mirrored into conversation
 * labels (avoids "inbox-lead" chips on every inbox row).
 */

export const SYSTEM_LEAD_TAGS = ['inbox-lead', 'indiamart', 'imported'] as const;

const SYSTEM_TAG_SET = new Set(
  SYSTEM_LEAD_TAGS.map((t) => t.toLowerCase()),
);

export function normalizeTagList(items: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items ?? []) {
    const t = String(raw ?? '').trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

export function isSystemLeadTag(tag: string): boolean {
  return SYSTEM_TAG_SET.has(tag.trim().toLowerCase());
}

export function partitionSystemTags(tags: string[] | null | undefined): {
  system: string[];
  user: string[];
} {
  const system: string[] = [];
  const user: string[] = [];
  for (const t of normalizeTagList(tags)) {
    if (isSystemLeadTag(t)) system.push(t);
    else user.push(t);
  }
  return { system, user };
}

/** Union two lists (case-insensitive), preserving first-seen casing. */
export function unionTagLists(
  a: string[] | null | undefined,
  b: string[] | null | undefined,
): string[] {
  return normalizeTagList([...(a ?? []), ...(b ?? [])]);
}

/**
 * After conversation labels are saved: lead.tags = existing system tags ∪ labels.
 * Replaces prior non-system tags with the new labels set so removals sync.
 */
export function tagsFromLabelsUpdate(
  existingTags: string[] | null | undefined,
  labels: string[] | null | undefined,
): string[] {
  const { system } = partitionSystemTags(existingTags);
  return normalizeTagList([...system, ...(labels ?? [])]);
}

/**
 * After lead tags are saved: conversation.labels = non-system tags
 * (full user-facing mirror without source tags).
 */
export function labelsFromTagsUpdate(
  tags: string[] | null | undefined,
): string[] {
  return partitionSystemTags(tags).user;
}

/**
 * One-time / backfill merge: union both sides onto the lead, then derive labels.
 */
export function mergeLabelsAndTagsForBackfill(
  existingTags: string[] | null | undefined,
  existingLabels: string[] | null | undefined,
): { tags: string[]; labels: string[] } {
  const tags = unionTagLists(existingTags, existingLabels);
  return {
    tags,
    labels: labelsFromTagsUpdate(tags),
  };
}
