import { stripNamePlaceholder } from '../utils/normalize-ai-reply.util.js';
import type { PolicyCheck, PolicyGate, PolicyGateInput } from './contracts.js';
import { SEND_REPLY_TOOL, type ClaudeToolDef } from './brain-v3-tools.js';
import {
  replyLanguageOf,
  safeFallbackMessages,
  type SafeLineKind,
} from './hard-limit-checks.util.js';
import { BRAIN_V3_SAFE_LINES } from './i18n/safe-lines.messages.js';

/** One raw Messages call (AiCoreService.callClaudeMessages in production, a fake in tests). */
export interface BrainModelClient {
  call(body: Record<string, any>): Promise<{
    data: any;
    usage: {
      promptTokens: number;
      completionTokens: number;
      cachedTokens?: number;
      cacheCreatedTokens?: number;
    };
    latencyMs: number;
  }>;
}

/** Runs one tool call through the existing handler (or records it, in shadow). */
export interface BrainToolRunner {
  run(
    name: string,
    input: Record<string, any>,
  ): Promise<{ content: string; isError?: boolean }>;
}

export interface BrainDraft {
  stage: string;
  move: string;
  messages: string[];
  photoProductIds: string[];
  questionsAnswered: string[];
  handover: boolean;
  handoverReason: string;
}

export interface BrainRoundTrace {
  round: number;
  stopReason: string | null;
  promptTokens: number;
  cachedTokens: number;
  cacheCreatedTokens: number;
  outputTokens: number;
  latencyMs: number;
  tools: string[];
  corrective?: boolean;
}

export interface BrainLoopResult {
  outcome: 'reply' | 'blocked';
  draft: BrainDraft;
  rounds: BrainRoundTrace[];
  /** Gate results per attempt (first try, then the corrective retry if there was one). */
  gateAttempts: Array<{ ok: boolean; checks: PolicyCheck[]; gate: string }>;
  toolCalls: Array<{ name: string; isError: boolean }>;
  toolResults: string[];
  correctiveRetry: boolean;
  /**
   * F2: the draft was still blocked after the retry and was rewritten in code into the safe form
   * (blocked sentences dropped, "the team will confirm" lines added, handed over). No extra model call.
   */
  safeFallback?: { dropped: string[]; kinds: string[]; checks: string[] };
}

export class BrainLoopError extends Error {
  constructor(
    message: string,
    readonly kind:
      'refusal' | 'empty' | 'max_rounds' | 'max_tokens' | 'aborted',
    readonly rounds: BrainRoundTrace[] = [],
  ) {
    super(message);
    this.name = 'BrainLoopError';
  }
}

export interface BrainLoopInput {
  client: BrainModelClient;
  model: string;
  effort: string;
  system: Array<Record<string, any>>;
  tools: ClaudeToolDef[];
  messages: Array<{ role: 'user' | 'assistant'; content: any }>;
  maxRounds: number;
  tools_runner: BrainToolRunner;
  gate: PolicyGate;
  /** Everything but messages / toolResults; the loop fills those per attempt. */
  gateInput: Omit<PolicyGateInput, 'messages' | 'toolResults'>;
  signal?: AbortSignal;
  maxOutputTokens?: number;
}

const asArray = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .filter((x) => typeof x === 'string')
        .map((x) => x.trim())
        .filter(Boolean)
    : [];

/** send_reply arguments → a clean draft (placeholders stripped, at most 3 messages). */
export function parseDraft(
  input: Record<string, any> | null | undefined,
): BrainDraft {
  const i = input || {};
  const messages = asArray(i.messages)
    .map((m) => stripNamePlaceholder(m).trim())
    .filter(Boolean)
    .slice(0, 3);
  return {
    stage: typeof i.stage === 'string' ? i.stage : '',
    move: typeof i.move === 'string' ? i.move.slice(0, 200) : '',
    messages,
    photoProductIds: asArray(i.photoProductIds).slice(0, 10),
    questionsAnswered: asArray(i.questionsAnswered).slice(0, 10),
    handover: i.handover === true,
    handoverReason:
      typeof i.handoverReason === 'string'
        ? i.handoverReason.slice(0, 500)
        : '',
  };
}

/** The draft hands over: send_reply's handover flag or an escalate_to_human call this turn. */
export function draftHandsOver(
  draft: BrainDraft,
  toolCalls: Array<{ name: string; isError: boolean }>,
): boolean {
  return (
    draft.handover ||
    toolCalls.some((c) => c.name === 'escalate_to_human' && !c.isError)
  );
}

