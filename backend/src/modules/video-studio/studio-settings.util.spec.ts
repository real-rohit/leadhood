import {
  canEditStudioSettings,
  isEmptySettingsPatch,
  mergeSettingsPatch,
  resolveSettings,
  validateSettingsPatch,
  type StudioSettingsProvider,
} from './studio-settings.util';
import {
  STUDIO_DEFAULT_FACELESS,
  STUDIO_DEFAULT_FLOW,
  STUDIO_DEFAULT_LIBRARY,
  STUDIO_DEFAULT_POLISH,
  STUDIO_DEFAULT_SETTINGS,
} from './studio.types';

const PROVIDERS: StudioSettingsProvider[] = [
  {
    id: 'veo',
    models: [
      { id: 'veo-3.1-fast-generate-preview' },
      { id: 'veo-3.1-generate-preview' },
    ],
  },
  { id: 'fal', models: [{ id: 'fal-ai/kling-video/v2.1/standard' }] },
  { id: 'runway', models: [] },
];

/** Settings saved before the quality tiers: Veo picked by hand. */
const SAVED_VEO = resolveSettings({
  broll: { videoProvider: 'veo', videoModel: 'veo-3.1-fast-generate-preview' },
});

describe('resolveSettings', () => {
  it('gives every default when nothing is saved', () => {
    const s = resolveSettings(undefined);
    expect(s).toEqual({
      ...STUDIO_DEFAULT_SETTINGS,
      faceless: STUDIO_DEFAULT_FACELESS,
      polish: STUDIO_DEFAULT_POLISH,
      flow: STUDIO_DEFAULT_FLOW,
      library: STUDIO_DEFAULT_LIBRARY,
      models: { script: null, planning: null, timings: null, image: null },
    });
  });

  it('keeps the library limits in range (org only)', () => {
    expect(resolveSettings({ library: { maxSkills: 5, maxReferenceMb: 9999 } }).library).toMatchObject({
      maxSkills: 5,
      maxReferenceMb: 140,
    });
    expect(validateSettingsPatch({ library: { maxSkills: 0 } }).errors.length).toBeGreaterThan(0);
  });

  it('reads the Google Flow settings (org only) and checks a change', () => {
    expect(resolveSettings({ flow: { dailyCap: 25, fallbackToVeo: true, junk: 1 } }).flow).toEqual({
      ...STUDIO_DEFAULT_FLOW,
      dailyCap: 25,
      fallbackToVeo: true,
    });
    expect(validateSettingsPatch({ flow: { dailyCap: 0 } }).errors).toEqual(['flow.dailyCap must be a whole number from 1 to 100.']);
    expect(validateSettingsPatch({ flow: { enabled: false } })).toEqual({ errors: [], patch: { flow: { enabled: false } } });
    // A project cannot change the org's Flow switch.
    expect(validateSettingsPatch({ flow: { enabled: false } }, { scope: 'project' }).errors).toEqual(['flow is not a Studio setting.']);
  });

  it('never hands out the shared default objects', () => {
    const s = resolveSettings(null);
    s.broll.aiVideo = true;
    s.polish.uppercase = true;
    expect(STUDIO_DEFAULT_SETTINGS.broll.aiVideo).toBe(false);
    expect(STUDIO_DEFAULT_POLISH.uppercase).toBe(false);
  });

  it('takes saved org values and keeps defaults for the rest', () => {
    const s = resolveSettings({
      targetSeconds: 60,
      broll: { aiVideo: true, maxAiVideoClips: 1 },
      teleprompter: { fontSize: 48 },
    });
    expect(s.targetSeconds).toBe(60);
    expect(s.broll.aiVideo).toBe(true);
    expect(s.broll.maxAiVideoClips).toBe(1);
    expect(s.broll.videoProvider).toBe('tier');
    expect(s.teleprompter.fontSize).toBe(48);
    expect(s.teleprompter.speed).toBe(1);
  });

  it('drops saved values that are wrong, out of range or unknown', () => {
    const s = resolveSettings({
      targetSeconds: 9999,
      defaultAspect: '4:3',
      maxTakes: 7,
      captions: 'yes',
      hack: { a: 1 },
      broll: { maxAiVideoUsdPerVideo: -3, defaultTransition: 'spin', extra: 1 },
      autoCut: 'all',
    });
    expect(s.targetSeconds).toBe(45);
    expect(s.defaultAspect).toBe('9:16');
    expect(s.maxTakes).toBe(3);
    expect(s.captions).toBe(true);
    expect(s.broll.maxAiVideoUsdPerVideo).toBe(1.5);
    expect(s.broll.defaultTransition).toBe('fade');
    expect(s.autoCut).toEqual(STUDIO_DEFAULT_SETTINGS.autoCut);
    expect((s as unknown as Record<string, unknown>).hack).toBeUndefined();
  });

  it('lays the project overrides over the org settings', () => {
    const s = resolveSettings(
      { defaultLook: 'warm', music: false, broll: { showcase: false } },
      { defaultLook: 'cinematic', broll: { aiImages: false } },
    );
    expect(s.defaultLook).toBe('cinematic');
    expect(s.music).toBe(false);
    expect(s.broll.showcase).toBe(false);
    expect(s.broll.aiImages).toBe(false);
  });

  it('never lets a project change the keep-days or the faceless defaults', () => {
    const s = resolveSettings(
      { keepRawTakesDays: 10 },
      { keepRawTakesDays: 300, faceless: { enabled: false } },
    );
    expect(s.keepRawTakesDays).toBe(10);
    expect(s.faceless.enabled).toBe(true);
  });

  it('resets a voice sample range that is upside down', () => {
    const s = resolveSettings({
      faceless: { voiceSampleMinSeconds: 200, voiceSampleMaxSeconds: 60 },
    });
    expect(s.faceless.voiceSampleMinSeconds).toBe(60);
    expect(s.faceless.voiceSampleMaxSeconds).toBe(120);
  });
});

