/**
 * WhatsApp album headers (`albumMessage`) carry caption/count only.
 * Real images/videos arrive as separate messages — Evolution's
 * getBase64FromMediaMessage rejects album headers with 400
 * "The message is not of the media type".
 */
export function isWhatsappAlbumHeaderPayload(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const payload = raw as Record<string, unknown>;
  const message =
    payload.message && typeof payload.message === 'object'
      ? (payload.message as Record<string, unknown>)
      : payload;
  if (message.albumMessage && typeof message.albumMessage === 'object') {
    return true;
  }
  return payload.messageType === 'albumMessage';
}
