/**
 * Call summary (spec §3.4 #6, §3.7): ONE model call (op staff_assistant_call_summary) on the
 * transcript (≤ 6k chars, from the call-recording note — never get_call_recording) + the pack.
 *
 * - autoApplied: a lead note "Call summary: …" (with the money row) and the commitments are
 *   written at once (additive; undo = delete the note / commitment).
 * - needsConfirm: ONE confirm, only when the summary proposes a stage change or a follow-up date.
 *   The block is parked in `assistant:summaries:<org>:<user>` (WS-B's AssistantAssistService reads
 *   it for GET /assistant/pending-summaries and applies it on POST /assistant/summaries/:noteId/apply).
 * - Idempotent per recording note: `assistant:callsum:<noteId>` (24 h).
 * - Under 20 s or no transcript / note → outcome chips only, no model call. A recording that lands
 *   with no logged outcome still parks a card with chips so the member can say how it went later.
 * - The job runs from `assistant.call_transcribed` through the BullMQ `assistant-callsum` queue;
 *   `call_summary_ready` stays in-app and silent (socket `assistant:call_summary`, no push).
 */
import { createHash } from 'node:crypto';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectQueue } from '@nestjs/bullmq';
import { OnEvent } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { loadOrgTimezone, zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import type { AIMessage } from '../ai/providers/ai-provider.interface.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { tr } from '../task-engine/i18n/translate.js';
import { AssistantBudgetService } from './assistant-budget.service.js';
import { assertBudgetAllowed, generateForService, runWithAiContext } from './assistant-ai.adapter.js';
import {
  CALL_SUMMARY_MIN_SECONDS,
  buildCallSummaryPrompt,
  callSummaryNoteText,
  parseCallSummary,
  type CallSummaryOutput,
} from './assistant-call-summary.prompt.js';
import { AssistantContextService } from './assistant-context.service.js';
import { isCallOutcome } from './assistant-contract.util.js';
import { AssistantLeadSource } from './assistant-lead-source.js';
import { UUID_RE, type ScopeViewer } from './assistant-scope.util.js';
import type { AssistantBlock, AssistantLanguage, CallOutcome, LeadPack, SourceChip } from './assistant.types.js';

export const CALL_SUMMARY_OP = 'staff_assistant_call_summary';
export const CALL_SUMMARY_QUEUE = 'assistant-callsum';
export const CALL_SUMMARY_IDEMPOTENCY_TTL = 24 * 3600;
/** Same TTL as WS-B's pending-summary hash (assistant-assist.service.ts SUMMARY_TTL). */
export const PENDING_SUMMARY_TTL = 7 * 24 * 3600;
/** Same name as WS-C's assistant-events.ts ASSISTANT_CALL_TRANSCRIBED_EVENT. */
export const CALL_TRANSCRIBED_EVENT = 'assistant.call_transcribed';

export type SummaryBlock = Extract<AssistantBlock, { type: 'summary' }>;

export type CallSummaryRequest = {
  leadId: string;
  /** The call-recording note (messages.id) whose transcript is summarised. */
  noteId?: string;
  outcome?: CallOutcome | string;
  /** The member's own note ("interested, visit Friday"). */
  note?: string;
  transcript?: string;
};

export type CallSummaryResult = { block: SummaryBlock; cached: boolean; note?: string | null };

export type CallTranscribedEvent = {
  organizationId: string;
  leadId: string | null;
  conversationId: string | null;
  recordingId: string;
  noteId?: string | null;
  userId: string | null;
  durationSec?: number | null;
};

export type CallSummaryJob = { organizationId: string; userId: string; leadId: string; noteId: string };

type RecordingNote = { id: string; transcript: string | null; durationSec: number | null; at: string | null; conversationId: string | null };

const idemKey = (orgId: string, noteId: string) => `assistant:callsum:${orgId}:${noteId}`;
const pendingKey = (orgId: string, userId: string) => `assistant:summaries:${orgId}:${userId}`;

/** Commitments in the shape the pack reads from `leads.ai_memory.commitments` (newest first). */
export function memoryCommitments(out: CallSummaryOutput, noteId: string | null, at: string) {
  return out.commitments.map((c) => ({ by: c.by, text: c.text, dueAt: c.dueAt, source: 'call', noteId, at }));
}

/** needsConfirm from the summary: stage and / or follow-up, else null. */
export function needsConfirmOf(out: Pick<CallSummaryOutput, 'stageName' | 'followUp'>): SummaryBlock['needsConfirm'] {
  if (!out.stageName && !out.followUp) return null;
  return { ...(out.stageName ? { stageName: out.stageName } : {}), ...(out.followUp ? { followUp: out.followUp } : {}) };
}

/** Outcome chips only (short call / no transcript / model down). `pending` keeps it for later. */
export function chipsOnlyBlock(
  pack: LeadPack,
  opts: { noteId?: string | null; durationSec?: number | null; outcome?: CallOutcome | null; pending: boolean; sources: SourceChip[] },
): SummaryBlock {
  return {
    type: 'summary',
    lead: pack.card,
    noteId: opts.noteId ?? null,
    durationSec: opts.durationSec ?? null,
    summary: '',
    outcome: opts.outcome ?? null,
    commitments: [],
    objections: [],
    nextStep: null,
    autoApplied: { noteId: null, commitments: 0 },
    // An empty confirm keeps the card in the pending list until the member taps an outcome.
    needsConfirm: opts.pending ? {} : null,
    sources: opts.sources,
  };
}

@Injectable()
export class AssistantCallSummaryService {
  private readonly logger = new Logger(AssistantCallSummaryService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly moduleRef: ModuleRef,
    private readonly context: AssistantContextService,
    private readonly leads: AssistantLeadSource,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() @InjectQueue(CALL_SUMMARY_QUEUE) private readonly queue?: Queue<CallSummaryJob>,
    @Optional() private readonly budget?: AssistantBudgetService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get aiCore(): AiCoreService {
    return this.moduleRef.get(AiCoreService, { strict: false });
  }

  /** The same service + scope MCP add_lead_note uses (not McpExecutorService: that import would close a cycle with mcp-assistant.executor). */
  private get leadsService(): LeadsService {
    return this.moduleRef.get(LeadsService, { strict: false });
  }

  private async callSummaryOn(orgId: string): Promise<boolean> {
    const rows = (await this.db
      .execute(sql`SELECT settings->'assistantWatch'->>'callSummary' AS v FROM organizations WHERE id = ${orgId} LIMIT 1`)
      .catch(() => [])) as unknown as Array<{ v: string | null }>;
    return rows[0]?.v !== 'false';
  }

  /** The call-recording note on this lead's chat (internal message, isCallRecording). */
  private async recording(orgId: string, noteId: string, conversationId: string | null | undefined): Promise<RecordingNote | null> {
    if (!UUID_RE.test(noteId) || !conversationId) return null;
    const rows = (await this.db
      .execute(sql`
        SELECT m.id, m.conversation_id, m.created_at, m.metadata->>'transcript' AS transcript,
               COALESCE(NULLIF(m.metadata->>'durationSeconds', '')::numeric, e.duration_seconds) AS duration
        FROM messages m
        LEFT JOIN agent_phone_call_events e ON e.note_id = m.id AND e.organization_id = m.organization_id
        WHERE m.organization_id = ${orgId} AND m.id = ${noteId} AND m.conversation_id = ${conversationId}
          AND m.is_internal = true AND m.deleted_at IS NULL
          AND COALESCE(m.metadata->>'isCallRecording', 'false') = 'true'
        LIMIT 1`)
      .catch(() => [])) as unknown as Array<Record<string, unknown>>;
    const r = rows[0];
    if (!r) return null;
    const d = r.duration === null || r.duration === undefined ? null : Number(r.duration);
    return {
      id: String(r.id),
      transcript: typeof r.transcript === 'string' && r.transcript.trim() ? r.transcript : null,
      durationSec: d !== null && Number.isFinite(d) ? d : null,
      at: r.created_at instanceof Date ? r.created_at.toISOString() : (r.created_at as string) ?? null,
      conversationId: (r.conversation_id as string) ?? null,
    };
  }

  /** Did the member log an outcome for this call (a call activity within 2 h of the recording)? */
  private async loggedOutcome(orgId: string, leadId: string, at: string | null): Promise<CallOutcome | null> {
    const since = at ? new Date(new Date(at).getTime() - 2 * 3600_000) : new Date(Date.now() - 3 * 3600_000);
    const rows = (await this.db
      .execute(sql`
        SELECT metadata->>'outcome' AS outcome FROM lead_activities
        WHERE organization_id = ${orgId} AND lead_id = ${leadId} AND type = 'call' AND created_at >= ${since.toISOString()}
        ORDER BY created_at DESC LIMIT 1`)
      .catch(() => [])) as unknown as Array<{ outcome: string | null }>;
    if (!rows.length) return null;
    const o = String(rows[0].outcome || '').toLowerCase();
    return isCallOutcome(o) ? o : 'talked';
  }

  private async stages(orgId: string): Promise<string[]> {
    const rows = (await this.db
      .execute(sql`SELECT name FROM lead_stages WHERE organization_id = ${orgId} ORDER BY "order", name LIMIT 30`)
      .catch(() => [])) as unknown as Array<{ name: string }>;
    return rows.map((r) => String(r.name)).filter(Boolean);
  }

  private async park(orgId: string, userId: string, block: SummaryBlock): Promise<void> {
    const key = pendingKey(orgId, userId);
    await this.redis.hset(key, block.noteId || block.lead.id, JSON.stringify(block)).catch(() => undefined);
    await this.redis
      .getClient()
      .expire(key, PENDING_SUMMARY_TTL)
      .catch(() => undefined);
  }

  /** Writes the lead note + commitments (the member is the actor). Returns the note id. */
  private async autoApply(viewer: ScopeViewer, leadId: string, out: CallSummaryOutput, recordingNoteId: string | null): Promise<string | null> {
    let noteId: string | null = null;
    try {
      const note = (await this.leadsService.addNote(viewer.organizationId, viewer.userId, leadId, { content: callSummaryNoteText(out) }, { userId: viewer.userId, role: viewer.role })) as { id?: string } | null;
      noteId = typeof note?.id === 'string' ? note.id : null;
    } catch (err) {
      this.logger.warn(`call summary note failed for lead ${leadId}: ${String((err as Error)?.message || err)}`);
    }
    if (out.commitments.length) {
      const items = memoryCommitments(out, recordingNoteId ?? noteId, new Date().toISOString());
      await this.db
        .execute(sql`
          UPDATE leads SET ai_memory = jsonb_set(
            COALESCE(ai_memory, '{}'::jsonb), '{commitments}',
            ${JSON.stringify(items)}::jsonb || CASE WHEN jsonb_typeof(ai_memory->'commitments') = 'array' THEN ai_memory->'commitments' ELSE '[]'::jsonb END)
          WHERE organization_id = ${viewer.organizationId} AND id = ${leadId}`)
        .catch((err) => this.logger.warn(`call summary commitments failed for lead ${leadId}: ${String(err)}`));
    }
    await this.leads.invalidate(leadId);
    return noteId;
  }

  async summarize(viewer: ScopeViewer, req: CallSummaryRequest, opts: { job?: boolean } = {}): Promise<CallSummaryResult> {
    const org = viewer.organizationId;
    const lang: AssistantLanguage = await this.context.languageOf(org, viewer.userId).catch(() => 'english' as const);
    const pack = await this.leads.pack(viewer, req.leadId, 'brief');
    const recording = req.noteId ? await this.recording(org, req.noteId, pack.card.conversationId) : null;
    const memberNote = req.note?.trim() || null;
    const transcript = req.transcript?.trim() || recording?.transcript || null;
    const tapped: CallOutcome | null = isCallOutcome(req.outcome) ? req.outcome : null;
    const idem = idemKey(org, req.noteId || `lead:${req.leadId}:${createHash('sha1').update(`${memberNote}|${transcript}|${tapped}`).digest('hex').slice(0, 16)}`);
    const cached = await this.redis.get(idem).catch(() => null);
    if (cached) {
      try {
        return { block: JSON.parse(cached) as SummaryBlock, cached: true };
      } catch {
        /* recompute */
      }
    }
    const sources: SourceChip[] = recording ? [{ type: 'call', id: recording.id, at: recording.at ?? undefined, state: 'link' }] : [];
    const outcome = tapped ?? (recording ? await this.loggedOutcome(org, req.leadId, recording.at) : null);
    const durationSec = recording?.durationSec ?? null;
    const short = durationSec !== null && durationSec < CALL_SUMMARY_MIN_SECONDS;
    const settle = async (block: SummaryBlock, note?: string | null): Promise<CallSummaryResult> => {
      await this.redis.set(idem, JSON.stringify(block), CALL_SUMMARY_IDEMPOTENCY_TTL).catch(() => undefined);
      if (block.needsConfirm) await this.park(org, viewer.userId, block);
      if (opts.job) this.realtime?.emitToUser(org, viewer.userId, 'assistant:call_summary', { leadId: req.leadId, noteId: block.noteId ?? null, silent: true });
      return { block, cached: false, note: note ?? null };
    };
    // A job card for a recording with no outcome stays pending (chips) so the member can say how it went.
    const chips = (note?: string | null) =>
      settle(chipsOnlyBlock(pack, { noteId: req.noteId ?? null, durationSec, outcome, pending: !!opts.job && !outcome, sources }), note);

    if ((!transcript && !memberNote) || (short && !memberNote)) return chips();
    if (!(await this.callSummaryOn(org))) return chips();
    try {
      await assertBudgetAllowed(this.budget, org, viewer.userId, CALL_SUMMARY_OP);
    } catch {
      return chips(tr(lang, 'assistant.llm.overBudget'));
    }

    const tz = await loadOrgTimezone(this.db, org).catch(() => 'Asia/Kolkata');
    const now = new Date();
    const stages = await this.stages(org);
    const brief = [
      pack.wants.products.length ? `Wants: ${pack.wants.products.join(', ')}` : '',
      pack.quotes[0] ? `Open quote ${pack.quotes[0].number || ''} (${pack.quotes[0].status})` : '',
      ...pack.commitments.slice(0, 2).map((c) => `${c.by === 'us' ? 'We promised' : 'Customer said'}: ${c.text}`),
      pack.memory.summary ? `Summary: ${pack.memory.summary.slice(0, 400)}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const { system, user } = buildCallSummaryPrompt({
      memberLanguage: lang,
      leadName: pack.card.displayName,
      stage: pack.card.stage ?? null,
      stages,
      now: now.toLocaleString('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      brief: brief || null,
      transcript,
      memberNote,
      outcome: tapped,
      durationSec,
    });
    let out: CallSummaryOutput | null = null;
    try {
      const messages: AIMessage[] = [{ role: 'user', content: user, raw: true }];
      const res = await runWithAiContext({ userId: viewer.userId, leadId: req.leadId, intent: 'call_summary', surface: opts.job ? 'job' : 'call' }, () =>
        generateForService(this.aiCore, org, CALL_SUMMARY_OP, messages, system, { forceJson: true, userId: viewer.userId, timeoutMs: 20_000 }),
      );
      out = parseCallSummary(res.text, { stages, currentStage: pack.card.stage ?? null, todayKey: zonedDateKey(now, tz), tappedOutcome: tapped });
    } catch (err) {
      this.logger.warn(`call summary failed for lead ${req.leadId}: ${String((err as Error)?.message || err)}`);
    }
    if (!out) return chips(tr(lang, 'assistant.llm.busy'));

    const leadNoteId = await this.autoApply(viewer, req.leadId, out, req.noteId ?? null);
    if (leadNoteId) sources.push({ type: 'note', id: leadNoteId, state: 'link' });
    const block: SummaryBlock = {
      type: 'summary',
      lead: pack.card,
      noteId: req.noteId ?? leadNoteId,
      durationSec,
      summary: out.summary,
      outcome: out.outcome ?? outcome,
      priceQuoted: out.priceQuoted ?? tr(lang, 'assistant.summary.notMentioned'),
      discountAsked: out.discountAsked ?? tr(lang, 'assistant.summary.notMentioned'),
      commitments: out.commitments.map((c) => c.text),
      objections: out.objections,
      nextStep: out.nextStep,
      autoApplied: { noteId: leadNoteId, commitments: out.commitments.length },
      needsConfirm: needsConfirmOf(out),
      coachLine: out.coachLine,
      sources,
    };
    return settle(block, leadNoteId ? tr(lang, 'assistant.summary.autoSaved') : null);
  }

  /** For the hub's tool loop: `call_summary` → `{ result, blocks }`. */
  async runTool(viewer: ScopeViewer, args: Record<string, unknown>): Promise<{ result: unknown; blocks: AssistantBlock[] }> {
    const s = (k: string) => (typeof args[k] === 'string' && (args[k] as string).trim() ? (args[k] as string).trim() : undefined);
    const r = await this.summarize(viewer, { leadId: s('leadId') || '', noteId: s('noteId'), transcript: s('transcript'), outcome: s('outcome') });
    const b = r.block;
    return {
      result: {
        summary: b.summary || null,
        outcome: b.outcome,
        saved: !!b.autoApplied.noteId,
        commitments: b.autoApplied.commitments,
        needsConfirm: b.needsConfirm,
        ...(r.note ? { note: r.note } : {}),
        shown: true,
      },
      blocks: [b],
    };
  }

  /* ---------------- job ---------------- */

  /** The recording's transcript was saved (call-report saveRecordingTranscript emits this). */
  @OnEvent(CALL_TRANSCRIBED_EVENT, { async: true })
  async onCallTranscribed(e: CallTranscribedEvent): Promise<void> {
    try {
      const noteId = e.noteId || e.recordingId;
      if (!e?.organizationId || !e.userId || !noteId) return;
      if (!(await this.callSummaryOn(e.organizationId))) return;
      const leadId = e.leadId || (await this.leadForConversation(e.organizationId, e.conversationId));
      if (!leadId) return;
      const member = await this.context.member(e.organizationId, e.userId);
      if (!member?.aiAgent || member.blocked) return;
      const job: CallSummaryJob = { organizationId: e.organizationId, userId: e.userId, leadId, noteId };
      // Queued jobs spend AI budget: no queue (DISABLE_BACKGROUND_WORKERS) → nothing runs in the background.
      if (!this.queue || process.env.DISABLE_BACKGROUND_WORKERS === 'true') return;
      await this.queue.add('summarize', job, { jobId: `callsum:${noteId}`, attempts: 2, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 500, removeOnFail: 200 });
    } catch (err) {
      this.logger.warn(`call summary enqueue failed for ${e?.recordingId}: ${String((err as Error)?.message || err)}`);
    }
  }

  /** BullMQ worker body (assistant-call-summary.processor.ts). */
  async runJob(job: CallSummaryJob): Promise<void> {
    const member = await this.context.member(job.organizationId, job.userId);
    if (!member?.aiAgent || member.blocked) return;
    await this.summarize({ organizationId: job.organizationId, userId: job.userId, role: member.role }, { leadId: job.leadId, noteId: job.noteId }, { job: true });
  }

  private async leadForConversation(orgId: string, conversationId: string | null): Promise<string | null> {
    if (!conversationId) return null;
    const rows = (await this.db
      .execute(sql`
        SELECT COALESCE(c.active_lead_id, l.id) AS lead_id FROM conversations c
        LEFT JOIN leads l ON l.conversation_id = c.id AND l.deleted_at IS NULL
        WHERE c.organization_id = ${orgId} AND c.id = ${conversationId} LIMIT 1`)
      .catch(() => [])) as unknown as Array<{ lead_id: string | null }>;
    return rows[0]?.lead_id ?? null;
  }
}
