import {
  cleanPhotoDescription,
  decodeMediaCursor,
  encodeMediaCursor,
  imageExtFor,
  isPdfRef,
  vendorCatalogueKey,
  vendorMediaKey,
} from './vendor-media.util.js';
import {
  cleanCatalogueRows,
  isProductSized,
  joinTextItems,
  looksLikePdf,
  pagesTextForPrompt,
  productNameForPagePhoto,
  rawChannels,
  unpackGrayscale1bpp,
} from './vendor-pdf.util.js';
import {
  bestFromSrcset,
  extractCatalogueLinks,
  extractPageImages,
  isPdfUrl,
  looksEmptyWithoutJs,
  pickCatalogueLinks,
} from './vendor-website.util.js';

describe('vendor media keys and cursors', () => {
  it('builds private vendor keys', () => {
    expect(vendorMediaKey('org-1', 'v-1', 'abc', 'jpg')).toBe('vendors/org-1/v-1/abc.jpg');
    expect(vendorCatalogueKey('org-1', 'v-1', 'abc', 'pdf')).toBe('vendors/org-1/v-1/catalogues/abc.pdf');
    expect(vendorMediaKey('org/1', 'v 1', 'a', 'png')).toBe('vendors/org_1/v_1/a.png');
  });
  it('picks a photo extension', () => {
    expect(imageExtFor('image/png')).toBe('png');
    expect(imageExtFor('image/webp')).toBe('webp');
    expect(imageExtFor('image/jpeg')).toBe('jpg');
  });
  it('round-trips a cursor and rejects junk', () => {
    const id = '0b5c7c1e-8a2d-4c1f-9a51-2d0e4c9b7a11';
    const c = encodeMediaCursor(new Date('2026-11-04T10:00:00Z'), id);
    expect(decodeMediaCursor(c)).toEqual({ c: '2026-11-04T10:00:00.000Z', id });
    expect(decodeMediaCursor('not-a-cursor')).toBeNull();
    expect(decodeMediaCursor(null)).toBeNull();
  });
  it('keeps the microsecond time Postgres prints (created_at::text) in the cursor', () => {
    const id = '0b5c7c1e-8a2d-4c1f-9a51-2d0e4c9b7a11';
    const c = encodeMediaCursor('2026-11-04 10:00:00.123456+00', id);
    expect(decodeMediaCursor(c)).toEqual({ c: '2026-11-04 10:00:00.123456+00', id });
    const bad = Buffer.from(JSON.stringify({ c: 'yesterday', id }), 'utf8').toString('base64url');
    expect(decodeMediaCursor(bad)).toBeNull();
  });
  it('detects PDF refs', () => {
    expect(isPdfRef({ mimeType: 'application/pdf' })).toBe(true);
    expect(isPdfRef({ fileName: 'Rates.PDF' })).toBe(true);
    expect(isPdfRef({ storageKey: 'inbound/o/x.pdf' })).toBe(true);
    expect(isPdfRef({ mimeType: 'image/jpeg', fileName: 'a.jpg' })).toBe(false);
  });
  it('cleans a photo description and drops phone numbers', () => {
    const d = cleanPhotoDescription({
      productName: '  Statuario  call +91 98290 12345 ',
      caption: 'White slab with grey veins',
      tags: ['White', 'white', 'grey veins', 'x', 9],
    });
    expect(d.productName).toBe('Statuario call');
    expect(d.caption).toBe('White slab with grey veins');
    expect(d.tags).toEqual(['white', 'grey veins']);
    expect(cleanPhotoDescription(null)).toEqual({ productName: null, caption: null, tags: [] });
  });
});

