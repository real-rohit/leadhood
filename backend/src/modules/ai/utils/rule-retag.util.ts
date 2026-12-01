/**
 * Does a behavior-rule update need new topic tags and a new embedding? Only when the words the
 * auto-tagger and the embedding read (name, text) actually change. Flipping audience, on/off,
 * priority, core or category keeps them, so the rule keeps its topic scope and no LLM call is spent.
 */
export function ruleNeedsRetag(
  existing: { ruleName?: string | null; content?: string | null },
  patch: { ruleName?: string | null; content?: string | null },
): boolean {
  const changed = (next: string | null | undefined, prev: string | null | undefined) =>
    next !== undefined && (next ?? '').trim() !== (prev ?? '').trim();
  return changed(patch.ruleName, existing.ruleName) || changed(patch.content, existing.content);
}
