import {
  DEFAULT_RULE_AUTO_APPROVE,
  cleanConflicts,
  ALWAYS_ON_RULE_CHAR_CAP,
  coreRuleCharsDelta,
  coreRuleCheck,
  coreRuleDelta,
  keywordSimilarity,
  mergeRuleImprovementPatch,
  resolveRuleImprovementSettings,
  ruleKeywords,
  shouldAutoApprove,
  replayRegressionsForDecision,
  type AutoApproveProposal,
  type RuleAutoApproveSettings,
  type RuleReplayResult,
} from './rule-improvement.util.js';

describe('resolveRuleImprovementSettings', () => {
  it('fills defaults: 25 core rules, auto-approve off for Tone updates', () => {
    expect(resolveRuleImprovementSettings({})).toEqual({
      maxCoreRules: 25,
      ruleReplayDailyCap: 10,
      ruleAutoApprove: DEFAULT_RULE_AUTO_APPROVE,
    });
    expect(resolveRuleImprovementSettings(null).ruleAutoApprove.enabled).toBe(false);
  });

  it('clamps bad values and drops unknown actions', () => {
    const s = resolveRuleImprovementSettings({
      maxCoreRules: -4,
      ruleAutoApprove: { enabled: 'yes', minFixRate: 3, dailyMax: 'x', actions: ['update', 'nuke'], categories: [' Tone ', 'Tone', ''] },
    });
    expect(s.maxCoreRules).toBe(1);
    expect(resolveRuleImprovementSettings({ ruleReplayDailyCap: 500 }).ruleReplayDailyCap).toBe(100);
    expect(s.ruleAutoApprove.enabled).toBe(false);
    expect(s.ruleAutoApprove.minFixRate).toBe(1);
    expect(s.ruleAutoApprove.dailyMax).toBe(3);
    expect(s.ruleAutoApprove.actions).toEqual(['update']);
    expect(s.ruleAutoApprove.categories).toEqual(['Tone']);
  });
});

describe('mergeRuleImprovementPatch', () => {
  it('changes only the fields sent', () => {
    const merged = mergeRuleImprovementPatch(
      { maxCoreRules: 30, ruleAutoApprove: { enabled: true, dailyMax: 5 } },
      { ruleAutoApprove: { minFixRate: 0.9, dailyMax: undefined } },
    );
    expect(merged.maxCoreRules).toBe(30);
    expect(mergeRuleImprovementPatch({ ruleReplayDailyCap: 4 }, {}).ruleReplayDailyCap).toBe(4);
    expect(mergeRuleImprovementPatch({}, { ruleReplayDailyCap: 25 }).ruleReplayDailyCap).toBe(25);
    expect(merged.ruleAutoApprove).toMatchObject({ enabled: true, dailyMax: 5, minFixRate: 0.9 });
  });
});

describe('coreRuleDelta / coreRuleCheck', () => {
  const core = { isCoreRule: true, isActive: true };
  const plain = { isCoreRule: false, isActive: true };

  it('create adds one only when always-on', () => {
    expect(coreRuleDelta({ action: 'create', isCoreRule: true })).toBe(1);
    expect(coreRuleDelta({ action: 'create' })).toBe(0);
  });

  it('update that turns a rule always-on adds one; keeping it core adds none', () => {
    expect(coreRuleDelta({ action: 'update', isCoreRule: true, target: plain })).toBe(1);
    expect(coreRuleDelta({ action: 'update', target: core })).toBe(0);
    expect(coreRuleDelta({ action: 'update', isCoreRule: false, target: core })).toBe(-1);
    // An inactive core target comes back on with approve.
    expect(coreRuleDelta({ action: 'update', target: { isCoreRule: true, isActive: false } })).toBe(1);
  });

  it('merge frees the slots of the core rules it switches off', () => {
    expect(coreRuleDelta({ action: 'merge', target: core, offRules: [core, core, plain] })).toBe(-2);
    expect(coreRuleDelta({ action: 'merge', isCoreRule: true, target: plain, offRules: [core] })).toBe(0);
    expect(coreRuleDelta({ action: 'deactivate', offRules: [core, plain] })).toBe(-1);
  });

  it('only a growing proposal can exceed the limit', () => {
    expect(coreRuleCheck(25, 25, 1).wouldExceed).toBe(true);
    expect(coreRuleCheck(24, 25, 1).wouldExceed).toBe(false);
    expect(coreRuleCheck(30, 25, 0).wouldExceed).toBe(false);
    expect(coreRuleCheck(30, 25, -1).wouldExceed).toBe(false);
  });

  it('R7: always-on text total is a warning, never a block', () => {
    const big = { isCoreRule: true, isActive: true, content: 'x'.repeat(3000) };
    expect(coreRuleCharsDelta({ action: 'create', isCoreRule: true, proposedText: ' abc ' })).toBe(3);
    expect(coreRuleCharsDelta({ action: 'create', proposedText: 'abc' })).toBe(0);
    expect(coreRuleCharsDelta({ action: 'update', target: big, proposedText: 'y'.repeat(100) })).toBe(-2900);
    expect(coreRuleCharsDelta({ action: 'update', isCoreRule: true, target: { ...big, isCoreRule: false }, proposedText: 'y'.repeat(100) })).toBe(100);
    expect(coreRuleCharsDelta({ action: 'merge', target: big, offRules: [big, { ...big, isCoreRule: false }], proposedText: 'z'.repeat(500) })).toBe(-5500);
    expect(coreRuleCharsDelta({ action: 'deactivate', offRules: [big] })).toBe(-3000);
    const over = coreRuleCheck(20, 25, 1, { total: 39_900, delta: 300 });
    expect(over).toMatchObject({ wouldExceed: false, chars: 39_900, charsDelta: 300, charCap: ALWAYS_ON_RULE_CHAR_CAP, overCharCap: true });
    expect(coreRuleCheck(20, 25, 0, { total: 41_000, delta: -500 }).overCharCap).toBe(false);
    expect(coreRuleCheck(20, 25, 1).overCharCap).toBeUndefined();
  });
});

