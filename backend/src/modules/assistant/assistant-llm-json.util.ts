/**
 * Small, tolerant readers for the JSON the assistant's one-shot prompts ask for (coach, objection,
 * call summary, prep, coaching). Small models wrap JSON in code fences or add a line before it;
 * these helpers find the object and coerce each field. Pure — no Nest, no I/O.
 */

/** The first JSON object in a model reply, or null. */
export function parseJsonObject(text: string | null | undefined): Record<string, unknown> | null {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const unfenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  for (const candidate of [unfenced, raw]) {
    try {
      const v = JSON.parse(candidate);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      /* try the braces */
    }
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const v = JSON.parse(candidate.slice(start, end + 1));
        if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
      } catch {
        /* not JSON */
      }
    }
  }
  return null;
}

/** A trimmed one-line string ≤ max chars, or null for empty / "null" / "none" / "not mentioned". */
export function str(v: unknown, max = 400): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const t = String(v).replace(/\s+/g, ' ').trim();
  if (!t || /^(null|none|n\/a|na|-|not mentioned|unknown)$/i.test(t)) return null;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Up to `limit` non-empty strings from an array (strings or {text}). */
export function strList(v: unknown, limit = 5, max = 240): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const t = str(typeof item === 'object' && item ? (item as Record<string, unknown>).text : item, max);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

/** Quote customer / member text for a prompt: one JSON string, so it can never close a block. */
export function quoted(text: string, max = 600): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  // `<\/` keeps a customer "</chat>" from closing the prompt's own blocks (still valid JSON).
  return JSON.stringify(t.length > max ? `${t.slice(0, max - 1)}…` : t).replace(/<\//g, '<\\/');
}
