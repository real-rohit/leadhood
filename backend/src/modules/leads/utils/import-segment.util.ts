export type ImportSegmentRecord = {
  id: string | null;
  slug: string;
  label: string;
};

export function slugifyImportSegment(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'segment';
}

export function uniqueImportSegmentSlug(
  label: string,
  existingSlugs: Iterable<string>,
): string {
  const used = new Set(
    [...existingSlugs].map((s) => s.toLowerCase()).filter(Boolean),
  );
  const base = slugifyImportSegment(label);
  if (!used.has(base)) return base;
  let n = 2;
  let candidate = `${base}-${n}`;
  while (used.has(candidate)) {
    n += 1;
    candidate = `${base}-${n}`;
  }
  return candidate;
}

export function matchNurtureSegment(
  raw: string,
  segments: Array<Pick<ImportSegmentRecord, 'id' | 'slug' | 'label'>>,
): ImportSegmentRecord | null {
  const needle = raw.trim().toLowerCase();
  if (!needle) return null;
  const slug = slugifyImportSegment(raw);

  const byLabel = segments.find((s) => s.label.trim().toLowerCase() === needle);
  if (byLabel) {
    return { id: byLabel.id, slug: byLabel.slug, label: byLabel.label };
  }

  const bySlug = segments.find((s) => {
    const existing = s.slug.toLowerCase();
    return existing === slug || existing === needle;
  });
  if (bySlug) {
    return { id: bySlug.id, slug: bySlug.slug, label: bySlug.label };
  }

  return null;
}

export function summarizeImportSegmentLabels(
  rowLabels: Array<string | null | undefined>,
  fallbackLabel: string | null,
): string {
  const present = rowLabels
    .map((l) => l?.trim())
    .filter((l): l is string => !!l);
  const unlabeled = rowLabels.length - present.length;
  const unique = [...new Set(present)];

  if (unique.length === 0) {
    return fallbackLabel?.trim() || 'No segment';
  }
  if (unique.length === 1 && unlabeled === 0) return unique[0];
  if (unique.length === 1 && unlabeled > 0) {
    return `${unique[0]} + unlabeled`;
  }
  if (unique.length <= 4) {
    return unlabeled > 0 ? `${unique.join(', ')}, unlabeled` : unique.join(', ');
  }
  return `${unique.length} segments${unlabeled > 0 ? ' + unlabeled' : ''}`;
}
