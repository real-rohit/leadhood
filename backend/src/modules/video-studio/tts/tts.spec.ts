import { existsSync, promises as fsp } from 'node:fs';
import {
  elevenLabsSpeechBody,
  parseElevenLabsSpeech,
  parseElevenLabsVoices,
} from './elevenlabs-tts.provider';
import { DRY_RUN_VOICE_PREFIX, MockTtsProvider } from './mock-tts.provider';
import { discardTtsAudio } from './tts-provider.interface';
import { estimateTtsUsd, findTtsModel, ttsModels } from './tts-price-table';
import { StudioTtsRegistry } from './tts.registry';
import {
  narrationHash,
  narrationText,
  normalizeProjectVoice,
  studioWordsToMs,
  syntheticTakePlan,
  ttsWordsToStudioWords,
} from './tts.util';
import {
  cleanVoiceRequest,
  looksLikeAudio,
  voiceSampleMime,
  voiceSampleProblem,
} from '../studio-voice.util';
import { StudioTtsAvatarSpeechProvider } from './avatar-speech.adapter';

const DRY = process.env.VIDEO_STUDIO_AI_DRY_RUN;
afterEach(() => {
  if (DRY === undefined) delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
  else process.env.VIDEO_STUDIO_AI_DRY_RUN = DRY;
});

function fakeEleven(over: Record<string, jest.Mock> = {}) {
  return {
    id: 'elevenlabs' as const,
    label: 'ElevenLabs',
    canClone: true,
    models: () => ttsModels('elevenlabs'),
    isAvailable: jest.fn().mockResolvedValue(true),
    listVoices: jest
      .fn()
      .mockResolvedValue([
        { id: 'stockVoice0001', name: 'Rachel', kind: 'stock' },
      ]),
    synthesize: jest.fn().mockResolvedValue({
      audioPath: '/tmp/none.mp3',
      mime: 'audio/mpeg',
      durationMs: 1000,
      chars: 11,
      words: [],
      costUsd: 0.0011,
      dryRun: false,
    }),
    cloneVoice: jest
      .fn()
      .mockResolvedValue({ providerVoiceId: 'realVoice0001', dryRun: false }),
    deleteVoice: jest.fn().mockResolvedValue(undefined),
    ...over,
  };
}

function fakeAi() {
  return {
    assertStudioSpendAllowed: jest.fn().mockResolvedValue({}),
    logExternalMediaUsage: jest.fn().mockResolvedValue({ logged: true }),
    getVideoProviderKey: jest.fn().mockResolvedValue(null),
  };
}

describe('MockTtsProvider', () => {
  const mock = new MockTtsProvider();

  it('makes a local WAV with word timings, for free, the same every time', async () => {
    const a = await mock.synthesize('o1', {
      text: 'Hello marble lovers. Visit us today!',
      voiceId: 'mock-a',
      model: 'mock-tts',
    });
    const b = await mock.synthesize('o1', {
      text: 'Hello marble lovers. Visit us today!',
      voiceId: 'mock-a',
      model: 'mock-tts',
    });
    try {
      expect(a).toMatchObject({ mime: 'audio/wav', costUsd: 0, dryRun: true });
      expect(a.words.map((w) => w.text)).toEqual([
        'Hello',
        'marble',
        'lovers.',
        'Visit',
        'us',
        'today!',
      ]);
      expect(a.words).toEqual(b.words);
      expect(a.durationMs).toBeGreaterThan(a.words[5].endMs);
      const head = await fsp.readFile(a.audioPath);
      expect(head.subarray(0, 4).toString()).toBe('RIFF');
    } finally {
      await discardTtsAudio(a.audioPath);
      await discardTtsAudio(b.audioPath);
    }
    expect(existsSync(a.audioPath)).toBe(false);
  });

  it('reads slower at a lower speed', async () => {
    const text = 'One two three four five six seven eight nine ten.';
    const slow = await mock.synthesize('o1', {
      text,
      voiceId: 'v',
      model: 'm',
      speed: 0.8,
    });
    const fast = await mock.synthesize('o1', {
      text,
      voiceId: 'v',
      model: 'm',
      speed: 1.2,
    });
    expect(slow.durationMs).toBeGreaterThan(fast.durationMs);
    await discardTtsAudio(slow.audioPath);
    await discardTtsAudio(fast.audioPath);
  });

  it('names a dry-run clone after the voice row', async () => {
    expect(
      await mock.cloneVoice('o1', {
        name: 'Me',
        samplePath: '/x',
        mime: 'audio/webm',
        ref: 'abc-123',
      }),
    ).toEqual({
      providerVoiceId: `${DRY_RUN_VOICE_PREFIX}abc-123`,
      dryRun: true,
    });
  });
});

