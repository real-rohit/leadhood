/** Lower number = higher priority in BullMQ. */

/** BullMQ custom job IDs cannot contain `:`. */
export function safeBullJobId(
  ...parts: Array<string | number | null | undefined>
): string {
  return parts
    .map((part) => String(part ?? '').replace(/:/g, '-'))
    .filter((part) => part.length > 0)
    .join('-')
    .slice(0, 128);
}

export function isBullCustomIdColonError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /custom id cannot contain/i.test(msg);
}

export function isBullJobAlreadyExistsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /job.*(exist|already)|already exists/i.test(msg);
}

export function isIgnorableBullJobIdError(err: unknown): boolean {
  return isBullCustomIdColonError(err) || isBullJobAlreadyExistsError(err);
}


export const WEBHOOK_PRIORITY_INBOUND = 1;
export const WEBHOOK_PRIORITY_OTHER = 8;

export const MSG_PRIORITY_INBOUND_MEDIA = 1;
export const MSG_PRIORITY_INBOUND = 2;
export const MSG_PRIORITY_OUTBOUND_ECHO = 6;

export const MEDIA_INGEST_PRIORITY_IMAGE = 1;
export const MEDIA_INGEST_PRIORITY_DEFAULT = 4;

export function webhookJobPriority(event: unknown): number {
  const e = String(event || '')
    .toLowerCase()
    .replace(/_/g, '.');
  if (
    e === 'messages.upsert' ||
    e === 'send.message' ||
    e === 'doubletick.event'
  ) {
    return WEBHOOK_PRIORITY_INBOUND;
  }
  return WEBHOOK_PRIORITY_OTHER;
}

export function messageJobPriority(msg: {
  fromMe?: boolean;
  type?: string;
}): number {
  if (msg.fromMe) return MSG_PRIORITY_OUTBOUND_ECHO;
  if (msg.type === 'image' || msg.type === 'video') {
    return MSG_PRIORITY_INBOUND_MEDIA;
  }
  return MSG_PRIORITY_INBOUND;
}

export function mediaIngestJobPriority(type?: string): number {
  return type === 'image' ? MEDIA_INGEST_PRIORITY_IMAGE : MEDIA_INGEST_PRIORITY_DEFAULT;
}
