/** Extract managed storage key from a media URL, if present. */
export function extractStorageKeyFromUrl(mediaUrl?: string | null): string | null {
  if (!mediaUrl) return null;

  const marker = '/api/storage/media/';
  const idx = mediaUrl.indexOf(marker);
  if (idx !== -1) {
    return decodeURIComponent(mediaUrl.slice(idx + marker.length).split('?')[0]);
  }

  const prefixes = ['inbound/', 'outbound/', 'products/', 'action-card/'] as const;
  try {
    const url = new URL(mediaUrl);
    const path = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    for (const prefix of prefixes) {
      const at = path.indexOf(prefix);
      if (at !== -1) return path.slice(at);
    }
  } catch {
    // not a URL — may already be a storage key
  }

  for (const prefix of prefixes) {
    if (mediaUrl.startsWith(prefix)) return mediaUrl;
  }

  return null;
}

export function toOutboundImageRef(
  ref: string,
): { key: string } | { url: string } {
  const key = extractStorageKeyFromUrl(ref);
  if (
    key &&
    (key.startsWith('inbound/') ||
      key.startsWith('outbound/') ||
      key.startsWith('products/') ||
      key.startsWith('action-card/'))
  ) {
    return { key };
  }
  return { url: ref };
}
