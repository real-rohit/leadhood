/**
 * The brain that plans hunts and writes openers:
 *   claude — ANTHROPIC_API_KEY is set (Claude tool calling)
 *   gemini — GEMINI_API_KEY is set (Gemini function calling, same tools)
 *   none   — no AI key: the fixed hunt plan and template openers
 * LEADHOOD_AI_PROVIDER=claude|gemini|none picks one explicitly (when its key is there).
 */
export type AiProvider = 'claude' | 'gemini' | 'none';

export function aiProvider(env: NodeJS.ProcessEnv = process.env): AiProvider {
  const has = (k: string) => !!(env[k] || '').trim();
  const forced = (env.LEADHOOD_AI_PROVIDER || '').trim().toLowerCase();
  if (forced === 'none') return 'none';
  if (forced === 'claude' && has('ANTHROPIC_API_KEY')) return 'claude';
  if (forced === 'gemini' && has('GEMINI_API_KEY')) return 'gemini';
  if (has('ANTHROPIC_API_KEY')) return 'claude';
  if (has('GEMINI_API_KEY')) return 'gemini';
  return 'none';
}
