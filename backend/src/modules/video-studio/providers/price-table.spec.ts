import {
  estimateModelUsd,
  findModelSpec,
  HEYGEN_AVATAR_MODEL_ID,
  MOCK_VIDEO_MODEL_ID,
  modelMismatch,
  providerModelSpecs,
  publicModels,
  snapModelSeconds,
  toPublicModel,
  VIDEO_MODEL_SPECS,
  VIDEO_PROVIDER_LABELS,
} from './price-table';
import { STUDIO_ASPECTS, STUDIO_DEFAULT_SETTINGS } from '../studio.types';

describe('video price table', () => {
  it('lists every provider with at least one model and a label', () => {
    for (const provider of [
      'veo',
      'fal',
      'replicate',
      'runway',
      'heygen',
      'mock',
    ] as const) {
      expect(providerModelSpecs(provider).length).toBeGreaterThan(0);
      expect(VIDEO_PROVIDER_LABELS[provider]).toBeTruthy();
    }
  });

  it('has unique model ids inside a provider and sane limits', () => {
    const seen = new Set<string>();
    for (const m of VIDEO_MODEL_SPECS) {
      const key = `${m.provider}:${m.id}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      expect(m.label).toBeTruthy();
      expect(m.usdPerSecond).toBeGreaterThanOrEqual(0);
      expect(m.minSeconds).toBeGreaterThan(0);
      expect(m.maxSeconds).toBeGreaterThanOrEqual(m.minSeconds);
      expect(m.aspects.length).toBeGreaterThan(0);
      for (const a of [...m.aspects, ...(m.imageAspects ?? [])]) {
        expect(STUDIO_ASPECTS).toContain(a);
      }
      expect(m.imageToVideo || m.textToVideo).toBe(true);
      for (const s of m.secondsOptions ?? []) {
        expect(s).toBeGreaterThanOrEqual(m.minSeconds);
        expect(s).toBeLessThanOrEqual(m.maxSeconds);
      }
      // A model with endpoints has one for each mode it claims.
      if (m.endpoints) {
        expect(!!m.endpoints.textToVideo).toBe(m.textToVideo);
        expect(!!m.endpoints.imageToVideo).toBe(m.imageToVideo);
      }
    }
  });

  it('covers the model families the plan names', () => {
    const families = (p: 'fal' | 'replicate') =>
      new Set(providerModelSpecs(p).map((m) => m.family));
    for (const family of ['kling', 'luma', 'seedance', 'hailuo', 'wan']) {
      expect(families('fal').has(family)).toBe(true);
      expect(families('replicate').has(family)).toBe(true);
    }
    expect(
      findModelSpec('veo', 'veo-3.1-fast-generate-preview'),
    ).not.toBeNull();
    expect(findModelSpec('veo', 'veo-3.1-generate-preview')).not.toBeNull();
    expect(findModelSpec('runway', 'gen4_turbo')).not.toBeNull();
    expect(findModelSpec('heygen', HEYGEN_AVATAR_MODEL_ID)).not.toBeNull();
    expect(findModelSpec('mock', MOCK_VIDEO_MODEL_ID)).not.toBeNull();
  });

  it('the studio default is the Smart Mix quality tier (FR-07), whose engines are table models', () => {
    const { videoProvider, videoModel } = STUDIO_DEFAULT_SETTINGS.broll;
    expect([videoProvider, videoModel]).toEqual(['tier', 'smart_mix']);
  });

  it('finds a model only under its own provider', () => {
    expect(findModelSpec('fal', 'gen4_turbo')).toBeNull();
    expect(findModelSpec('veo', '')).toBeNull();
    expect(findModelSpec('veo', null)).toBeNull();
  });

  it('hides request details from the public model', () => {
    const spec = findModelSpec('fal', 'fal-ai/luma-dream-machine/ray-2')!;
    const model = toPublicModel(spec);
    expect(model).not.toHaveProperty('endpoints');
    expect(model).not.toHaveProperty('input');
    expect(model).not.toHaveProperty('provider');
    // Clip lengths are public: the Generate with picker shows and prices them.
    expect(model.secondsOptions).toEqual(spec.secondsOptions);
    expect(model.id).toBe(spec.id);
    expect(publicModels('veo').every((m) => m.withAudio === true)).toBe(true);
  });

  it('snaps seconds to a length the model accepts', () => {
    const veo = findModelSpec('veo', 'veo-3.1-fast-generate-preview')!;
    expect(snapModelSeconds(veo, 5)).toBe(4); // tie goes to the shorter clip
    expect(snapModelSeconds(veo, 7.2)).toBe(8);
    expect(snapModelSeconds(veo, 100)).toBe(8);
    expect(snapModelSeconds(veo, NaN)).toBe(4);
    const seedance = findModelSpec('fal', 'fal-ai/bytedance/seedance/v1/lite')!;
    expect(snapModelSeconds(seedance, 1)).toBe(3);
    expect(snapModelSeconds(seedance, 6.4)).toBe(6);
    expect(snapModelSeconds(seedance, 40)).toBe(12);
    const kling = findModelSpec('fal', 'fal-ai/kling-video/v2.1/standard')!;
    expect(snapModelSeconds(kling, 6)).toBe(5);
    expect(snapModelSeconds(kling, 8)).toBe(10);
  });

  it('estimates seconds x price, on the snapped length', () => {
    const veo = findModelSpec('veo', 'veo-3.1-fast-generate-preview')!;
    expect(estimateModelUsd(veo, 6)).toBe(0.6);
    expect(
      estimateModelUsd(findModelSpec('veo', 'veo-3.1-generate-preview'), 8),
    ).toBe(3.2);
    expect(estimateModelUsd(findModelSpec('runway', 'gen4_turbo'), 4)).toBe(
      0.25,
    );
    expect(
      estimateModelUsd(findModelSpec('heygen', HEYGEN_AVATAR_MODEL_ID), 20),
    ).toBe(0);
    expect(estimateModelUsd(null, 6)).toBe(0);
  });

  it('says why a model cannot make a clip', () => {
    const veo = findModelSpec('veo', 'veo-3.1-fast-generate-preview')!;
    expect(modelMismatch(veo, { aspect: '9:16' })).toBeNull();
    expect(modelMismatch(veo, { aspect: '1:1' })).toMatch(/1:1/);
    const runway = findModelSpec('runway', 'gen4_turbo')!;
    expect(modelMismatch(runway, { aspect: '9:16' })).toMatch(
      /reference image/,
    );
    expect(
      modelMismatch(runway, { aspect: '9:16', hasReferenceImage: true }),
    ).toBeNull();
    // Hailuo: wide only from text, any shape from an image.
    const hailuo = findModelSpec('fal', 'fal-ai/minimax/hailuo-02/standard')!;
    expect(modelMismatch(hailuo, { aspect: '9:16' })).toMatch(/9:16/);
    expect(
      modelMismatch(hailuo, { aspect: '9:16', hasReferenceImage: true }),
    ).toBeNull();
    // A text-only model ignores the image and still works.
    const heygen = findModelSpec('heygen', HEYGEN_AVATAR_MODEL_ID)!;
    expect(
      modelMismatch(heygen, { aspect: '1:1', hasReferenceImage: true }),
    ).toBeNull();
  });
});
