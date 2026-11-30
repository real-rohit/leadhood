import { createHash } from 'node:crypto';
import type { LedgerEventInput } from './contracts.js';

/** The OpenAI-style tool call the reply loop gets back from the model. */
export interface LoopToolCall {
  id?: string;
  function?: { name?: string; arguments?: string };
}

const argsHash = (a: unknown) =>
  createHash('sha256')
    .update(typeof a === 'string' ? a : JSON.stringify(a ?? null))
    .digest('hex')
    .slice(0, 16);

/**
 * tool_call: which tool the brain ran, with a hash and size of its arguments (the arguments themselves
 * stay in ai_usage_logs for the same turn: references, not copies). Turn id comes from the AI call context.
 */
export function ledgerToolCall(
  organizationId: string,
  leadId: string | null | undefined,
  tc: LoopToolCall,
): LedgerEventInput {
  const name = String(tc?.function?.name ?? 'unknown').slice(0, 80);
  const args = tc?.function?.arguments ?? '';
  return {
    organizationId,
    type: 'tool_call',
    leadId: leadId ?? null,
    actorKind: 'ai',
    sourceRef: tc?.id ? `tool_calls:${tc.id}` : null,
    payload: {
      tool: name,
      toolCallId: tc?.id ?? null,
      argsHash: argsHash(args),
      argsChars: String(args).length,
    },
    dedupeKey: tc?.id ? `tool_call:${tc.id}` : null,
  };
}

/** tool_result: ok / error for one call, read from the tool message the loop pushed for it. */
export function ledgerToolResult(
  organizationId: string,
  leadId: string | null | undefined,
  tc: LoopToolCall,
  chatMessages: Array<{
    role?: string;
    tool_call_id?: string;
    content?: unknown;
  }>,
): LedgerEventInput {
  const name = String(tc?.function?.name ?? 'unknown').slice(0, 80);
  const msg = tc?.id
    ? [...(chatMessages ?? [])]
        .reverse()
        .find((m) => m?.role === 'tool' && m.tool_call_id === tc.id)
    : undefined;
  const content =
    typeof msg?.content === 'string'
      ? msg.content
      : msg?.content == null
        ? ''
        : JSON.stringify(msg.content);
  let ok: boolean | null = msg ? true : null;
  if (msg) {
    try {
      const parsed = JSON.parse(content);
      if (
        parsed &&
        typeof parsed === 'object' &&
        ('error' in parsed || parsed.success === false)
      )
        ok = false;
    } catch {
      // plain-text result: counts as ok
    }
  }
  return {
    organizationId,
    type: 'tool_result',
    leadId: leadId ?? null,
    actorKind: 'system',
    sourceRef: tc?.id ? `tool_calls:${tc.id}` : null,
    payload: {
      tool: name,
      toolCallId: tc?.id ?? null,
      ok,
      resultChars: content.length,
    },
    dedupeKey: tc?.id ? `tool_result:${tc.id}` : null,
  };
}
