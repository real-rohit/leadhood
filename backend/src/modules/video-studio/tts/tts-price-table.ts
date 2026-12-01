import type { StudioTtsModel, StudioTtsProviderId } from '../studio.types.js';

/**
 * TTS models and prices. ElevenLabs API list price (checked 2026-11-12): Multilingual v2 / v3
 * $0.08, Flash / Turbo v2.5 $0.04 per 1k characters; plan credits can cost more (overage up to
 * about $0.30 for v2 on small plans). The table keeps $0.10 / $0.05, a little above list.
 *
 * Quote AND charge (StudioTtsRegistry): a System Console mediaPrices row "elevenlabs:<model>" or
 * "gemini:<model>" (usdPer1kChars) overrides the price here for both. Gemini voice calls are
 * charged from the call's real tokens when the answer has them (geminiTtsCostUsd), else from here.
 */
export const TTS_MODEL_TABLE: Record<StudioTtsProviderId, StudioTtsModel[]> = {
  elevenlabs: [
    {
      id: 'eleven_multilingual_v2',
      label: 'Multilingual v2 (best quality)',
      usdPer1kChars: 0.1,
      languages: ['en', 'hi', 'multi'],
    },
    {
      id: 'eleven_v3',
      label: 'Eleven v3 (most expressive)',
      usdPer1kChars: 0.1,
      languages: ['en', 'hi', 'multi'],
    },
    {
      id: 'eleven_flash_v2_5',
      label: 'Flash v2.5 (fast, cheaper)',
      usdPer1kChars: 0.05,
      languages: ['en', 'hi', 'multi'],
    },
    {
      id: 'eleven_turbo_v2_5',
      label: 'Turbo v2.5 (cheaper)',
      usdPer1kChars: 0.05,
      languages: ['en', 'hi', 'multi'],
    },
  ],
  // Gemini TTS: about $0.5 per 1M text tokens in and $10 (Flash) / $20 (Pro) per 1M audio tokens out
  // (32 audio tokens a second; 1k characters is about a minute of speech). ESTIMATES, late 2026.
  gemini: [
    {
      id: 'gemini-2.5-flash-preview-tts',
      label: 'Gemini Flash voice (cheapest)',
      usdPer1kChars: 0.025,
      languages: ['en', 'hi', 'multi'],
    },
    {
      id: 'gemini-2.5-pro-preview-tts',
      label: 'Gemini Pro voice (more natural)',
      usdPer1kChars: 0.05,
      languages: ['en', 'hi', 'multi'],
    },
  ],
  // Leadhood voice tiers (provider 'tier'): priced like the first engine of each tier.
  tier: [
    { id: 'basic', label: 'Basic', usdPer1kChars: 0.025, languages: ['en', 'hi', 'multi'] },
    { id: 'natural', label: 'Natural', usdPer1kChars: 0.05, languages: ['en', 'hi', 'multi'] },
    { id: 'premium', label: 'Premium', usdPer1kChars: 0.1, languages: ['en', 'hi', 'multi'] },
    { id: 'own', label: 'Your own voice', usdPer1kChars: 0.1, languages: ['en', 'hi', 'multi'] },
  ],
  mock: [
    {
      id: 'mock-tts',
      label: 'Test voice (free, no words)',
      usdPer1kChars: 0,
      languages: ['multi'],
    },
  ],
};

export const TTS_PROVIDER_LABELS: Record<StudioTtsProviderId, string> = {
  elevenlabs: 'ElevenLabs',
  gemini: 'Gemini voice (cheaper)',
  tier: 'Leadhood voice',
  mock: 'Test voice (dry run)',
};

/** Longest text one TTS request may carry (Multilingual v2 takes 10 000; we stay well under). */
export const TTS_MAX_CHARS = 5000;

export function ttsModels(provider: StudioTtsProviderId): StudioTtsModel[] {
  return (TTS_MODEL_TABLE[provider] ?? []).map((m) => ({
    ...m,
    languages: [...m.languages],
  }));
}

export function findTtsModel(
  provider: StudioTtsProviderId,
  modelId: string | null | undefined,
): StudioTtsModel | null {
  return (
    (TTS_MODEL_TABLE[provider] ?? []).find((m) => m.id === modelId) ?? null
  );
}

/** Estimated price of `chars` characters on a model (0 for an unknown model). */
export function estimateTtsUsd(
  provider: StudioTtsProviderId,
  modelId: string | null | undefined,
  chars: number,
): number {
  const model = findTtsModel(provider, modelId);
  const n = Number.isFinite(chars) && chars > 0 ? chars : 0;
  if (!model || !n) return 0;
  return Math.round((n / 1000) * model.usdPer1kChars * 10_000) / 10_000;
}