describe('validateSettingsPatch', () => {
  it('accepts a valid change and returns only the sent keys', () => {
    const { errors, patch } = validateSettingsPatch({
      targetSeconds: 30,
      captions: false,
      teleprompter: { mirror: true },
      notSent: undefined,
    });
    expect(errors).toEqual([]);
    expect(patch).toEqual({
      targetSeconds: 30,
      captions: false,
      teleprompter: { mirror: true },
    });
  });

  it('rejects something that is not an object', () => {
    expect(validateSettingsPatch('x').errors).toHaveLength(1);
    expect(validateSettingsPatch(null).errors).toHaveLength(1);
    expect(validateSettingsPatch([]).errors).toHaveLength(1);
  });

  it('names every bad value', () => {
    const { errors, patch } = validateSettingsPatch({
      targetSeconds: 5,
      lookIntensity: 2,
      maxTakes: 4,
      language: '',
      broll: { maxAiVideoClips: 2.5, maxAiVideoUsdPerVideo: 500 },
      polish: { captionPreset: 'red', captionSpeed: 9 },
      nope: true,
    });
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('targetSeconds'),
        expect.stringContaining('lookIntensity'),
        expect.stringContaining('maxTakes'),
        expect.stringContaining('language'),
        expect.stringContaining('broll.maxAiVideoClips'),
        expect.stringContaining('broll.maxAiVideoUsdPerVideo'),
        expect.stringContaining('polish.captionPreset'),
        expect.stringContaining('polish.captionSpeed'),
        expect.stringContaining('nope'),
      ]),
    );
    expect(errors).toHaveLength(9);
    expect(patch).toEqual({});
  });

  it('does not coerce numbers sent as text', () => {
    const { errors } = validateSettingsPatch({ targetSeconds: '30' });
    expect(errors).toHaveLength(1);
  });

  it('keeps keepRawTakesDays and faceless out of project settings', () => {
    const project = validateSettingsPatch(
      { keepRawTakesDays: 5, faceless: { enabled: false } },
      { scope: 'project' },
    );
    expect(project.errors).toHaveLength(2);
    const org = validateSettingsPatch({
      keepRawTakesDays: 5,
      faceless: { enabled: false, stockVoiceId: null },
    });
    expect(org.errors).toEqual([]);
    expect(org.patch.faceless).toEqual({ enabled: false, stockVoiceId: null });
  });

  it('checks the provider and the model against the registry list', () => {
    const ok = validateSettingsPatch(
      {
        broll: {
          videoProvider: 'fal',
          videoModel: 'fal-ai/kling-video/v2.1/standard',
        },
      },
      { providers: PROVIDERS },
    );
    expect(ok.errors).toEqual([]);

    const wrongModel = validateSettingsPatch(
      { broll: { videoModel: 'fal-ai/kling-video/v2.1/standard' } },
      { providers: PROVIDERS, current: SAVED_VEO },
    );
    expect(wrongModel.errors[0]).toContain('is not a model of veo');

    const notListed = validateSettingsPatch(
      { broll: { videoProvider: 'mock' } },
      { providers: PROVIDERS },
    );
    expect(notListed.errors[0]).toContain('broll.videoProvider');
  });

  it('picks the first model when only the provider changes', () => {
    const { errors, patch } = validateSettingsPatch(
      { broll: { videoProvider: 'fal' } },
      { providers: PROVIDERS },
    );
    expect(errors).toEqual([]);
    expect(patch.broll).toEqual({
      videoProvider: 'fal',
      videoModel: 'fal-ai/kling-video/v2.1/standard',
    });
  });

  it('keeps the saved model when it belongs to the provider', () => {
    const { patch } = validateSettingsPatch(
      { broll: { videoProvider: 'veo' } },
      { providers: PROVIDERS, current: SAVED_VEO },
    );
    expect(patch.broll).toEqual({ videoProvider: 'veo' });
  });

  it('checks the voice sample range against the saved values', () => {
    const current = resolveSettings({
      faceless: { voiceSampleMinSeconds: 60, voiceSampleMaxSeconds: 90 },
    });
    const bad = validateSettingsPatch(
      { faceless: { voiceSampleMinSeconds: 100 } },
      { current },
    );
    expect(bad.errors).toHaveLength(1);
    const good = validateSettingsPatch(
      { faceless: { voiceSampleMinSeconds: 100, voiceSampleMaxSeconds: 150 } },
      { current },
    );
    expect(good.errors).toEqual([]);
  });
});

