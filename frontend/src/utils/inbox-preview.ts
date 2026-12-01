/**
 * One-line chat-list preview of a message: media shows as "📷 Photo", AI replies stored as JSON
 * ({ message, images, documents }) show their text, and placeholders like "[image]" are cleaned up.
 */
const MEDIA_LABELS: Record<string, string> = {
  image: '📷 Photo',
  video: '🎥 Video',
  audio: '🎤 Voice note',
  document: '📄 File',
  sticker: '🙂 Sticker',
};

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function messagePreviewText(content: string | null | undefined, mediaType?: string | null): string {
  const raw = (content || '').trim();
  const mediaLabel = mediaType ? MEDIA_LABELS[mediaType] : undefined;

  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as {
        message?: unknown;
        images?: unknown[];
        documents?: unknown[];
      };
      if (parsed && typeof parsed === 'object') {
        const text = typeof parsed.message === 'string' ? oneLine(parsed.message) : '';
        const images = Array.isArray(parsed.images) ? parsed.images.length : 0;
        const docs = Array.isArray(parsed.documents) ? parsed.documents.length : 0;
        const attach = images
          ? `📷 ${images > 1 ? `${images} photos` : 'Photo'}`
          : docs
            ? `📄 ${docs > 1 ? `${docs} files` : 'File'}`
            : '';
        if (text || attach) return [attach, text].filter(Boolean).join(' · ');
      }
    } catch {
      // not JSON — fall through
    }
  }

  // "[image]", "[Image: caption]", "[audio message]" …
  const bracket = raw.match(/^\[(image|photo|video|audio|voice|document|file|sticker)[^\]]*\]\s*(.*)$/i);
  if (bracket) {
    const kind = bracket[1].toLowerCase();
    const label =
      kind === 'photo'
        ? MEDIA_LABELS.image
        : kind === 'voice'
          ? MEDIA_LABELS.audio
          : kind === 'file'
            ? MEDIA_LABELS.document
            : MEDIA_LABELS[kind];
    const rest = oneLine(bracket[2] || '');
    return rest ? `${label} · ${rest}` : label;
  }

  if (mediaLabel) {
    const caption = oneLine(raw);
    return caption && !/^https?:\/\//.test(caption) ? `${mediaLabel} · ${caption}` : mediaLabel;
  }
  return oneLine(raw);
}
