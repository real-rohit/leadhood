import { resolveSegmentClassificationAction } from './resolve-segment-classification-action.util.js';

describe('resolveSegmentClassificationAction', () => {
  it('auto-applies at or above the auto-apply threshold (0.8 default)', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: null,
      nextSlug: 'home_buyer',
      confidence: 0.8,
    });
    expect(result).toEqual({
      action: 'auto_apply',
      segmentSlug: 'home_buyer',
      needsReview: false,
      reason: expect.stringContaining('auto-applying'),
    });
  });

  it('applies provisionally and flags for review between the provisional and auto-apply thresholds', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: 'home_buyer',
      nextSlug: 'dealer',
      confidence: 0.65,
    });
    expect(result.action).toBe('provisional');
    expect(result.segmentSlug).toBe('dealer');
    expect(result.needsReview).toBe(true);
  });

  it('keeps the existing segment and asks a clarifying question below the provisional threshold', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: 'home_buyer',
      nextSlug: 'dealer',
      confidence: 0.3,
    });
    expect(result).toEqual({
      action: 'ask_clarifying',
      segmentSlug: 'home_buyer',
      needsReview: false,
      reason: expect.stringContaining('< 0.5'),
    });
  });

  it('asks a clarifying question with no segment written when there is no existing segment and confidence is low', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: null,
      nextSlug: 'dealer',
      confidence: 0.2,
    });
    expect(result.action).toBe('ask_clarifying');
    expect(result.segmentSlug).toBeNull();
  });

  it('is a no-op when the classifier returns the same segment as current', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: 'home_buyer',
      nextSlug: 'home_buyer',
      confidence: 0.95,
    });
    expect(result.action).toBe('no_change');
    expect(result.segmentSlug).toBe('home_buyer');
  });

  it('keeps the current segment (no_change) when the classifier returns null and one exists', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: 'home_buyer',
      nextSlug: null,
      confidence: 0,
    });
    expect(result).toEqual({
      action: 'no_change',
      segmentSlug: 'home_buyer',
      needsReview: false,
      reason: expect.stringContaining('keeping the existing'),
    });
  });

  it('asks a clarifying question when there is no current segment and the classifier returns null', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: null,
      nextSlug: null,
      confidence: 0,
    });
    expect(result.action).toBe('ask_clarifying');
    expect(result.segmentSlug).toBeNull();
  });

  it('respects custom thresholds', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: null,
      nextSlug: 'dealer',
      confidence: 0.6,
      autoApplyThreshold: 0.9,
      provisionalThreshold: 0.4,
    });
    expect(result.action).toBe('provisional');
  });

  it('treats a non-finite confidence as 0', () => {
    const result = resolveSegmentClassificationAction({
      currentSlug: 'home_buyer',
      nextSlug: 'dealer',
      confidence: NaN,
    });
    expect(result.action).toBe('ask_clarifying');
    expect(result.segmentSlug).toBe('home_buyer');
  });
});
