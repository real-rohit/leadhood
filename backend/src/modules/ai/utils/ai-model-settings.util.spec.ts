import {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_STUDIO_IMAGE_MODEL,
  buildAiModelPatch,
  cleanAiSettingsSave,
  photoReadModel,
  providerKeyStatus,
  publicAiModelSettings,
  publicAiSettings,
  redactSecretArgs,
  buildMediaPatch,
  studioImageModel,
  videoProviderApiKey,
} from './ai-model-settings.util.js';

const SECRET = 'sk-live-THIS-MUST-NOT-LEAK';

describe('publicAiModelSettings', () => {
  it('never returns key values, only whether one is saved', () => {
    const out = publicAiModelSettings({
      provider: 'gemini',
      apiKey: SECRET,
      fallbackProvider: 'openai',
      fallbackApiKey: SECRET,
      model: 'gemini-3.5-flash',
    });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out).toMatchObject({
      hasApiKey: true,
      hasFallbackApiKey: true,
      provider: 'gemini',
    });
  });

  it('shows the photo model in use, default when unset or invalid', () => {
    expect(publicAiModelSettings({}).imageModelInUse).toBe(DEFAULT_IMAGE_MODEL);
    expect(
      publicAiModelSettings({ imageModel: 'gpt-4o' }).imageModelInUse,
    ).toBe(DEFAULT_IMAGE_MODEL);
    expect(
      publicAiModelSettings({ imageModel: 'gemini-3-pro-image' })
        .imageModelInUse,
    ).toBe('gemini-3-pro-image');
  });
});

describe('buildAiModelPatch', () => {
  it('only sends the fields given; empty model goes back to default', () => {
    const r = buildAiModelPatch(
      { lowEffortModel: '', model: ' gemini-3.5-flash ' },
      { provider: 'gemini' },
    );
    expect(r.patch).toEqual({
      lowEffortModel: null,
      model: 'gemini-3.5-flash',
    });
    expect(r.keysToVerify).toEqual([]);
  });

  it('checks a new key against the provider it belongs to', () => {
    const r = buildAiModelPatch(
      { provider: 'claude', apiKey: SECRET },
      { provider: 'gemini' },
    );
    expect(r.keysToVerify).toEqual([
      { field: 'apiKey', provider: 'claude', key: SECRET },
    ]);
    const fb = buildAiModelPatch(
      { fallbackApiKey: SECRET },
      { fallbackProvider: 'gemini' },
    );
    expect(fb.keysToVerify[0]).toMatchObject({
      field: 'fallbackApiKey',
      provider: 'gemini',
    });
  });

  it('refuses bad input', () => {
    expect(() => buildAiModelPatch({ provider: 'mystery' }, {})).toThrow(
      /provider must be/,
    );
    expect(() => buildAiModelPatch({ apiKey: '  ' }, {})).toThrow(/empty/);
    expect(() => buildAiModelPatch({ fallbackApiKey: SECRET }, {})).toThrow(
      /fallbackProvider/,
    );
    expect(() => buildAiModelPatch({ imageModel: 'gpt-image-1' }, {})).toThrow(
      /Gemini image/,
    );
    expect(() => buildAiModelPatch({ baseUrl: 'ftp://x' }, {})).toThrow(/http/);
    expect(() => buildAiModelPatch({}, {})).toThrow(/Nothing to change/);
  });

  it('flags an embedding model change, not a same-value write', () => {
    expect(
      buildAiModelPatch(
        { embeddingModel: 'gemini-embedding-2' },
        { embeddingModel: 'gemini-embedding-001' },
      ).embeddingChanged,
    ).toBe(true);
    expect(
      buildAiModelPatch(
        { embeddingModel: 'gemini-embedding-2' },
        { embeddingModel: 'gemini-embedding-2' },
      ).embeddingChanged,
    ).toBe(false);
  });
});

describe('redactSecretArgs', () => {
  it('hides keys, secrets, tokens and passwords in the audit copy', () => {
    const out = redactSecretArgs({
      apiKey: SECRET,
      fallbackApiKey: SECRET,
      accessToken: SECRET,
      model: 'x',
    });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.model).toBe('x');
  });

  it('hides whole providerKeys / mediaKeys objects (the per-provider keys)', () => {
    const out = redactSecretArgs({
      providerKeys: { claude: SECRET },
      mediaKeys: { elevenlabs: SECRET },
      questionKeys: ['a'],
    });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.questionKeys).toEqual(['a']);
  });
});

