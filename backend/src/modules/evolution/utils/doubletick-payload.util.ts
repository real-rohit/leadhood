/**
 * Field paths aligned with DoubleTick official webhook docs:
 * https://docs.doubletick.io/reference/webhooks
 *
 * Outbound media body shape (image/video/audio/document):
 * https://docs.doubletick.io/docs/image-messages
 */

export type DoubletickMediaEndpoint = 'image' | 'video' | 'audio' | 'document';

export type DoubletickMediaContent = {
  mediaUrl: string;
  caption?: string;
  filename?: string;
};

/**
 * Build DoubleTick outbound media request parts.
 * Docs require `content.mediaUrl` (not `url`) for image/video/audio/document.
 */
export function buildDoubletickOutboundMediaPayload(
  mediaUrl: string,
  mediaType: string,
  caption?: string,
  fileName?: string,
): { endpoint: DoubletickMediaEndpoint; content: DoubletickMediaContent } {
  const normalized = (mediaType || '').toLowerCase();
  let endpoint: DoubletickMediaEndpoint = 'document';
  if (normalized.includes('image')) endpoint = 'image';
  else if (normalized.includes('video')) endpoint = 'video';
  else if (normalized.includes('audio')) endpoint = 'audio';

  const content: DoubletickMediaContent = { mediaUrl };
  if (caption) content.caption = caption;
  if (endpoint === 'document' && fileName) content.filename = fileName;

  return { endpoint, content };
}

export type OutboundTemplateStatus = {
  templateName: string;
  templateLanguage: string | null;
  providerMessageId: string;
  customerPhone: string;
  status: string;
};

/**
 * Extract template send details from Sent Message Status webhook.
 * SENT / FAILED always; DELIVERED / READ when the payload includes template fields
 * (broadcasts often skip SENT and arrive only as DELIVERED with full template body).
 */
export function extractOutboundTemplateStatus(
  payload: Record<string, any> | null | undefined,
): OutboundTemplateStatus | null {
  if (!payload) return null;

  const status = String(payload.status || '').toUpperCase();
  const isTerminalStatus =
    status === 'SENT' || status === 'FAILED';
  const isDeliveryStatusWithTemplate =
    (status === 'DELIVERED' || status === 'READ') &&
    Boolean(
      payload.message?.templateName ||
        payload.message?.templateMessage?.templateName ||
        payload.templateName,
    );

  if (!isTerminalStatus && !isDeliveryStatusWithTemplate) {
    return null;
  }

  const message = payload.message;
  const templateName =
    message?.templateName ||
    message?.templateMessage?.templateName ||
    payload.templateName;

  const templateLanguage =
    message?.templateLanguage ||
    message?.templateMessage?.templateLanguage ||
    payload.templateLanguage ||
    null;

  const providerMessageId = payload.messageId || payload.id;
  const customerPhone = payload.to;

  if (!templateName || !providerMessageId || !customerPhone) {
    return null;
  }

  return {
    templateName: String(templateName),
    templateLanguage: templateLanguage ? String(templateLanguage) : null,
    providerMessageId: String(providerMessageId),
    customerPhone: String(customerPhone),
    status,
  };
}

export type OutboundAgentMessage = {
  providerMessageId: string;
  customerPhone: string;
  status: string;
  messageType: 'text' | 'image' | 'video' | 'audio' | 'document' | 'other';
  content: string;
  mediaUrl?: string;
  fileName?: string;
  sentByPhone?: string | null;
  assignedToPhone?: string | null;
};

/**
 * Extract free-text / media agent outbound from DoubleTick Message Status webhooks.
 * Agents typing in the DoubleTick UI do not emit inbound webhooks — only SENT /
 * DELIVERED status payloads that still carry `message.text` (or media).
 * Templates are handled by {@link extractOutboundTemplateStatus}.
 */
