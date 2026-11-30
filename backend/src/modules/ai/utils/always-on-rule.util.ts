/**
 * Which behavior rules go into every reply prompt (moved out of ai-agent.service.ts so the rule
 * replay can select rules exactly like the live turn without importing the reply pipeline).
 */
// Legacy untagged-rule safety net: rules whose NAME contains one of these are always included.
export const CORE_RULE_KEYWORDS = [
  'never fabricate',
  'address',
  'customer name',
  'one question',
  'expert tone',
  'international',
  'language',
];

/** Rules included in every prompt regardless of the message (the static, cacheable set — §10ai). */
export function isAlwaysOnRule(rule: any): boolean {
  // isCoreRule = true → always inject (tone, format, language rules). NOTE: isGlobal is a SCOPE
  // field (which agents see this rule), NOT an always-include flag — never use it here.
  if (rule?.isCoreRule) return true;
  const name = String(rule?.ruleName || '').toLowerCase();
  if (CORE_RULE_KEYWORDS.some((keyword) => name.includes(keyword))) return true;
  // Untagged (auto-heal pending) → include.
  return !(rule?.tags || []).length;
}

/**
 * Roadmap R1: only org-wide always-on rules may sit in the static (cached) part of the prompt.
 * A rule scoped to a country audience or to customer types changes per lead, so it goes after
 * the cache break ([RULES FOR THIS CUSTOMER]) — otherwise every scope combination made its own
 * static variant and its own cache entry.
 */
export function splitRulesByScope<T extends { audience?: string | null; customerTypes?: string[] | null }>(
  rules: T[],
): { orgWide: T[]; leadScoped: T[] } {
  const orgWide: T[] = [];
  const leadScoped: T[] = [];
  for (const r of rules) {
    const audience = String(r?.audience ?? 'all').trim().toLowerCase();
    const typed = (Array.isArray(r?.customerTypes) ? r.customerTypes : []).some((t) => String(t ?? '').trim());
    if ((audience && audience !== 'all') || typed) leadScoped.push(r);
    else orgWide.push(r);
  }
  return { orgWide, leadScoped };
}
