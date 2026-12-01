export type MessageDeliveryStatus =
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed';

const STATUS_RANK: Record<MessageDeliveryStatus, number> = {
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  failed: -1,
};

export function deliveryStatusRank(status: string | null | undefined): number {
  if (!status) return -2;
  return STATUS_RANK[status as MessageDeliveryStatus] ?? -2;
}

/** Upgrade-only for sent/delivered/read. Failed may only overwrite pending/failed. */
export function shouldApplyDeliveryStatus(
  current: string | null | undefined,
  next: MessageDeliveryStatus,
): boolean {
  if (next === 'failed') {
    // Never regress a provider-acked message (important for multi-part JSON sends).
    return !current || current === 'pending' || current === 'failed';
  }
  return deliveryStatusRank(next) > deliveryStatusRank(current);
}

export function mapDoubletickStatus(
  status: string | null | undefined,
): MessageDeliveryStatus | null {
  switch (String(status || '').toUpperCase()) {
    case 'SENT':
      return 'sent';
    case 'DELIVERED':
      return 'delivered';
    case 'READ':
      return 'read';
    case 'FAILED':
      return 'failed';
    default:
      return null;
  }
}

/** Evolution / Baileys ack: 0 error, 1 pending, 2 server, 3 delivery, 4 read, 5 played */
export function mapEvolutionAck(
  ack: number | string | null | undefined,
): MessageDeliveryStatus | null {
  const n = typeof ack === 'string' ? parseInt(ack, 10) : Number(ack);
  if (!Number.isFinite(n)) {
    const named = String(ack || '').toUpperCase();
    if (named.includes('ERROR') || named === 'FAILED') return 'failed';
    if (named.includes('PENDING') || named === 'CLOCK') return 'pending';
    if (named.includes('SERVER') || named === 'SENT') return 'sent';
    if (named.includes('DELIVER')) return 'delivered';
    if (named.includes('READ') || named.includes('PLAY')) return 'read';
    return null;
  }
  if (n <= 0) return 'failed';
  if (n === 1) return 'pending';
  if (n === 2) return 'sent';
  if (n === 3) return 'delivered';
  if (n >= 4) return 'read';
  return null;
}

export function extractProviderMessageId(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, any>;
  if (r.skipped) return null;

  const candidates = [
    r.key?.id,
    r.messageId,
    r.message_id,
    r.messages?.[0]?.messageId,
    r.messages?.[0]?.id,
    r.messages?.[0]?.key?.id,
    r.data?.messageId,
    r.data?.message_id,
    r.data?.key?.id,
    r.data?.messages?.[0]?.id,
    r.id,
  ];

  for (const c of candidates) {
    if (c != null && String(c).trim()) return String(c);
  }
  return null;
}

export function extractDoubletickStatusError(
  payload: Record<string, any> | null | undefined,
): string | null {
  if (!payload) return null;
  const err =
    payload.error ||
    payload.errorMessage ||
    payload.message?.error ||
    payload.failureReason ||
    payload.reason;
  if (!err) return null;
  if (typeof err === 'string') return err;
  if (typeof err === 'object') {
    return err.message || err.error || err.description || JSON.stringify(err);
  }
  return String(err);
}

export function extractEvolutionUpdateFields(payload: Record<string, any>): {
  providerMessageId: string | null;
  ack: number | string | null;
  error: string | null;
} {
  const data = payload?.data ?? payload;
  const key = data?.key ?? payload?.key;
  // Evolution v2 MESSAGES_UPDATE sends the WhatsApp id as data.keyId; data.messageId there is
  // Evolution's own row id, which never matches what we saved at send time. Prefer keyId.
  const providerMessageId =
    (key?.id != null && String(key.id)) ||
    (data?.keyId != null && String(data.keyId)) ||
    (data?.messageId != null && String(data.messageId)) ||
    null;

  const ack =
    data?.update?.status ??
    data?.status ??
    data?.ack ??
    payload?.update?.status ??
    payload?.status ??
    payload?.ack ??
    null;

  const error =
    data?.update?.error ||
    data?.error ||
    data?.message?.error ||
    payload?.error ||
    null;

  return {
    providerMessageId,
    ack,
    error:
      typeof error === 'string'
        ? error
        : error
          ? String(error?.message || JSON.stringify(error))
          : null,
  };
}
