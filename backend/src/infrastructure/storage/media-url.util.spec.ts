import {
  extractStorageKeyFromUrl,
  hydrateMediaContentForClient,
  inferOutboundDocumentMediaType,
  inferOutboundMediaType,
  isLikelyStorageKey,
  isTransientInboundMediaUrl,
  normalizeMediaContentForPersistence,
  normalizeMessageMediaMetadata,
  resolveOutboundMediaRef,
} from './media-url.util.js';

describe('media-url.util', () => {
  const getPublicUrl = (key: string) => `https://s3.example.com/${key}`;

  it('detects storage keys', () => {
    expect(isLikelyStorageKey('inbound/org/conv/file.jpg')).toBe(true);
    expect(isLikelyStorageKey('ops/org/form/file.jpg')).toBe(true);
    expect(isLikelyStorageKey('https://cdn.example/x.jpg')).toBe(false);
  });

  it('treats WhatsApp CDN URLs as transient', () => {
    expect(
      isTransientInboundMediaUrl(
        'https://mmg.whatsapp.net/o1/v/t24/f2/m239/abc.jpg',
      ),
    ).toBe(true);
    expect(isTransientInboundMediaUrl('https://cdn.example.com/x.jpg')).toBe(
      false,
    );
  });

  it('extracts keys from proxy and S3 URLs', () => {
    expect(
      extractStorageKeyFromUrl(
        'https://api.chopati.in/api/storage/media/inbound/o/c/a.jpg',
      ),
    ).toBe('inbound/o/c/a.jpg');

    expect(
      extractStorageKeyFromUrl(
        'https://s3.chopati.in/ai-crm-media/outbound/o/c/b.jpg',
      ),
    ).toBe('outbound/o/c/b.jpg');

    expect(extractStorageKeyFromUrl('inbound/o/c/c.jpg')).toBe(
      'inbound/o/c/c.jpg',
    );
  });

  it('resolves outbound refs from key', () => {
    const resolved = resolveOutboundMediaRef(
      { key: 'outbound/o/c/x.jpg', caption: 'hi' },
      getPublicUrl,
    );
    expect(resolved).toEqual({
      url: 'https://s3.example.com/outbound/o/c/x.jpg',
      caption: 'hi',
      key: 'outbound/o/c/x.jpg',
      fileName: undefined,
    });
  });

  it('normalizes content JSON to keys', () => {
    const input = JSON.stringify({
      message: 'hello',
      images: [
        {
          url: 'https://s3.chopati.in/bucket/outbound/o/c/x.jpg',
          caption: 'cap',
        },
      ],
      documents: [],
    });
    const { content, changed } = normalizeMediaContentForPersistence(input);
    expect(changed).toBe(true);
    expect(JSON.parse(content)).toEqual({
      message: 'hello',
      images: [{ key: 'outbound/o/c/x.jpg', caption: 'cap' }],
      documents: [],
    });
  });

  it('strips managed mediaUrl when storageKey present', () => {
    const { metadata, changed } = normalizeMessageMediaMetadata({
      storageKey: 'inbound/o/c/a.jpg',
      mediaUrl: 'https://api.chopati.in/api/storage/media/inbound/o/c/a.jpg',
      mediaType: 'image',
    });
    expect(changed).toBe(true);
    expect(metadata.storageKey).toBe('inbound/o/c/a.jpg');
    expect(metadata.mediaUrl).toBeUndefined();
  });

  it('keeps mediaUrl on ingest failure', () => {
    const { metadata, changed } = normalizeMessageMediaMetadata({
      mediaUrl: 'https://lookaside.fbsbx.com/x.jpg',
      mediaIngestFailed: true,
      mediaType: 'image',
    });
    expect(changed).toBe(false);
    expect(metadata.mediaUrl).toBe('https://lookaside.fbsbx.com/x.jpg');
  });

  it('hydrates content keys to client URLs', () => {
    const content = JSON.stringify({
      message: 'hi',
      images: [{ key: 'outbound/o/c/x.jpg', caption: 'c' }],
    });
    const hydrated = hydrateMediaContentForClient(content, getPublicUrl);
    expect(JSON.parse(hydrated)).toEqual({
      message: 'hi',
      images: [
        {
          key: 'outbound/o/c/x.jpg',
          url: 'https://s3.example.com/outbound/o/c/x.jpg',
          caption: 'c',
        },
      ],
    });
  });

  it('infers outbound mediaType from URL extension', () => {
    expect(
      inferOutboundMediaType('https://cdn.example.com/lot.mp4'),
    ).toBe('video');
    expect(
      inferOutboundMediaType('https://cdn.example.com/lot.mov?x=1'),
    ).toBe('video');
    expect(
      inferOutboundMediaType('https://cdn.example.com/slab.jpg'),
    ).toBe('image');
    expect(
      inferOutboundDocumentMediaType('https://cdn.example.com/lot.mp4'),
    ).toBe('video');
    expect(
      inferOutboundDocumentMediaType('https://cdn.example.com/quote.pdf'),
    ).toBe('document');
  });
});