describe('StudioTtsRegistry', () => {
  it('sends everything to the mock in a dry run (no provider call, no spend check)', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
    const eleven = fakeEleven({
      isAvailable: jest.fn().mockResolvedValue(false),
    });
    const ai = fakeAi();
    const reg = new StudioTtsRegistry(
      eleven as never,
      new MockTtsProvider(),
      ai as never,
    );
    const p = reg.get('elevenlabs');
    expect(await p.isAvailable('o1')).toBe(true);
    expect((await p.listVoices('o1'))[0].id).toBe('mock-a');
    const out = await p.synthesize('o1', {
      text: 'Hi there',
      voiceId: 'stockVoice0001',
      model: 'eleven_multilingual_v2',
    });
    await discardTtsAudio(out.audioPath);
    expect(out).toMatchObject({ dryRun: true, costUsd: 0 });
    const clone = await p.cloneVoice('o1', {
      name: 'Me',
      samplePath: '/x',
      mime: 'audio/webm',
      ref: 'v1',
    });
    expect(clone.providerVoiceId).toBe('dry-run-voice-v1');
    await p.deleteVoice('o1', 'realVoice0001');
    expect(eleven.synthesize).not.toHaveBeenCalled();
    expect(eleven.cloneVoice).not.toHaveBeenCalled();
    expect(eleven.deleteVoice).not.toHaveBeenCalled();
    expect(eleven.listVoices).not.toHaveBeenCalled();
    expect(ai.assertStudioSpendAllowed).not.toHaveBeenCalled();
    const list = await reg.list('o1');
    expect(list.map((x) => x.id)).toEqual(['elevenlabs', 'mock']);
    expect(list.every((x) => x.available)).toBe(true);
  });

  it('outside a dry run: checks the spend cap first and logs the cost after', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const ai = fakeAi();
    const reg = new StudioTtsRegistry(
      eleven as never,
      new MockTtsProvider(),
      ai as never,
    );
    await reg.get('elevenlabs').synthesize('o1', {
      text: 'x'.repeat(2000),
      voiceId: 'stockVoice0001',
      model: 'eleven_multilingual_v2',
    });
    expect(ai.assertStudioSpendAllowed).toHaveBeenCalledWith(
      'o1',
      0.2,
      'video_studio_tts',
      { ownKey: false },
    );
    expect(
      ai.assertStudioSpendAllowed.mock.invocationCallOrder[0],
    ).toBeLessThan(eleven.synthesize.mock.invocationCallOrder[0]);
    expect(ai.logExternalMediaUsage).toHaveBeenCalledWith(
      'o1',
      expect.objectContaining({
        operationType: 'video_studio_tts',
        provider: 'elevenlabs',
        costUsd: 0.0011,
      }),
    );
  });

  it('a System Console price row sets both the pre-check and the logged charge', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const ai = {
      ...fakeAi(),
      // elevenlabs:eleven_multilingual_v2 = $0.30 / 1k characters in System Console.
      mediaQuoteUsd: jest.fn(async (_v: string, _m: string, a: { characters?: number }) =>
        Math.round(((a.characters ?? 0) / 1000) * 0.3 * 1e6) / 1e6,
      ),
    };
    const reg = new StudioTtsRegistry(eleven as never, new MockTtsProvider(), ai as never);
    const out = await reg.get('elevenlabs').synthesize('o1', {
      text: 'x'.repeat(2000),
      voiceId: 'stockVoice0001',
      model: 'eleven_multilingual_v2',
    });
    expect(ai.assertStudioSpendAllowed).toHaveBeenCalledWith('o1', 0.6, 'video_studio_tts', { ownKey: false });
    // Charged on the 11 characters the provider really read out, at the same price.
    expect(ai.logExternalMediaUsage).toHaveBeenCalledWith(
      'o1',
      expect.objectContaining({ costUsd: 0.0033 }),
    );
    expect(out.costUsd).toBe(0.0033);
  });

  it("the org's own ElevenLabs key: no credits needed, logged as its own key", async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const ai = {
      ...fakeAi(),
      videoProviderKeyInfo: jest.fn().mockResolvedValue({ key: 'org-key', ownKey: true }),
    };
    const reg = new StudioTtsRegistry(eleven as never, new MockTtsProvider(), ai as never);
    await reg.get('elevenlabs').synthesize('o1', {
      text: 'x'.repeat(2000),
      voiceId: 'stockVoice0001',
      model: 'eleven_multilingual_v2',
    });
    expect(ai.videoProviderKeyInfo).toHaveBeenCalledWith('o1', 'elevenlabs');
    expect(ai.assertStudioSpendAllowed).toHaveBeenCalledWith('o1', 0.2, 'video_studio_tts', { ownKey: true });
    expect(ai.logExternalMediaUsage).toHaveBeenCalledWith(
      'o1',
      expect.objectContaining({ costUsd: 0.0011, ownKey: true }),
    );
  });

  it('a failed key owner check is treated as the platform key (credits charged)', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const ai = {
      ...fakeAi(),
      videoProviderKeyInfo: jest.fn().mockRejectedValue(new Error('db down')),
    };
    const reg = new StudioTtsRegistry(eleven as never, new MockTtsProvider(), ai as never);
    await reg.get('elevenlabs').synthesize('o1', {
      text: 'x'.repeat(2000),
      voiceId: 'stockVoice0001',
      model: 'eleven_multilingual_v2',
    });
    expect(ai.assertStudioSpendAllowed).toHaveBeenCalledWith('o1', 0.2, 'video_studio_tts', { ownKey: false });
    expect(ai.logExternalMediaUsage).toHaveBeenCalledWith('o1', expect.objectContaining({ ownKey: false }));
  });

  it('does not call the provider when the spend cap refuses', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const ai = fakeAi();
    ai.assertStudioSpendAllowed.mockRejectedValue(new Error('cap'));
    const reg = new StudioTtsRegistry(
      eleven as never,
      new MockTtsProvider(),
      ai as never,
    );
    await expect(
      reg.get('elevenlabs').synthesize('o1', {
        text: 'hi',
        voiceId: 'stockVoice0001',
        model: 'eleven_multilingual_v2',
      }),
    ).rejects.toThrow('cap');
    expect(eleven.synthesize).not.toHaveBeenCalled();
  });

  it('keeps the mock for dry runs only and never deletes a dry-run clone remotely', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const reg = new StudioTtsRegistry(
      eleven as never,
      new MockTtsProvider(),
      fakeAi() as never,
    );
    expect(await reg.get('mock').isAvailable('o1')).toBe(false);
    await expect(
      reg
        .get('mock')
        .synthesize('o1', { text: 'a', voiceId: 'mock-a', model: 'mock-tts' }),
    ).rejects.toThrow(/dry run only/);
    await reg.get('elevenlabs').deleteVoice('o1', 'dry-run-voice-v1');
    expect(eleven.deleteVoice).not.toHaveBeenCalled();
    await reg.get('elevenlabs').deleteVoice('o1', 'realVoice0001');
    expect(eleven.deleteVoice).toHaveBeenCalledWith('o1', 'realVoice0001');
    expect((await reg.list('o1')).map((x) => x.id)).toEqual(['elevenlabs']);
    expect(() => reg.get('polly')).toThrow(/not a voice provider/);
  });
});

