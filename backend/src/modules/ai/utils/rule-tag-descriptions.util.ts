/**
 * Tags with the rules behind them, for the tag matcher in message analysis: "price_floor — used by
 * rules: Minimum price; No discount before visit". A bare tag name told the model nothing about
 * when the tag applies.
 */
export interface TagDescription {
  tag: string;
  description: string;
}

export function describeTags(
  rules: Array<{ tags?: string[] | null; ruleName: string }> | null | undefined,
  opts: { maxTags?: number; namesPerTag?: number; maxLineChars?: number } = {},
): TagDescription[] {
  const maxTags = opts.maxTags ?? 40;
  const namesPerTag = opts.namesPerTag ?? 3;
  const maxLineChars = opts.maxLineChars ?? 120;
  const names = new Map<string, string[]>();
  for (const rule of rules ?? []) {
    const ruleName = String(rule?.ruleName ?? '').replace(/\s+/g, ' ').trim();
    for (const raw of rule?.tags ?? []) {
      const tag = String(raw ?? '').trim();
      if (!tag) continue;
      const list = names.get(tag) ?? [];
      if (ruleName && !list.includes(ruleName) && list.length < namesPerTag) list.push(ruleName);
      names.set(tag, list);
    }
  }
  const out: TagDescription[] = [];
  for (const [tag, ruleNames] of names) {
    if (out.length >= maxTags) break;
    let description = ruleNames.length ? `${tag} — used by rules: ${ruleNames.join('; ')}` : tag;
    if (description.length > maxLineChars) description = `${description.slice(0, maxLineChars - 1)}…`;
    out.push({ tag, description });
  }
  return out;
}