describe('vendor PDF helpers', () => {
  it('reads pdfjs image kinds', () => {
    expect(rawChannels({ width: 2, height: 2, kind: 3, data: new Uint8Array(16) })).toBe(4);
    expect(rawChannels({ width: 2, height: 2, kind: 2, data: new Uint8Array(12) })).toBe(3);
    expect(rawChannels({ width: 9, height: 2, kind: 1, data: new Uint8Array(4) })).toBe(1);
    expect(rawChannels({ width: 2, height: 2, data: new Uint8Array(12) })).toBe(3);
    expect(rawChannels({ width: 2, height: 2, kind: 2, data: new Uint8Array(5) })).toBeNull();
    expect(rawChannels({ width: 0, height: 2, data: new Uint8Array(0) })).toBeNull();
  });
  it('unpacks 1-bit rows padded to a byte', () => {
    const out = unpackGrayscale1bpp(new Uint8Array([0b10100000, 0b01000000]), 3, 2);
    expect([...out]).toEqual([255, 0, 255, 0, 255, 0]);
  });
  it('keeps only product-sized photos', () => {
    expect(isProductSized(300, 300)).toBe(true);
    expect(isProductSized(1200, 299)).toBe(false);
    expect(isProductSized(null, 500)).toBe(false);
    expect(isProductSized(345, 10000)).toBe(false);
    expect(isProductSized(400, 2400)).toBe(true);
  });
  it('joins text items into lines', () => {
    expect(
      joinTextItems([
        { str: 'Alaska', hasEOL: false },
        { str: 'Gold', hasEOL: true },
        { str: 'Rs 120 / sqft', hasEOL: true },
      ]),
    ).toBe('Alaska Gold\nRs 120 / sqft');
  });
  it('detects PDF bytes', () => {
    expect(looksLikePdf(Buffer.from('%PDF-1.7\n...'))).toBe(true);
    expect(looksLikePdf(Buffer.from('<html>'))).toBe(false);
    expect(looksLikePdf(null)).toBe(false);
  });
  it('cleans catalogue rows', () => {
    const rows = cleanCatalogueRows(
      {
        rows: [
          { name: ' Alaska Gold ', rate: '120', rateUnit: 'sqft', page: 2 },
          { name: 'alaska gold', page: 2 },
          { name: 'Kashmir White', page: 99 },
          { name: '' },
          { name: 'X' },
        ],
      },
      { maxPage: 10 },
    );
    expect(rows.map((r) => [r.name, r.page])).toEqual([
      ['Alaska Gold', 2],
      ['Kashmir White', null],
    ]);
    expect(rows[0].rate).toBe('120');
  });
  it('labels page photos with the page product', () => {
    const rows = [
      { name: 'A', page: 1 },
      { name: 'B', page: 2 },
      { name: 'C', page: 2 },
      { name: 'D', page: 3 },
      { name: 'E', page: 3 },
    ];
    expect(productNameForPagePhoto(rows, 1, 0, 3)).toBe('A');
    expect(productNameForPagePhoto(rows, 2, 1, 2)).toBe('C');
    expect(productNameForPagePhoto(rows, 3, 0, 5)).toBeNull();
    expect(productNameForPagePhoto(rows, 4, 0, 1)).toBeNull();
  });
  it('caps prompt text', () => {
    const text = pagesTextForPrompt(
      [
        { page: 1, text: 'a'.repeat(50) },
        { page: 2, text: 'b'.repeat(50) },
      ],
      80,
    );
    expect(text).toContain('--- Page 1 ---');
    expect(text).not.toContain('--- Page 2 ---');
  });
});

describe('vendor website helpers', () => {
  it('finds catalogue links in a chat message', () => {
    const links = extractCatalogueLinks(
      'Catalogue: https://rolexmarbles.com/products. Chat https://wa.me/919800000000 map https://maps.app.goo.gl/x and www.example.com/x',
    );
    expect(links).toEqual(['https://rolexmarbles.com/products']);
    expect(extractCatalogueLinks('https://a.com/1 https://b.com/2 https://c.com/3', 2)).toHaveLength(2);
    expect(extractCatalogueLinks(null)).toEqual([]);
  });
  it('spots PDF links', () => {
    expect(isPdfUrl('https://a.com/files/Rates.pdf')).toBe(true);
    expect(isPdfUrl('https://a.com/rates')).toBe(false);
  });
  it('takes the largest srcset image', () => {
    expect(bestFromSrcset('a.jpg 320w, b.jpg 1200w, c.jpg 640w')).toBe('b.jpg');
    expect(bestFromSrcset(undefined)).toBeNull();
  });
  it('extracts product-sized page images', () => {
    const html = `<html><head><meta property="og:image" content="/og.jpg"></head><body>
      <img src="/logo.png" width="120" height="40" alt="Logo">
      <img data-src="/p/alaska.jpg" alt="Alaska Gold">
      <img src="/tiny.jpg" width="100" height="100">
      <img src="data:image/png;base64,xx">
      <a href="/big/kashmir.webp">Kashmir</a>
    </body></html>`;
    const imgs = extractPageImages(html, 'https://shop.example.com/', 300).map((i) => i.url);
    expect(imgs).toEqual([
      'https://shop.example.com/og.jpg',
      'https://shop.example.com/p/alaska.jpg',
      'https://shop.example.com/big/kashmir.webp',
    ]);
  });
  it('picks product pages first, same site only', () => {
    const html = `<a href="/about">About</a><a href="/products/marble">Marble range</a>
      <a href="https://other.com/products">Other</a><a href="/contact">Contact</a><a href="/gallery">Gallery</a>`;
    const links = pickCatalogueLinks(html, 'https://shop.example.com/', 2);
    expect(links).toEqual(['https://shop.example.com/products/marble', 'https://shop.example.com/gallery']);
  });
  it('knows an empty page', () => {
    expect(looksEmptyWithoutJs('Loading', 0)).toBe(true);
    expect(looksEmptyWithoutJs('Loading', 2)).toBe(false);
  });
});
