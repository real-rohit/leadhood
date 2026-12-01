/**
 * Pure helpers of one AI Agent chat turn (spec §3.1 / §3.16 hub wiring): the prompt-size guard and
 * the tool-round budget. No Nest, no I/O.
 */
import type { AIMessage, AITool } from '../ai/providers/ai-provider.interface.js';

/** A turn's prompt above this many (estimated) tokens drops its oldest history rows first. */
export const PROMPT_TOKEN_BUDGET = 60_000;

/** Rough token estimate: ~4 characters per token (good enough for a guard, never for billing). */
export function estimateTokens(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return Math.ceil((text?.length ?? 0) / 4);
}

/**
 * Drops the oldest history rows (never the system prompt, the tools or the member's new message)
 * until the estimate fits the budget. A tool result is never left without the assistant message
 * that asked for it: leading `tool` rows are dropped with it.
 */
export function fitHistory(
  system: string,
  tools: AITool[],
  history: AIMessage[],
  latest: AIMessage,
  budget = PROMPT_TOKEN_BUDGET,
): { history: AIMessage[]; dropped: number; estimate: number } {
  const fixed = estimateTokens(system) + estimateTokens(tools) + estimateTokens(latest);
  const sizes = history.map((m) => estimateTokens(m));
  let total = fixed + sizes.reduce((a, b) => a + b, 0);
  let start = 0;
  while (total > budget && start < history.length) {
    total -= sizes[start];
    start++;
    while (start < history.length && history[start].role === 'tool') {
      total -= sizes[start];
      start++;
    }
  }
  return { history: history.slice(start), dropped: start, estimate: total };
}

/** Member text that asks for a change (send / update / create / book…) earns 6 tool rounds; else 4. */
const ACTION_VERB = /\b(send|bhej\w*|update|create|bana\w*|book)\b|भेज|बना/i;

export function maxToolRounds(memberText: string): number {
  return ACTION_VERB.test(memberText || '') ? 6 : 4;
}
