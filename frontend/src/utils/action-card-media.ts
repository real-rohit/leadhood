import { env } from '@/config/env.config';

const MESSAGES_PAGE_SIZE = 50;

export { MESSAGES_PAGE_SIZE as ACTION_CARD_MESSAGES_PAGE_SIZE };

export function buildActionCardMediaUrl(
  storageKey: string,
  leadId: string,
  agentId: string,
): string {
  const apiUrl = env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  const apiBase = apiUrl.replace(/\/api$/, '');
  const params = new URLSearchParams({
    leadId,
    agentId,
    key: storageKey,
  });
  return `${apiBase}/api/public/action-card/media?${params.toString()}`;
}

export function mapActionCardMessageMedia(
  message: Record<string, unknown>,
  leadId: string,
  agentId: string,
) {
  const metadata = (message.metadata || {}) as Record<string, unknown>;
  const storageKey =
    typeof metadata.storageKey === 'string' ? metadata.storageKey : null;
  if (!storageKey) return message;

  return {
    ...message,
    metadata: {
      ...metadata,
      mediaUrl: buildActionCardMediaUrl(storageKey, leadId, agentId),
    },
  };
}

/** Keep prepended older pages when react-query refetches the latest window. */
export function mergeActionCardMessages<T extends { id: string }>(
  existing: T[],
  incoming: T[],
): T[] {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) return incoming;

  const incomingIds = new Set(incoming.map((m) => m.id));
  const prepended = existing.filter((m) => !incomingIds.has(m.id));
  if (prepended.length > 0) {
    return [...prepended, ...incoming];
  }

  const incomingMap = new Map(incoming.map((m) => [m.id, m]));
  const merged = existing.map((m) => {
    const updated = incomingMap.get(m.id);
    return updated ? { ...m, ...updated } : m;
  });
  const existingIds = new Set(existing.map((m) => m.id));
  const appended = incoming.filter((m) => !existingIds.has(m.id));
  return appended.length > 0 ? [...merged, ...appended] : merged;
}
