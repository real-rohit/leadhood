import { extractWhatsappJpegThumbnailDataUrl } from './whatsapp-jpeg-thumbnail.util.js';

const JPEG_BYTES = [0xff, 0xd8, 0xff, 0xdb, ...Array(40).fill(0x00), 0xff, 0xd9];

describe('extractWhatsappJpegThumbnailDataUrl', () => {
  it('reads Evolution numeric-key jpegThumbnail objects', () => {
    const jpegThumbnail: Record<string, number> = {};
    JPEG_BYTES.forEach((b, i) => {
      jpegThumbnail[String(i)] = b;
    });
    const url = extractWhatsappJpegThumbnailDataUrl({
      message: { imageMessage: { jpegThumbnail } },
    });
    expect(url).toMatch(/^data:image\/jpeg;base64,/);
    const b64 = url!.slice('data:image/jpeg;base64,'.length);
    expect(Buffer.from(b64, 'base64').subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(
      true,
    );
  });

  it('reads Buffer-shaped { type, data } payloads', () => {
    const url = extractWhatsappJpegThumbnailDataUrl({
      data: { message: { imageMessage: { jpegThumbnail: { type: 'Buffer', data: JPEG_BYTES } } } },
    });
    expect(url).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('returns undefined when thumbnail is missing or not jpeg', () => {
    expect(extractWhatsappJpegThumbnailDataUrl({ message: { conversation: 'hi' } })).toBeUndefined();
    expect(
      extractWhatsappJpegThumbnailDataUrl({
        message: { imageMessage: { jpegThumbnail: [0x00, 0x01, ...Array(40).fill(0)] } },
      }),
    ).toBeUndefined();
  });
});
