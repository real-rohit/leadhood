/**
 * Owner groups (docs/task-engine-chains-groups-plan.md): pure helpers for the
 * group tree — no DB, so the rules are tested on their own.
 */

export interface GroupNode {
  id: string;
  parentId: string | null;
}

/** True when `parentId` is `id` itself or one of its sub-groups (a loop). */
export function makesLoop(
  groups: GroupNode[],
  id: string,
  parentId: string | null,
): boolean {
  if (!parentId) return false;
  const parentOf = new Map(groups.map((g) => [g.id, g.parentId]));
  const seen = new Set<string>();
  let at: string | null = parentId;
  while (at) {
    if (at === id) return true;
    if (seen.has(at)) return true;
    seen.add(at);
    at = parentOf.get(at) ?? null;
  }
  return false;
}

/** The given ids that exist, once each, in the order sent; returns the unknown ones too. */
export function sortGroupIds(
  sent: unknown,
  known: Set<string>,
): { ids: string[]; unknown: string[] } {
  if (!Array.isArray(sent)) return { ids: [], unknown: [] };
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const v of sent) {
    if (typeof v !== 'string' || !v.trim()) continue;
    const id = v.trim();
    if (ids.includes(id) || unknown.includes(id)) continue;
    (known.has(id) ? ids : unknown).push(id);
  }
  return { ids, unknown };
}

/** "Factory › Cutting" — each group's name with its parents, for pickers. */
export function groupPaths(
  groups: (GroupNode & { name: string })[],
): Map<string, string> {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const out = new Map<string, string>();
  for (const g of groups) {
    const names: string[] = [];
    const seen = new Set<string>();
    let at: (GroupNode & { name: string }) | undefined = g;
    while (at && !seen.has(at.id)) {
      seen.add(at.id);
      names.unshift(at.name);
      at = at.parentId ? byId.get(at.parentId) : undefined;
    }
    out.set(g.id, names.join(' › '));
  }
  return out;
}
