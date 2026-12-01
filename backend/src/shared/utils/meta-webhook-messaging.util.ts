/**
 * Meta (Instagram / Messenger) webhook helpers.
 * Platform Inbox replies arrive as message echoes (is_echo) and sometimes under
 * entry.standby when another app owns the thread via Handover Protocol.
 */

/** Collect messaging events from both primary and standby arrays. */
export function collectMetaMessagingItems(entry: any): any[] {
  if (!entry || typeof entry !== 'object') return [];
  const items: any[] = [];
  for (const key of ['messaging', 'standby'] as const) {
    const arr = entry[key];
    if (Array.isArray(arr)) items.push(...arr);
  }
  return items;
}

/**
 * True when this webhook item is an outbound page/IG agent message
 * (Meta Business Suite / Inbox / echo of CRM send).
 */
export function isMetaOutboundMessagingItem(
  messagingItem: any,
  opts: {
    pageId?: string | null;
    instagramAccountId?: string | null;
  },
): boolean {
  if (messagingItem?.message?.is_echo === true) return true;
  const senderId = String(messagingItem?.sender?.id || '').trim();
  if (!senderId) return false;
  const pageId = String(opts.pageId || '').trim();
  const igId = String(opts.instagramAccountId || '').trim();
  if (pageId && senderId === pageId) return true;
  if (igId && senderId === igId) return true;
  return false;
}

/**
 * Meta Page / IG "Axon" automatic replies land as is_echo fromMe webhooks.
 * Those must not be treated as a human agent taking over (that pauses CRM AI).
 */
export function isMetaPlatformAutomatedReply(messagingItem: any): boolean {
  const message = messagingItem?.message;
  if (!message || typeof message !== 'object') return false;
  if (message.ai_generated === true || message.aiGenerated === true) {
    return true;
  }
  const rawMeta = message.metadata;
  let parsed: Record<string, unknown> | null = null;
  if (rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    parsed = rawMeta as Record<string, unknown>;
  } else if (typeof rawMeta === 'string' && rawMeta.trim()) {
    try {
      const value = JSON.parse(rawMeta);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        parsed = value as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }
  const source = String(parsed?.source || '')
    .trim()
    .toLowerCase();
  return source === 'axon' || source === 'meta_ai' || source === 'meta-ai';
}

/** Fields we want on Page subscribed_apps so Inbox replies reach our webhook. */
export const META_PAGE_MESSAGING_SUBSCRIBED_FIELDS = [
  'messages',
  'message_echoes',
  'message_deliveries',
  'message_reads',
  'messaging_postbacks',
  'messaging_optins',
  'messaging_referrals',
  'standby',
  // Comments on Page posts (lead capture from comments).
  'feed',
  // New lead-form submissions (Meta Lead Ads) in real time.
  'leadgen',
] as const;

/**
 * Meta rejects the whole subscribed_apps call when the Page token has no lead access
 * (leads_retrieval / pages_manage_ads). Callers retry with this list so messaging still subscribes.
 */
export const META_PAGE_SUBSCRIBED_FIELDS_WITHOUT_LEADGEN = META_PAGE_MESSAGING_SUBSCRIBED_FIELDS.filter(
  (f) => f !== 'leadgen',
);

export type MetaLeadgenChange = {
  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  adId: string | null;
  adgroupId: string | null;
  createdTime: Date | null;
};

/** A Page webhook `changes[]` item with field "leadgen" → its ids; anything else → null. */
export function parseMetaLeadgenChange(change: any, entryPageId?: string | null): MetaLeadgenChange | null {
  if (!change || typeof change !== 'object' || change.field !== 'leadgen') return null;
  const v = change.value;
  if (!v || typeof v !== 'object') return null;
  const id = (x: unknown) => {
    const s = x === undefined || x === null ? '' : String(x).trim();
    return /^\d{3,32}$/.test(s) ? s : null;
  };
  const leadgenId = id(v.leadgen_id);
  if (!leadgenId) return null;
  const secs = Number(v.created_time);
  return {
    leadgenId,
    pageId: id(v.page_id) || id(entryPageId),
    formId: id(v.form_id),
    adId: id(v.ad_id),
    adgroupId: id(v.adgroup_id),
    createdTime: Number.isFinite(secs) && secs > 0 ? new Date(secs * 1000) : null,
  };
}

/** In-process event: a lead-form submission to turn into a CRM lead (webhook, poll or backfill). */
export const META_LEADGEN_RECEIVED = 'meta.leadgen.received';

export type MetaLeadgenReceivedEvent = {
  leadgenId: string;
  source: 'webhook' | 'poll';
  /** Set by the poll (it already knows the org); the webhook routes by pageId. */
  organizationId?: string | null;
  pageId?: string | null;
  formId?: string | null;
};
