import {
  buildProductMedia,
  capOutboundProductMedia,
  mediaMatchKey,
  pickMediaNamedInReply,
  pickProductsForReply,
  varietyMatchesQuery,
  varietyName,
} from './product-share.util.js';
import {
  DEFAULT_PRODUCT_SHARING,
  resolveProductSharingSettings,
} from './product-sharing-settings.util.js';

const lot = (name: string, n: number, video = false) => ({
  id: `${name}-${n}`,
  name: `${name} (Italian Marble - Block ${n})`,
  images: [`https://m/${name}-${n}.jpg`],
  videos: video ? [`https://m/${name}-${n}.mp4`] : [],
});

describe('product sharing settings', () => {
  it('fills defaults and clamps ranges', () => {
    expect(resolveProductSharingSettings(undefined)).toEqual(DEFAULT_PRODUCT_SHARING);
    const s = resolveProductSharingSettings({ productsPerReply: 99, resendAfterDays: 0, sendVideos: false });
    expect(s.productsPerReply).toBe(5);
    expect(s.resendAfterDays).toBe(1);
    expect(s.sendVideos).toBe(false);
  });
});

describe('variety names and exact matching', () => {
  it('takes the variety from the lot name', () => {
    expect(varietyName('Statuario (Italian Marble - Block 210)')).toBe('Statuario');
    expect(varietyName('Bianco')).toBe('Bianco');
  });
  it('matches the asked name, tolerating small typos', () => {
    expect(varietyMatchesQuery('Statuario (Italian Marble - Block 1)', 'statuario')).toBe(true);
    expect(varietyMatchesQuery('Bottochino (Italian Marble - Block 210)', 'botticino')).toBe(true);
    expect(varietyMatchesQuery('Prada Gold (Granite - Block 7)', 'prada')).toBe(true);
    expect(varietyMatchesQuery('Statuario (Italian Marble - Block 1)', 'monte cristo')).toBe(false);
    expect(varietyMatchesQuery('White Marble (Indian - Block 2)', 'marble')).toBe(false);
  });
});

describe('picking products for a reply', () => {
  const items = [lot('Statuario', 1), lot('Statuario', 2), lot('Bianco', 1), lot('Statuario', 3), lot('Azul', 1)];

  it('shows different varieties first', () => {
    const picked = pickProductsForReply(items, DEFAULT_PRODUCT_SHARING);
    expect(picked.map((p) => p.id)).toEqual(['Statuario-1', 'Bianco-1', 'Azul-1']);
  });
  it('shows lots of one variety when the customer asked for it', () => {
    const picked = pickProductsForReply(items, DEFAULT_PRODUCT_SHARING, { focusVariety: 'Statuario' });
    expect(picked.map((p) => p.id)).toEqual(['Statuario-1', 'Statuario-2', 'Statuario-3']);
  });
  it('prefers lots this chat has not seen yet', () => {
    const sent = new Set([mediaMatchKey('https://m/Statuario-1.jpg')]);
    const picked = pickProductsForReply(items, DEFAULT_PRODUCT_SHARING, { alreadySent: sent });
    expect(picked[0].id).toBe('Statuario-2');
  });
  it('keeps the old flat behaviour when grouping is off', () => {
    const s = resolveProductSharingSettings({ groupByVariety: false });
    expect(pickProductsForReply(items, s).map((p) => p.id)).toEqual(['Statuario-1', 'Statuario-2', 'Bianco-1']);
  });
});

describe('media for a reply', () => {
  it('matches a stored key against the public URL', () => {
    expect(mediaMatchKey('https://media.ventaiq.in/products/o/p/a.jpg?x=1')).toBe('products/o/p/a.jpg');
    expect(mediaMatchKey('products/o/p/a.jpg')).toBe('products/o/p/a.jpg');
  });
  it('sends photo + video per product when videos are on', () => {
    const media = buildProductMedia([lot('Statuario', 1, true), lot('Bianco', 1)], DEFAULT_PRODUCT_SHARING);
    expect(media.map((m) => m.url)).toEqual([
      'https://m/Statuario-1.jpg',
      'https://m/Statuario-1.mp4',
      'https://m/Bianco-1.jpg',
    ]);
  });
  it('skips media already sent to this chat, and videos when turned off', () => {
    const s = resolveProductSharingSettings({ sendVideos: false });
    const media = buildProductMedia([lot('Statuario', 1, true)], s, new Set(['Statuario-1.jpg']));
    expect(media).toEqual([]);
  });
  it('falls back to one video when a product has no photo and videos are off', () => {
    const s = resolveProductSharingSettings({ sendVideos: false });
    const media = buildProductMedia([{ name: 'X', images: [], videos: ['https://m/x.mp4'] }], s);
    expect(media.map((m) => m.url)).toEqual(['https://m/x.mp4']);
  });
  it('caps attached media per product and per reply', () => {
    const attached = [
      { url: 'https://m/a1.jpg', caption: 'A' },
      { url: 'https://m/a2.jpg', caption: 'A' },
      { url: 'https://m/a.mp4', caption: 'A' },
      { url: 'https://m/b.jpg', caption: 'B' },
      { url: 'https://m/c.jpg', caption: 'C' },
      { url: 'https://m/d.jpg', caption: 'D' },
    ];
    expect(capOutboundProductMedia(attached, DEFAULT_PRODUCT_SHARING).map((m) => m.url)).toEqual([
      'https://m/a1.jpg',
      'https://m/a.mp4',
      'https://m/b.jpg',
      'https://m/c.jpg',
    ]);
  });
});

describe('pickMediaNamedInReply', () => {
  const media = [
    { url: 'https://m/pyramid.jpg', caption: 'Pyramid (Italian Marble - Block 5/601)' },
    { url: 'https://m/pyramid.mp4', caption: 'Pyramid (Italian Marble - Block 5/601)' },
    { url: 'https://m/spain-a.jpg', caption: 'Spain White (Alaska Granite - Block 10/1039)' },
    { url: 'https://m/spain-b.jpg', caption: 'Spain White (Alaska Granite - Block 10/1040)' },
  ];

  it('keeps only the lot the reply names, not the first search hit', () => {
    const out = pickMediaNamedInReply(
      'Spain White (Block 10/1039) ₹125/sqft hai. Ye photo dekh lijiye',
      media,
    );
    expect(out.map((m) => m.url)).toEqual(['https://m/spain-a.jpg']);
  });

  it('falls back to the variety name when no lot number is given', () => {
    const out = pickMediaNamedInReply('Spain white sabse achha lagega', media);
    expect(out.map((m) => m.url)).toEqual(['https://m/spain-a.jpg', 'https://m/spain-b.jpg']);
  });

  it('orders by first mention in the reply', () => {
    const out = pickMediaNamedInReply('Spain White ya Pyramid, dono dekh lo', media);
    expect(out[0].url).toBe('https://m/spain-a.jpg');
    expect(out.at(-1)!.url).toBe('https://m/pyramid.mp4');
  });

  it('returns nothing when the reply names none of them', () => {
    expect(pickMediaNamedInReply('Ye photo dekh lijiye', media)).toEqual([]);
  });

  it('does not match a lot number inside a longer one', () => {
    expect(pickMediaNamedInReply('Block 15/6012 dekh lo', media)).toEqual([]);
  });
});
