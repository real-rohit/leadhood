import {
  clampSyncIntervalMinutes,
  DEFAULT_SYNC_INTERVAL_MINUTES,
  MAX_PRODUCT_VECTOR_DISTANCE,
} from './product-embed.constants.js';
import {
  padEmbeddingToStorageDims,
  PRODUCT_EMBEDDING_STORAGE_DIMS,
  isMultimodalEmbeddingConfigured,
  parseDataUrl,
} from '../ai/utils/multimodal-embedding.util.js';

describe('product-embed.constants', () => {
  it('clamps sync interval to 15–1440', () => {
    expect(clampSyncIntervalMinutes(30)).toBe(30);
    expect(clampSyncIntervalMinutes(5)).toBe(15);
    expect(clampSyncIntervalMinutes(99999)).toBe(1440);
    expect(clampSyncIntervalMinutes('abc')).toBe(DEFAULT_SYNC_INTERVAL_MINUTES);
  });

  it('exports a sane vector distance cutoff', () => {
    expect(MAX_PRODUCT_VECTOR_DISTANCE).toBeGreaterThan(0);
    expect(MAX_PRODUCT_VECTOR_DISTANCE).toBeLessThan(1);
  });
});

describe('multimodal-embedding.util', () => {
  it('pads short vectors to storage dims', () => {
    const padded = padEmbeddingToStorageDims([0.1, 0.2, 0.3]);
    expect(padded).toHaveLength(PRODUCT_EMBEDDING_STORAGE_DIMS);
    expect(padded[0]).toBe(0.1);
    expect(padded[2]).toBe(0.3);
    expect(padded[3]).toBe(0);
  });

  it('passes through 3072-d Gemini vectors unchanged', () => {
    const full = new Array(PRODUCT_EMBEDDING_STORAGE_DIMS).fill(0.5);
    expect(padEmbeddingToStorageDims(full)).toBe(full);
  });

  it('parses data URLs', () => {
    const parsed = parseDataUrl('data:image/jpeg;base64,abc123');
    expect(parsed).toEqual({ mimeType: 'image/jpeg', base64: 'abc123' });
  });

  it('reports multimodal env hint from Gemini keys', () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.AI_API_KEY;
    expect(isMultimodalEmbeddingConfigured()).toBe(false);
    process.env.GEMINI_API_KEY = 'test-key';
    expect(isMultimodalEmbeddingConfigured()).toBe(true);
    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  });
});
