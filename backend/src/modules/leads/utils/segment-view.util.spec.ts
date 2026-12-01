import { buildSegmentView } from './segment-view.util';

describe('buildSegmentView', () => {
  it('is null without a type', () => {
    expect(buildSegmentView({ id: null, status: null, source: null, meta: {} })).toBeNull();
  });

  it('a confirmed AI type: no review, confidence and evidence from meta', () => {
    const v = buildSegmentView({
      id: 's1', slug: 'dealer', label: 'Dealer', status: null, source: 'ai',
      meta: { segment: { confidence: 0.9, evidence: 'meri shop hai', candidate: { slug: 'x', confidence: 0.5, at: 't', runs: 1 } } },
    });
    expect(v).toMatchObject({ review: null, needsReview: false, confidence: 0.9, evidence: 'meri shop hai', source: 'ai', aiSuggestion: null });
    expect(v?.candidate?.slug).toBe('x');
  });

  it('provisional wins over a conflict for the review flag; conflict carries the AI suggestion', () => {
    const conflict = { aiSlug: 'dealer', aiSegmentId: 'sd', aiConfidence: 0.8, humanSignal: 'label:Type: Vendor', humanSlug: 'suplier', evidence: 'q', at: 'now' };
    expect(buildSegmentView({ id: 's1', status: 'provisional', source: null, meta: { segment: { conflict } } })?.review).toBe('provisional');
    const v = buildSegmentView({ id: 's1', status: null, source: 'human', meta: { segment: { conflict, lastError: { at: 'e', message: 'm' } } }, aiSuggestionLabel: 'Dealer' });
    expect(v).toMatchObject({
      review: 'conflict',
      needsReview: true,
      aiSuggestion: { slug: 'dealer', segmentId: 'sd', label: 'Dealer', confidence: 0.8, evidence: 'q', at: 'now' },
      lastCheckFailedAt: 'e',
    });
  });
});