describe('ElevenLabs answers (parsed without a network call)', () => {
  it('turns character timestamps into word timings in ms', () => {
    const chars = 'Hi, you there.'.split('');
    const out = parseElevenLabsSpeech({
      audio_base64: Buffer.from('ID3fake').toString('base64'),
      alignment: {
        characters: chars,
        character_start_times_seconds: chars.map((_, i) => i * 0.1),
        character_end_times_seconds: chars.map((_, i) => i * 0.1 + 0.1),
      },
    });
    expect(out.words).toEqual([
      { text: 'Hi,', startMs: 0, endMs: 300 },
      { text: 'you', startMs: 400, endMs: 700 },
      { text: 'there.', startMs: 800, endMs: 1400 },
    ]);
    expect(out.durationMs).toBe(1400);
    expect(out.audio.toString()).toBe('ID3fake');
  });

  it('refuses an answer with no audio', () => {
    expect(() => parseElevenLabsSpeech({ alignment: null })).toThrow(
      /no audio/,
    );
  });

  it('lists stock voices and leaves the account clones out', () => {
    expect(
      parseElevenLabsVoices({
        voices: [
          {
            voice_id: 'abcd1234',
            name: 'Rachel',
            category: 'premade',
            labels: { accent: 'american' },
            preview_url: 'https://cdn.example/r.mp3',
          },
          { voice_id: 'zzzz9999', name: 'Clone', category: 'cloned' },
          { name: 'no id' },
        ],
      }),
    ).toEqual([
      {
        id: 'abcd1234',
        name: 'Rachel',
        kind: 'stock',
        language: 'american',
        previewUrl: 'https://cdn.example/r.mp3',
        studioVoiceId: null,
      },
    ]);
  });

  it('sends the voice sliders as voice_settings and a language only to v2.5 models', () => {
    expect(
      elevenLabsSpeechBody({
        text: 'hi',
        voiceId: 'v',
        model: 'eleven_flash_v2_5',
        stability: 0.4,
        similarity: 0.8,
        speed: 1.1,
        language: 'hi-IN',
      }),
    ).toEqual({
      text: 'hi',
      model_id: 'eleven_flash_v2_5',
      voice_settings: { stability: 0.4, similarity_boost: 0.8, speed: 1.1 },
      language_code: 'hi',
    });
    expect(
      elevenLabsSpeechBody({
        text: 'hi',
        voiceId: 'v',
        model: 'eleven_multilingual_v2',
        language: 'en',
      }),
    ).toEqual({ text: 'hi', model_id: 'eleven_multilingual_v2' });
  });
});

