/**
 * Prompt caching (§10ai). A system prompt may carry one `PROMPT_CACHE_BREAK` marker: everything
 * before it is static for the org (persona, instructions, always-on rules) and identical across
 * customers and turns; everything after it changes per lead/turn. GeminiProvider uploads the static
 * part (+ tools) once as an explicit context cache and sends only the dynamic part per request.
 * Any other consumer must strip the marker (`stripCacheBreak`) before using the prompt.
 */
export const PROMPT_CACHE_BREAK = '\n<<<PROMPT_CACHE_BREAK>>>\n';

export function splitCacheablePrompt(
  systemPrompt?: string | null,
): { staticPart: string; dynamicPart: string } | null {
  if (!systemPrompt) return null;
  const i = systemPrompt.indexOf(PROMPT_CACHE_BREAK);
  if (i < 0) return null;
  return {
    staticPart: systemPrompt.slice(0, i),
    dynamicPart: systemPrompt.slice(i + PROMPT_CACHE_BREAK.length),
  };
}

export function stripCacheBreak<T extends string | undefined | null>(systemPrompt: T): T {
  if (!systemPrompt) return systemPrompt;
  return systemPrompt.split(PROMPT_CACHE_BREAK).join('\n') as T;
}
