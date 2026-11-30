/**
 * Group action save_call_recording: pure helpers — is this message a call recording, and which
 * customer numbers does a text name.
 */
import type { GroupBotJobPayload } from './block-bot.types.js';

const AUDIO_EXT = /\.(m4a|mp3|amr|aac|wav|ogg|oga|opus|3gp|3ga|awb|flac|wma)$/i;

/** A voice note / audio message, or an audio file sent as a document (phone recorder files). */
export function isCallAudio(
  job: Pick<GroupBotJobPayload, 'type' | 'mimeType' | 'fileName'>,
): boolean {
  if (job.type === 'audio') return true;
  if (job.type !== 'document') return false;
  return (
    String(job.mimeType || '')
      .toLowerCase()
      .startsWith('audio/') || AUDIO_EXT.test(job.fileName || '')
  );
}

/**
 * Only a plain text can name the customer of a recording. A photo / video / PDF caption with a
 * number (a visiting card, a screenshot) is about something else; pairing it with the next recording
 * saved that recording under the wrong customer.
 */
export function namesRecordingNumber(job: Pick<GroupBotJobPayload, 'type'>): boolean {
  return job.type === 'text';
}

/**
 * Indian mobile numbers in a text, in order, as their last 10 digits: 9876543210, 98765 43210,
 * +91-98765-43210, 09876543210. Dates, amounts and counts ("Total calls 97") are not numbers.
 */
export function phonesInText(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of String(text || '').matchAll(
    /(?<!\d)(?:\+?91[\s-]?|0)?([6-9]\d{2})[\s-]?(\d{2})[\s-]?(\d{5})(?!\d)/g,
  )) {
    const tail = `${m[1]}${m[2]}${m[3]}`;
    if (!out.includes(tail)) out.push(tail);
  }
  return out;
}

/** "98765 43210" — how the bot writes a number back to the group. */
export function spacedPhone(tail: string): string {
  return tail.length === 10 ? `${tail.slice(0, 5)} ${tail.slice(5)}` : tail;
}

/** Seconds of a WhatsApp audio message, when the message says. */
export function audioSeconds(raw: any): number | null {
  const n = Number(
    raw?.message?.audioMessage?.seconds ?? raw?.audioMessage?.seconds,
  );
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
