/**
 * Helpers for Meta (Instagram / Messenger) inbound attachment media URLs.
 * Reel/post shares often send a public permalink (`instagram.com/reel/...`) instead
 * of a CDN media URL — downloading that yields HTML and breaks video playback.
 */

export function isMetaSharePermalink(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    const isMetaHost =
      host === 'instagram.com' ||
      host.endsWith('.instagram.com') ||
      host === 'facebook.com' ||
      host.endsWith('.facebook.com') ||
      host === 'fb.com' ||
      host.endsWith('.fb.com') ||
      host === 'fb.watch';
    if (!isMetaHost) return false;
    if (host === 'fb.watch') return true;
    return /\/(reel|reels|p|tv|share|stories)(\/|$)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

/** True when a downloaded blob is HTML (e.g. Instagram reel page), not media. */
export function isHtmlMediaMime(mimeType?: string | null): boolean {
  if (!mimeType) return false;
  const mime = mimeType.split(';')[0].trim().toLowerCase();
  return mime === 'text/html' || mime === 'application/xhtml+xml';
}

export function bufferLooksLikeHtml(buffer: Buffer): boolean {
  if (!buffer?.length) return false;
  const head = buffer
    .subarray(0, Math.min(buffer.length, 256))
    .toString('utf8')
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.includes('<head>')
  );
}

/**
 * Prefer playable CDN fields over share permalinks.
 * Falls back to payload.url so callers can attempt Graph resolve / fail cleanly.
 */
export function pickMetaAttachmentMediaUrl(attachment: {
  type?: string;
  payload?: Record<string, unknown> | null;
} | null): string | undefined {
  const payload = (attachment?.payload || {}) as Record<string, unknown>;
  const candidates = [payload.video_url, payload.media_url, payload.url];
  const strings = candidates.filter(
    (v): v is string => typeof v === 'string' && !!v.trim(),
  );
  const playable = strings.find((u) => !isMetaSharePermalink(u));
  if (playable) return playable.trim();
  return strings[0]?.trim();
}

export function extractMetaReelVideoId(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const payload = raw as Record<string, unknown>;
  const message =
    payload.message && typeof payload.message === 'object'
      ? (payload.message as Record<string, unknown>)
      : payload;

  const attachments = message.attachments;
  if (Array.isArray(attachments)) {
    for (const item of attachments) {
      if (!item || typeof item !== 'object') continue;
      const att = item as Record<string, unknown>;
      const type = String(att.type || '').toLowerCase();
      const attPayload =
        att.payload && typeof att.payload === 'object'
          ? (att.payload as Record<string, unknown>)
          : {};
      const id =
        attPayload.reel_video_id ??
        attPayload.reelVideoId ??
        (type === 'ig_reel' || type === 'reel' ? attPayload.id : undefined);
      const normalized = normalizeMetaId(id);
      if (normalized) return normalized;
    }
  }

  const top =
    (payload as any).reel_video_id ??
    (payload as any).reelVideoId ??
    (message as any).reel_video_id;
  return normalizeMetaId(top);
}

function normalizeMetaId(id: unknown): string | undefined {
  if (id == null) return undefined;
  if (typeof id === 'string' && id.trim()) return id.trim();
  // Meta IDs often exceed Number.MAX_SAFE_INTEGER — only accept safe integers.
  if (typeof id === 'number' && Number.isSafeInteger(id)) return String(id);
  if (typeof id === 'bigint') return id.toString();
  return undefined;
}

export function isMetaReelAttachmentType(type?: string | null): boolean {
  const t = String(type || '').toLowerCase();
  return t === 'reel' || t === 'ig_reel';
}
