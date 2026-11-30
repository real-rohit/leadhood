import { stripJsonStructureLeakFromMessage } from '../../modules/ai/utils/normalize-ai-reply.util.js';

/**
 * Media should be persisted as storage keys (paths), not absolute URLs.
 * URLs are derived at runtime from env (S3_PUBLIC_BASE_URL / BACKEND_URL).
 */

const STORAGE_PROXY_MARKER = '/api/storage/media/';
const STORAGE_KEY_PREFIXES = [
  'inbound/',
  'outbound/',
  'products/',
  'ops/',
] as const;
const VIDEO_URL_EXT_RE = /\.(mp4|mov|webm|m4v)(?:\?|#|$)/i;

/** Infer WhatsApp/IG/Messenger outbound mediaType from a public URL. */
export function inferOutboundMediaType(
  url?: string | null,
): 'image' | 'video' {
  if (url && VIDEO_URL_EXT_RE.test(url.trim())) return 'video';
  return 'image';
}

/** Documents that are actually videos should go out as native video. */
export function inferOutboundDocumentMediaType(
  url?: string | null,
): 'video' | 'document' {
  return inferOutboundMediaType(url) === 'video' ? 'video' : 'document';
}

export function isLikelyStorageKey(value: string): boolean {
  const key = value.replace(/^\/+/, '');
  return STORAGE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** WhatsApp/Meta CDN URLs expire and are encrypted — never show them in the inbox. */
export function isTransientInboundMediaUrl(url?: string | null): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('mmg.whatsapp.net') ||
    lower.includes('whatsapp.net') ||
    lower.includes('lookaside.fbsbx.com') ||
    lower.includes('fbcdn.net') ||
    lower.includes('fbsbx.com') ||
    lower.includes('doubletick.io')
  );
}

export function extractStorageKeyFromUrl(
  value?: string | null,
): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (isLikelyStorageKey(trimmed)) {
    return trimmed.replace(/^\/+/, '');
  }

  const proxyIdx = trimmed.indexOf(STORAGE_PROXY_MARKER);
  if (proxyIdx !== -1) {
    const raw = trimmed.slice(proxyIdx + STORAGE_PROXY_MARKER.length);
    const key = decodeURIComponent(raw.split('?')[0] || '').replace(/^\/+/, '');
    return key || null;
  }

  // Absolute S3 / CDN-style URL: keep path segments that look like our keys.
  try {
    const url = new URL(trimmed);
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    for (const prefix of STORAGE_KEY_PREFIXES) {
      const idx = path.indexOf(prefix);
      if (idx !== -1) {
        return path.slice(idx);
      }
    }
  } catch {
    // not a URL
  }

  return null;
}

export function isManagedMediaUrl(value?: string | null): boolean {
  if (!value) return false;
  if (isLikelyStorageKey(value)) return true;
  if (value.includes(STORAGE_PROXY_MARKER)) return true;
  return extractStorageKeyFromUrl(value) !== null;
}

export type OutboundMediaRef = {
  url?: string;
  key?: string;
  storageKey?: string;
  caption?: string;
  fileName?: string;
};

/**
 * Prefer storage key; fall back to URL. Returns null if neither usable.
 */
export function resolveOutboundMediaRef(
  ref: unknown,
  getPublicUrl: (key: string) => string,
): { url: string; caption: string; key?: string; fileName?: string } | null {
  if (typeof ref === 'string' && ref.trim()) {
    const value = ref.trim();
    const key = extractStorageKeyFromUrl(value);
    if (key) {
      return { url: getPublicUrl(key), caption: '', key };
    }
    return { url: value, caption: '' };
  }

  if (!ref || typeof ref !== 'object') return null;
  const record = ref as OutboundMediaRef;
  const explicitKey =
    (typeof record.key === 'string' && record.key.trim()) ||
    (typeof record.storageKey === 'string' && record.storageKey.trim()) ||
    null;
  const fromUrl = extractStorageKeyFromUrl(record.url);
  const key = explicitKey || fromUrl;

  if (key && isLikelyStorageKey(key)) {
    return {
      url: getPublicUrl(key.replace(/^\/+/, '')),
      caption: record.caption || '',
      key: key.replace(/^\/+/, ''),
      fileName: record.fileName,
    };
  }

  if (typeof record.url === 'string' && record.url.trim()) {
    return {
      url: record.url.trim(),
      caption: record.caption || '',
      fileName: record.fileName,
    };
  }

  return null;
}

