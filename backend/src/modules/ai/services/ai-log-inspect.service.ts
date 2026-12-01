/**
 * Read-only AI log inspection for owners/admins over MCP (AI Tune-up log tools):
 * inspect_ai_calls, get_ai_decision_trace, get_ai_harness_stats, list_ai_reply_samples.
 *
 * Rules (ai-tuneup-spec.md §5, owner requirement): small limits (default 10, max 50), trimmed
 * text, phone numbers masked, never a raw jsonb dump. Numbers come from ai_usage_logs scalar
 * columns, messages, ai_mistakes and leads. Roadmap R2 adds scalar columns to ai_usage_logs
 * (lead_id, conversation_id, turn_id, tools_hash, cache_created_tokens, language, service,
 * finish_reason); until a column exists the dependent number is reported as
 * "available after R2" instead of being computed from jsonb.
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { brainV3TurnView } from '../brain-v3/brain-v3-trace-view.util.js';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { PROMPT_CACHE_BREAK } from '../utils/prompt-cache-split.util.js';

export const AI_LOG_DEFAULT_LIMIT = 10;
export const AI_LOG_MAX_LIMIT = 50;
export const AFTER_R2 = 'available after R2';

/** Scalar columns roadmap R2 adds to ai_usage_logs. */
export const R2_USAGE_COLUMNS = [
  'lead_id',
  'conversation_id',
  'turn_id',
  'tools_hash',
  'cache_created_tokens',
  'language',
  'service',
  'finish_reason',
] as const;
export type R2UsageColumn = (typeof R2_USAGE_COLUMNS)[number];

const COLUMN_CACHE_MS = 10 * 60_000;
const TEXT_LIMIT = 280;
const PROMPT_LIMIT = 600;

/** Masks phone-like digit runs: keeps the last 2 digits ("+91 98••••••45"). */
export function maskPhones(text: string | null | undefined): string {
  if (!text) return '';
  return String(text).replace(/\+?\d[\d\s().-]{6,}\d/g, (m) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length < 7) return m;
    const prefix = m.trim().startsWith('+') ? '+' : '';
    return `${prefix}${digits.slice(0, 2)}${'•'.repeat(Math.max(digits.length - 4, 3))}${digits.slice(-2)}`;
  });
}

/** Trims to `max` characters (whitespace collapsed) and masks phones. */
export function trimText(text: unknown, max = TEXT_LIMIT): string | null {
  if (text == null) return null;
  const s = (typeof text === 'string' ? text : JSON.stringify(text)).replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const cut = s.length > max ? `${s.slice(0, max)}…` : s;
  return maskPhones(cut);
}

export function clampLimit(limit: unknown, fallback = AI_LOG_DEFAULT_LIMIT): number {
  const n = typeof limit === 'number' ? limit : Number(limit);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), AI_LOG_MAX_LIMIT);
}