describe('redactSecretArgs providerKeys', () => {
  it('hides every per-provider key and keeps which providers were touched', () => {
    const out = redactSecretArgs({
      providerKeys: { claude: SECRET, fal: SECRET, groq: null },
      model: 'x',
    });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.providerKeys).toEqual({
      claude: '[hidden]',
      fal: '[hidden]',
      groq: null,
    });
  });

  it('hides providerKeys sent as a JSON string', () => {
    const out = redactSecretArgs({
      providerKeys: JSON.stringify({ runway: SECRET }),
    });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});

describe('Video Studio keys and image model', () => {
  it('saves fal / replicate / runway keys next to the AI keys and asks to test them', () => {
    const built = buildAiModelPatch(
      { providerKeys: { fal: ' fal-key ', runway: 'rw-key' } },
      { providerKeys: { gemini: 'g', replicate: 'r8' } },
    );
    expect(built.patch.providerKeys).toEqual({
      gemini: 'g',
      replicate: 'r8',
      fal: 'fal-key',
      runway: 'rw-key',
    });
    expect(built.keysToVerify).toEqual([
      { field: 'providerKeys.fal', provider: 'fal', key: 'fal-key' },
      { field: 'providerKeys.runway', provider: 'runway', key: 'rw-key' },
    ]);
  });

  it('saves an ElevenLabs key (Studio voice) and asks to test it', () => {
    const built = buildAiModelPatch(
      { providerKeys: { elevenlabs: ' el-key ' } },
      {},
    );
    expect(built.patch.providerKeys).toEqual({ elevenlabs: 'el-key' });
    expect(built.keysToVerify).toEqual([
      {
        field: 'providerKeys.elevenlabs',
        provider: 'elevenlabs',
        key: 'el-key',
      },
    ]);
    expect(
      videoProviderApiKey({ providerKeys: { elevenlabs: 'k' } }, 'elevenlabs'),
    ).toBe('k');
    expect(providerKeyStatus({}).elevenlabs).toEqual({
      saved: false,
      hint: null,
    });
  });

  it('removes one video key and keeps the others', () => {
    const built = buildAiModelPatch(
      { providerKeys: { fal: null } },
      { providerKeys: { fal: 'f', gemini: 'g' } },
    );
    expect(built.patch.providerKeys).toEqual({ gemini: 'g' });
    expect(built.keysToVerify).toEqual([]);
  });

  it('refuses an unknown provider and a blank key', () => {
    expect(() =>
      buildAiModelPatch({ providerKeys: { kling: 'k' } }, {}),
    ).toThrow(/unknown provider/);
    expect(() =>
      buildAiModelPatch({ providerKeys: { fal: '   ' } }, {}),
    ).toThrow(/empty/);
  });

  it('never returns video key values, only saved + hint', () => {
    const ai = {
      providerKeys: { fal: 'fal-SECRET-abcd-1234', replicate: SECRET },
    };
    expect(JSON.stringify(publicAiSettings(ai))).not.toContain('SECRET');
    expect(JSON.stringify(publicAiModelSettings(ai))).not.toContain('SECRET');
    expect(providerKeyStatus(ai).fal).toEqual({
      saved: true,
      hint: '••••1234',
    });
    expect(providerKeyStatus(ai).runway).toEqual({ saved: false, hint: null });
  });

  it('reads a video key only for a video provider', () => {
    const ai = {
      provider: 'gemini',
      apiKey: 'g',
      providerKeys: { fal: ' f ', claude: 'c' },
    };
    expect(videoProviderApiKey(ai, 'fal')).toBe('f');
    expect(videoProviderApiKey(ai, 'runway')).toBe('');
    expect(videoProviderApiKey(ai, 'claude')).toBe('');
    expect(videoProviderApiKey(ai, 'gemini')).toBe('');
  });

  it('studioImageModel: saved when a Gemini image model, default otherwise', () => {
    expect(studioImageModel({})).toBe(DEFAULT_STUDIO_IMAGE_MODEL);
    expect(studioImageModel({ studioImageModel: 'gpt-image-1' })).toBe(
      DEFAULT_STUDIO_IMAGE_MODEL,
    );
    expect(studioImageModel({ studioImageModel: 'gemini-3-pro-image' })).toBe(
      'gemini-3-pro-image',
    );
    expect(
      publicAiModelSettings({ studioImageModel: 'gemini-3-pro-image' }),
    ).toMatchObject({
      studioImageModel: 'gemini-3-pro-image',
      studioImageModelInUse: 'gemini-3-pro-image',
    });
    expect(
      buildAiModelPatch({ studioImageModel: 'gemini-3-pro-image' }, {}).patch,
    ).toEqual({
      studioImageModel: 'gemini-3-pro-image',
    });
    expect(buildAiModelPatch({ studioImageModel: '' }, {}).patch).toEqual({
      studioImageModel: null,
    });
    expect(() => buildAiModelPatch({ studioImageModel: 'veo-3' }, {})).toThrow(
      /studioImageModel/,
    );
  });

  it('a web save keeps a valid studio image model, clears on empty and drops a bad one', () => {
    expect(
      cleanAiSettingsSave({ studioImageModel: ' gemini-3-pro-image ' })
        .studioImageModel,
    ).toBe('gemini-3-pro-image');
    expect(
      cleanAiSettingsSave({ studioImageModel: '' }).studioImageModel,
    ).toBeNull();
    expect(
      'studioImageModel' in
        cleanAiSettingsSave({ studioImageModel: 'dall-e-3' }),
    ).toBe(false);
    expect('studioImageModel' in cleanAiSettingsSave({ model: 'x' })).toBe(
      false,
    );
  });
});

describe('photoReadModel', () => {
  it('uses the override, then photoReadModel, then low-effort, then main, then flash-lite', () => {
    const ai = {
      photoReadModel: 'gemini-3.5-flash',
      lowEffortModel: 'gemini-3.1-flash-lite',
      model: 'gemini-3.8-flash',
    };
    expect(photoReadModel(ai, 'gemini-3.8-flash')).toBe('gemini-3.8-flash');
    expect(photoReadModel(ai)).toBe('gemini-3.5-flash');
    expect(photoReadModel({ lowEffortModel: 'gemini-3.1-flash-lite' })).toBe(
      'gemini-3.1-flash-lite',
    );
    expect(photoReadModel({ model: 'gpt-4o-mini' })).toBe(
      'gemini-3.1-flash-lite',
    );
    expect(
      photoReadModel({
        photoReadModel: 'gemini-2.5-flash-image',
        model: 'gemini-3.5-flash',
      }),
    ).toBe('gemini-3.5-flash');
  });

  it('refuses a photo-making model as the reader', () => {
    expect(() =>
      buildAiModelPatch({ photoReadModel: 'gemini-2.5-flash-image' }, {}),
    ).toThrow(/photoReadModel/);
    expect(
      buildAiModelPatch({ photoReadModel: 'gemini-3.5-flash' }, {}).patch,
    ).toEqual({ photoReadModel: 'gemini-3.5-flash' });
    expect(
      publicAiModelSettings({ photoReadModel: 'gemini-3.5-flash' })
        .photoReadModelInUse,
    ).toBe('gemini-3.5-flash');
  });
});

describe('media vendor keys', () => {
  it('merges mediaKeys by vendor, null removes one, masked values are ignored', () => {
    const patch = buildMediaPatch(
      { mediaKeys: { elevenlabs: 'el-new', kling: null, runway: '••••abcd' } },
      { mediaKeys: { kling: 'k1', runway: 'r1' } },
    );
    expect(patch.mediaKeys).toEqual({ elevenlabs: 'el-new', runway: 'r1' });
  });

  it('rejects an unknown vendor', () => {
    expect(() => buildMediaPatch({ mediaKeys: { sora: 'x' } }, {})).toThrow(
      /unknown vendor/,
    );
  });

  it('keeps mediaModels { tts, videoGen }', () => {
    const patch = buildMediaPatch(
      {
        mediaModels: {
          tts: 'eleven_v3',
          videoGen: { provider: 'kling', model: 'kling-2' },
        },
      },
      {},
    );
    expect(patch.mediaModels).toEqual({
      tts: 'eleven_v3',
      videoGen: { provider: 'kling', model: 'kling-2' },
    });
  });

  it('never returns media key values', () => {
    const out = publicAiSettings({ mediaKeys: { elevenlabs: SECRET } });
    expect(JSON.stringify(out)).not.toContain(SECRET);
    expect(out.mediaKeyStatus.elevenlabs.saved).toBe(true);
  });
});
