import { resolveMediaType } from '../../tasks/utils/paused-reply-gate.util.js';

/**
 * Which inbound rows the aggregation processor should wait for before the AI runs: a photo that
 * has no durable storage yet (photo search needs storageKey / mediaUrl) and a voice note whose
 * transcript has not arrived (every model call reads the transcript through messageText /
 * historyLineText — an untranscribed note is just "[Audio]").
 */

/** 12 × 2.5 s = 30 s bound when a burst has audio (transcription is slower than a download). */
export const AUDIO_WAIT_ATTEMPTS = 12;

export function messageAwaitingInboundMedia(
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  if (metadata.mediaIngestSkipped === true) return false;
  const mediaType = typeof metadata.mediaType === 'string' ? metadata.mediaType.toLowerCase() : '';
  if (mediaType !== 'image' && !mediaType.startsWith('image/')) return false;
  const storageKey = typeof metadata.storageKey === 'string' ? metadata.storageKey.trim() : '';
  const mediaUrl = typeof metadata.mediaUrl === 'string' ? metadata.mediaUrl.trim() : '';
  // Ready enough for photo search once we have durable storage or a fetchable URL.
  if (storageKey || mediaUrl) return false;
  return true;
}

export function messageAwaitingTranscript(
  content: string | null | undefined,
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  if (metadata.mediaIngestSkipped === true || metadata.mediaIngestFailed === true) return false;
  if (typeof metadata.transcript === 'string' || typeof metadata.transcriptionError === 'string') return false;
  const mt = resolveMediaType(content, {
    mediaType: typeof metadata.mediaType === 'string' ? metadata.mediaType : null,
  });
  const isAudio =
    mt === 'audio' ||
    mt === 'ptt' ||
    mt === 'voice' ||
    String(metadata.mediaType || '').startsWith('audio/') ||
    (content || '').trim() === '[Audio]';
  // pending or unknown → wait
  return isAudio && metadata.mediaIngestPending !== false;
}

export function messageAwaitingInbound(
  content: string | null | undefined,
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  return messageAwaitingInboundMedia(metadata) || messageAwaitingTranscript(content, metadata);
}
