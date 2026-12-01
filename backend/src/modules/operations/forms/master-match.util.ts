/**
 * One matcher for master list names (bot, MCP, imports, conversion): case, spaces and
 * symbols are ignored, gray = grey, an item's "Also called" names count, and a close
 * spelling is found. Only exact / alias matches are safe to accept without asking;
 * a close spelling ("spelling") is a suggestion for a person to confirm.
 */

export interface MasterMatchItem {
  id: string;
  name: string;
  aliases: string[];
  active: boolean;
}

export type MasterMatchKind = 'exact' | 'alias' | 'spelling' | 'none';

export interface MasterMatch {
  input: string;
  kind: MasterMatchKind;
  item: MasterMatchItem | null;
  /** Closest items when nothing matched (up to 3), for "did you mean". */
  suggestions: MasterMatchItem[];
}

/** Lower case, no accents, gray → grey, letters and digits only. */
export function normalizeMasterName(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\bgray(s)?\b/g, 'grey$1')
    .replace(/[^a-z0-9ऀ-ॿ]+/g, '');
}

/** The "Also called" answer as a clean list (lines, commas, semicolons, bars). */
export function parseMasterAliases(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(/[\n\r,;|]+/);
  for (const part of parts) {
    const alias = part.trim().replace(/\s+/g, ' ');
    const key = normalizeMasterName(alias);
    if (!alias || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
  }
  return out;
}

/** The list back as the one-per-line answer. */
export function formatMasterAliases(aliases: string[]): string {
  return aliases.join('\n');
}

/** Edit distance between two short strings. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Spelling mistakes allowed for a name of this length (short names must match exactly). */
function allowedTypos(len: number): number {
  if (len < 5) return 0;
  if (len < 9) return 1;
  return 2;
}

export function matchMasterName(input: string, items: MasterMatchItem[]): MasterMatch {
  const key = normalizeMasterName(input);
  const none: MasterMatch = { input, kind: 'none', item: null, suggestions: [] };
  if (!key) return none;

  // Active items win over inactive ones with the same name.
  const ordered = [...items].sort((a, b) => Number(b.active) - Number(a.active));
  const byName = ordered.find((i) => normalizeMasterName(i.name) === key);
  if (byName) return { input, kind: 'exact', item: byName, suggestions: [] };
  const byAlias = ordered.find((i) => i.aliases.some((al) => normalizeMasterName(al) === key));
  if (byAlias) return { input, kind: 'alias', item: byAlias, suggestions: [] };

  const scored = new Map<string, { item: MasterMatchItem; dist: number }>();
  for (const item of ordered) {
    for (const label of [item.name, ...item.aliases]) {
      const k = normalizeMasterName(label);
      if (!k) continue;
      const dist = editDistance(key, k);
      const cur = scored.get(item.id);
      if (!cur || dist < cur.dist) scored.set(item.id, { item, dist });
    }
  }
  const ranked = [...scored.values()].sort((a, b) => a.dist - b.dist);
  const allowed = allowedTypos(key.length);
  const close = ranked.filter((r) => r.dist <= allowed);
  // Two different items equally close = unclear, so no automatic pick.
  if (close.length === 1 || (close.length > 1 && close[0].dist < close[1].dist)) {
    return { input, kind: 'spelling', item: close[0].item, suggestions: [] };
  }
  const suggestions = ranked
    .filter((r) => r.dist <= allowed + 1 && r.dist < key.length)
    .slice(0, 3)
    .map((r) => r.item);
  return { ...none, suggestions };
}
