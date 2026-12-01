import { isWhatsappAlbumHeaderPayload } from './whatsapp-album-payload.util.js';

describe('isWhatsappAlbumHeaderPayload', () => {
  it('detects Evolution album header payloads', () => {
    expect(
      isWhatsappAlbumHeaderPayload({
        key: { id: 'A1' },
        messageType: 'albumMessage',
        message: { albumMessage: { caption: 'hi' } },
      }),
    ).toBe(true);
  });

  it('returns false for real image messages', () => {
    expect(
      isWhatsappAlbumHeaderPayload({
        key: { id: 'A2' },
        messageType: 'imageMessage',
        message: { imageMessage: { url: 'https://example.com/x.jpg' } },
      }),
    ).toBe(false);
  });

  it('returns false for null/empty', () => {
    expect(isWhatsappAlbumHeaderPayload(null)).toBe(false);
    expect(isWhatsappAlbumHeaderPayload({})).toBe(false);
  });
});
