import { buildStagePromptBlock } from './stage-prompt.util';
import { buildPreferredProductsBlock } from './preferred-products.util';

describe('stage prompt block (§10bc)', () => {
  it('names the stage and carries its AI instructions', () => {
    expect(
      buildStagePromptBlock({
        name: 'Negotiation',
        aiInstructions: '  Confirm quantity, then share the quote.  ',
      }),
    ).toBe(
      '[CURRENT STAGE: Negotiation]\nWhat to do in this stage:\nConfirm quantity, then share the quote.\n',
    );
  });

  it('is just the stage name without instructions, and empty without a stage', () => {
    expect(buildStagePromptBlock({ name: 'Contacted', aiInstructions: null })).toBe(
      '[CURRENT STAGE: Contacted]\n',
    );
    expect(buildStagePromptBlock(undefined)).toBe('');
  });
});

describe('preferred products block (§10bc)', () => {
  it('is empty without ids and dedupes ids', () => {
    expect(buildPreferredProductsBlock([])).toBe('');
    expect(buildPreferredProductsBlock(['a', 'b', 'a'])).toContain(
      'Preferred product ids: [a, b]',
    );
  });
});
