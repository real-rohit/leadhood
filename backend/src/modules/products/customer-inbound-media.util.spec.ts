import {
  extractInboundCustomerImages,
  isImageOnlyCustomerContent,
} from './customer-inbound-media.util.js';

describe('customer-inbound-media.util', () => {
  it('extracts image refs from customer message metadata', () => {
    const refs = extractInboundCustomerImages([
      {
        senderType: 'customer',
        content: '[Image]',
        metadata: {
          mediaType: 'image',
          storageKey: 'inbound/org/abc.jpg',
          mimeType: 'image/jpeg',
        },
      },
      {
        senderType: 'customer',
        content: 'yeh wala',
        metadata: {
          mediaType: 'image',
          mediaUrl: 'https://cdn.example.com/slab.png',
        },
      },
      {
        senderType: 'user',
        content: 'ok',
        metadata: { mediaType: 'image', mediaUrl: 'https://ignore.me/x.jpg' },
      },
    ]);
    expect(refs).toHaveLength(2);
    expect(refs[0].storageKey).toBe('inbound/org/abc.jpg');
    expect(refs[1].url).toContain('slab.png');
  });

  it('detects image-only content', () => {
    expect(isImageOnlyCustomerContent('[Image]')).toBe(true);
    expect(isImageOnlyCustomerContent('galala')).toBe(false);
  });
});
