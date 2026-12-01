import {
  PROVIDER_THRESHOLD_DEFAULTS,
  classifierModel,
  classifierProvider,
  effectiveThresholds,
  mergeSegmentClassificationSettings,
  resolveSegmentClassificationSettings,
} from './segment-classification-settings.util.js';

describe('segment-classification-settings.util', () => {
  it('uses gemini defaults for a gemini org and claude defaults for a claude org', () => {
    expect(effectiveThresholds({ provider: 'gemini' })).toMatchObject({
      autoApply: 0.85,
      provisional: 0.6,
      provider: 'gemini',
      source: 'provider_default',
    });
    expect(effectiveThresholds({ provider: 'claude' })).toMatchObject({
      autoApply: 0.75,
      provisional: 0.5,
      provider: 'claude',
      providerDefaults: PROVIDER_THRESHOLD_DEFAULTS.claude,
    });
  });

  it('an org override wins over the provider default', () => {
    const t = effectiveThresholds({
      provider: 'gemini',
      segmentClassification: { autoApplyThreshold: 0.7, provisionalThreshold: 0.4 },
    });
    expect(t).toMatchObject({ autoApply: 0.7, provisional: 0.4, source: 'org' });
  });

  it('forces provisional below autoApply', () => {
    const t = effectiveThresholds({
      provider: 'openai',
      segmentClassification: { autoApplyThreshold: 0.6, provisionalThreshold: 0.9 },
    });
    expect(t.autoApply).toBe(0.6);
    expect(t.provisional).toBe(0.55);
  });

  it('clamps every value', () => {
    const s = resolveSegmentClassificationSettings({
      segmentClassification: {
        mode: 'weird',
        autoApplyThreshold: 2,
        provisionalThreshold: 0.01,
        switchMargin: 0.9,
        recheckEveryMessages: 100,
        firstMessages: 0,
        requireEvidence: 'yes',
      },
    });
    expect(s).toEqual({
      mode: 'auto',
      autoApplyThreshold: 0.99,
      provisionalThreshold: 0.3,
      switchMargin: 0.3,
      recheckEveryMessages: 20,
      firstMessages: 1,
      requireEvidence: true,
    });
  });

  it('an explicit null threshold clears to the provider default', () => {
    const merged = mergeSegmentClassificationSettings(
      { autoApplyThreshold: 0.7, provisionalThreshold: 0.4, switchMargin: 0.2 },
      { autoApplyThreshold: null },
    );
    expect(merged.autoApplyThreshold).toBeNull();
    expect(merged.provisionalThreshold).toBe(0.4);
    expect(merged.switchMargin).toBe(0.2);
  });

  it('unknown provider falls back to openai defaults', () => {
    const t = effectiveThresholds({ provider: 'mystery' });
    expect(t.provider).toBe('openai');
    expect(t.autoApply).toBe(PROVIDER_THRESHOLD_DEFAULTS.openai.autoApply);
  });

  it('a serviceModels route for decisions beats the main provider', () => {
    const ai = {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      serviceModels: { decisions: { provider: 'claude', model: 'claude-haiku-5-5' } },
    };
    expect(classifierProvider(ai)).toBe('claude');
    expect(classifierModel(ai)).toBe('claude-haiku-5-5');
    expect(effectiveThresholds(ai).autoApply).toBe(0.75);
  });

  it('classifierModel falls back to lowEffortModel, then the main model, then the provider default', () => {
    expect(classifierModel({ provider: 'gemini', lowEffortModel: 'g-lite', model: 'g-main' })).toBe('g-lite');
    expect(classifierModel({ provider: 'gemini', model: 'g-main' })).toBe('g-main');
    expect(classifierModel({ provider: 'gemini' })).toBe('gemini-3.1-flash-lite');
  });

  it('merge keeps untouched fields and ignores undefined / unknown keys', () => {
    const merged = mergeSegmentClassificationSettings(
      { mode: 'review', recheckEveryMessages: 8 },
      { firstMessages: 2, mode: undefined, bogus: 1 } as any,
    );
    expect(merged.mode).toBe('review');
    expect(merged.recheckEveryMessages).toBe(8);
    expect(merged.firstMessages).toBe(2);
    expect((merged as any).bogus).toBeUndefined();
  });
});
