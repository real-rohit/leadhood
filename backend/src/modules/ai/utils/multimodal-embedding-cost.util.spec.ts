import {
  embeddingCostUsd,
  parseGeminiEmbeddingUsage,
  ESTIMATED_TOKENS_PER_IMAGE,
} from './multimodal-embedding.util.js';

describe('gemini-embedding-2 cost (§10af)', () => {
  it('reads per-modality tokens from usageMetadata (real response shape)', () => {
    const data = {
      embedding: { values: [0.1] },
      usageMetadata: { promptTokenCount: 3, promptTokenDetails: [{ modality: 'TEXT', tokenCount: 3 }] },
    };
    expect(parseGeminiEmbeddingUsage(data, { text: 'white marble slab', imageCount: 0 })).toEqual({
      textTokens: 3,
      imageTokens: 0,
      audioTokens: 0,
      videoTokens: 0,
    });
  });

  it('splits a product-photo embed into image + text tokens', () => {
    const data = {
      usageMetadata: {
        promptTokenCount: 270,
        promptTokenDetails: [
          { modality: 'IMAGE', tokenCount: 258 },
          { modality: 'TEXT', tokenCount: 12 },
        ],
      },
    };
    const usage = parseGeminiEmbeddingUsage(data, { text: 'x', imageCount: 1 });
    expect(usage).toEqual({ textTokens: 12, imageTokens: 258, audioTokens: 0, videoTokens: 0 });
    // 258 image tokens at $0.45/1M ≈ $0.00012 per photo — matches Google's published per-image figure.
    expect(embeddingCostUsd(usage)).toBeCloseTo((258 * 0.45 + 12 * 0.2) / 1e6, 12);
  });

  it('never silently returns $0: estimates from what was sent when usage is missing', () => {
    const usage = parseGeminiEmbeddingUsage({ embedding: { values: [1] } }, { text: 'a'.repeat(40), imageCount: 1 });
    expect(usage).toEqual({ textTokens: 10, imageTokens: ESTIMATED_TOKENS_PER_IMAGE, audioTokens: 0, videoTokens: 0 });
    expect(embeddingCostUsd(usage)).toBeGreaterThan(0);
  });

  it('uses promptTokenCount as text when there is no per-modality breakdown and no image', () => {
    expect(parseGeminiEmbeddingUsage({ usageMetadata: { promptTokenCount: 7 } }, { text: 'hi', imageCount: 0 }).textTokens).toBe(7);
  });

  it('prices audio and video at their own rates', () => {
    expect(embeddingCostUsd({ textTokens: 0, imageTokens: 0, audioTokens: 1_000_000, videoTokens: 0 })).toBeCloseTo(6.5);
    expect(embeddingCostUsd({ textTokens: 0, imageTokens: 0, audioTokens: 0, videoTokens: 1_000_000 })).toBeCloseTo(12);
  });
});
