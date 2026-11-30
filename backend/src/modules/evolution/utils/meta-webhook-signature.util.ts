import { isValidMetaSignature } from './meta-cloud-signature.util.js';

/**
 * `enforce` rejects a Messenger / Instagram webhook whose signature does not match (401).
 * `log` (default for the first deploy) only logs and stores the mismatch and still processes
 * the event, so a wrong app secret cannot silently stop working pages.
 */
export type MetaWebhookSignatureMode = 'enforce' | 'log';

export function metaWebhookSignatureMode(): MetaWebhookSignatureMode {
  return process.env.META_WEBHOOK_SIGNATURE_MODE?.trim().toLowerCase() ===
    'enforce'
    ? 'enforce'
    : 'log';
}

export type MetaWebhookSignatureResult = {
  valid: boolean;
  /** Which secret matched: the Leadhood app secret or a client's own (legacy) app secret. */
  matched: 'app' | 'legacy' | null;
  reason: 'ok' | 'missing_signature' | 'missing_body' | 'no_secret' | 'mismatch';
};

/**
 * Checks `x-hub-signature-256` against the Leadhood app secret first, then the per-instance
 * app secrets of the pages named in the payload (accounts connected with a client's own app).
 */
export function checkMetaWebhookSignature(input: {
  rawBody: Buffer | string | undefined;
  signature: string | undefined;
  appSecret: string | undefined;
  legacySecrets?: Array<string | null | undefined>;
}): MetaWebhookSignatureResult {
  if (!input.signature) {
    return { valid: false, matched: null, reason: 'missing_signature' };
  }
  if (!input.rawBody) {
    return { valid: false, matched: null, reason: 'missing_body' };
  }
  if (isValidMetaSignature(input.rawBody, input.signature, input.appSecret)) {
    return { valid: true, matched: 'app', reason: 'ok' };
  }
  const legacy = [
    ...new Set(
      (input.legacySecrets || [])
        .map((s) => s?.trim())
        .filter((s): s is string => Boolean(s)),
    ),
  ];
  for (const secret of legacy) {
    if (isValidMetaSignature(input.rawBody, input.signature, secret)) {
      return { valid: true, matched: 'legacy', reason: 'ok' };
    }
  }
  return {
    valid: false,
    matched: null,
    reason: input.appSecret || legacy.length ? 'mismatch' : 'no_secret',
  };
}

/** Page / Instagram account ids named in a Meta webhook payload (`entry[].id`), capped. */
export function metaWebhookEntryIds(payload: any, max = 20): string[] {
  const ids = new Set<string>();
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    const id = entry?.id;
    if (typeof id === 'string' || typeof id === 'number') {
      const text = String(id).trim();
      if (text && text.length <= 64) ids.add(text);
    }
    if (ids.size >= max) break;
  }
  return [...ids];
}

type RoutableInstance = {
  id: string;
  organizationId: string;
  status: string;
  lastConnectedAt?: Date | null;
  updatedAt?: Date | null;
  createdAt?: Date | null;
};

const time = (d: Date | null | undefined) => (d ? new Date(d).getTime() : 0);

/**
 * Several orgs (or several rows of one org) can hold the same page / Instagram account.
 * Exactly one gets the webhook: connected rows first, then the newest connection. A
 * disconnected row only wins when nothing else exists (unchanged behaviour for a single row).
 */
export function pickMetaWebhookInstance<T extends RoutableInstance>(
  rows: T[],
): { instance: T | undefined; others: T[] } {
  if (!rows.length) return { instance: undefined, others: [] };
  const rank = (status: string) =>
    status === 'CONNECTED' ? 0 : status === 'DISCONNECTED' ? 2 : 1;
  const sorted = [...rows].sort(
    (a, b) =>
      rank(a.status) - rank(b.status) ||
      time(b.lastConnectedAt) - time(a.lastConnectedAt) ||
      time(b.updatedAt) - time(a.updatedAt) ||
      time(b.createdAt) - time(a.createdAt) ||
      a.id.localeCompare(b.id),
  );
  return { instance: sorted[0], others: sorted.slice(1) };
}

/** One log line naming the rows that did not get the webhook. */
export function describeSkippedInstances(
  others: Array<Pick<RoutableInstance, 'id' | 'organizationId' | 'status'>>,
): string {
  return others
    .map((o) => `${o.id} (org ${o.organizationId}, ${o.status})`)
    .join(', ');
}