/** The safe line for one kind, in the customer's language (English / Hinglish / Hindi). */
export function safeLineFor(kind: SafeLineKind, sample: string): string {
  if (kind === 'drop') return '';
  return BRAIN_V3_SAFE_LINES[kind][replyLanguageOf(sample)];
}

/**
 * F2: a draft still blocked after the corrective retry → its safe form, checked by the same gate.
 * Only when every blocking check can be made safe (each carries `safe`); the result hands over so
 * a person confirms what was left out. null = keep today's behaviour (blocked, nothing sent).
 */
async function safeForm(
  input: BrainLoopInput,
  draft: BrainDraft,
  gate: { ok: boolean; checks: PolicyCheck[]; gate: string },
  toolResults: string[],
): Promise<{
  draft: BrainDraft;
  gate: { ok: boolean; checks: PolicyCheck[]; gate: string };
  info: NonNullable<BrainLoopResult['safeFallback']>;
} | null> {
  const blocks = gate.checks.filter((c) => c.outcome === 'block');
  if (!blocks.length || blocks.some((c) => !c.safe)) return null;
  const sample = input.gateInput.customerText || draft.messages.join(' ');
  const fb = safeFallbackMessages({
    messages: draft.messages,
    evidence: blocks.flatMap((c) =>
      c.safe!.texts.map((t) => ({ kind: c.safe!.kind, text: t })),
    ),
    line: (k) => safeLineFor(k, sample),
  });
  if (!fb || !fb.messages.length) return null;
  const next: BrainDraft = {
    ...draft,
    messages: fb.messages,
    handover: true,
    handoverReason:
      draft.handoverReason ||
      `Checks replaced part of the AI reply: ${blocks.map((c) => c.reason).join('; ')}`.slice(0, 500),
  };
  const again = await input.gate.check({
    ...input.gateInput,
    messages: next.messages,
    toolResults,
    handover: true,
    move: next.move,
  });
  if (!again.ok) return null;
  return {
    draft: next,
    gate: again,
    info: {
      dropped: fb.dropped,
      kinds: fb.kinds,
      checks: blocks.map((c) => c.check),
    },
  };
}

function correctiveText(checks: PolicyCheck[]): string {
  const blocks = checks.filter((c) => c.outcome === 'block');
  return `Not sent. Fix this and call send_reply again (this is your only retry):\n${blocks
    .map((c) => `- ${c.reason}. ${c.fix}`)
    .join('\n')}`;
}

/**
 * The one model loop of a v3 turn. Each round sends the same prefix (tools, cached system block)
 * plus the growing message list; the assistant content goes back verbatim (thinking blocks
 * included) so the prefix never changes inside the turn. Tool calls run through `tools_runner`;
 * send_reply ends the turn after the deterministic gate. A blocked draft gets ONE corrective retry
 * (the gate's reasons as send_reply's error result); still blocked → outcome "blocked" and the
 * caller hands over. stop_reason is read before content: "refusal" and an empty answer throw.
 */
