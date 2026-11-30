import {
  cleanMediaLibrarySettings,
  libraryEligibility,
  libraryPromptKey,
  libraryReuseCredits,
  librarySecondsFit,
  normalizeLibraryPrompt,
  pickLibraryMatch,
} from './platform-media-library.util.js';

const base = {
  kind: 'ai_video',
  dryRun: false,
  hasReference: false,
  ownKey: false,
  provider: 'fal',
  veoMode: null,
  prompt: 'Slow pan over polished white marble slabs in a showroom',
};

describe('platform media library util', () => {
  it('normalizes prompts and keys them by aspect', () => {
    expect(normalizeLibraryPrompt('  Polished  MARBLE, slabs!! ')).toBe('polished marble slabs');
    expect(libraryPromptKey('Polished marble slabs', '9:16')).toBe(libraryPromptKey('polished, MARBLE slabs', '9:16'));
    expect(libraryPromptKey('Polished marble slabs', '9:16')).not.toBe(libraryPromptKey('Polished marble slabs', '16:9'));
  });

  it('shares only plain text-to-video clips paid by Leadhood', () => {
    expect(libraryEligibility(base)).toEqual({ ok: true });
    expect(libraryEligibility({ ...base, hasReference: true }).ok).toBe(false);
    expect(libraryEligibility({ ...base, ownKey: true }).ok).toBe(false);
    expect(libraryEligibility({ ...base, dryRun: true }).ok).toBe(false);
    expect(libraryEligibility({ ...base, kind: 'ai_image' }).ok).toBe(false);
    expect(libraryEligibility({ ...base, provider: 'heygen' }).ok).toBe(false);
    expect(libraryEligibility({ ...base, provider: 'flow' }).ok).toBe(false);
    expect(libraryEligibility({ ...base, provider: 'veo', veoMode: 'frames' }).ok).toBe(false);
    expect(libraryEligibility({ ...base, provider: 'veo', veoMode: 'text' }).ok).toBe(true);
    expect(libraryEligibility({ ...base, prompt: 'clip' }).ok).toBe(false);
  });

  it('fits a stored clip at least as long as the slot and not much longer', () => {
    expect(librarySecondsFit(5, 5)).toBe(true);
    expect(librarySecondsFit(8, 5)).toBe(true);
    expect(librarySecondsFit(9, 5)).toBe(false);
    expect(librarySecondsFit(4, 5)).toBe(false);
    expect(librarySecondsFit(0, 5)).toBe(false);
  });

  it('picks an exact prompt match first, else the closest above the threshold', () => {
    const c = [
      { id: 'a', seconds: 5, similarity: 0.95, keyMatch: false },
      { id: 'b', seconds: 5, similarity: 0.5, keyMatch: true },
      { id: 'c', seconds: 5, similarity: 0.97, keyMatch: false },
    ];
    expect(pickLibraryMatch(c, 5, 0.9)?.id).toBe('b');
    expect(pickLibraryMatch(c.filter((x) => !x.keyMatch), 5, 0.9)).toMatchObject({ id: 'c', similarity: 0.97 });
    expect(pickLibraryMatch(c.filter((x) => !x.keyMatch), 5, 0.98)).toBeNull();
    // Too short / too long never qualifies, even when identical.
    expect(pickLibraryMatch([{ id: 'd', seconds: 3, similarity: 1, keyMatch: true }], 5, 0.9)).toBeNull();
    expect(pickLibraryMatch([{ id: 'e', seconds: 5, similarity: null, keyMatch: false }], 5, 0.9)).toBeNull();
  });

  it('never charges a reuse less than the first price or today\'s quote', () => {
    expect(libraryReuseCredits(120, 100)).toBe(120);
    expect(libraryReuseCredits(80, 100)).toBe(100);
    expect(libraryReuseCredits(0, 0)).toBe(0);
    expect(libraryReuseCredits(NaN, 12.00001)).toBe(12.0001);
  });

  it('keeps the settings in range with reuse on by default', () => {
    expect(cleanMediaLibrarySettings(null)).toEqual({ saveEnabled: true, reuseEnabled: true, threshold: 0.9 });
    expect(cleanMediaLibrarySettings({ threshold: 0.5, reuseEnabled: false }).threshold).toBe(0.85);
    expect(cleanMediaLibrarySettings({ threshold: 1.2 }).threshold).toBe(0.99);
    expect(cleanMediaLibrarySettings({ reuseEnabled: false }).reuseEnabled).toBe(false);
  });
});
