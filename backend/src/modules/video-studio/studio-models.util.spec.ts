import {
  isModelForJob,
  studioModelJobForOperation,
  studioModelJobUsd,
  studioModelPick,
} from './studio-models.util.js';
import { resolveSettings, validateSettingsPatch } from './studio-settings.util.js';
import { STUDIO_OPS } from './studio.types.js';

describe('Studio AI model per job', () => {
  it('maps Studio jobs to their pick', () => {
    expect(studioModelJobForOperation(STUDIO_OPS.script)).toBe('script');
    expect(studioModelJobForOperation(STUDIO_OPS.broll)).toBe('planning');
    expect(studioModelJobForOperation(STUDIO_OPS.transcribe)).toBe('timings');
    expect(studioModelJobForOperation(STUDIO_OPS.image)).toBe('image');
    expect(studioModelJobForOperation('general_chat')).toBeNull();
  });

  it('only a model of the right kind is a pick', () => {
    expect(isModelForJob('script', 'claude-haiku-5-5')).toBe(true);
    expect(isModelForJob('script', 'gemini-2.5-flash-image')).toBe(false);
    expect(isModelForJob('timings', 'claude-haiku-5-5')).toBe(false);
    expect(isModelForJob('timings', 'gemini-3.1-pro-preview')).toBe(true);
    expect(isModelForJob('image', 'gemini-3.1-pro-preview')).toBe(false);
    expect(studioModelPick({ videoStudio: { models: { image: 'gemini-2.5-flash-image' } } }, 'image')).toBe('gemini-2.5-flash-image');
    expect(studioModelPick({ videoStudio: { models: { image: 'claude-x' } } }, 'image')).toBeNull();
    expect(studioModelPick({}, 'script')).toBeNull();
  });

  it('a typical job has a price (Pro costs more than Flash)', () => {
    const pro = studioModelJobUsd('timings', 'gemini-3.1-pro-preview');
    const lite = studioModelJobUsd('timings', 'gemini-3.1-flash-lite');
    expect(pro).toBeGreaterThan(lite);
    expect(lite).toBeGreaterThan(0);
    expect(studioModelJobUsd('image', 'gemini-2.5-flash-image')).toBeCloseTo(0.039, 2);
    expect(studioModelJobUsd('script', 'claude-haiku-5-5')).toBeGreaterThan(0);
  });

  it('settings: Automatic by default, a pick saved, a wrong kind refused', () => {
    expect(resolveSettings(null).models).toEqual({ script: null, planning: null, timings: null, image: null });
    const ok = validateSettingsPatch({ models: { timings: 'gemini-3.1-pro-preview', script: null } });
    expect(ok.errors).toEqual([]);
    expect(ok.patch.models).toEqual({ timings: 'gemini-3.1-pro-preview', script: null });
    const bad = validateSettingsPatch({ models: { image: 'gemini-3.1-pro-preview' } });
    expect(bad.errors[0]).toMatch(/models\.image/);
    expect(resolveSettings({ models: { timings: 'gemini-3.1-pro-preview' } }).models.timings).toBe('gemini-3.1-pro-preview');
  });
});
