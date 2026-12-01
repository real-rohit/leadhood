import type { StoredObjectInfo } from './storage.types.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Chat media expires by age. products/ and ops/ are never touched here. */
export const CHAT_MEDIA_PREFIXES = ['inbound/', 'outbound/', 'action-card/'];

export function retentionCutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/** Chat objects last written before the cutoff, oldest first. */
export function selectExpiredChatObjects(
  objects: StoredObjectInfo[],
  cutoff: Date,
): StoredObjectInfo[] {
  return objects
    .filter(
      (obj) =>
        CHAT_MEDIA_PREFIXES.some((prefix) => obj.key.startsWith(prefix)) &&
        obj.lastModified.getTime() < cutoff.getTime(),
    )
    .sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime());
}
