import {
  buildSegmentClassificationPromptBlock,
  buildSegmentsClassificationPrompt,
} from './build-segment-classification-prompt.util.js';

describe('buildSegmentClassificationPromptBlock', () => {
  it('renders exactly the current description-only line when there is no criteria', () => {
    const block = buildSegmentClassificationPromptBlock({
      slug: 'home_buyer',
      label: 'Home Buyer',
      description: 'Buying for personal home use',
    });
    expect(block).toBe('- home_buyer (Home Buyer): Buying for personal home use');
  });

  it('falls back to "No description" when description is missing, matching current live behavior', () => {
    const block = buildSegmentClassificationPromptBlock({
      slug: 'home_buyer',
      label: 'Home Buyer',
      description: null,
    });
    expect(block).toBe('- home_buyer (Home Buyer): No description');
  });

  it('renders an empty criteria object identically to no criteria', () => {
    const block = buildSegmentClassificationPromptBlock({
      slug: 'home_buyer',
      label: 'Home Buyer',
      description: 'Buying for personal home use',
      classificationCriteria: {},
    });
    expect(block).toBe('- home_buyer (Home Buyer): Buying for personal home use');
  });

  it('appends key signals, example quotes, and distinguishing guidance when present', () => {
    const block = buildSegmentClassificationPromptBlock({
      slug: 'dealer',
      label: 'Dealer / Reseller',
      description: 'Buys in bulk to resell',
      classificationCriteria: {
        keySignals: ['asks for dealer price', 'mentions showroom or stockyard'],
        exampleQuotes: ['dealer rate kya hai', 'hum bulk me lete hai resale ke liye'],
        distinguishesFrom: 'Builder/Contractor buys bulk for a project, not for resale.',
      },
    });
    expect(block).toBe(
      [
        '- dealer (Dealer / Reseller): Buys in bulk to resell',
        '    Key signals: asks for dealer price; mentions showroom or stockyard',
        '    Example customer phrases: "dealer rate kya hai"; "hum bulk me lete hai resale ke liye"',
        '    Distinguish from other segments: Builder/Contractor buys bulk for a project, not for resale.',
      ].join('\n'),
    );
  });

  it('omits an empty keySignals/exampleQuotes array as absent, not as an empty line', () => {
    const block = buildSegmentClassificationPromptBlock({
      slug: 'home_buyer',
      label: 'Home Buyer',
      description: 'Personal use',
      classificationCriteria: { keySignals: [], exampleQuotes: [] },
    });
    expect(block).toBe('- home_buyer (Home Buyer): Personal use');
  });
});

describe('buildSegmentsClassificationPrompt', () => {
  it('joins multiple segment blocks with newlines, mixing criteria and non-criteria segments', () => {
    const prompt = buildSegmentsClassificationPrompt([
      { slug: 'home_buyer', label: 'Home Buyer', description: 'Personal use' },
      {
        slug: 'dealer',
        label: 'Dealer',
        description: 'Resells',
        classificationCriteria: { keySignals: ['dealer price'] },
      },
    ]);
    expect(prompt).toBe(
      [
        '- home_buyer (Home Buyer): Personal use',
        '- dealer (Dealer): Resells',
        '    Key signals: dealer price',
      ].join('\n'),
    );
  });

  it('returns an empty string for an empty segment list', () => {
    expect(buildSegmentsClassificationPrompt([])).toBe('');
  });
});
