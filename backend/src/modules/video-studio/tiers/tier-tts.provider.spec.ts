import { TierTtsProvider, VOICE_TIER_UNAVAILABLE } from './tier-tts.provider';

const ORG = 'org-1';
const PROVIDER_NAMES = /\b(gemini|elevenlabs)\b/i;

function engine(id: string, opts: { fail?: boolean; available?: boolean } = {}) {
  return {
    id,
    label: id,
    canClone: id === 'elevenlabs',
    available: opts.available !== false,
    models: () => [],
    isAvailable: async () => opts.available !== false,
    listVoices: async () => [{ id: `${id}Voice`, name: `${id === 'gemini' ? 'Kore' : 'Rachel'}`, kind: 'stock' as const }],
    synthesize: jest.fn(async (_org: string, req: any) => {
      if (opts.fail) throw new Error(`${id} is down`);
      return { audioPath: '/tmp/a.mp3', mime: 'audio/mpeg', durationMs: 1000, chars: req.text.length, words: [], costUsd: 0.01, dryRun: false };
    }),
    cloneVoice: jest.fn(async () => ({ providerVoiceId: 'clone123', dryRun: false })),
    deleteVoice: jest.fn(async () => undefined),
  };
}

function build(engines: Record<string, ReturnType<typeof engine>>) {
  const attempts: any[] = [];
  const registry = {
    register: jest.fn(),
    get: (id: string) => {
      if (!engines[id]) throw new Error('unknown');
      return engines[id];
    },
    available: async (p: any) => p.available,
  };
  const store = { healthy: async () => true, logAttempt: async (r: any) => attempts.push(r) };
  return { provider: new TierTtsProvider(registry as any, store as any), attempts };
}

const REQ = { text: 'Namaste', voiceId: 'gemini:Kore', model: 'natural' };

describe('TierTtsProvider (voice tiers)', () => {
  it('reads with the tier engine of the picked voice', async () => {
    const g = engine('gemini');
    const e = engine('elevenlabs');
    const { provider, attempts } = build({ gemini: g, elevenlabs: e });
    await provider.synthesize(ORG, REQ);
    expect(g.synthesize).toHaveBeenCalledWith(ORG, expect.objectContaining({ voiceId: 'Kore', model: 'gemini-2.5-pro-preview-tts' }));
    expect(attempts.map((a) => [a.tier, a.provider, a.status])).toEqual([['voice_natural', 'gemini', 'ok']]);
  });

  it('falls back inside the tier and logs the failure', async () => {
    const g = engine('gemini', { fail: true });
    const e = engine('elevenlabs');
    const { provider, attempts } = build({ gemini: g, elevenlabs: e });
    await provider.synthesize(ORG, REQ);
    // natural: gemini pro, gemini flash, then the premium engine with its default voice.
    expect(g.synthesize).toHaveBeenCalledTimes(2);
    expect(e.synthesize).toHaveBeenCalledWith(ORG, expect.objectContaining({ voiceId: 'elevenlabsVoice', model: 'eleven_turbo_v2_5' }));
    expect(attempts.map((a) => a.status)).toEqual(['failed', 'failed', 'ok']);
  });

  it('your own voice never switches to another voice', async () => {
    const g = engine('gemini');
    const e = engine('elevenlabs', { fail: true });
    const { provider } = build({ gemini: g, elevenlabs: e });
    await expect(provider.synthesize(ORG, { text: 'Hi', voiceId: 'elevenlabs:clone123', model: 'own' })).rejects.toThrow(VOICE_TIER_UNAVAILABLE);
    expect(g.synthesize).not.toHaveBeenCalled();
    expect(VOICE_TIER_UNAVAILABLE).not.toMatch(PROVIDER_NAMES);
  });

  it('a premium voice uses the premium engine first, skipping engines without a key', async () => {
    const g = engine('gemini');
    const e = engine('elevenlabs', { available: false });
    const { provider } = build({ gemini: g, elevenlabs: e });
    await provider.synthesize(ORG, { text: 'Hi', voiceId: 'elevenlabs:x', model: 'premium' });
    expect(g.synthesize).toHaveBeenCalledWith(ORG, expect.objectContaining({ voiceId: 'Kore', model: 'gemini-2.5-pro-preview-tts' }));
  });

  it('voices and clones carry the engine in the id, never in the name', async () => {
    const { provider } = build({ gemini: engine('gemini'), elevenlabs: engine('elevenlabs') });
    const voices = await provider.listVoices(ORG);
    expect(voices.map((v) => v.id)).toEqual(['gemini:geminiVoice', 'elevenlabs:elevenlabsVoice']);
    expect(voices.map((v) => v.name).join(' ')).not.toMatch(PROVIDER_NAMES);
    expect((await provider.cloneVoice(ORG, { name: 'Me', samplePath: '/x', mime: 'audio/mpeg' })).providerVoiceId).toBe('elevenlabs:clone123');
    expect(provider.models().map((m) => m.id)).toEqual(['basic', 'natural', 'premium', 'own']);
  });
});