/**
 * Rewrite message content JSON so images/documents store `key` instead of absolute URLs.
 * Leaves external / unmanaged URLs untouched.
 */
export function normalizeMediaContentForPersistence(
  content: string,
): { content: string; changed: boolean } {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { content, changed: false };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    (!('images' in parsed) && !('documents' in parsed) && !('message' in parsed))
  ) {
    return { content, changed: false };
  }

  let changed = false;

  if (typeof parsed.message === 'string') {
    const cleanedMessage = stripJsonStructureLeakFromMessage(parsed.message);
    if (cleanedMessage !== parsed.message) {
      parsed.message = cleanedMessage;
      changed = true;
    }
  }

  const normalizeList = (list: unknown, asDocument: boolean): unknown => {
    if (!Array.isArray(list)) return list;
    return list.map((item) => {
      if (typeof item === 'string') {
        const key = extractStorageKeyFromUrl(item);
        if (key) {
          changed = true;
          return asDocument ? { key, fileName: 'document' } : { key };
        }
        return item;
      }
      if (!item || typeof item !== 'object') return item;
      const record = { ...(item as OutboundMediaRef) };
      const key =
        (typeof record.key === 'string' && record.key.trim()) ||
        (typeof record.storageKey === 'string' && record.storageKey.trim()) ||
        extractStorageKeyFromUrl(record.url);

      if (key && isLikelyStorageKey(key)) {
        const normalizedKey = key.replace(/^\/+/, '');
        if (record.url || record.storageKey || record.key !== normalizedKey) {
          changed = true;
        }
        const next: OutboundMediaRef = {
          key: normalizedKey,
          caption: record.caption,
        };
        if (asDocument) {
          next.fileName = record.fileName || 'document.pdf';
        }
        return next;
      }
      return item;
    });
  };

  if ('images' in parsed) {
    parsed.images = normalizeList(parsed.images, false);
  }
  if ('documents' in parsed) {
    parsed.documents = normalizeList(parsed.documents, true);
  }

  if (!changed) return { content, changed: false };
  return { content: JSON.stringify(parsed), changed: true };
}

/**
 * API/read-time only: attach display URLs from storage keys (never persist this shape).
 */
/** Photos that went out with the company logo: the inbox shows them through the logo link. */
export type SentLogoLinks = { link: (keyOrUrl: string) => string | null };