describe('TTS prices (estimates)', () => {
  it('prices per 1k characters and is 0 for the mock and unknown models', () => {
    expect(estimateTtsUsd('elevenlabs', 'eleven_multilingual_v2', 1000)).toBe(
      0.1,
    );
    expect(estimateTtsUsd('elevenlabs', 'eleven_flash_v2_5', 1000)).toBe(0.05);
    expect(estimateTtsUsd('elevenlabs', 'nope', 1000)).toBe(0);
    expect(estimateTtsUsd('mock', 'mock-tts', 1000)).toBe(0);
    for (const m of ttsModels('elevenlabs')) {
      expect(m.usdPer1kChars).toBeGreaterThan(0);
      expect(m.usdPer1kChars).toBeLessThanOrEqual(0.3);
    }
    expect(findTtsModel('elevenlabs', 'eleven_v3')?.label).toMatch(/v3/);
  });
});

describe('tts.util', () => {
  const script = {
    lines: [
      { id: 'l1', text: ' Hello  there. ', estSeconds: 1 },
      { id: 'l2', text: 'Price is 1,200 rupees!', estSeconds: 2 },
      { id: 'l3', text: '', estSeconds: 0 },
    ],
  };

  it('reads the lines in order, one space apart', () => {
    expect(narrationText(script)).toBe('Hello there. Price is 1,200 rupees!');
    expect(narrationText(null)).toBe('');
  });

  it('converts word timings between ms and seconds', () => {
    const words = ttsWordsToStudioWords([
      { text: 'b', startMs: 600, endMs: 900 },
      { text: 'a', startMs: 100, endMs: 500 },
      { text: 'bad', startMs: 900, endMs: 900 },
    ]);
    expect(words).toEqual([
      { w: 'a', start: 0.1, end: 0.5 },
      { w: 'b', start: 0.6, end: 0.9 },
    ]);
    expect(studioWordsToMs(words)).toEqual([
      { text: 'a', startMs: 100, endMs: 500 },
      { text: 'b', startMs: 600, endMs: 900 },
    ]);
  });

  it('shares the words out in proportion when the counts differ', () => {
    // "1,200" read as "twelve hundred": one word more than the script has.
    const words = [
      'Hello',
      'there.',
      'Price',
      'is',
      'twelve',
      'hundred',
      'rupees!',
    ].map((w, i) => ({ w, start: i, end: i + 0.8 }));
    const plan = syntheticTakePlan(script, words, 't', 7.5);
    expect(plan.lines.map((l) => l.lineId)).toEqual(['l1', 'l2']);
    expect(plan.lines[0].start).toBe(0);
    expect(plan.lines[1].end).toBe(7.5);
    expect(plan.lines[0].end).toBe(plan.lines[1].start);
  });

  it('changes the fingerprint when the text, voice or shape changes', () => {
    const v = { provider: 'elevenlabs' as const, model: 'm', voiceId: 'v' };
    const a = narrationHash('hi', v, '9:16');
    expect(narrationHash('hi', v, '9:16')).toBe(a);
    expect(narrationHash('hi!', v, '9:16')).not.toBe(a);
    expect(narrationHash('hi', { ...v, speed: 1.1 }, '9:16')).not.toBe(a);
    expect(narrationHash('hi', v, '1:1')).not.toBe(a);
  });

  describe('normalizeProjectVoice', () => {
    const ctx = {
      providers: [
        {
          id: 'elevenlabs' as const,
          models: [
            { id: 'eleven_multilingual_v2' },
            { id: 'eleven_flash_v2_5' },
          ],
        },
      ],
      defaultProvider: 'elevenlabs' as const,
      defaultModel: 'eleven_multilingual_v2',
    };

    it('fills the default model and keeps the sliders', () => {
      expect(
        normalizeProjectVoice(
          { voiceId: 'abc', speed: 1.1, stability: 0.5 },
          ctx,
        ),
      ).toEqual({
        voice: {
          provider: 'elevenlabs',
          model: 'eleven_multilingual_v2',
          voiceId: 'abc',
          studioVoiceId: null,
          stability: 0.5,
          speed: 1.1,
        },
        errors: [],
      });
    });

    it('uses the clone own voice id and refuses a clone that is not ready', () => {
      expect(
        normalizeProjectVoice(
          { voiceId: 'ignored', studioVoiceId: 'sv1' },
          {
            ...ctx,
            clone: {
              id: 'sv1',
              provider: 'elevenlabs',
              providerVoiceId: 'clone123',
            },
          },
        ).voice,
      ).toMatchObject({ voiceId: 'clone123', studioVoiceId: 'sv1' });
      expect(
        normalizeProjectVoice({ studioVoiceId: 'sv1' }, { ...ctx, clone: null })
          .errors[0],
      ).toMatch(/not a ready voice/);
    });

    it('refuses an unknown provider or model, a missing voice and sliders out of range', () => {
      const errs = normalizeProjectVoice(
        {
          voiceId: '',
          provider: 'polly',
          model: 'x',
          speed: 2,
          similarity: 'a',
        },
        ctx,
      ).errors.join(' ');
      expect(errs).toMatch(/provider must be one of/);
      expect(errs).toMatch(/voiceId is required/);
      expect(errs).toMatch(/model must be one of/);
      expect(errs).toMatch(/speed must be from 0.7 to 1.2/);
      expect(errs).toMatch(/similarity must be a number/);
    });
  });
});

