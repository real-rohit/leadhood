/**
 * Build a unique-enough organization slug from a display name.
 * Always appends a short random suffix so duplicate names don't hit the
 * unique(slug) constraint and surface as an opaque 500.
 */
export function buildOrganizationSlug(name: string): string {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 200) || 'org';
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base}-${suffix}`;
}