describe('keywordSimilarity', () => {
  it('scores shared words over the smaller set, tags included', () => {
    const p = ruleKeywords('Never quote prices in USD to domestic customers');
    expect(keywordSimilarity(p, { ruleName: 'USD pricing', content: 'Quote prices in USD for international customers' })).toBeGreaterThan(0.5);
    expect(keywordSimilarity(p, { ruleName: 'Greeting', content: 'Say namaste first', tags: ['tone'] })).toBe(0);
    expect(keywordSimilarity(new Set(), { ruleName: 'x', content: 'y' })).toBe(0);
  });

  it('reads Hindi words', () => {
    expect(ruleKeywords('ग्राहक का नाम लिखें').has('ग्राहक')).toBe(true);
  });
});

describe('cleanConflicts', () => {
  const similar = [
    { id: 'a', name: 'Rule A', score: 0.9 },
    { id: 'b', name: 'Rule B', score: 0.7 },
  ];
  it('keeps answers about shown rules, once each, with their names', () => {
    expect(
      cleanConflicts(
        [
          { ruleId: 'a', kind: 'duplicate', reason: 'same' },
          { ruleId: 'a', kind: 'conflict', reason: 'again' },
          { ruleId: 'zzz', kind: 'conflict', reason: 'made up' },
          { ruleId: 'b', kind: 'weird', reason: 'opposite' },
        ],
        similar,
      ),
    ).toEqual([
      { id: 'a', name: 'Rule A', kind: 'duplicate', reason: 'same' },
      { id: 'b', name: 'Rule B', kind: 'conflict', reason: 'opposite' },
    ]);
    expect(cleanConflicts('nope', similar)).toEqual([]);
  });
});

