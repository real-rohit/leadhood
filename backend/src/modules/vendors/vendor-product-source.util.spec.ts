import {
  cleanProductIds,
  productIdsOfMessage,
  productPhotoKeysOfContent,
} from './vendor-product-source.util.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const ORG = '33333333-3333-4333-8333-333333333333';

describe('vendor-product-source.util', () => {
  it('cleanProductIds keeps unique uuids only', () => {
    expect(cleanProductIds([A, ` ${A} `, 'nope', 5, B])).toEqual([A, B]);
    expect(cleanProductIds('x')).toEqual([]);
    expect(cleanProductIds(Array.from({ length: 30 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`))).toHaveLength(20);
  });

  it('productIdsOfMessage reads productIds and catalog cards', () => {
    expect(productIdsOfMessage({ productIds: [A] })).toEqual([A]);
    expect(productIdsOfMessage({ commerce: { products: [{ id: B }, { id: A }] }, productIds: [A] })).toEqual([A, B]);
    expect(productIdsOfMessage(null)).toEqual([]);
    expect(productIdsOfMessage({ productIds: 'x' })).toEqual([]);
  });

  it('productPhotoKeysOfContent finds our product photo keys in sent content', () => {
    const content = JSON.stringify({
      message: 'Statuario',
      images: [
        { key: `products/${ORG}/p1/photo-a.jpg` },
        `https://media.example.com/products/${ORG}/p2/photo-b.webp?X-Amz-Signature=abc`,
        `https://media.example.com/products/other-org/p3/x.jpg`,
      ],
    });
    expect(productPhotoKeysOfContent(ORG, content)).toEqual([
      `products/${ORG}/p1/photo-a.jpg`,
      `products/${ORG}/p2/photo-b.webp`,
    ]);
    expect(productPhotoKeysOfContent(ORG, 'hello')).toEqual([]);
    expect(productPhotoKeysOfContent(ORG, null)).toEqual([]);
  });
});
