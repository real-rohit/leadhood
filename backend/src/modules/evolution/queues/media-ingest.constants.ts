export const MEDIA_INGEST_QUEUE = 'media-ingest';
export {
  MEDIA_INGEST_PRIORITY_DEFAULT,
  MEDIA_INGEST_PRIORITY_IMAGE,
  mediaIngestJobPriority,
} from './inbound-priority.js';

/** Per-attempt hang cap; BullMQ retries beyond this for eventual delivery. */
export const MEDIA_INGEST_ATTEMPT_TIMEOUT_MS = 45_000;

/**
 * Enough attempts + exponential backoff (5s base) to keep retrying for
 * roughly 1–2 hours of wall time when Evolution/CDN is flaky.
 */
export const MEDIA_INGEST_MAX_ATTEMPTS = 12;
export const MEDIA_INGEST_BACKOFF_MS = 5_000;
