/**
 * Tools an employee's own job and duty texts name (`get_buylead_settings`, `list_ai_mistakes`, …).
 *
 * The role pack (tool-packs.ts) is small on purpose, but an owner who writes "check get_meta_lead_forms
 * every morning" into a blank employee's job means it: on prod (Stone eXpert, 13–17 Nov 2026) the
 * BuyLead and Meta Lead auditors were offered only the blank pack, so most runs answered "my toolset
 * has no BuyLead / Meta tools" and only the runs where the model guessed a name did the work.
 * The names found here are added to what the model sees; unknown names are dropped by `toolDefs`, and
 * the WS1 gate still decides every call by tier and grant, exactly as for pack tools.
 */
const TOOL_NAME = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;

/** At most this many extra tools (each definition costs prompt tokens on every step). */
export const MAX_JOB_TOOLS = 30;

export function jobToolNames(employee: { job?: string | null; duties?: unknown }): string[] {
  const texts: string[] = [employee.job ?? ''];
  if (Array.isArray(employee.duties)) {
    for (const d of employee.duties) {
      const text = (d as { text?: unknown } | null)?.text;
      if (typeof text === 'string') texts.push(text);
    }
  }
  const seen = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(TOOL_NAME)) {
      seen.add(m[0]);
      if (seen.size >= MAX_JOB_TOOLS) return [...seen];
    }
  }
  return [...seen];
}
