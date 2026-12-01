/**
 * Narrowing for list_ai_behavior_rules (MCP / support AI). A workspace can have 80+ rules; an AI
 * asking "what does our rule say about small quantities?" should get the matching rules in full,
 * not the first dozen cut short (Stone eXpert support group, 22 Nov 2026).
 */

export interface ListedRule {
  ruleName?: string | null;
  content?: string | null;
  tags?: string[] | null;
  category?: string | null;
  isActive?: boolean | null;
}

const words = (q: string) =>
  [...new Set(q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2))];

/**
 * activeOnly drops switched-off rules; search keeps rules that contain any of its words (name,
 * text, tags, category), the ones matching the most words first, then by the original order.
 */
export function filterListedRules<T extends ListedRule>(
  rules: T[],
  opts: { search?: string | null; activeOnly?: boolean | null },
): T[] {
  let out = opts.activeOnly ? rules.filter((r) => r.isActive !== false) : [...rules];
  const ws = words(String(opts.search || ''));
  if (!ws.length) return out;
  const scored = out
    .map((r, i) => {
      const hay = [r.ruleName, r.content, ...(r.tags || []), r.category].filter(Boolean).join(' ').toLowerCase();
      const name = String(r.ruleName || '').toLowerCase();
      const score = ws.reduce((n, w) => n + (hay.includes(w) ? 1 : 0) + (name.includes(w) ? 1 : 0), 0);
      return { r, i, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  out = scored.map((x) => x.r);
  return out;
}
