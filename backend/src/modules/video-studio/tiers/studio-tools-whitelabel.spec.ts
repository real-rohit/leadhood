import { buildStudioTools } from '../studio-tools.util';
import { publicModels } from '../providers/price-table';

const PROVIDER_NAMES = /\b(veo|flow|google flow|heygen|gemini|nano banana|elevenlabs|fal|replicate|runway|higgsfield|kling)\b/i;

const input = (whiteLabel: boolean) => ({
  aspect: '9:16' as const,
  seconds: 5,
  settings: { aiVideo: true, aiImages: true, productMedia: true },
  providers: [
    { id: 'veo', label: 'Google Veo', available: true, unavailableReason: null, models: publicModels('veo'), builtIn: true },
    { id: 'fal', label: 'fal.ai', available: true, unavailableReason: null, models: publicModels('fal'), builtIn: true },
    {
      id: 'tier',
      label: 'Leadhood',
      available: true,
      unavailableReason: null,
      builtIn: false,
      models: ['smart_mix', 'budget', 'good', 'best'].map((id) => ({
        id,
        label: id,
        family: 'tier',
        usdPerSecond: 0.1,
        minSeconds: 5,
        maxSeconds: 10,
        secondsOptions: [5, 10],
        aspects: ['9:16', '1:1', '16:9'] as any,
        imageToVideo: true,
        textToVideo: true,
      })),
      modelLines: { good: 'Sharp, natural clips for most ads and reels.' },
      modelReasons: { best: 'This quality cannot make the clip right now.' },
    },
  ],
  priceOf: () => 0.5,
  creditsPerUsd: 100,
  imageUsd: 0.04,
  hasProductPhoto: true,
  hasProductMedia: true,
  hasVeoClip: false,
  whiteLabel,
});

describe('Generate-with tools: white label (FR-07)', () => {
  it('offers AI clips only as the quality tiers, with no AI company named', () => {
    const tools = buildStudioTools(input(true));
    const ai = tools.filter((t) => t.group === 'veo' || t.group === 'ai_video' || t.group === 'external');
    expect(ai.map((t) => t.id)).toEqual(['tier:smart_mix', 'tier:budget', 'tier:good', 'tier:best']);
    expect(ai.find((t) => t.id === 'tier:good')!.description).toMatch(/Sharp/);
    expect(ai.find((t) => t.id === 'tier:best')!.available).toBe(false);
    expect(ai.find((t) => t.id === 'tier:good')!.credits).toBe(50);
    for (const t of tools) {
      expect(`${t.label} ${t.description} ${t.unavailableReason ?? ''}`).not.toMatch(PROVIDER_NAMES);
    }
  });

  it('without white label the tiers are not listed twice next to the providers', () => {
    const tools = buildStudioTools(input(false));
    expect(tools.some((t) => t.provider === 'tier')).toBe(false);
    expect(tools.some((t) => t.provider === 'veo')).toBe(true);
  });
});
