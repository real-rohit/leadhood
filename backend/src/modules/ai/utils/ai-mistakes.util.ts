import {
  aiMistakes,
  type AiMistakeKind,
  type AiMistakeSource,
  type AiMistakeStatus,
} from '../../../core/database/schema/ai_training.js';
import { appendMistakeToLedger } from '../../ledger/ledger-outbox.util.js';

/**
 * AI mistake log helpers (self-improving rules, Phase A — docs/ai/self-improving-rules-design.md).
 * Plain functions on a drizzle handle so the reply pipeline and the inbox can write a signal
 * without a new module dependency (AiAgentService already depends on InboxService).
 */

export interface AiMistakeInput {
  organizationId: string;
  conversationId?: string | null;
  messageId?: string | null;
  kind?: AiMistakeKind | null;
  clusterKey?: string | null;
  description: string;
  evidence?: string | null;
  source: AiMistakeSource;
  status?: AiMistakeStatus;
  dedupeKey?: string | null;
  reviewId?: string | null;
  ruleId?: string | null;
  metadata?: Record<string, unknown>;
}

/** Stable slug for grouping the same mistake: "Price Floor Rule" → "price-floor-rule". */
export function mistakeClusterKey(prefix: string, name: string | null | undefined): string | null {
  const slug = String(name ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return slug ? `${prefix}:${slug}` : null;
}

const clip = (s: string | null | undefined, n: number) =>
  s == null ? null : s.length > n ? `${s.slice(0, n - 1)}…` : s;

/**
 * Insert one mistake row; a repeat of the same dedupeKey in the org is ignored. Never throws:
 * logging must not break a reply or a send.
 */
export async function recordAiMistake(db: any, input: AiMistakeInput): Promise<void> {
  try {
    const [row] = await db
      .insert(aiMistakes)
      .values({
        organizationId: input.organizationId,
        conversationId: input.conversationId ?? null,
        messageId: input.messageId ?? null,
        kind: input.kind ?? null,
        clusterKey: input.clusterKey ?? null,
        description: clip(input.description, 2000) || '(no description)',
        evidence: clip(input.evidence, 4000),
        source: input.source,
        status: input.status ?? 'open',
        dedupeKey: input.dedupeKey ?? null,
        reviewId: input.reviewId ?? null,
        ruleId: input.ruleId ?? null,
        metadata: input.metadata ?? {},
      })
      .onConflictDoNothing()
      .returning({ id: aiMistakes.id });
    // Experience ledger (chat brain v3 P1): guard_hit / owner_correction pointing at this row.
    if (row?.id) void appendMistakeToLedger(db, { ...input, id: row.id });
  } catch {
    // best-effort signal
  }
}

/** Validate caught a rule break in the AI's draft (whether the AI then corrected it or not). */
export function validateMistakeInput(p: {
  organizationId: string;
  conversationId: string;
  turnStartedAt: Date;
  outcome: string;
  violatedRule: string | null | undefined;
  reason: string | null | undefined;
  draft: string;
  customerMessage: string;
}): AiMistakeInput | null {
  if (p.outcome === 'passed' || p.outcome === 'skipped') return null;
  if (!p.reason && !p.violatedRule) return null;
  const rule = p.violatedRule || null;
  return {
    organizationId: p.organizationId,
    conversationId: p.conversationId,
    kind: rule ? 'rule' : null,
    clusterKey: mistakeClusterKey('rule', rule) ?? 'validate:unnamed',
    description: rule
      ? `Draft broke "${rule}" (${p.outcome})${p.reason ? `: ${p.reason}` : ''}`
      : `Draft blocked by Validate (${p.outcome}): ${p.reason}`,
    evidence: `Customer: ${p.customerMessage}\nAI draft: ${p.draft}`,
    source: 'validate_block',
    status: 'open',
    dedupeKey: `validate:${p.conversationId}:${p.turnStartedAt.getTime()}`,
    metadata: { outcome: p.outcome, violatedRule: rule },
  };
}

/** An agent answered by hand within this window after an AI reply: maybe the AI got it wrong. */
export const TAKEOVER_WINDOW_MS = 10 * 60 * 1000;

/**
 * Agent wrote right after the AI (no other agent message in between). Unconfirmed, so status
 * needs_review and no kind: an agent may just be adding a detail.
 */
export function takeoverMistakeInput(p: {
  organizationId: string;
  conversationId: string;
  aiMessage: { id: string; content: string | null; createdAt: Date };
  agentMessage: { content: string; createdAt: Date };
}): AiMistakeInput | null {
  const gap = p.agentMessage.createdAt.getTime() - p.aiMessage.createdAt.getTime();
  if (gap < 0 || gap > TAKEOVER_WINDOW_MS) return null;
  return {
    organizationId: p.organizationId,
    conversationId: p.conversationId,
    messageId: p.aiMessage.id,
    description: `Agent replied by hand ${Math.max(1, Math.round(gap / 60000))} min after the AI`,
    evidence: `AI: ${p.aiMessage.content ?? ''}\nAgent: ${p.agentMessage.content}`,
    source: 'agent_takeover',
    status: 'needs_review',
    dedupeKey: `takeover:${p.aiMessage.id}`,
    metadata: { gapSeconds: Math.round(gap / 1000) },
  };
}

// ── Zero-LLM post-send checks (roadmap R2) ────────────────────────────────────────────────────
// Both run after the reply is sent, cost nothing and only ever add a `needs_review` signal.

const DEVANAGARI_RE = /[ऀ-ॿ]/;
const LATIN_WORD_RE = /[A-Za-z]{3,}/g;

/**
 * The customer asked for a price / rate and the reply went out without a catalogue search.
 * MCP-Atlas: "No Tool Use" was Haiku 4.5's dominant failure, so this is the rollout gate.
 */
/** Tools that count as a catalogue search for the no-tool-use check. */
export const CATALOGUE_SEARCH_TOOLS = ['search_products', 'search_products_photo_prematch'] as const;

/**
 * A price ask answered without a catalogue search. In a running negotiation the product was
 * searched a turn or two earlier and the follow-ups ("aur size?", "rate kam karo") still read as
 * price asks, so the caller passes `searchedRecently` (a search_products call in this chat in the
 * last 24 h) and the signal is deduped per conversation per day, not per turn.
 */
export function noToolUseMistakeInput(p: {
  organizationId: string;
  conversationId: string;
  turnStartedAt: Date;
  priceAsk: boolean;
  toolsCalled: readonly string[];
  /** search_products was called for this conversation in the last 24 h (earlier turns). */
  searchedRecently?: boolean;
  customerMessage: string;
  reply: string;
}): AiMistakeInput | null {
  if (!p.priceAsk) return null;
  const searched = p.toolsCalled.some((t) => (CATALOGUE_SEARCH_TOOLS as readonly string[]).includes(t));
  if (searched || p.searchedRecently) return null;
  const dateKey = p.turnStartedAt.toISOString().slice(0, 10);
  return {
    organizationId: p.organizationId,
    conversationId: p.conversationId,
    kind: 'tool',
    clusterKey: 'tool:no_tool_use:search_products',
    description: 'Customer asked for a price but the reply was written without search_products',
    evidence: `Customer: ${p.customerMessage}\nAI: ${p.reply}\nTools called: ${p.toolsCalled.join(', ') || 'none'}`,
    source: 'post_send_check',
    status: 'needs_review',
    dedupeKey: `nocall:${p.conversationId}:${dateKey}`,
    metadata: { toolsCalled: [...p.toolsCalled], turnStartedAt: p.turnStartedAt.toISOString() },
  };
}

export type ScriptMismatch = 'devanagari_in_latin_reply' | 'latin_in_hindi_reply';

/**
 * Script check: a hinglish / english reply must not carry Devanagari; a hindi reply must carry
 * some. Emoji, digits and a stray Latin brand name in a Hindi reply are fine (needs ≥ 3 Latin
 * words with no Devanagari at all before it counts).
 */
export function detectScriptMismatch(
  reply: string | null | undefined,
  language: string | null | undefined,
): ScriptMismatch | null {
  const text = (reply ?? '').trim();
  if (!text) return null;
  const lang = (language ?? '').toLowerCase();
  const hasDevanagari = DEVANAGARI_RE.test(text);
  if (lang === 'hinglish' || lang === 'english') {
    return hasDevanagari ? 'devanagari_in_latin_reply' : null;
  }
  if (lang === 'hindi') {
    if (hasDevanagari) return null;
    const latinWords = text.match(LATIN_WORD_RE) || [];
    return latinWords.length >= 3 ? 'latin_in_hindi_reply' : null;
  }
  return null;
}

export function scriptMismatchMistakeInput(p: {
  organizationId: string;
  conversationId: string;
  turnStartedAt: Date;
  language: string | null | undefined;
  reply: string;
  customerMessage: string;
}): AiMistakeInput | null {
  const mismatch = detectScriptMismatch(p.reply, p.language);
  if (!mismatch) return null;
  return {
    organizationId: p.organizationId,
    conversationId: p.conversationId,
    kind: 'language',
    clusterKey: 'language:script-mismatch',
    description:
      mismatch === 'devanagari_in_latin_reply'
        ? `Reply language is ${p.language} but the text contains Devanagari`
        : 'Reply language is hindi but the text is in Latin script',
    evidence: `Customer: ${p.customerMessage}\nAI: ${p.reply}`,
    source: 'post_send_check',
    status: 'needs_review',
    dedupeKey: `script:${p.conversationId}:${p.turnStartedAt.getTime()}`,
    metadata: { language: p.language ?? null, mismatch },
  };
}