describe('shouldAutoApprove', () => {
  const on: RuleAutoApproveSettings = { ...DEFAULT_RULE_AUTO_APPROVE, enabled: true };
  const okChecks = {
    coreRules: { count: 10, limit: 25, delta: 0, wouldExceed: false },
    similar: [],
    conflicts: [],
    conflictCheck: 'ok' as const,
  };
  const proposal: AutoApproveProposal = { action: 'update', category: 'Tone', checks: okChecks };
  const replay: RuleReplayResult = { failTotal: 10, failFixed: 9, guardTotal: 20, guardRegressed: 0, calibrated: true };

  it('approves a Tone update that passed replay within limits', () => {
    expect(shouldAutoApprove(proposal, replay, on, 0)).toEqual({ approve: true, reason: expect.stringContaining('9/10') });
  });

  it('R7: never on an uncalibrated run or one without a baseline', () => {
    expect(shouldAutoApprove(proposal, { ...replay, calibrated: false }, on, 0).reason).toContain('not calibrated');
    expect(shouldAutoApprove(proposal, { ...replay, calibrated: undefined }, on, 0).reason).toContain('no calibration baseline');
    expect(shouldAutoApprove(proposal, { ...replay, calibrated: null }, on, 0).approve).toBe(false);
  });

  it('R7: judges the proposal by its regressions over the baseline', () => {
    // Two guards broke with the proposal, but the harness breaks the same two on the current rules.
    const noisy = { ...replay, guardRegressed: 2, baselineGuardRegressed: 2, netRegressed: 0 };
    expect(shouldAutoApprove(proposal, noisy, on, 0).approve).toBe(true);
    expect(shouldAutoApprove(proposal, { ...noisy, netRegressed: 1 }, on, 0).reason).toContain('1 guard chat(s) got worse');
    expect(replayRegressionsForDecision({ failTotal: 1, failFixed: 1, guardTotal: 5, guardRegressed: 3, baselineGuardRegressed: 1 })).toBe(2);
    // Per-case count wins over the aggregate difference (3 proposal regressions vs 3 baseline ones = 3, not 0).
    expect(replayRegressionsForDecision({ failTotal: 1, failFixed: 1, guardTotal: 6, guardRegressed: 3, baselineGuardRegressed: 3, netRegressed: 3 })).toBe(3);
    expect(replayRegressionsForDecision({ failTotal: 1, failFixed: 1, guardTotal: 6, guardRegressed: 3, baselineGuardRegressed: 3, netRegressed: null })).toBe(0);
    expect(replayRegressionsForDecision({ failTotal: 1, failFixed: 1, guardTotal: 5, guardRegressed: 3 })).toBe(3);
  });

  it('never when switched off (the default)', () => {
    expect(shouldAutoApprove(proposal, replay, DEFAULT_RULE_AUTO_APPROVE, 0).approve).toBe(false);
  });

  it('never without a replay result', () => {
    expect(shouldAutoApprove(proposal, null, on, 0)).toEqual({ approve: false, reason: 'no replay result' });
    expect(shouldAutoApprove(proposal, { ...replay, failTotal: 0, failFixed: 0 }, on, 0).approve).toBe(false);
    expect(shouldAutoApprove(proposal, { ...replay, guardTotal: 0 }, on, 0).approve).toBe(false);
  });

  it('never for deactivate unless deactivate is in the allowed actions', () => {
    const deact = { ...proposal, action: 'deactivate', checks: { ...okChecks, conflictCheck: 'skipped' as const } };
    expect(shouldAutoApprove(deact, replay, on, 0).approve).toBe(false);
    expect(shouldAutoApprove(deact, replay, { ...on, actions: ['update', 'deactivate'] }, 0).approve).toBe(true);
  });

  it('never for an action or category not allowed', () => {
    expect(shouldAutoApprove({ ...proposal, action: 'create' }, replay, on, 0).approve).toBe(false);
    expect(shouldAutoApprove({ ...proposal, category: 'Pricing' }, replay, on, 0).approve).toBe(false);
    expect(shouldAutoApprove({ ...proposal, category: undefined }, replay, on, 0).approve).toBe(false);
    // Category from the target rule when the proposal keeps it; case does not matter.
    expect(shouldAutoApprove({ ...proposal, category: undefined, targetRuleCategory: 'tone' }, replay, on, 0).approve).toBe(true);
  });

  it('never when conflicts were found or the check did not finish', () => {
    const conflicted = { ...proposal, checks: { ...okChecks, conflicts: [{ id: 'a', name: 'A', kind: 'conflict' as const, reason: 'x' }] } };
    expect(shouldAutoApprove(conflicted, replay, on, 0).approve).toBe(false);
    expect(shouldAutoApprove({ ...proposal, checks: { ...okChecks, conflictCheck: 'failed' } }, replay, on, 0).approve).toBe(false);
    expect(shouldAutoApprove({ ...proposal, checks: undefined }, replay, on, 0).approve).toBe(false);
  });

  it('never above the core-rule limit', () => {
    const over = { ...proposal, checks: { ...okChecks, coreRules: { count: 25, limit: 25, delta: 1, wouldExceed: true } } };
    expect(shouldAutoApprove(over, replay, on, 0).approve).toBe(false);
  });

  it('respects fix rate, regressions and the daily limit', () => {
    expect(shouldAutoApprove(proposal, { ...replay, failFixed: 7 }, on, 0).approve).toBe(false);
    expect(shouldAutoApprove(proposal, { ...replay, failFixed: 8 }, on, 0).approve).toBe(true);
    expect(shouldAutoApprove(proposal, { ...replay, guardRegressed: 1 }, on, 0).approve).toBe(false);
    expect(shouldAutoApprove(proposal, { ...replay, guardRegressed: 1 }, { ...on, maxRegressions: 1 }, 0).approve).toBe(true);
    expect(shouldAutoApprove(proposal, replay, on, 3).approve).toBe(false);
    expect(shouldAutoApprove(proposal, replay, on, 2).approve).toBe(true);
  });
});
