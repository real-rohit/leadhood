import {
  ruleReviewInputError,
  ruleReviewOffIds,
  targetChangedSinceProposal,
} from './rule-review.util.js';

describe('ruleReviewInputError', () => {
  it('accepts each action with what it needs', () => {
    expect(
      ruleReviewInputError({
        action: 'create',
        proposedRule: 'Never quote below floor',
      }),
    ).toBeNull();
    expect(
      ruleReviewInputError({
        action: 'update',
        proposedRule: 'x',
        targetRuleId: 'r1',
      }),
    ).toBeNull();
    expect(
      ruleReviewInputError({
        action: 'merge',
        proposedRule: 'x',
        targetRuleId: 'r1',
        mergeRuleIds: ['r2'],
      }),
    ).toBeNull();
    expect(
      ruleReviewInputError({ action: 'deactivate', targetRuleId: 'r1' }),
    ).toBeNull();
  });

  it('rejects an unknown action, missing text or missing target', () => {
    expect(ruleReviewInputError({ action: 'delete' })).toMatch(/action/);
    expect(
      ruleReviewInputError({ action: 'create', proposedRule: '  ' }),
    ).toMatch(/proposedRule/);
    expect(
      ruleReviewInputError({ action: 'update', proposedRule: 'x' }),
    ).toMatch(/targetRuleId/);
  });

  it('a merge must fold in at least one other rule', () => {
    expect(
      ruleReviewInputError({
        action: 'merge',
        proposedRule: 'x',
        targetRuleId: 'r1',
      }),
    ).toMatch(/mergeRuleIds/);
    expect(
      ruleReviewInputError({
        action: 'merge',
        proposedRule: 'x',
        targetRuleId: 'r1',
        mergeRuleIds: ['r1'],
      }),
    ).toMatch(/mergeRuleIds/);
  });

  it('audience must be all | domestic | international', () => {
    expect(
      ruleReviewInputError({
        action: 'create',
        proposedRule: 'x',
        audience: 'domestic',
      }),
    ).toBeNull();
    expect(
      ruleReviewInputError({
        action: 'create',
        proposedRule: 'x',
        audience: 'export',
      }),
    ).toMatch(/audience/);
  });
});

describe('ruleReviewOffIds', () => {
  it('merge switches off the folded rules, never the target', () => {
    expect(ruleReviewOffIds('merge', 'r1', ['r2', 'r1', 'r3', 'r2'])).toEqual([
      'r2',
      'r3',
    ]);
  });
  it('deactivate switches off the target and the extras', () => {
    expect(ruleReviewOffIds('deactivate', 'r1', ['r2'])).toEqual(['r1', 'r2']);
  });
  it('create / update switch nothing off', () => {
    expect(ruleReviewOffIds('update', 'r1', ['r2'])).toEqual([]);
    expect(ruleReviewOffIds('create', null, null)).toEqual([]);
  });
});

describe('targetChangedSinceProposal', () => {
  it('flags a rule edited after the proposal; old proposals without a snapshot pass', () => {
    expect(
      targetChangedSinceProposal('Reply in Hindi', 'Reply in Hindi '),
    ).toBe(false);
    expect(
      targetChangedSinceProposal('Reply in Hindi', 'Reply in English'),
    ).toBe(true);
    expect(targetChangedSinceProposal(undefined, 'anything')).toBe(false);
  });
});