export function extractOutboundAgentMessage(
  payload: Record<string, any> | null | undefined,
): OutboundAgentMessage | null {
  if (!payload) return null;

  const status = String(payload.status || '').toUpperCase();
  const isSent = status === 'SENT';
  const isDeliveryWithBody =
    (status === 'DELIVERED' || status === 'READ') &&
    Boolean(payload.message && typeof payload.message === 'object');
  if (!isSent && !isDeliveryWithBody) return null;

  const message = payload.message;
  if (!message || typeof message !== 'object') return null;

  // Templates use the dedicated mirror path.
  if (
    message.templateName ||
    message.templateMessage ||
    payload.templateName ||
    String(message.type || '').toLowerCase() === 'template'
  ) {
    return null;
  }

  const providerMessageId = payload.messageId || payload.id;
  const customerPhone = payload.to;
  if (!providerMessageId || !customerPhone) return null;

  const dtType = String(message.type || 'TEXT').toUpperCase();
  let messageType: OutboundAgentMessage['messageType'] = 'other';
  let content = '';
  let mediaUrl: string | undefined;
  let fileName: string | undefined;

  if (dtType === 'TEXT') {
    messageType = 'text';
    content = String(message.text || message.body || '').trim();
  } else if (dtType === 'IMAGE') {
    messageType = 'image';
    mediaUrl = message.url || message.mediaUrl || undefined;
    content = String(message.caption || message.text || '').trim() || '[Image]';
  } else if (dtType === 'VIDEO') {
    messageType = 'video';
    mediaUrl = message.url || message.mediaUrl || undefined;
    content = String(message.caption || message.text || '').trim() || '[Video]';
  } else if (dtType === 'AUDIO') {
    messageType = 'audio';
    mediaUrl = message.url || message.mediaUrl || undefined;
    content = '[Audio]';
  } else if (dtType === 'DOCUMENT') {
    messageType = 'document';
    mediaUrl = message.url || message.mediaUrl || undefined;
    fileName = message.filename || message.fileName || undefined;
    content =
      String(message.caption || message.text || fileName || '').trim() ||
      '[Document]';
  } else {
    content = String(
      message.text || message.caption || message.payload || '',
    ).trim();
  }

  if (!content && !mediaUrl) return null;

  return {
    providerMessageId: String(providerMessageId),
    customerPhone: String(customerPhone),
    status,
    messageType,
    content: content || '[Media]',
    mediaUrl: mediaUrl ? String(mediaUrl) : undefined,
    fileName: fileName ? String(fileName) : undefined,
    sentByPhone: payload.sentBy ? String(payload.sentBy) : null,
    assignedToPhone: payload.assignedTo ? String(payload.assignedTo) : null,
  };
}

/**
 * IDs that may link an inbound reply to a prior outbound message.
 * Priority:
 * 1) dtPairedMessageId (explicit reply-to DT UUID — matches status webhook messageId)
 * 2) WhatsApp context / paired ids
 * 3) dtLastMessageId — DoubleTick often sets this to the last outbound (e.g. template)
 *    even when the customer typed free text and context/paired template fields are empty
 */
export function extractInboundReplyContextIds(
  payload: Record<string, any> | null | undefined,
): string[] {
  if (!payload) return [];

  const candidates = [
    payload.dtPairedMessageId,
    payload.message?.context?.id,
    payload.pairedMessageId,
    payload.message?.context?.messageId,
    payload.message?.context?.gsId,
    payload.context?.id,
    payload.context?.messageId,
    // Free-text after a template broadcast — not a tap-reply, but DT still
    // points at the last outbound message id (matches whatsapp_outbound_template_sends).
    payload.dtLastMessageId,
  ];

  const seen = new Set<string>();
  const ids: string[] = [];
  for (const value of candidates) {
    if (value == null || value === '') continue;
    const id = String(value);
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/** Primary parent id for logging — prefers DT UUID over WhatsApp wamid. */
export function primaryInboundReplyContextId(
  payload: Record<string, any> | null | undefined,
): string | undefined {
  return extractInboundReplyContextIds(payload)[0];
}

/**
 * Resolve a downloadable media URL from an inbound DoubleTick webhook /
 * mediaRetryPayload. Prefer explicit `mediaUrl` when callers still have it;
 * otherwise read `message.url` / `message.mediaUrl` (DT strips auth URLs from
 * persisted metadata, so recovery must fall back here).
 */
export function extractInboundMediaUrl(
  mediaUrl: string | null | undefined,
  retryPayload: unknown,
): string | undefined {
  if (typeof mediaUrl === 'string' && mediaUrl.trim()) {
    return mediaUrl.trim();
  }
  if (!retryPayload || typeof retryPayload !== 'object') return undefined;

  const payload = retryPayload as Record<string, unknown>;
  const message = payload.message;
  if (message && typeof message === 'object') {
    const msg = message as Record<string, unknown>;
    const nested = msg.url ?? msg.mediaUrl;
    if (typeof nested === 'string' && nested.trim()) return nested.trim();
  }

  const top = payload.url ?? payload.mediaUrl;
  if (typeof top === 'string' && top.trim()) return top.trim();
  return undefined;
}
