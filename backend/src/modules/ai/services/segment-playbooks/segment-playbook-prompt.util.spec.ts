import {
  buildSegmentPlaybookPromptBlock,
  MAX_SEGMENT_GUIDANCE_CHARS,
} from './segment-playbook-prompt.util';

describe('buildSegmentPlaybookPromptBlock', () => {
  it('is empty without a classified segment', () => {
    expect(buildSegmentPlaybookPromptBlock(null)).toBe('');
    expect(
      buildSegmentPlaybookPromptBlock({ label: '  ', toneGuidance: 'x' }),
    ).toBe('');
  });

  it('includes the label and the guidance verbatim', () => {
    const block = buildSegmentPlaybookPromptBlock({
      label: 'Builder',
      toneGuidance: ' Ask project size. ',
    });
    expect(block).toContain('[CUSTOMER TYPE: Builder]');
    expect(block).toContain('Ask project size.');
  });

  it('names the type even when there is no guidance', () => {
    expect(
      buildSegmentPlaybookPromptBlock({ label: 'Dealer', toneGuidance: null }),
    ).toBe(
      '[CUSTOMER TYPE: Dealer]\nThis customer is classified as "Dealer".\n',
    );
  });

  it('a provisional type says "likely, not confirmed" and hedges the guidance', () => {
    const block = buildSegmentPlaybookPromptBlock(
      { label: 'Dealer', toneGuidance: 'Offer dealer rates.' },
      { provisional: true, provisionalMode: 'sell' },
    );
    expect(block).toContain('[CUSTOMER TYPE: Dealer — likely, not confirmed]');
    expect(block).toContain('probably a "Dealer" but it is not confirmed');
    expect(block).toContain('confirm it with one natural question');
    expect(block).toContain('Offer dealer rates.');
    expect(block).not.toContain('classified as');
  });

  it('a provisional collect / ignore type gets no guidance (its script never reaches a sales reply)', () => {
    const block = buildSegmentPlaybookPromptBlock(
      { label: 'Vendor', toneGuidance: 'Ask what they supply.' },
      { provisional: true, provisionalMode: 'collect' },
    );
    expect(block).toBe('[CUSTOMER TYPE: Vendor — likely, not confirmed]\nThis customer is probably a "Vendor" but it is not confirmed.\n');
  });

  it('a confirmed type is unchanged by the options', () => {
    expect(buildSegmentPlaybookPromptBlock({ label: 'Dealer', toneGuidance: 'x' }, { provisional: false })).toBe(
      buildSegmentPlaybookPromptBlock({ label: 'Dealer', toneGuidance: 'x' }),
    );
  });

  it('truncates oversized guidance', () => {
    const block = buildSegmentPlaybookPromptBlock({
      label: 'X',
      toneGuidance: 'a'.repeat(MAX_SEGMENT_GUIDANCE_CHARS + 50),
    });
    expect(block).toContain('[…guidance truncated]');
    expect(block.length).toBeLessThan(MAX_SEGMENT_GUIDANCE_CHARS + 300);
  });
});
