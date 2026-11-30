/**
 * AI Agent (staff assistant) domain events — spec §3.9, CONTRACT §7 (additions).
 *
 * Emitted with EventEmitter2 from the places that already know the fact (inbox, tasks,
 * documents); consumed by `AssistantEventsListener` (`@OnEvent(..., { async: true })`).
 * Rules: one owner per event (rule 12); never run the model on an inbound message unless
 * the chat is open on the member's screen (rule 2, `AssistantOpenService.isOpen`).
 */

/** Emitted once at the end of `inbox.pauseAi` (kind 'escalation' only) and when a paused chat moves to another human. */
export const ASSISTANT_LEAD_HANDOFF_EVENT = 'assistant.lead_handoff';
export type AssistantLeadHandoffEvent = {
  organizationId: string;
  conversationId: string;
  leadId: string;
  /** The human who now owns the chat; null = nobody yet (no WatchItem is written). */
  assignedUserId: string | null;
  reason: string;
  category: string | null;
  diagnosis?: { title?: string | null; detail?: string | null } | null;
  source: 'bot' | 'owner' | 'routing' | 'manual';
  /** The escalation task (known once `onEscalationPaused` returned). */
  taskId: string | null;
};

/** Owner renotify on a paused chat: a reminder nudge on the existing handoff WatchItem (never a second handoff). */
export const ASSISTANT_HANDOFF_REMIND_EVENT = 'assistant.handoff_remind';
export type AssistantHandoffRemindEvent = { organizationId: string; conversationId: string; assignedUserId: string };

/** Emitted inside `escalation-task.service.ts createPausedReplyTask` — the single choke point for text and settled media. */
export const ASSISTANT_CUSTOMER_WROTE_EVENT = 'assistant.customer_wrote';
export type AssistantCustomerWroteEvent = {
  organizationId: string;
  leadId: string;
  conversationId: string;
  messageId: string | null;
  text: string | null;
  kind: 'text' | 'photo' | 'audio' | 'video' | 'document' | 'other';
  assignedUserId: string | null;
};

/** `TaskAgentBriefService` wrote `metadata.agentBrief`: upgrade the handoff card from rule to brief. */
export const TASK_BRIEF_READY_EVENT = 'task.brief.ready';
export type TaskBriefReadyEvent = {
  organizationId: string;
  taskId: string;
  leadId: string | null;
  conversationId: string | null;
};

/** A call recording's transcript was saved (v1 hook; the call-summary job listens). */
export const ASSISTANT_CALL_TRANSCRIBED_EVENT = 'assistant.call_transcribed';
export type AssistantCallTranscribedEvent = {
  organizationId: string;
  leadId: string | null;
  conversationId: string | null;
  recordingId: string;
  noteId?: string | null;
  userId: string | null;
  durationSec?: number | null;
};

/** A proforma was sent to the buyer (status → sent): `quote_waiting` starts counting. */
export const ASSISTANT_QUOTE_SENT_EVENT = 'assistant.quote_sent';
export type AssistantQuoteSentEvent = {
  organizationId: string;
  proformaId: string;
  leadId: string | null;
  conversationId: string | null;
  sentByUserId: string | null;
  total?: number | null;
  currency?: string | null;
};

/**
 * Something changed what the lead context pack would say (member send, inbound save, the
 * assistant's own writes). `AssistantPackService.invalidate(leadId)` (WS-B) subscribes.
 */
export const ASSISTANT_PACK_INVALIDATE_EVENT = 'assistant.pack.invalidate';
export type AssistantPackInvalidateEvent = {
  organizationId: string;
  leadId: string | null;
  conversationId: string | null;
  reason: 'member_send' | 'inbound' | 'assistant_write' | 'note' | 'other';
};

/** Socket message from the clients: which chat is on screen (null = none). */
export const CONVERSATION_FOCUS_MESSAGE = 'conversation:focus';

/* ---------- pure helpers shared by the emitters (specs in assistant-events.spec.ts) ---------- */

/** Message `metadata.mediaType` → the `customer_wrote` kind. */
export function customerMessageKind(mediaType: string | null | undefined): AssistantCustomerWroteEvent['kind'] {
  const t = String(mediaType || '').toLowerCase();
  if (!t) return 'text';
  if (t === 'image' || t === 'sticker') return 'photo';
  if (t === 'audio' || t === 'ptt') return 'audio';
  if (t === 'video') return 'video';
  if (t === 'document') return 'document';
  return 'other';
}

/** The text the listener shows: the message itself, else the voice-note transcript; capped at 2000. */
export function customerMessageText(content: string | null | undefined, transcript: unknown): string | null {
  const text =
    (content && content.trim()) || (typeof transcript === 'string' && transcript.trim() ? `[voice note] ${transcript.trim()}` : null);
  return text ? text.slice(0, 2000) : null;
}

/**
 * Paused-chat customer reply delivery. The saved bell row + phone push, the org-wide refresh event,
 * the WhatsApp ping and the reminders always stay (an agent with the app closed must still be
 * reached). With the assignee's AI Agent on, the assistant nudge is their in-app toast, so the
 * org event names them (`assistantNudgeUserId`) for clients to skip a second toast.
 */
export function customerReplyInlineDelivery(assigneeHasAgent: boolean): {
  inAppToast: boolean;
  inAppNotification: boolean;
  whatsappPing: boolean;
  reminders: boolean;
  assistantNudgesAssignee: boolean;
} {
  return { inAppToast: true, inAppNotification: true, whatsappPing: true, reminders: true, assistantNudgesAssignee: assigneeHasAgent };
}