/** The part of a system prompt after the cache-break marker (the per-turn dynamic part). */
export function dynamicPromptPart(systemPrompt: string | null | undefined): { text: string | null; source: 'dynamic' | 'tail' | null } {
  if (!systemPrompt) return { text: null, source: null };
  const marker = PROMPT_CACHE_BREAK.trim();
  const idx = systemPrompt.indexOf(marker);
  if (idx >= 0) return { text: trimText(systemPrompt.slice(idx + marker.length), PROMPT_LIMIT), source: 'dynamic' };
  return { text: trimText(systemPrompt.slice(-PROMPT_LIMIT), PROMPT_LIMIT), source: 'tail' };
}

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function pct(part: number | null, whole: number | null): number | null {
  if (part == null || whole == null || whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

function rowsOf(result: unknown): Array<Record<string, any>> {
  if (Array.isArray(result)) return result as Array<Record<string, any>>;
  const r = (result as { rows?: unknown })?.rows;
  return Array.isArray(r) ? (r as Array<Record<string, any>>) : [];
}

function sinceDate(value: unknown, unit: 'hours' | 'days', fallback: number, max: number): Date {
  const n = num(value) ?? fallback;
  const span = Math.min(Math.max(n, 1), max);
  return new Date(Date.now() - span * (unit === 'hours' ? 3_600_000 : 86_400_000));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidArg(v: unknown, name: string): string | undefined {
  if (v == null || v === '') return undefined;
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new BadRequestException(`${name} must be a UUID`);
  return v;
}

/**
 * AI reply predicate on `messages m` (same as rule-replay.service.ts). The app never writes
 * sender_type 'ai': AiAgentService sends through InboxService.sendMessage(org, 'system_agent', …),
 * which stores sender_type 'user' with metadata.sentBy = 'system_agent'. Shared with the Tune-up.
 */
export const AI_REPLY_WHERE = sql`m.sender_type = 'user' AND m.is_internal = false AND m.deleted_at IS NULL AND m.metadata->>'sentBy' = 'system_agent' AND COALESCE(m.metadata->>'providerInstanceId', '') NOT LIKE 'playground_instance_%'`;

/**
 * Human-agent message predicate on `messages m`: outbound, not the bot (system_agent), not a
 * system / template send ('system') and not an MCP agent ('mcp'). See inbox.service isRealAgent.
 */
export const HUMAN_AGENT_WHERE = sql`m.sender_type = 'user' AND m.is_internal = false AND m.deleted_at IS NULL AND COALESCE(m.metadata->>'sentBy', '') NOT IN ('system', 'system_agent', 'mcp')`;

/** Every string leaf masked through trimText (phones / long text); arrays and objects recurse. */
function maskDeep(value: unknown, max = 160, depth = 0): unknown {
  if (value == null) return value;
  if (depth > 4) return undefined;
  if (typeof value === 'string') return trimText(value, max);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 15).map((v) => maskDeep(v, max, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 25)) out[k] = maskDeep(v, max, depth + 1);
    return out;
  }
  return undefined;
}

@Injectable()
export class AiLogInspectService {
  private columnsCache: { at: number; cols: Set<string> } | null = null;

  constructor(private readonly database: DatabaseService) {}

  /** Which R2 scalar columns exist on ai_usage_logs right now (cached 10 min). */
  async usageColumns(): Promise<Set<string>> {
    if (this.columnsCache && Date.now() - this.columnsCache.at < COLUMN_CACHE_MS) return this.columnsCache.cols;
    const rows = rowsOf(
      await this.database.db.execute(sql`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'ai_usage_logs'
      `),
    );
    const cols = new Set(rows.map((r) => String(r.column_name)));
    this.columnsCache = { at: Date.now(), cols };
    return cols;
  }

  private gaps(cols: Set<string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const c of R2_USAGE_COLUMNS) if (!cols.has(c)) out[c] = AFTER_R2;
    return out;
  }

  /**
   * Sampled AI calls, newest window first: customer line → dynamic prompt part → AI reply →
   * validator verdict → sent? → cost / cache / latency / model / effort. Takes the newest
   * 4×limit rows in the window and keeps every 4th so one burst does not fill the sample.
   */
  async inspectCalls(
    organizationId: string,
    args: {
      sinceHours?: number;
      operationType?: string;
      model?: string;
      conversationId?: string;
      leadId?: string;
      limit?: number;
    } = {},
  ) {
    const limit = clampLimit(args.limit);
    const since = sinceDate(args.sinceHours, 'hours', 24, 24 * 28);
    const cols = await this.usageColumns();
    const conversationId = uuidArg(args.conversationId, 'conversationId');
    const leadId = uuidArg(args.leadId, 'leadId');
    const filters = [sql`u.organization_id = ${organizationId}`, sql`u.created_at >= ${since.toISOString()}::timestamptz`];
    if (args.operationType) filters.push(sql`u.operation_type = ${String(args.operationType).slice(0, 120)}`);
    if (args.model) filters.push(sql`u.model = ${String(args.model).slice(0, 120)}`);
    const notes: string[] = [];
    if (conversationId) {
      if (cols.has('conversation_id')) filters.push(sql`u.conversation_id = ${conversationId}`);
      else notes.push(`conversationId filter ignored: ${AFTER_R2} (no conversation_id column on ai_usage_logs)`);
    }
    if (leadId) {
      if (cols.has('lead_id')) filters.push(sql`u.lead_id = ${leadId}`);
      else notes.push(`leadId filter ignored: ${AFTER_R2} (no lead_id column on ai_usage_logs)`);
    }
    const optional = (c: R2UsageColumn, alias = c) => (cols.has(c) ? sql.raw(`u.${c} AS ${alias}`) : sql.raw(`NULL AS ${alias}`));
    const result = await this.database.db.execute(sql`
      SELECT u.id, u.created_at, u.operation_type, u.provider, u.model,
             u.prompt_tokens, u.completion_tokens, u.cached_tokens, u.latency_ms, u.cost_estimate,
             ${optional('conversation_id')}, ${optional('lead_id')}, ${optional('turn_id')},
             ${optional('tools_hash')}, ${optional('cache_created_tokens')}, ${optional('language')},
             ${optional('service')}, ${optional('finish_reason')},
             left(u.metadata->'prompt'->'prompt'->-1->>'content', 500) AS last_prompt_turn,
             right(u.metadata->'prompt'->>'systemPrompt', 2500) AS system_tail,
             left(u.metadata->'response'->>'text', 700) AS reply_text,
             u.metadata->>'effort' AS effort,
             jsonb_array_length(COALESCE(u.metadata->'response'->'toolCalls', '[]'::jsonb)) AS tool_call_count
      FROM ai_usage_logs u
      WHERE ${sql.join(filters, sql` AND `)}
      ORDER BY u.created_at DESC
      LIMIT ${limit * 4}
    `);
    const all = rowsOf(result);
    const step = all.length > limit ? Math.floor(all.length / limit) : 1;
    const picked = all.filter((_, i) => i % step === 0).slice(0, limit);
    const canLink = cols.has('conversation_id');
    const verdicts = canLink ? await this.verdictsFor(organizationId, picked) : new Map<string, { outcome: string | null; sent: boolean }>();
    const calls = picked.map((r) => {
      const prompt = dynamicPromptPart(r.system_tail);
      const verdict = canLink && r.conversation_id ? verdicts.get(String(r.id)) : undefined;
      return {
        id: r.id,
        at: r.created_at,
        operationType: r.operation_type,
        service: r.service ?? AFTER_R2,
        provider: r.provider,
        model: r.model,
        effort: r.effort ?? null,
        conversationId: canLink ? r.conversation_id ?? null : AFTER_R2,
        leadId: cols.has('lead_id') ? r.lead_id ?? null : AFTER_R2,
        turnId: cols.has('turn_id') ? r.turn_id ?? null : AFTER_R2,
        language: cols.has('language') ? r.language ?? null : AFTER_R2,
        customerMessage: trimText(r.last_prompt_turn),
        dynamicPrompt: prompt.text,
        dynamicPromptSource: prompt.source,
        aiReply: trimText(r.reply_text),
        toolCallCount: num(r.tool_call_count) ?? 0,
        toolsHash: cols.has('tools_hash') ? r.tools_hash ?? null : AFTER_R2,
        validatorVerdict: canLink ? verdict?.outcome ?? null : AFTER_R2,
        sent: canLink ? verdict?.sent ?? null : AFTER_R2,
        finishReason: cols.has('finish_reason') ? r.finish_reason ?? null : AFTER_R2,
        costUsd: num(r.cost_estimate),
        promptTokens: num(r.prompt_tokens),
        cachedTokens: num(r.cached_tokens),
        cacheCreatedTokens: cols.has('cache_created_tokens') ? num(r.cache_created_tokens) : AFTER_R2,
        cacheHitPct: pct(num(r.cached_tokens), num(r.prompt_tokens)),
        completionTokens: num(r.completion_tokens),
        latencyMs: num(r.latency_ms),
      };
    });
    return {
      since: since.toISOString(),
      scanned: all.length,
      sampleEvery: step,
      limit,
      gaps: this.gaps(cols),
      notes,
      calls,
    };
  }

  /** For calls with a conversation_id: the AI message sent within 3 minutes after the call and its validate outcome. */
  private async verdictsFor(organizationId: string, calls: Array<Record<string, any>>) {
    const out = new Map<string, { outcome: string | null; sent: boolean }>();
    const linked = calls.filter((c) => c.conversation_id);
    if (!linked.length) return out;
    const ids = linked.map((c) => String(c.id));
    const result = await this.database.db.execute(sql`
      SELECT u.id AS call_id,
             (SELECT m.metadata->'decisionTrace'->'pipeline'->'validate'->>'outcome'
              FROM messages m
              WHERE m.organization_id = ${organizationId} AND m.conversation_id = u.conversation_id
                AND ${AI_REPLY_WHERE}
                AND m.created_at BETWEEN u.created_at AND u.created_at + interval '3 minutes'
              ORDER BY m.created_at ASC LIMIT 1) AS outcome,
             EXISTS (SELECT 1 FROM messages m
                     WHERE m.organization_id = ${organizationId} AND m.conversation_id = u.conversation_id
                       AND ${AI_REPLY_WHERE}
                       AND m.created_at BETWEEN u.created_at AND u.created_at + interval '3 minutes') AS sent
      FROM ai_usage_logs u
      WHERE u.organization_id = ${organizationId} AND u.id = ANY(${ids}::uuid[])
    `);
    for (const r of rowsOf(result)) out.set(String(r.call_id), { outcome: r.outcome ?? null, sent: !!r.sent });
    return out;
  }

  /**
   * One AI turn end to end: the customer line, intent, segment + confidence, tags, arbiter
   * verdict, judge outcome, rules applied, tools called, and the usage rows of that turn (R2).
   */
  /** F3: the brain v3 turn of a v3 message (the turn whose first message it is, else the turn just before it). */
  private async brainV3TraceFor(organizationId: string, messageId: string, conversationId: string, at: string | Date) {
    const rows = rowsOf(
      await this.database.db.execute(sql`
        SELECT id, mode, status, created_at, version_id, model, cost_usd, latency_ms, draft, trace, left(error, 300) AS error
        FROM brain_v3_turns
        WHERE organization_id = ${organizationId} AND conversation_id = ${conversationId} AND mode = 'live'
          AND (reply_message_id = ${messageId} OR (created_at <= ${new Date(at).toISOString()}::timestamptz AND created_at > ${new Date(at).toISOString()}::timestamptz - interval '10 minutes'))
        ORDER BY (reply_message_id = ${messageId}) DESC NULLS LAST, created_at DESC
        LIMIT 1`),
    );
    const r = rows[0];
    if (!r) return null;
    const v = brainV3TurnView(r as any);
    return {
      turnRowId: v.turnRowId,
      status: v.status,
      versionId: v.versionId,
      model: v.model,
      costUsd: v.costUsd,
      latencyMs: v.latencyMs,
      stage: v.stage,
      move: v.move,
      messagesSent: v.messages.map((x) => trimText(x, 400)),
      handbookTopics: v.handbookTopics,
      productsFound: v.productsFound,
      notStocked: v.notStocked,
      toolsCalled: v.tools,
      rounds: v.rounds,
      checks: v.gate,
      handover: v.handover,
      error: v.error,
    };
  }

  async decisionTrace(organizationId: string, args: { messageId?: string; conversationId?: string }) {
    const messageId = uuidArg(args.messageId, 'messageId');
    const conversationId = uuidArg(args.conversationId, 'conversationId');
    if (!messageId && !conversationId) throw new BadRequestException('Give messageId or conversationId');
    const where = messageId
      ? sql`m.id = ${messageId}`
      : sql`m.conversation_id = ${conversationId} AND ${AI_REPLY_WHERE}`;
    const rows = rowsOf(
      await this.database.db.execute(sql`
        SELECT m.id, m.conversation_id, m.created_at, left(m.content, 1200) AS content,
               m.metadata->'decisionTrace' AS trace,
               (m.metadata->>'isEscalationHolding')::boolean AS holding,
               m.metadata->>'escalationReason' AS escalation_reason,
               c.active_lead_id,
               (SELECT left(p.content, 700) FROM messages p
                WHERE p.conversation_id = m.conversation_id AND p.sender_type = 'customer' AND p.deleted_at IS NULL
                  AND p.created_at <= m.created_at ORDER BY p.created_at DESC LIMIT 1) AS customer_text,
               (SELECT p.created_at FROM messages p
                WHERE p.conversation_id = m.conversation_id AND p.sender_type = 'customer' AND p.deleted_at IS NULL
                  AND p.created_at <= m.created_at ORDER BY p.created_at DESC LIMIT 1) AS customer_at,
               l.tags AS lead_tags, l.segment_id, l.segment_classification_status, s.label AS segment_label,
               (SELECT am.id FROM ai_mistakes am WHERE am.message_id = m.id LIMIT 1) AS mistake_id
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        LEFT JOIN leads l ON l.id = c.active_lead_id
        LEFT JOIN nurture_segments s ON s.id = l.segment_id
        WHERE m.organization_id = ${organizationId} AND m.deleted_at IS NULL AND ${where}
        ORDER BY m.created_at DESC
        LIMIT 1
      `),
    );
    const m = rows[0];
    if (!m) throw new NotFoundException('No AI reply found for that message / conversation');
    const trace: Record<string, any> = (m.trace && typeof m.trace === 'object' ? m.trace : {}) as Record<string, any>;
    // F3: a reply from chat brain v3 has no old-pipeline trace: return its turn in readable form.
    if (trace.brainV3 === true || trace.pipeline === 'brain_v3') {
      const v3 = await this.brainV3TraceFor(organizationId, String(m.id), String(m.conversation_id), m.created_at);
      if (v3) {
        return {
          engine: 'brain_v3',
          messageId: m.id,
          conversationId: m.conversation_id,
          leadId: m.active_lead_id ?? null,
          at: m.created_at,
          customerMessage: trimText(m.customer_text, 400),
          aiReply: trimText(m.content, 600),
          ...v3,
          note: 'This reply came from chat brain v3 (one model loop with handbook look-ups and code checks). It does not read the AI behaviour rules; corrections become learning candidates (AI Training).',
        };
      }
    }
    const pipeline: Record<string, any> = trace.pipeline && typeof trace.pipeline === 'object' ? trace.pipeline : {};
    const understand = pipeline.understand ?? {};
    const context = pipeline.context ?? {};
    const reply = pipeline.reply ?? {};
    const validate = pipeline.validate ?? {};
    const cols = await this.usageColumns();
    const [arbiter, usage] = await Promise.all([
      this.arbiterFor(organizationId, String(m.conversation_id), m.customer_at ?? m.created_at, m.created_at),
      cols.has('conversation_id') ? this.usageForTurn(organizationId, String(m.conversation_id), m.customer_at ?? m.created_at, m.created_at, cols) : Promise.resolve(null),
    ]);
    const rulesApplied = Array.from(
      new Set<string>([...(Array.isArray(trace.rulesUsed) ? trace.rulesUsed : []), ...(Array.isArray(context.turnRules) ? context.turnRules : [])].map(String)),
    ).slice(0, 25);
    const segmentEvidence = trace.segmentEvidence ?? trace.segment?.evidence ?? null;
    return {
      messageId: m.id,
      conversationId: m.conversation_id,
      leadId: m.active_lead_id ?? null,
      at: m.created_at,
      customerMessage: trimText(m.customer_text, 400),
      aiReply: trimText(m.content, 600),
      escalationHolding: !!m.holding,
      escalationReason: m.escalation_reason ? trimText(m.escalation_reason, 200) : null,
      intent: {
        name: trace.intent ?? understand.intent ?? null,
        confidence: num(trace.intentConfidence ?? understand.intentConfidence),
      },
      language: { value: understand.language ?? trace.language ?? null, source: understand.languageSource ?? null },
      segment: {
        label: m.segment_label ?? context.customerType ?? null,
        classificationStatus: m.segment_classification_status ?? null,
        confidence: num(trace.segmentConfidence ?? trace.segment?.confidence),
        evidence: Array.isArray(segmentEvidence) ? segmentEvidence.slice(0, 5).map((e: unknown) => trimText(e, 160)) : segmentEvidence ? [trimText(segmentEvidence, 160)] : [],
        note: trace.segmentConfidence == null && !trace.segment ? 'segment confidence/evidence are not in the decision trace for this turn' : undefined,
      },
      tags: Array.isArray(m.lead_tags) ? (m.lead_tags as unknown[]).slice(0, 20).map(String) : [],
      arbiter,
      judge: {
        outcome: validate.outcome ?? (trace.validateBlockedReason ? 'blocked' : null),
        reason: trimText(validate.reason ?? trace.validateBlockedReason, 200),
        moneyFlagged: Array.isArray(validate.moneyFlagged) ? (maskDeep(validate.moneyFlagged.slice(0, 10)) as unknown[]) : [],
        correctionRejected: trimText(validate.correctionRejected ?? trace.validateCorrectionRejected, 200),
        ruleJudgeSkipped: validate.ruleJudgeSkipped === true,
      },
      rulesApplied,
      alwaysOnRuleCount: num(context.alwaysOnRuleCount),
      stage: context.stage ?? null,
      fieldsToCollect: Array.isArray(context.fieldsToCollect) ? (maskDeep(context.fieldsToCollect.slice(0, 15)) as unknown[]) : [],
      toolsCalled: Array.isArray(trace.toolsCalled) ? trace.toolsCalled.map(String) : Array.isArray(reply.toolsCalled) ? reply.toolsCalled.map(String) : [],
      llmRounds: num(reply.llmRounds),
      // Facts the bot saved from the chat (phone, address, email…): masked like every other text.
      savedInfo: Array.isArray(reply.savedInfo) ? (maskDeep(reply.savedInfo.slice(0, 15)) as unknown[]) : [],
      mistakeId: m.mistake_id ?? null,
      usage: usage ?? { note: `${AFTER_R2}: ai_usage_logs has no conversation_id column yet, so the calls of this turn cannot be linked` },
      traceVersion: pipeline.version ?? null,
      hasTrace: Object.keys(trace).length > 0,
    };
  }

  private async arbiterFor(organizationId: string, conversationId: string, from: Date, to: Date) {
    const rows = rowsOf(
      await this.database.db.execute(sql`
        SELECT trigger_type, outcome, decision, confidence, root_cause, evidence, created_at
        FROM escalation_arbiter_logs
        WHERE organization_id = ${organizationId} AND conversation_id = ${conversationId}
          AND created_at BETWEEN ${new Date(from).toISOString()}::timestamptz - interval '2 minutes'
                             AND ${new Date(to).toISOString()}::timestamptz + interval '2 minutes'
        ORDER BY created_at DESC
        LIMIT 1
      `),
    );
    const a = rows[0];
    if (!a) return null;
    return {
      triggerType: a.trigger_type,
      outcome: a.outcome,
      decision: a.decision == null ? null : maskDeep(a.decision),
      confidence: num(a.confidence),
      rootCause: a.root_cause ?? null,
      evidence: Array.isArray(a.evidence) ? (a.evidence as unknown[]).slice(0, 5).map((e) => trimText(e, 160)) : [],
      at: a.created_at,
    };
  }

  private async usageForTurn(organizationId: string, conversationId: string, from: Date, to: Date, cols: Set<string>) {
    const rows = rowsOf(
      await this.database.db.execute(sql`
        SELECT operation_type, model, provider, prompt_tokens, cached_tokens, completion_tokens, cost_estimate, latency_ms,
               ${cols.has('finish_reason') ? sql.raw('finish_reason') : sql.raw('NULL AS finish_reason')},
               ${cols.has('turn_id') ? sql.raw('turn_id') : sql.raw('NULL AS turn_id')}
        FROM ai_usage_logs
        WHERE organization_id = ${organizationId} AND conversation_id = ${conversationId}
          AND created_at BETWEEN ${new Date(from).toISOString()}::timestamptz - interval '30 seconds'
                             AND ${new Date(to).toISOString()}::timestamptz + interval '30 seconds'
        ORDER BY created_at ASC
        LIMIT 20
      `),
    );
    const calls = rows.map((r) => ({
      operationType: r.operation_type,
      model: r.model,
      provider: r.provider,
      promptTokens: num(r.prompt_tokens),
      cachedTokens: num(r.cached_tokens),
      completionTokens: num(r.completion_tokens),
      costUsd: num(r.cost_estimate),
      latencyMs: num(r.latency_ms),
      finishReason: cols.has('finish_reason') ? r.finish_reason ?? null : AFTER_R2,
      turnId: cols.has('turn_id') ? r.turn_id ?? null : AFTER_R2,
    }));
    return {
      calls,
      totalCostUsd: Math.round(calls.reduce((s, c) => s + (c.costUsd ?? 0), 0) * 1e6) / 1e6,
      totalLatencyMs: calls.reduce((s, c) => s + (c.latencyMs ?? 0), 0),
    };
  }

  /**
   * Weekly harness numbers, this 7 days vs the previous 7: cache-hit per operation, cost per AI
   * reply, distinct tool arrays, fallback / error counts, mistakes per 1k replies, segment flips,
   * provisional segment backlog. R2 gaps are labelled, never estimated from jsonb.
   */
  async harnessStats(organizationId: string, args: { weeksBack?: number } = {}) {
    const weeksBack = Math.min(Math.max(Math.floor(num(args.weeksBack) ?? 0), 0), 8);
    const end = new Date(Date.now() - weeksBack * 7 * 86_400_000);
    const mid = new Date(end.getTime() - 7 * 86_400_000);
    const start = new Date(mid.getTime() - 7 * 86_400_000);
    const cols = await this.usageColumns();
    const S = start.toISOString();
    const M = mid.toISOString();
    const E = end.toISOString();
    const period = (col: string) => sql.raw(`CASE WHEN ${col} >= '${M}'::timestamptz THEN 'current' ELSE 'previous' END`);

    const [ops, byModel, replies, mistakes, segments, provisional, errors] = await Promise.all([
      this.database.db.execute(sql`
        SELECT ${period('created_at')} AS period, operation_type,
               count(*)::int AS calls, sum(prompt_tokens)::bigint AS prompt_tokens, sum(cached_tokens)::bigint AS cached_tokens,
               sum(cost_estimate::numeric) AS cost_usd, percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) AS p50_latency_ms,
               ${cols.has('cache_created_tokens') ? sql.raw('sum(cache_created_tokens)::bigint') : sql.raw('NULL::bigint')} AS cache_created_tokens,
               ${cols.has('tools_hash') ? sql.raw('count(distinct tools_hash)::int') : sql.raw('NULL::int')} AS distinct_tool_arrays
        FROM ai_usage_logs
        WHERE organization_id = ${organizationId} AND created_at >= ${S}::timestamptz AND created_at < ${E}::timestamptz
        GROUP BY 1, 2
        ORDER BY 1, 3 DESC
        LIMIT 120
      `),
      this.database.db.execute(sql`
        SELECT ${period('created_at')} AS period, provider, model, count(*)::int AS calls, sum(cost_estimate::numeric) AS cost_usd,
               sum(cached_tokens)::bigint AS cached_tokens, sum(prompt_tokens)::bigint AS prompt_tokens
        FROM ai_usage_logs
        WHERE organization_id = ${organizationId} AND created_at >= ${S}::timestamptz AND created_at < ${E}::timestamptz
        GROUP BY 1, 2, 3
        ORDER BY 1, 4 DESC
        LIMIT 40
      `),
      this.database.db.execute(sql`
        SELECT ${period('m.created_at')} AS period, count(*)::int AS replies,
               count(*) FILTER (WHERE (m.metadata->>'isEscalationHolding')::boolean) ::int AS holding,
               count(*) FILTER (WHERE m.metadata->'decisionTrace'->'pipeline'->'validate'->>'outcome' IN ('blocked','sent_despite_rule_flag'))::int AS validate_flagged,
               count(*) FILTER (WHERE m.metadata->'decisionTrace'->'pipeline'->'validate'->>'outcome' = 'corrected')::int AS validate_corrected,
               count(*) FILTER (WHERE m.metadata->'decisionTrace'->'pipeline' IS NOT NULL)::int AS with_trace
        FROM messages m
        WHERE m.organization_id = ${organizationId} AND ${AI_REPLY_WHERE}
          AND m.created_at >= ${S}::timestamptz AND m.created_at < ${E}::timestamptz
        GROUP BY 1
      `),
      this.database.db.execute(sql`
        SELECT ${period('created_at')} AS period, count(*)::int AS mistakes,
               count(*) FILTER (WHERE source = 'validate_block')::int AS validate_blocks,
               count(*) FILTER (WHERE source = 'agent_takeover')::int AS takeovers,
               count(*) FILTER (WHERE status IN ('open','needs_review'))::int AS open
        FROM ai_mistakes
        WHERE organization_id = ${organizationId} AND created_at >= ${S}::timestamptz AND created_at < ${E}::timestamptz
        GROUP BY 1
      `),
      this.database.db.execute(sql`
        SELECT ${period('created_at')} AS period, count(*)::int AS flips,
               count(*) FILTER (WHERE metadata->>'source' = 'ai_classifier')::int AS by_ai,
               count(*) FILTER (WHERE metadata->>'source' IS NULL)::int AS unknown_source
        FROM lead_activities
        WHERE organization_id = ${organizationId} AND type = 'lead_type_change'
          AND created_at >= ${S}::timestamptz AND created_at < ${E}::timestamptz
        GROUP BY 1
      `),
      this.database.db.execute(sql`
        SELECT count(*)::int AS provisional,
               count(*) FILTER (WHERE segment_id IS NULL)::int AS unsegmented
        FROM leads
        WHERE organization_id = ${organizationId} AND deleted_at IS NULL
          AND (segment_classification_status = 'provisional' OR segment_id IS NULL)
      `),
      cols.has('finish_reason')
        ? this.database.db.execute(sql`
            SELECT ${period('created_at')} AS period, finish_reason, count(*)::int AS calls
            FROM ai_usage_logs
            WHERE organization_id = ${organizationId} AND finish_reason IS NOT NULL
              AND finish_reason NOT IN ('stop','end_turn','STOP','tool_use','tool_calls')
              AND created_at >= ${S}::timestamptz AND created_at < ${E}::timestamptz
            GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 20
          `)
        : Promise.resolve(null),
    ]);

    const pick = <T extends Record<string, any>>(rows: T[], period: 'current' | 'previous') => rows.filter((r) => r.period === period);
    const opsRows = rowsOf(ops);
    const opsFor = (p: 'current' | 'previous') =>
      pick(opsRows, p).map((r) => ({
        operationType: r.operation_type,
        calls: num(r.calls),
        costUsd: num(r.cost_usd),
        cacheHitPct: pct(num(r.cached_tokens), num(r.prompt_tokens)),
        cacheWriteSharePct: cols.has('cache_created_tokens') ? pct(num(r.cache_created_tokens), num(r.prompt_tokens)) : AFTER_R2,
        p50LatencyMs: num(r.p50_latency_ms),
        distinctToolArrays: cols.has('tools_hash') ? num(r.distinct_tool_arrays) : AFTER_R2,
      }));
    const replyRows = rowsOf(replies);
    const mistakeRows = rowsOf(mistakes);
    const segRows = rowsOf(segments);
    const modelRows = rowsOf(byModel);
    const totals = (p: 'current' | 'previous') => {
      const o = pick(opsRows, p);
      const r = pick(replyRows, p)[0];
      const mk = pick(mistakeRows, p)[0];
      const sg = pick(segRows, p)[0];
      const replyOps = o.filter((x) => x.operation_type === 'general_chat' || String(x.operation_type).startsWith('validate_'));
      const replyCost = replyOps.reduce((s, x) => s + (num(x.cost_usd) ?? 0), 0);
      const replyCount = num(r?.replies) ?? 0;
      const totalCost = o.reduce((s, x) => s + (num(x.cost_usd) ?? 0), 0);
      const promptTok = o.reduce((s, x) => s + (num(x.prompt_tokens) ?? 0), 0);
      const cachedTok = o.reduce((s, x) => s + (num(x.cached_tokens) ?? 0), 0);
      const mistakeCount = num(mk?.mistakes) ?? 0;
      return {
        calls: o.reduce((s, x) => s + (num(x.calls) ?? 0), 0),
        costUsd: Math.round(totalCost * 1e4) / 1e4,
        cacheHitPct: pct(cachedTok, promptTok),
        aiReplies: replyCount,
        costPerReplyUsd: replyCount > 0 ? Math.round((replyCost / replyCount) * 1e5) / 1e5 : null,
        costPerReplyNote: 'cost of general_chat + validate_* calls over AI replies sent (messages)',
        distinctToolArrays: cols.has('tools_hash') ? o.reduce((s, x) => s + (num(x.distinct_tool_arrays) ?? 0), 0) : AFTER_R2,
        fallbacks: {
          escalationHolding: num(r?.holding) ?? 0,
          validateFlagged: num(r?.validate_flagged) ?? 0,
          validateCorrected: num(r?.validate_corrected) ?? 0,
          repliesWithTrace: num(r?.with_trace) ?? 0,
        },
        errors: cols.has('finish_reason')
          ? pick(rowsOf(errors), p).map((e) => ({ finishReason: e.finish_reason, calls: num(e.calls) }))
          : AFTER_R2,
        mistakes: mistakeCount,
        mistakesPer1kReplies: replyCount > 0 ? Math.round((mistakeCount / replyCount) * 10000) / 10 : null,
        validateBlocks: num(mk?.validate_blocks) ?? 0,
        agentTakeovers: num(mk?.takeovers) ?? 0,
        segmentFlips: num(sg?.flips) ?? 0,
        segmentFlipsByAi: num(sg?.by_ai) ?? 0,
        segmentFlipsUnknownSource: num(sg?.unknown_source) ?? 0,
        byModel: pick(modelRows, p).map((x) => ({
          provider: x.provider,
          model: x.model,
          calls: num(x.calls),
          costUsd: num(x.cost_usd),
          cacheHitPct: pct(num(x.cached_tokens), num(x.prompt_tokens)),
        })),
        byOperation: opsFor(p),
      };
    };
    const prov = rowsOf(provisional)[0];
    return {
      window: { current: { from: M, to: E }, previous: { from: S, to: M } },
      current: totals('current'),
      previous: totals('previous'),
      provisionalBacklog: { provisional: num(prov?.provisional) ?? 0, unsegmented: num(prov?.unsegmented) ?? 0, asOf: new Date().toISOString() },
      gaps: this.gaps(cols),
      notes: [
        'segmentFlips counts lead_type_change activities; only rows with metadata.source = ai_classifier are known AI sets (rows without a source are not assumed AI).',
        'errors come from the R2 finish_reason column; provider failures that never produced a usage row are not counted here (see get_ai_monitoring / list_ai_provider_waiting).',
      ],
    };
  }

  /**
   * AI replies with their customer line, for labelling: each row carries the ids to pass to
   * log_ai_mistake (new) or update_ai_mistake (existing mistake on that message).
   */
  async replySamples(
    organizationId: string,
    args: {
      sinceDays?: number;
      intent?: string;
      language?: string;
      validateOutcome?: string;
      onlyUnlabelled?: boolean;
      conversationId?: string;
      /** Product category ids or names (name, slug or alias); several = any of them. */
      categories?: string[];
      /** Also (or only) replies whose lead has no product with a category. */
      noCategory?: boolean;
      /** Customer type ids, slugs or labels (from list_customer_types); several = any of them. */
      customerTypes?: string[];
      /** Also (or only) replies whose chat's lead has no customer type (or no lead). */
      noCustomerType?: boolean;
      limit?: number;
    } = {},
  ) {
    const limit = clampLimit(args.limit);
    const since = sinceDate(args.sinceDays, 'days', 7, 28);
    const conversationId = uuidArg(args.conversationId, 'conversationId');
    const category = await this.categoryFilter(organizationId, args.categories, args.noCategory === true);
    const customerType = await this.customerTypeFilter(organizationId, args.customerTypes, args.noCustomerType === true);
    const filters = [
      sql`m.organization_id = ${organizationId}`,
      AI_REPLY_WHERE,
      sql`m.created_at >= ${since.toISOString()}::timestamptz`,
    ];
    if (args.intent) filters.push(sql`COALESCE(m.metadata->'decisionTrace'->>'intent', m.metadata->'decisionTrace'->'pipeline'->'understand'->>'intent') = ${String(args.intent).slice(0, 80)}`);
    if (args.language) filters.push(sql`lower(m.metadata->'decisionTrace'->'pipeline'->'understand'->>'language') = ${String(args.language).toLowerCase().slice(0, 40)}`);
    if (args.validateOutcome) filters.push(sql`m.metadata->'decisionTrace'->'pipeline'->'validate'->>'outcome' = ${String(args.validateOutcome).slice(0, 40)}`);
    if (conversationId) filters.push(sql`m.conversation_id = ${conversationId}`);
    if (args.onlyUnlabelled) filters.push(sql`NOT EXISTS (SELECT 1 FROM ai_mistakes am WHERE am.message_id = m.id)`);
    if (category.where) filters.push(category.where);
    if (customerType.where) filters.push(customerType.where);
    const result = await this.database.db.execute(sql`
      SELECT m.id, m.conversation_id, m.created_at, left(m.content, 700) AS content, c.active_lead_id,
             COALESCE(m.metadata->'decisionTrace'->>'intent', m.metadata->'decisionTrace'->'pipeline'->'understand'->>'intent') AS intent,
             m.metadata->'decisionTrace'->'pipeline'->'understand'->>'language' AS language,
             m.metadata->'decisionTrace'->'pipeline'->'validate'->>'outcome' AS validate_outcome,
             m.metadata->'decisionTrace'->'toolsCalled' AS tools_called,
             (m.metadata->>'isEscalationHolding')::boolean AS holding,
             (SELECT left(p.content, 500) FROM messages p
              WHERE p.conversation_id = m.conversation_id AND p.sender_type = 'customer' AND p.deleted_at IS NULL
                AND p.created_at <= m.created_at ORDER BY p.created_at DESC LIMIT 1) AS customer_text,
             (SELECT am.id FROM ai_mistakes am WHERE am.message_id = m.id ORDER BY am.created_at DESC LIMIT 1) AS mistake_id,
             (SELECT am.status FROM ai_mistakes am WHERE am.message_id = m.id ORDER BY am.created_at DESC LIMIT 1) AS mistake_status
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE ${sql.join(filters, sql` AND `)}
      ORDER BY m.created_at DESC
      LIMIT ${limit}
    `);
    const samples = rowsOf(result).map((r) => ({
      messageId: r.id,
      conversationId: r.conversation_id,
      leadId: r.active_lead_id ?? null,
      at: r.created_at,
      customerMessage: trimText(r.customer_text),
      aiReply: trimText(r.content, 400),
      intent: r.intent ?? null,
      language: r.language ?? null,
      validateOutcome: r.validate_outcome ?? null,
      toolsCalled: Array.isArray(r.tools_called) ? (r.tools_called as unknown[]).map(String).slice(0, 10) : [],
      escalationHolding: !!r.holding,
      mistakeId: r.mistake_id ?? null,
      mistakeStatus: r.mistake_status ?? null,
      labelWith: r.mistake_id
        ? { tool: 'update_ai_mistake', args: { mistakeId: r.mistake_id } }
        : { tool: 'log_ai_mistake', args: { conversationId: r.conversation_id, messageId: r.id } },
    }));
    return {
      since: since.toISOString(),
      limit,
      ...(category.applied ? { categoryFilter: category.applied } : {}),
      ...(customerType.applied ? { customerTypeFilter: customerType.applied } : {}),
      samples,
      howToLabel:
        'A wrong reply: log_ai_mistake {conversationId, messageId, description, kind, clusterKey, evidence}. An existing mistake: update_ai_mistake {mistakeId, status | kind | clusterKey | reviewVerdict (when available)}. Open the full chat only on demand with get_messages.',
    };
  }

  /**
   * Category filter of replySamples. Source (chosen 2026-11-11): the products on the chat's active
   * lead (`lead_products` → `products.category_id`), i.e. the lead's product interest. It is set by
   * the bot's extraction and by staff, indexed on lead_id, and read in one EXISTS per candidate row
   * (no JSON scan of message metadata, which has no stable product field). "No category" = the
   * lead has no product with a category, or the chat has no lead.
   */
  private async categoryFilter(
    organizationId: string,
    raw: string[] | undefined,
    noCategory: boolean,
  ): Promise<{ where: ReturnType<typeof sql> | null; applied: { categories: Array<{ id: string; name: string }>; noCategory: boolean } | null }> {
    const wanted = [...new Set((raw ?? []).map((x) => String(x ?? '').trim()).filter(Boolean))].slice(0, 20);
    if (!wanted.length && !noCategory) return { where: null, applied: null };
    const cats: Array<{ id: string; name: string }> = [];
    if (wanted.length) {
      const rows = rowsOf(
        await this.database.db.execute(sql`
          SELECT id, name, slug, aliases FROM product_categories
          WHERE organization_id = ${organizationId} AND deleted_at IS NULL`),
      );
      const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
      const missing: string[] = [];
      for (const w of wanted) {
        const key = norm(w);
        const hit = rows.filter(
          (r) =>
            norm(r.id) === key ||
            norm(r.name) === key ||
            norm(r.slug) === key ||
            (Array.isArray(r.aliases) && (r.aliases as unknown[]).some((a) => norm(a) === key)),
        );
        if (!hit.length) missing.push(w);
        for (const r of hit) if (!cats.some((c) => c.id === r.id)) cats.push({ id: String(r.id), name: String(r.name) });
      }
      if (missing.length)
        throw new BadRequestException(
          `Unknown product category: ${missing.join(', ')}. Known: ${rows.map((r) => r.name).join(', ') || 'none'}`,
        );
    }
    const parts: Array<ReturnType<typeof sql>> = [];
    if (cats.length)
      parts.push(sql`EXISTS (SELECT 1 FROM lead_products lp JOIN products p ON p.id = lp.product_id
        WHERE lp.lead_id = c.active_lead_id AND p.category_id IN (${sql.join(cats.map((x) => sql`${x.id}::uuid`), sql`, `)}))`);
    if (noCategory)
      parts.push(sql`NOT EXISTS (SELECT 1 FROM lead_products lp JOIN products p ON p.id = lp.product_id
        WHERE lp.lead_id = c.active_lead_id AND p.category_id IS NOT NULL)`);
    return {
      where: sql`(${sql.join(parts, sql` OR `)})`,
      applied: { categories: cats, noCategory },
    };
  }

  /**
   * Customer type filter of replySamples. Source: the customer type stored on the chat's active
   * lead (`leads.segment_id` → `nurture_segments`, what list_customer_types returns). Read with one
   * primary-key lookup of the lead per candidate row (leads_org_segment_idx covers org + segment).
   * "No customer type" = the lead has no segment_id, or the chat has no lead.
   */
  private async customerTypeFilter(
    organizationId: string,
    raw: string[] | undefined,
    noCustomerType: boolean,
  ): Promise<{
    where: ReturnType<typeof sql> | null;
    applied: { customerTypes: Array<{ id: string; slug: string; label: string }>; noCustomerType: boolean } | null;
  }> {
    const wanted = [...new Set((raw ?? []).map((x) => String(x ?? '').trim()).filter(Boolean))].slice(0, 20);
    if (!wanted.length && !noCustomerType) return { where: null, applied: null };
    const types: Array<{ id: string; slug: string; label: string }> = [];
    if (wanted.length) {
      const rows = rowsOf(
        await this.database.db.execute(sql`
          SELECT id, slug, label FROM nurture_segments
          WHERE organization_id = ${organizationId}
          ORDER BY sort_order, label`),
      );
      const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
      const missing: string[] = [];
      for (const w of wanted) {
        const key = norm(w);
        const hit = rows.filter((r) => norm(r.id) === key || norm(r.slug) === key || norm(r.label) === key);
        if (!hit.length) missing.push(w);
        for (const r of hit)
          if (!types.some((t) => t.id === r.id)) types.push({ id: String(r.id), slug: String(r.slug), label: String(r.label) });
      }
      if (missing.length)
        throw new BadRequestException(
          `Unknown customer type: ${missing.join(', ')}. Known: ${rows.map((r) => `${r.label} (${r.slug})`).join(', ') || 'none'}`,
        );
    }
    const parts: Array<ReturnType<typeof sql>> = [];
    if (types.length)
      parts.push(sql`EXISTS (SELECT 1 FROM leads l WHERE l.id = c.active_lead_id
        AND l.segment_id IN (${sql.join(types.map((x) => sql`${x.id}::uuid`), sql`, `)}))`);
    if (noCustomerType)
      parts.push(sql`NOT EXISTS (SELECT 1 FROM leads l WHERE l.id = c.active_lead_id AND l.segment_id IS NOT NULL)`);
    return {
      where: sql`(${sql.join(parts, sql` OR `)})`,
      applied: { customerTypes: types, noCustomerType },
    };
  }
}
