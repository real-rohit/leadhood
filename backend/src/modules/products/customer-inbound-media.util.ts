/**
 * Extract inbound customer product photos from message metadata
 * (WhatsApp / Instagram / Messenger after media ingest).
 */

export type InboundCustomerImageRef = {
  url?: string;
  storageKey?: string;
  mimeType?: string;
  messageContent?: string;
};

function isImageMediaType(mediaType?: string | null): boolean {
  if (!mediaType) return false;
  const t = mediaType.toLowerCase();
  return t === 'image' || t.startsWith('image/');
}

export function extractInboundCustomerImages(
  msgs: Array<{
    senderType?: string | null;
    content?: string | null;
    metadata?: unknown;
  }>,
  opts?: { max?: number },
): InboundCustomerImageRef[] {
  const max = opts?.max ?? 3;
  const out: InboundCustomerImageRef[] = [];
  const seen = new Set<string>();

  for (const msg of msgs) {
    if (msg.senderType !== 'customer') continue;
    const meta =
      msg.metadata && typeof msg.metadata === 'object'
        ? (msg.metadata as Record<string, unknown>)
        : {};
    const mediaType =
      typeof meta.mediaType === 'string' ? meta.mediaType : null;
    const mimeType =
      typeof meta.mimeType === 'string' ? meta.mimeType : undefined;
    const storageKey =
      typeof meta.storageKey === 'string' ? meta.storageKey.trim() : '';
    const mediaUrl =
      typeof meta.mediaUrl === 'string' ? meta.mediaUrl.trim() : '';

    const looksImage =
      isImageMediaType(mediaType) ||
      isImageMediaType(mimeType) ||
      /\.(jpe?g|png|webp|gif)(?:\?|#|$)/i.test(mediaUrl) ||
      /^\s*\[image\]\s*$/i.test(msg.content || '');

    if (!looksImage) continue;
    if (!storageKey && !mediaUrl) continue;

    const key = storageKey || mediaUrl;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      url: mediaUrl || undefined,
      storageKey: storageKey || undefined,
      mimeType,
      messageContent: msg.content || undefined,
    });
    if (out.length >= max) break;
  }

  return out;
}

export function isImageOnlyCustomerContent(text?: string | null): boolean {
  if (!text) return true;
  const t = text.trim();
  if (!t) return true;
  return /^\[(?:image|photo|pic)\]$/i.test(t);
}