describe('voice sampler checks', () => {
  const limits = { minSeconds: 60, maxSeconds: 120 };
  const consentText =
    'I agree that my voice is cloned to narrate this company videos.';

  it('needs the ticked box, the consent text, a name and a length in range', () => {
    expect(
      cleanVoiceRequest(
        { name: 'Me', consent: true, consentText, durationSec: 75 },
        limits,
      ),
    ).toMatchObject({ error: null, value: { name: 'Me', durationSec: 75 } });
    expect(
      cleanVoiceRequest(
        { name: 'Me', consent: false, consentText, durationSec: 75 },
        limits,
      ).error,
    ).toMatch(/consent/);
    expect(
      cleanVoiceRequest(
        { name: 'Me', consent: true, consentText: 'ok', durationSec: 75 },
        limits,
      ).error,
    ).toMatch(/consent text/);
    expect(
      cleanVoiceRequest(
        { name: 'Me', consent: true, consentText, durationSec: 20 },
        limits,
      ).error,
    ).toMatch(/at least 60 seconds/);
    expect(
      cleanVoiceRequest(
        { name: 'Me', consent: true, consentText, durationSec: 200 },
        limits,
      ).error,
    ).toMatch(/at most 120 seconds/);
  });

  it('keeps only small, known check values', () => {
    const out = cleanVoiceRequest(
      {
        name: 'Me',
        consent: true,
        consentText,
        durationSec: 90,
        checks: { noiseDb: -55.12345, noiseOk: true, 'bad key': 1, note: 'x' },
      },
      limits,
    );
    expect(out.value?.checks).toEqual({ noiseDb: -55.123, noiseOk: true });
  });

  it('accepts the sampler formats by type and by file signature', () => {
    expect(voiceSampleMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(voiceSampleMime('video/mp4')).toBeNull();
    const webm = Buffer.concat([
      Buffer.from('1a45dfa3', 'hex'),
      Buffer.alloc(20),
    ]);
    const wav = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WAVE'),
      Buffer.alloc(8),
    ]);
    const m4a = Buffer.concat([
      Buffer.alloc(4),
      Buffer.from('ftypM4A '),
      Buffer.alloc(8),
    ]);
    expect(looksLikeAudio(webm)).toBe(true);
    expect(looksLikeAudio(wav)).toBe(true);
    expect(looksLikeAudio(m4a)).toBe(true);
    expect(looksLikeAudio(Buffer.from('<html><body>nope</body></html>'))).toBe(
      false,
    );
    expect(voiceSampleProblem(webm, 'audio/webm')).toBeNull();
    expect(voiceSampleProblem(Buffer.alloc(0), 'audio/webm')).toMatch(
      /request body/,
    );
    expect(voiceSampleProblem(webm, null)).toMatch(/mimeType must be one of/);
    expect(
      voiceSampleProblem(Buffer.from('plain text file here'), 'audio/webm'),
    ).toMatch(/not an audio/);
  });
});

