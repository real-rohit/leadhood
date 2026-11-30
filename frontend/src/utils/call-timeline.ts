import type { CallLogItem } from '@/services/calls.service';

type TimelineMessage = {
  id: string;
  createdAt: string;
  isInternal?: boolean;
  metadata?: Record<string, unknown> | null;
};

export type ChatTimelineEntry<M extends TimelineMessage> =
  | { kind: 'message'; at: Date; message: M }
  | { kind: 'call'; at: Date; call: CallLogItem };

function asDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * When a message happened. A call recording note is created when the audio
 * uploads (minutes later); the phone call log start is the real time.
 */
export function messageEventTime(message: TimelineMessage): Date {
  const meta = message.metadata || {};
  if (message.isInternal && meta.isCallRecording === true) {
    const callStart = asDate(meta.startedAt) || asDate(meta.calledAt);
    if (callStart) return callStart;
  }
  return asDate(message.createdAt) || new Date(0);
}

export function callStartTime(call: CallLogItem): Date | null {
  return asDate(call.startedAt) || asDate(call.calledAt) || asDate(call.createdAt);
}

/**
 * Oldest-first thread: messages at their event time, plus a card for every
 * call whose recording message is not in the loaded thread. The call log is
 * the record of work, so a call shows the moment it ends, recording or not.
 */
export function buildChatTimeline<M extends TimelineMessage>(
  messages: M[],
  calls: CallLogItem[],
  options: { hasOlder: boolean },
): ChatTimelineEntry<M>[] {
  const messageIds = new Set(messages.map((m) => m.id));
  const entries: ChatTimelineEntry<M>[] = messages.map((message) => ({
    kind: 'message',
    at: messageEventTime(message),
    message,
  }));
  const oldestLoaded =
    options.hasOlder && entries.length > 0
      ? Math.min(...entries.map((e) => e.at.getTime()))
      : null;
  for (const call of calls) {
    if (call.noteId && messageIds.has(call.noteId)) continue;
    const at = callStartTime(call);
    if (!at) continue;
    // Older than the loaded page: it shows when that page loads.
    if (oldestLoaded != null && at.getTime() < oldestLoaded) continue;
    entries.push({ kind: 'call', at, call });
  }
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.at.getTime() - b.entry.at.getTime() || a.index - b.index)
    .map(({ entry }) => entry);
}

export function callRecordingLabel(call: CallLogItem): string {
  if (call.hasRecording || call.recordingStatus === 'found') return 'Recording saved';
  if (!call.isConnected) return 'No recording expected';
  switch (call.recordingStatus) {
    case 'not_found':
      return 'No recording on phone';
    case 'failed':
      return 'Recording upload failed — retrying';
    default:
      return 'Recording coming…';
  }
}
