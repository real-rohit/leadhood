import {
  defaultEditQualityConfig,
  editQualityModels,
  editQualitySettings,
  effectiveEditQuality,
  normalizeEditQualityConfig,
  parseEditQualityVideo,
  publicEditQualities,
  qualityClipCapUsd,
  withEditQualityClipCap,
} from './studio-edit-quality.util';

describe('studio edit quality', () => {
  it('has three qualities, medium picked first', () => {
    const c = defaultEditQualityConfig();
    expect(c.tiers.map((t) => t.id)).toEqual(['high', 'medium', 'fast']);
    expect(c.defaultQuality).toBe('medium');
  });

  it('reads AI video engines', () => {
    expect(parseEditQualityVideo('tier:good')).toEqual({ provider: 'tier', model: 'good' });
    expect(parseEditQualityVideo('higgsfield:seedance-2.0')).toEqual({ provider: 'higgsfield', model: 'seedance-2.0' });
    expect(parseEditQualityVideo('tier:nope')).toBeNull();
    expect(parseEditQualityVideo('higgsfield:not-a-model')).toBeNull();
    expect(parseEditQualityVideo('nothing')).toBeNull();
  });

  it('a Super Admin save rejects a wrong model; a saved row falls back instead', () => {
    const bad = { tiers: [{ id: 'high', scriptModel: 'gemini-2.5-flash-image' }] };
    expect(() => normalizeEditQualityConfig(bad, true)).toThrow(/High quality/);
    expect(normalizeEditQualityConfig(bad).tiers[0].scriptModel).toBe('claude-opus-5-5');
  });

  it('keeps at least one quality on and a default that is on', () => {
    const raw = { defaultQuality: 'high', tiers: [{ id: 'high', enabled: false }] };
    const c = normalizeEditQualityConfig(raw);
    expect(c.defaultQuality).toBe('medium');
    expect(() =>
      normalizeEditQualityConfig({ tiers: ['high', 'medium', 'fast'].map((id) => ({ id, enabled: false })) }, true),
    ).toThrow(/at least one/);
  });

  it('shows the customer no model names', () => {
    const view = publicEditQualities(defaultEditQualityConfig());
    expect(JSON.stringify(view)).not.toMatch(/claude|gemini|higgsfield/i);
    expect(view.qualities).toEqual([
      { id: 'high', aiVideo: true },
      { id: 'medium', aiVideo: true },
      { id: 'fast', aiVideo: false },
    ]);
  });

  it('sets the AI video engine of the quality on the project and keeps other settings', () => {
    const c = defaultEditQualityConfig();
    const high = editQualitySettings({ captions: false, broll: { aiImages: true } }, c.tiers[0]);
    expect(high).toMatchObject({
      editQuality: 'high',
      captions: false,
      broll: { aiImages: true, aiVideo: true, videoProvider: 'higgsfield', videoModel: 'seedance-2.0' },
    });
    const fast = editQualitySettings(high, c.tiers[2]);
    expect(fast).toMatchObject({ editQuality: 'fast', broll: { aiVideo: false } });
  });

  it('a project without a pick (or with one switched off) edits at the default', () => {
    const c = normalizeEditQualityConfig({ tiers: [{ id: 'high', enabled: false }] });
    expect(effectiveEditQuality(c, {}).id).toBe('medium');
    expect(effectiveEditQuality(c, { editQuality: 'high' }).id).toBe('medium');
    expect(effectiveEditQuality(c, { editQuality: 'fast' }).id).toBe('fast');
  });

  it('gives the AI call the models of the quality', () => {
    expect(editQualityModels(defaultEditQualityConfig().tiers[2])).toEqual({
      script: 'gemini-3.1-flash-lite',
      planning: 'gemini-3.1-flash-lite',
      image: null,
    });
  });
});

describe('edit quality AI clip spend limit', () => {
  const broll = {
    aiVideo: true,
    videoProvider: 'higgsfield',
    videoModel: 'seedance-2.0',
    maxAiVideoClips: 2,
    maxAiVideoUsdPerVideo: 1.5,
  };

  it('fits the clips of the engine at its shortest length (2 x 5 s Seedance = $3.10)', () => {
    expect(qualityClipCapUsd({ provider: 'higgsfield', model: 'seedance-2.0' }, 2)).toBe(3.1);
    expect(qualityClipCapUsd({ provider: 'tier', model: 'good' }, 2)).toBe(0);
    expect(qualityClipCapUsd({ provider: 'higgsfield', model: 'nope' }, 2)).toBe(0);
  });

  it('raises the $1.50 default for a High quality video so Higgsfield clips fit', () => {
    expect(withEditQualityClipCap(broll, { editQuality: 'high' }).maxAiVideoUsdPerVideo).toBe(3.1);
  });

  it('never lowers a bigger limit and leaves videos without a quality or with AI clips off alone', () => {
    expect(withEditQualityClipCap({ ...broll, maxAiVideoUsdPerVideo: 10 }, { editQuality: 'high' }).maxAiVideoUsdPerVideo).toBe(10);
    expect(withEditQualityClipCap(broll, {}).maxAiVideoUsdPerVideo).toBe(1.5);
    expect(withEditQualityClipCap({ ...broll, aiVideo: false }, { editQuality: 'high' }).maxAiVideoUsdPerVideo).toBe(1.5);
  });
});
