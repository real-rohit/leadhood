import {
  isProductVideoUrl,
  mapExternalHitMedia,
  mergeProductMediaForOutbound,
} from './external-product-media.util.js';

describe('external-product-media.util', () => {
  it('detects video URLs including query strings', () => {
    expect(
      isProductVideoUrl(
        'https://easystone.co.in/public/uploads/1692684435643191607.mp4',
      ),
    ).toBe(true);
    expect(
      isProductVideoUrl('https://cdn.example.com/lot.mov?token=1'),
    ).toBe(true);
    expect(
      isProductVideoUrl(
        'https://easystone.co.in/public/uploads/1692684435727530784.jpg',
      ),
    ).toBe(false);
  });

  it('splits Meilisearch hit.image into photos and videos', () => {
    const media = mapExternalHitMedia([
      { url: 'https://cdn.example.com/a.jpg' },
      { url: 'https://cdn.example.com/b.mp4' },
      { url: 'https://cdn.example.com/c.MOV' },
      { url: '' },
      null,
    ]);
    expect(media.images).toEqual(['https://cdn.example.com/a.jpg']);
    expect(media.videos).toEqual([
      'https://cdn.example.com/b.mp4',
      'https://cdn.example.com/c.MOV',
    ]);
  });

  it('merges photos first then videos for outbound', () => {
    expect(
      mergeProductMediaForOutbound(
        ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg'],
        ['https://cdn.example.com/v.mp4'],
        5,
      ),
    ).toEqual([
      'https://cdn.example.com/a.jpg',
      'https://cdn.example.com/b.jpg',
      'https://cdn.example.com/v.mp4',
    ]);
  });
});
