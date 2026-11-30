const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;

function collapseWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Strip MCP/agent scratch (Source UUID, Idempotency keys) from task copy.
 */
export function sanitizeMcpTaskText(
  raw: string | null | undefined,
  maxLen: number,
): string {
  let s = collapseWs(String(raw || ''));
  if (!s) return '';
  s = s.replace(/^source\s+[0-9a-f-]{36}\s*:?\s*/i, '');
  s = s.replace(/\bidempotency\s*:\s*\S+/gi, '');
  s = s.replace(/\bsource\s+[0-9a-f-]{36}\s*:?/gi, '');
  s = s.replace(UUID_RE, '');
  s = s.replace(/\s*[:\-–|,]+\s*$/g, '');
  s = collapseWs(s).replace(/\s+\./g, '.');
  if (s) s = s.charAt(0).toUpperCase() + s.slice(1);
  return s.slice(0, maxLen).trim();
}
