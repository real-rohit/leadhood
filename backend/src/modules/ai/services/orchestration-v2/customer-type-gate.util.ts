/**
 * Behavior rules scoped to customer types (ai_behavior_rules.customer_types = segment slugs).
 * An empty list applies to every type; an untyped lead, or a provisional (guessed) type passed as
 * null by the caller, never removes a rule. A rule row without the column applies to every type.
 * The caller's list is never mutated.
 */
export function gateRulesForCustomerType<T extends object>(
  rules: T[] | null | undefined,
  segmentSlug: string | null | undefined,
): T[] {
  const slug = String(segmentSlug ?? '').trim().toLowerCase();
  return (rules || []).filter((r) => {
    const raw = (r as { customerTypes?: string[] | null }).customerTypes;
    const scoped = (Array.isArray(raw) ? raw : [])
      .map((s) => String(s ?? '').trim().toLowerCase())
      .filter(Boolean);
    if (!scoped.length) return true;
    if (!slug) return true;
    return scoped.includes(slug);
  });
}
