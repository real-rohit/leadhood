/**
 * Active send channel for inbox composer / lastInstanceId.
 *
 * Failed Instagram/Messenger dumps must not steal the thread after a
 * successful WhatsApp send (typical after social→WA merge: CRM retries on
 * Meta, then Evolution messages land, then merge copies the failed social
 * rows onto the WA conversation with later timestamps).
 */

export type InstanceInfo = { channel: string; name: string };

export function isFailedDelivery(
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  return String(metadata?.deliveryStatus || '').toLowerCase() === 'failed';
}

export function instanceIdFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): string | null {
  const id = metadata?.providerInstanceId;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

export function isWhatsAppChannelMeta(
  metadata: Record<string, unknown> | null | undefined,
  instanceChannel?: string | null,
): boolean {
  const ch = String(instanceChannel || metadata?.channel || '').toLowerCase();
  return ch === 'whatsapp' || ch === 'wa';
}

export function resolveChannelFromInstance(
  instanceMap: Record<string, InstanceInfo>,
  providerInstanceId: string | null | undefined,
  metadata?: Record<string, unknown> | null,
): { channel: string; channelName: string; lastInstanceId: string | null } {
  const id = providerInstanceId || instanceIdFromMetadata(metadata);
  if (!id) {
    const metaCh = String(metadata?.channel || '').toLowerCase();
    return {
      channel: metaCh || 'Unknown',
      channelName: '',
      lastInstanceId: null,
    };
  }
  const inst = instanceMap[id];
  return {
    lastInstanceId: id,
    channel: inst?.channel || String(metadata?.channel || 'whatsapp'),
    channelName: inst?.name || '',
  };
}

type TimedMeta = {
  createdAt: Date | string | number;
  metadata?: Record<string, unknown> | null;
};

function createdAtMs(value: Date | string | number): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const t = Date.parse(String(value));
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Prefer the latest non-failed WhatsApp instance message. Otherwise the
 * latest non-failed instance message. Failed social rows are ignored when a
 * WhatsApp send already exists.
 */
export function pickActiveSendInstance(
  rows: TimedMeta[],
  instanceMap: Record<string, InstanceInfo> = {},
): { channel: string; channelName: string; lastInstanceId: string | null } {
  const withInstance = rows
    .map((row) => ({
      createdAt: createdAtMs(row.createdAt),
      metadata: (row.metadata || {}) as Record<string, unknown>,
      id: instanceIdFromMetadata(row.metadata),
    }))
    .filter((row) => row.id)
    .sort((a, b) => b.createdAt - a.createdAt);

  const delivered = withInstance.filter((row) => !isFailedDelivery(row.metadata));

  const pickWa = (list: typeof withInstance) =>
    list.find((row) => {
      const inst = instanceMap[row.id!];
      return isWhatsAppChannelMeta(row.metadata, inst?.channel);
    });

  const chosen =
    pickWa(delivered) ||
    delivered[0] ||
    pickWa(withInstance) ||
    withInstance[0];

  if (!chosen) {
    return { channel: 'Unknown', channelName: '', lastInstanceId: null };
  }
  return resolveChannelFromInstance(instanceMap, chosen.id, chosen.metadata);
}
