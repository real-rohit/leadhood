jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
import axios from 'axios';
import sharp from 'sharp';
import { SocialInstagramJpegService } from './social-instagram-jpeg.service';
import { SocialPublishError } from './social-publisher.service';

function storage() {
  return {
    buildObjectKey: jest.fn((...parts: string[]) => parts.join('/')),
    buildUniqueFileName: jest.fn(() => 'x.jpg'),
    uploadBuffer: jest.fn(async (key: string) => ({
      publicUrl: `https://media/${key}`,
    })),
    getPublicUrl: jest.fn((key: string) => `https://media/${key}`),
  };
}

describe('SocialInstagramJpegService', () => {
  const get = (axios as any).get as jest.Mock;
  beforeEach(() => get.mockReset());

  it('converts a PNG to JPEG, uploads it and uses that link; JPEG and video stay', async () => {
    const png = await sharp({
      create: {
        width: 40,
        height: 30,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    get.mockResolvedValue({ data: png });
    const store = storage();
    const service = new SocialInstagramJpegService(store as any);
    const media = [
      {
        url: 'https://cdn/logo.png',
        mediaType: 'image' as const,
        mimeType: 'image/png',
      },
      {
        url: 'https://cdn/a.jpg',
        mediaType: 'image' as const,
        mimeType: 'image/jpeg',
      },
      { url: 'https://cdn/v.mp4', mediaType: 'video' as const },
    ];
    const out = await service.forInstagram('org-1', media);
    expect(out[0]).toMatchObject({
      url: 'https://media/products/org-1/marketing/instagram-jpeg/x.jpg',
      mimeType: 'image/jpeg',
    });
    expect(out.slice(1)).toEqual(media.slice(1));
    const [, buffer, mime] = store.uploadBuffer.mock.calls[0] as unknown as [
      string,
      Buffer,
      string,
    ];
    expect(mime).toBe('image/jpeg');
    expect((await sharp(buffer).metadata()).format).toBe('jpeg');

    // A retry does not convert or upload again.
    await service.forInstagram('org-1', media);
    expect(get).toHaveBeenCalledTimes(1);
    expect(store.uploadBuffer).toHaveBeenCalledTimes(1);
  });

  it('fails the Instagram target (not retryable) when the photo cannot be read', async () => {
    get.mockResolvedValue({ data: Buffer.from('not an image') });
    const service = new SocialInstagramJpegService(storage() as any);
    const err = await service
      .forInstagram('org-1', [
        {
          url: 'https://cdn/x.webp',
          mediaType: 'image',
          mimeType: 'image/webp',
        },
      ])
      .catch((e) => e);
    expect(err).toBeInstanceOf(SocialPublishError);
    expect(err.retryable).toBe(false);
  });
});
