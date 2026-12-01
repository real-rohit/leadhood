/**
 * Thin helpers over the WS-A model routing / budget contract, shared by the companion services
 * (assist, coach, objection, call summary, draft v2):
 * - `generateForService`: `aiCore.generateForService` (the "assistant" service route; the shim keeps
 *   Gemini when no route is saved). Timeout per call comes from `timeoutMs`.
 * - `assertBudgetAllowed`: `AssistantBudgetService.assertAllowed` (org + member daily USD caps).
 * - `runWithAiContext`: stamps the lead on every `ai_usage_logs` row of the call (ai-call-context).
 */
import type { AIMessage, AITool } from '../ai/providers/ai-provider.interface.js';
import { aiCallContext, currentAiCallContext } from '../ai/services/ai-call-context.js';
import type { AiCoreService } from '../ai/services/ai-core.service.js';
import type { AssistantBudgetService } from './assistant-budget.service.js';

export type GenerateForServiceOpts = { tools?: AITool[]; forceJson?: boolean; userId?: string; timeoutMs?: number };

export async function generateForService(
  aiCore: AiCoreService,
  orgId: string,
  op: string,
  prompt: string | AIMessage[],
  system?: string,
  opts: GenerateForServiceOpts = {},
): Promise<{ text: string }> {
  return aiCore.generateForService(orgId, op, prompt, system, opts);
}

/** Throws AssistantBudgetExceededError when the org or member cap is used up; no service = no cap. */
export async function assertBudgetAllowed(
  budget: Pick<AssistantBudgetService, 'assertAllowed'> | null | undefined,
  orgId: string,
  userId: string,
  op?: string,
): Promise<void> {
  if (!budget) return;
  await budget.assertAllowed(orgId, userId, op);
}

/** Attribution context of an AI Agent call (userId / intent / surface travel in the call options). */
export type AiRequestContext = { userId?: string; leadId?: string; intent?: string; surface?: string };

/** Runs `fn` with the lead stamped on its usage rows (keeps an outer turn context when present). */
export async function runWithAiContext<T>(ctx: AiRequestContext, fn: () => Promise<T>): Promise<T> {
  const outer = currentAiCallContext();
  return aiCallContext.run({ ...(outer ?? {}), ...(ctx.leadId ? { leadId: ctx.leadId } : {}) }, fn);
}
