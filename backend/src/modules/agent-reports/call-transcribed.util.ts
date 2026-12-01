import { and, eq } from 'drizzle-orm';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import { agentPhoneCallEvents } from '../../core/database/schema/agent_phone_call_events.js';

/** Same name as assistant-events.ts ASSISTANT_CALL_TRANSCRIBED_EVENT (kept local: no assistant import here). */
export const CALL_TRANSCRIBED_EVENT_NAME = 'assistant.call_transcribed';

/** Automatic paths (server STT, backfill) only summarise calls recorded in the last day. */
export const CALL_TRANSCRIBED_RECENT_MS = 24 * 3600_000;

const UUID = /^[0-9a-f-]{36}$/i;

/** True when an automatic transcript of this recording should start the AI Agent call summary. */
export function isRecentRecording(createdAt: Date | string | null | undefined, now = Date.now()): boolean {
  if (!createdAt) return false;
  const t = (createdAt instanceof Date ? createdAt : new Date(createdAt)).getTime();
  return Number.isFinite(t) && now - t <= CALL_TRANSCRIBED_RECENT_MS && t <= now + 60_000;
}

export type CallTranscribedInput = {
  organizationId: string;
  noteId: string;
  conversationId: string | null;
  meta: Record<string, any>;
  /** The member who uploaded / owns the recording when the call ledger has no row yet. */
  fallbackUserId?: string | null;
  /** Set on automatic paths: older recordings never start a summary (a backfill run would flood old leads). */
  createdAt?: Date | string | null;
  recentOnly?: boolean;
};

/**
 * Emits `assistant.call_transcribed` for a stored call transcript, with who made the call and which
 * lead from the call ledger (AssistantCallSummaryService listens; nothing runs when the member's
 * AI Agent is off). Shared by every path that stores a call transcript.
 */
export async function emitCallTranscribed(db: any, events: EventEmitter2 | null | undefined, input: CallTranscribedInput, now = Date.now()): Promise<boolean> {
  if (!events) return false;
  if (input.recentOnly && !isRecentRecording(input.createdAt, now)) return false;
  const meta = input.meta || {};
  const [ev] = await db
    .select({
      userId: agentPhoneCallEvents.userId,
      leadId: agentPhoneCallEvents.leadId,
      durationSeconds: agentPhoneCallEvents.durationSeconds,
    })
    .from(agentPhoneCallEvents)
    .where(and(eq(agentPhoneCallEvents.organizationId, input.organizationId), eq(agentPhoneCallEvents.noteId, input.noteId)))
    .limit(1);
  const metaUser = [meta.userId, meta.uploadedBy, meta.sentBy, input.fallbackUserId].find((v) => typeof v === 'string' && UUID.test(v)) as string | undefined;
  const metaLead = typeof meta.leadId === 'string' && UUID.test(meta.leadId) ? meta.leadId : null;
  events.emit(CALL_TRANSCRIBED_EVENT_NAME, {
    organizationId: input.organizationId,
    leadId: ev?.leadId ?? metaLead,
    conversationId: input.conversationId,
    recordingId: input.noteId,
    noteId: input.noteId,
    userId: ev?.userId ?? metaUser ?? null,
    durationSec: ev?.durationSeconds ?? (typeof meta.durationSeconds === 'number' ? meta.durationSeconds : null),
  });
  return true;
}