describe('StudioTtsAvatarSpeechProvider', () => {
  it('speaks with the free mock in a dry run and without an org', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
    const reg = new StudioTtsRegistry(
      fakeEleven() as never,
      new MockTtsProvider(),
      fakeAi() as never,
    );
    const adapter = new StudioTtsAvatarSpeechProvider(reg, { db: {} } as never);
    expect(await adapter.providerFor('o1')).toBe('mock');
    const r = await adapter.getSpeech('Hello there friend', 'mock-a', 'o1');
    expect(r).toMatchObject({ provider: 'mock', mimeType: 'audio/wav' });
    expect(r.words).toHaveLength(3);
    expect((await adapter.voices('o1'))[0].id).toBe('mock-a');
  });

  it('uses ElevenLabs when the org has a key (outside a dry run)', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const reg = new StudioTtsRegistry(
      eleven as never,
      new MockTtsProvider(),
      fakeAi() as never,
    );
    const adapter = new StudioTtsAvatarSpeechProvider(reg, { db: {} } as never);
    expect(await adapter.providerFor('o1')).toBe('elevenlabs');
    expect(await adapter.providerFor(null)).toBe('mock');
    const voices = await adapter.voices('o1');
    // The free sample voices first, then the paid ElevenLabs ones (labelled).
    expect(voices.slice(-1)).toEqual([
      { id: 'stockVoice0001', label: 'Rachel (Premium, paid)', paid: true },
    ]);
    expect(voices.some((v) => v.id === 'mock-a')).toBe(true);
  });

  it('keeps sample voices free and asks to confirm a paid voice', async () => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'false';
    const eleven = fakeEleven();
    const reg = new StudioTtsRegistry(
      eleven as never,
      new MockTtsProvider(),
      fakeAi() as never,
    );
    const adapter = new StudioTtsAvatarSpeechProvider(reg, {
      db: {},
    } as never);
    jest.spyOn(adapter, 'providerFor').mockResolvedValue('elevenlabs');
    const free = await adapter.getSpeech('Hello there', 'mock-a', 'o1');
    expect(free.provider).toBe('mock');
    await expect(
      adapter.getSpeech('Hello there', 'stockVoice0001', 'o1'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'studio_cost_confirm_needed',
      }),
    });
  });
});
