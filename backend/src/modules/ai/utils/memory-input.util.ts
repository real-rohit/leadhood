/**
 * What the sales-memory summariser reads (§10ba). The rolling summary (leads.ai_memory.summary) is
 * what the reply engine now sees for everything older than the recent chat, so it must cover the
 * WHOLE relationship — chat, voice notes, calls and team notes — like any older message. Before this,
 * internal notes and call recordings were fed to it as "agent" lines (as if said to the customer),
 * system events as "customer", voice notes without their transcript, and call logs not at all.
 */

export type MemoryRole =
  | 'customer'
  | 'ai'
  | 'agent'
  | 'internal_note'
  | 'call_recording'
  | 'call_log'
  | 'system_event';

export interface MemoryLine {
  role: MemoryRole;
  content: string;
  at?: string;
}

/** Longest transcript kept per call — the summariser condenses it anyway. */
export const MAX_CALL_TRANSCRIPT_CHARS = 6000;

const AI_SENDERS = new Set(['system_agent', 'system']);

const iso = (d: unknown) =>
  d instanceof Date ? d.toISOString() : typeof d === 'string' ? d : undefined;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Text of a stored message: JSON {message} payloads unwrapped, voice-note transcript attached. */
export function messageText(
  content: unknown,
  metadata: Record<string, any> | null | undefined,
): string {
  let text = typeof content === 'string' ? content : '';
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed?.message === 'string') text = parsed.message;
    } catch {
      /* plain text */
    }
  }
  const transcript =
    typeof metadata?.transcript === 'string' ? metadata.transcript.trim() : '';
  if (transcript && !metadata?.isCallRecording) {
    text =
      text && text !== '[Audio]'
        ? `${text} [voice note: "${transcript}"]`
        : `[voice note: "${transcript}"]`;
  }
  return text.trim();
}

/**
 * A call-recording message as (agent note, transcript): the note typed with the upload, the
 * transcript from metadata — or from the "Transcript:" section call-report.service appends into
 * content (F7), so the transcript is never rendered twice.
 */