describe('mergeSettingsPatch', () => {
  it('changes only the sent keys, also inside nested objects', () => {
    const saved = {
      targetSeconds: 60,
      broll: { aiVideo: true, maxAiVideoClips: 1 },
      futureKey: { kept: true },
    };
    const next = mergeSettingsPatch(saved, {
      broll: { maxAiVideoClips: 2 },
      music: false,
    });
    expect(next).toEqual({
      targetSeconds: 60,
      broll: { aiVideo: true, maxAiVideoClips: 2 },
      futureKey: { kept: true },
      music: false,
    });
    expect(saved.broll.maxAiVideoClips).toBe(1);
  });

  it('ignores undefined and starts from nothing when nothing was saved', () => {
    expect(
      mergeSettingsPatch(null, {
        captions: false,
        logo: undefined,
        teleprompter: { speed: 1.5, mirror: undefined },
      }),
    ).toEqual({ captions: false, teleprompter: { speed: 1.5 } });
  });

  it('can set a nullable value back to null', () => {
    const next = mergeSettingsPatch(
      { faceless: { stockVoiceId: 'abc', enabled: true } },
      { faceless: { stockVoiceId: null } },
    );
    expect(next).toEqual({ faceless: { stockVoiceId: null, enabled: true } });
  });
});

describe('helpers', () => {
  it('knows who can edit the org settings', () => {
    expect(canEditStudioSettings('owner')).toBe(true);
    expect(canEditStudioSettings('Admin')).toBe(true);
    expect(canEditStudioSettings('agent')).toBe(false);
    expect(canEditStudioSettings(undefined)).toBe(false);
  });

  it('knows an empty change', () => {
    expect(isEmptySettingsPatch({})).toBe(true);
    expect(isEmptySettingsPatch(null)).toBe(true);
    expect(isEmptySettingsPatch({ music: true })).toBe(false);
  });
});