export async function runBrainLoop(
  input: BrainLoopInput,
): Promise<BrainLoopResult> {
  const messages = [...input.messages];
  const rounds: BrainRoundTrace[] = [];
  const gateAttempts: BrainLoopResult['gateAttempts'] = [];
  const toolCalls: BrainLoopResult['toolCalls'] = [];
  const toolResults: string[] = [];
  let correctiveRetry = false;
  const toolRounds = Math.max(1, input.maxRounds);

  // One extra round after the tool budget (to call send_reply), one more for the corrective retry.
  for (
    let round = 1;
    round <= toolRounds + 1 + (correctiveRetry ? 1 : 0);
    round++
  ) {
    if (input.signal?.aborted)
      throw new BrainLoopError('aborted', 'aborted', rounds);
    const body: Record<string, any> = {
      model: input.model,
      max_tokens: input.maxOutputTokens ?? 4096,
      system: input.system,
      tools: input.tools,
      tool_choice: { type: 'auto' },
      messages,
      output_config: { effort: input.effort },
      thinking: { type: 'adaptive' },
      cache_control: { type: 'ephemeral' },
    };
    const res = await input.client.call(body);
    const data = res.data || {};
    const stopReason: string | null = data.stop_reason ?? null;
    const content: any[] = Array.isArray(data.content) ? data.content : [];
    const uses = content.filter((b) => b?.type === 'tool_use');
    rounds.push({
      round,
      stopReason,
      promptTokens: res.usage?.promptTokens ?? 0,
      cachedTokens: res.usage?.cachedTokens ?? 0,
      cacheCreatedTokens: res.usage?.cacheCreatedTokens ?? 0,
      outputTokens: res.usage?.completionTokens ?? 0,
      latencyMs: res.latencyMs ?? 0,
      tools: uses.map((u) => String(u.name)),
      ...(correctiveRetry && gateAttempts.length === 1
        ? { corrective: true }
        : {}),
    });
    if (stopReason === 'refusal')
      throw new BrainLoopError('model refused', 'refusal', rounds);
    if (!uses.length) {
      if (stopReason === 'max_tokens')
        throw new BrainLoopError('reply cut off', 'max_tokens', rounds);
      const text = content
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text)
        .join('\n')
        .trim();
      if (!text)
        throw new BrainLoopError('no reply and no tool call', 'empty', rounds);
      // Plain text instead of send_reply: take it as the reply (one message), through the same gate.
      const draft = parseDraft({
        messages: [text],
        stage: '',
        move: '',
        handover: false,
      });
      const gate = await input.gate.check({
        ...input.gateInput,
        messages: draft.messages,
        toolResults,
        handover: draftHandsOver(draft, toolCalls),
        move: draft.move,
      });
      gateAttempts.push(gate);
      if (!gate.ok) {
        const safe = await safeForm(input, draft, gate, toolResults);
        if (safe)
          return {
            outcome: 'reply',
            draft: safe.draft,
            rounds,
            gateAttempts: [...gateAttempts, safe.gate],
            toolCalls,
            toolResults,
            correctiveRetry,
            safeFallback: safe.info,
          };
      }
      return {
        outcome: gate.ok ? 'reply' : 'blocked',
        draft,
        rounds,
        gateAttempts,
        toolCalls,
        toolResults,
        correctiveRetry,
      };
    }

    messages.push({ role: 'assistant', content });
    const results: any[] = [];
    const sendCall = uses.find((u) => u.name === SEND_REPLY_TOOL);
    for (const u of uses) {
      if (u === sendCall) continue;
      if (u.name === SEND_REPLY_TOOL) {
        results.push({
          type: 'tool_result',
          tool_use_id: u.id,
          content: 'Ignored: send_reply was called twice.',
          is_error: true,
        });
        continue;
      }
      let out: { content: string; isError?: boolean };
      try {
        out = await input.tools_runner.run(
          String(u.name),
          (u.input && typeof u.input === 'object' ? u.input : {}) as Record<
            string,
            any
          >,
        );
      } catch (err) {
        out = {
          content: `Tool failed: ${String((err as Error)?.message || err).slice(0, 200)}`,
          isError: true,
        };
      }
      toolCalls.push({ name: String(u.name), isError: !!out.isError });
      toolResults.push(out.content);
      results.push({
        type: 'tool_result',
        tool_use_id: u.id,
        content: out.content,
        ...(out.isError ? { is_error: true } : {}),
      });
    }

    if (sendCall) {
      const draft = parseDraft(sendCall.input);
      const gate = await input.gate.check({
        ...input.gateInput,
        messages: draft.messages,
        toolResults,
        handover: draftHandsOver(draft, toolCalls),
        move: draft.move,
      });
      gateAttempts.push(gate);
      if (gate.ok)
        return {
          outcome: 'reply',
          draft,
          rounds,
          gateAttempts,
          toolCalls,
          toolResults,
          correctiveRetry,
        };
      if (correctiveRetry) {
        const safe = await safeForm(input, draft, gate, toolResults);
        if (safe)
          return {
            outcome: 'reply',
            draft: safe.draft,
            rounds,
            gateAttempts: [...gateAttempts, safe.gate],
            toolCalls,
            toolResults,
            correctiveRetry,
            safeFallback: safe.info,
          };
      }
      if (correctiveRetry)
        return {
          outcome: 'blocked',
          draft,
          rounds,
          gateAttempts,
          toolCalls,
          toolResults,
          correctiveRetry,
        };
      correctiveRetry = true;
      results.push({
        type: 'tool_result',
        tool_use_id: sendCall.id,
        content: correctiveText(gate.checks),
        is_error: true,
      });
      messages.push({ role: 'user', content: results });
      continue;
    }

    if (round >= toolRounds) {
      results.push({
        type: 'text',
        text: '[Tool budget for this turn is used up. Call send_reply now with what you have.]',
      });
    }
    if (round > toolRounds) break;
    messages.push({ role: 'user', content: results });
  }
  throw new BrainLoopError(
    'no send_reply within the round budget',
    'max_rounds',
    rounds,
  );
}