export function callText(
  content: unknown,
  metadata: Record<string, any> | null | undefined,
): { note: string; transcript: string } {
  const raw = typeof content === 'string' ? content : '';
  const m = raw.match(/^([\s\S]*?)\n\s*Transcript:\s*\n([\s\S]*)$/i);
  // Rows look like "📞 Call recording\n\nNotes: <typed note>\n\nTranscript:\n…" (inbox.service):
  // drop the label line and the "Notes:" prefix; a bare placeholder is not a note either.
  const noteRaw = messageText(m ? m[1] : raw, { ...(metadata || {}), transcript: undefined })
    .replace(/^[^\p{L}\p{N}\[]*(phone |unmatched )?call recording\b[^\n]*\n*/iu, '')
    .replace(/^notes?:\s*/i, '')
    .trim();
  const note = /^\[[a-z_ ]+\]$/i.test(noteRaw) ? '' : noteRaw;
  const transcript =
    (typeof metadata?.transcript === 'string' && metadata.transcript.trim()) ||
    (m ? m[2].trim() : '');
  return { note, transcript };
}

/** A remark our team wrote on one of the lead's tasks (metadata.remarks / completionRemark). */
export interface TaskRemark {
  title: string;
  remark: string;
  kind: 'remark' | 'completion';
  at?: Date | string;
}

export function classifyMessage(m: {
  senderType: string;
  isInternal?: boolean | null;
  metadata?: Record<string, any> | null;
}): MemoryRole {
  const meta = m.metadata || {};
  if (meta.isCallRecording === true) return 'call_recording';
  if (m.isInternal) return 'internal_note';
  if (m.senderType === 'customer') return 'customer';
  if (m.senderType === 'system') return 'system_event';
  if (meta.decisionTrace || AI_SENDERS.has(meta.sentBy)) return 'ai';
  return 'agent';
}

function formatCallLog(a: {
  description?: string | null;
  metadata?: Record<string, any> | null;
}): string {
  const meta = a.metadata || {};
  const parts: string[] = [];
  if (meta.callDirection) parts.push(String(meta.callDirection));
  if (typeof meta.durationSeconds === 'number')
    parts.push(`${Math.round(meta.durationSeconds / 60)} min`);
  const head = parts.length ? `Phone call (${parts.join(', ')})` : 'Phone call';
  const summary = (meta.summary || '').toString().trim();
  const transcript = (meta.transcript || '').toString().trim();
  // Summary (or the typed note) first; the transcript is appended, not substituted, so the
  // summariser sees what the agent concluded AND what was said.
  const body =
    summary || (a.description || '').replace(/^Phone call\s*/i, '').trim();
  const withTranscript =
    transcript && transcript !== body
      ? `${body ? `${body} | ` : ''}Transcript: ${clip(transcript, MAX_CALL_TRANSCRIPT_CHARS)}`
      : body;
  return withTranscript ? `${head}: ${withTranscript}` : head;
}

/**
 * Messages + call-log activities since the last summary, in time order, each labelled by who/what it
 * is. A call log that belongs to an uploaded recording (same file name) is dropped — the recording
 * message already carries the transcript.
 */
export function buildMemoryInput(
  msgs: Array<{
    senderType: string;
    isInternal?: boolean | null;
    content: unknown;
    metadata?: Record<string, any> | null;
    createdAt?: Date | string;
  }>,
  callLogs: Array<{
    description?: string | null;
    metadata?: Record<string, any> | null;
    createdAt?: Date | string;
  }> = [],
  /** Notes written on the lead page (lead_notes) — team notes like internal chat notes. */
  leadNotes: Array<{ content?: string | null; createdAt?: Date | string }> = [],
  /** Remarks our team wrote on the lead's tasks since the last summary. */
  taskRemarks: TaskRemark[] = [],
): MemoryLine[] {
  const recordingFiles = new Set(
    msgs
      .filter((m) => m.metadata?.isCallRecording && m.metadata?.fileName)
      .map((m) => String(m.metadata!.fileName)),
  );
  const lines: Array<MemoryLine & { t: number }> = [];
  for (const m of msgs) {
    const role = classifyMessage(m);
    let content = messageText(m.content, m.metadata);
    if (role === 'call_recording') {
      const { note, transcript } = callText(m.content, m.metadata);
      content = transcript
        ? `Call recording${note ? ` (agent note: ${note})` : ''} transcript: ${clip(transcript, MAX_CALL_TRANSCRIPT_CHARS)}`
        : note || content;
    }
    if (!content) continue;
    const at = iso(m.createdAt);
    lines.push({ role, content, at, t: at ? Date.parse(at) : 0 });
  }
  for (const a of callLogs) {
    if (a.metadata?.fileName && recordingFiles.has(String(a.metadata.fileName)))
      continue;
    const at = iso(a.createdAt);
    lines.push({
      role: 'call_log',
      content: formatCallLog(a),
      at,
      t: at ? Date.parse(at) : 0,
    });
  }
  for (const n of leadNotes) {
    const content = (n.content || '').trim();
    if (!content) continue;
    const at = iso(n.createdAt);
    lines.push({
      role: 'internal_note',
      content,
      at,
      t: at ? Date.parse(at) : 0,
    });
  }
  for (const r of taskRemarks) {
    const remark = (r.remark || '').trim();
    if (!remark) continue;
    const at = iso(r.at);
    lines.push({
      role: 'internal_note',
      content: `Task "${r.title}" ${r.kind === 'completion' ? 'completed — remark' : 'remark'}: ${remark}`,
      at,
      t: at ? Date.parse(at) : 0,
    });
  }
  return lines.sort((a, b) => a.t - b.t).map(({ t: _t, ...l }) => l);
}

/** A backlog run keeps at most this many lines … */
export const MAX_MEMORY_INPUT_LINES = 150;
/** … and about this many characters (the newest call transcript alone may be 6,000). */
export const MAX_MEMORY_INPUT_CHARS = 40_000;

/**
 * Bounds one summariser run. A lead whose summary never ran (or a long-lived one with months of
 * chat and several call recordings) would otherwise go to the model as one prompt far over the
 * usual size — or over the context window, failing on every retry and never writing a summary.
 * Drops the OLDEST lines first; the newest call transcript is kept whole (it is usually what the
 * next reply hinges on). `dropped` tells the caller how many lines were left out.
 */
export function boundMemoryInput<T extends { role: MemoryRole; content: string }>(
  lines: T[],
  limits: { maxLines?: number; maxChars?: number } = {},
): { lines: T[]; dropped: number } {
  const maxLines = limits.maxLines ?? MAX_MEMORY_INPUT_LINES;
  const maxChars = limits.maxChars ?? MAX_MEMORY_INPUT_CHARS;
  const kept = [...lines];
  const newestCall = [...kept].reverse().find((l) => l.role === 'call_recording' || l.role === 'call_log');
  const total = () => kept.reduce((n, l) => n + l.content.length + 1, 0);
  let dropped = 0;
  while (kept.length > 1 && (kept.length > maxLines || total() > maxChars)) {
    const idx = kept[0] === newestCall ? 1 : 0;
    if (idx >= kept.length) break;
    kept.splice(idx, 1);
    dropped += 1;
  }
  return { lines: kept, dropped };
}

/** Summariser instructions for the non-chat roles. */
export const MEMORY_ROLE_GUIDE = `Line roles: customer = the customer's message; ai = our AI's reply; agent = our human agent's reply to the customer; internal_note = a private team note (the customer never saw it; also a remark our team wrote on a task for this lead); call_recording / call_log = a phone call between our team and the customer (transcript or notes); system_event = a system event (e.g. a template/broadcast the customer received).
The "summary" must cover the whole relationship, including what was said and agreed on phone calls (prices, quantities, visit dates, decisions) and relevant facts from internal notes — mark call facts "(on call)" and note facts "(team note)". Keep it concise: who the customer is, what they want, what has been offered or agreed, open questions, and next steps.`;
