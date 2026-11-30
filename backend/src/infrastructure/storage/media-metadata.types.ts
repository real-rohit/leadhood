export type InboundMediaType = 'image' | 'video' | 'audio' | 'document';

export interface MessageMediaMetadata {
  /** Prefer omitting — derive at runtime from storageKey + env */
  mediaUrl?: string;
  mediaType?: InboundMediaType | string;
  fileName?: string;
  mimeType?: string;
  /** Canonical persisted media reference (path only) */
  storageKey?: string;
  storageProvider?: 's3' | 'local';
  channel?: string;
  providerInstanceId?: string;
  messageId?: string;
  /** Download in progress / queued — not lost yet */
  mediaIngestPending?: boolean;
  /** All retries exhausted without storageKey */
  mediaIngestFailed?: boolean;
  mediaIngestAttempts?: number;
  mediaIngestLastError?: string;
  /**
   * Slim Evolution/WhatsApp message payload needed to re-fetch media
   * via getBase64FromMediaMessage after a timeout/failure.
   */
  mediaRetryPayload?: unknown;
  mediaSource?: 'evolution' | 'doubletick' | 'graph' | 'meta_cloud';
  /** Non-downloadable inbound (e.g. WhatsApp album header) — do not retry. */
  mediaIngestSkipped?: string;
  /** Instagram/Messenger share of another account's reel/post: the link to open it (bytes are not downloadable). */
  shareUrl?: string;
  /** Immediate JPEG preview from WhatsApp (`jpegThumbnail`) while ingest runs. */
  thumbnailDataUrl?: string;
  /** Transcribed speech text for voice notes / audio recordings */
  transcript?: string;
  /** Transcription failure details if attempt failed */
  transcriptionError?: string;
}

export function isInboundMediaType(type: string): type is InboundMediaType {
  return ['image', 'video', 'audio', 'document'].includes(type);
}