export function hydrateMediaContentForClient(
  content: string,
  resolveUrl: (key: string) => string,
  logo?: SentLogoLinks | null,
): string {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(content);
  } catch {
    return content;
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    (!('images' in parsed) && !('documents' in parsed))
  ) {
    return content;
  }

  let changed = false;

  const hydrateList = (list: unknown, asDocument: boolean): unknown => {
    if (!Array.isArray(list)) return list;
    return list.map((item) => {
      if (typeof item === 'string') {
        const key = extractStorageKeyFromUrl(item);
        const logoUrl = !asDocument && logo ? logo.link(key || item) : null;
        if (logoUrl) {
          changed = true;
          return { url: logoUrl };
        }
        if (key && isLikelyStorageKey(key)) {
          changed = true;
          return asDocument
            ? { key, url: resolveUrl(key), fileName: 'document' }
            : { key, url: resolveUrl(key) };
        }
        return item;
      }
      if (!item || typeof item !== 'object') return item;
      const record = { ...(item as OutboundMediaRef) };
      const key =
        (typeof record.key === 'string' && record.key.trim()) ||
        (typeof record.storageKey === 'string' && record.storageKey.trim()) ||
        extractStorageKeyFromUrl(record.url);
      const logoUrl =
        !asDocument && logo
          ? logo.link(key ? key.replace(/^\/+/, '') : String(record.url || ''))
          : null;
      if (logoUrl) {
        changed = true;
        return { url: logoUrl, caption: record.caption };
      }
      if (!key || !isLikelyStorageKey(key)) return item;
      const normalizedKey = key.replace(/^\/+/, '');
      const url = resolveUrl(normalizedKey);
      if (record.url !== url || record.key !== normalizedKey) changed = true;
      const next: OutboundMediaRef = {
        key: normalizedKey,
        url,
        caption: record.caption,
      };
      if (asDocument) {
        next.fileName = record.fileName || 'document.pdf';
      }
      return next;
    });
  };

  if ('images' in parsed) {
    parsed.images = hydrateList(parsed.images, false);
  }
  if ('documents' in parsed) {
    parsed.documents = hydrateList(parsed.documents, true);
  }

  return changed ? JSON.stringify(parsed) : content;
}

export function hydrateMessageMediaForClient<
  T extends { content?: string | null; metadata?: unknown },
>(
  message: T,
  resolveUrl: (key: string) => string,
  sentLogoLinks?: (metadata: Record<string, unknown>) => SentLogoLinks | null,
): T {
  const metadata = {
    ...((message.metadata as Record<string, unknown>) || {}),
  };
  const storageKey =
    typeof metadata.storageKey === 'string' ? metadata.storageKey.trim() : '';
  const logo = sentLogoLinks ? sentLogoLinks(metadata) : null;
  const metaLogoUrl = logo
    ? logo.link(
        storageKey
          ? storageKey.replace(/^\/+/, '')
          : String(metadata.mediaUrl || ''),
      )
    : null;

  if (metaLogoUrl) {
    // Went out with the company logo: show the same photo (clients use the link as is).
    metadata.mediaUrl = metaLogoUrl;
    delete metadata.storageKey;
  } else if (storageKey && isLikelyStorageKey(storageKey)) {
    // Frontend already supports storageKey; also provide mediaUrl for simple clients.
    metadata.mediaUrl = resolveUrl(storageKey.replace(/^\/+/, ''));
  }

  const content =
    typeof message.content === 'string'
      ? hydrateMediaContentForClient(message.content, resolveUrl, logo)
      : message.content;

  return {
    ...message,
    content,
    metadata,
  };
}

/**
 * Normalize message metadata: ensure storageKey when possible; drop managed mediaUrl.
 * Keeps mediaUrl when ingest failed (external CDN) or URL is unmanaged.
 */
export function normalizeMessageMediaMetadata(
  metadata: Record<string, unknown> | null | undefined,
): { metadata: Record<string, unknown>; changed: boolean } {
  if (!metadata || typeof metadata !== 'object') {
    return { metadata: metadata || {}, changed: false };
  }

  const next = { ...metadata };
  let changed = false;

  const existingKey =
    typeof next.storageKey === 'string' ? next.storageKey.trim() : '';
  const mediaUrl =
    typeof next.mediaUrl === 'string' ? next.mediaUrl.trim() : '';
  const ingestFailed = next.mediaIngestFailed === true;

  let storageKey = existingKey;
  if (!storageKey && mediaUrl) {
    const extracted = extractStorageKeyFromUrl(mediaUrl);
    if (extracted) {
      storageKey = extracted;
      next.storageKey = extracted;
      changed = true;
    }
  }

  if (
    storageKey &&
    mediaUrl &&
    !ingestFailed &&
    isManagedMediaUrl(mediaUrl)
  ) {
    delete next.mediaUrl;
    changed = true;
  }

  if (storageKey && !next.storageProvider && changed) {
    next.storageProvider = 's3';
  }

  return { metadata: next, changed };
}
