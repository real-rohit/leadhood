'use client';

/**
 * Video Studio quality tiers (PRD v2.1 FR-07 / FR-22). Customers pick a quality, never an AI
 * company: clip tiers Smart Mix / Low price / Good quality / Best quality, voice tiers Basic /
 * Natural / Premium / Your own voice. Labels come from webStudioTiers.* (12 languages); the
 * prices from GET /video-studio/tiers. Tool ids in "Generate with" are `tier:<id>`.
 */
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import type { AppT } from '@/i18n/app';
import { videoStudioService } from '@/services/video-studio.service';

export const STUDIO_CLIP_TIERS = ['smart_mix', 'budget', 'good', 'best'] as const;
export type StudioClipTierId = (typeof STUDIO_CLIP_TIERS)[number];
export const STUDIO_VOICE_TIERS = ['basic', 'natural', 'premium', 'own'] as const;
export type StudioVoiceTierId = (typeof STUDIO_VOICE_TIERS)[number];

export interface StudioTier {
  id: StudioClipTierId;
  label: string;
  creditsPer5s: number;
  available: boolean;
}

export const isClipTierId = (v: unknown): v is StudioClipTierId =>
  typeof v === 'string' && (STUDIO_CLIP_TIERS as readonly string[]).includes(v);

/** `tier:good` → 'good'; anything else → null. */
export function tierOfTool(toolId: string | null | undefined): StudioClipTierId | null {
  const id = String(toolId || '');
  const tier = id.startsWith('tier:') ? id.slice(5) : '';
  return isClipTierId(tier) ? tier : null;
}

/** The i18n key of a tier's name (webStudioTiers.clip.<id>). */
export const clipTierKey = (id: StudioClipTierId) => `webStudioTiers.clip.${id}` as const;
export const voiceTierKey = (id: StudioVoiceTierId) => `webStudioTiers.voice.${id}` as const;

/**
 * Label and description of a "Generate with" tool in the person's language: a tier tool gets
 * its translated tier name and line; any other tool keeps what the server sent.
 */
export function toolText(
  tool: { id: string; label: string; description: string },
  t: AppT,
): { label: string; description: string } {
  const tier = tierOfTool(tool.id);
  if (!tier) return { label: tool.label, description: tool.description };
  return { label: t(clipTierKey(tier) as never), description: t(`webStudioTiers.line.${tier}` as never) };
}

/** A provider's name in the person's language: the tiers say "Leadhood" / "Leadhood voice". */
export function providerName(p: { id: string; label: string }, t: AppT, kind: 'clip' | 'voice' = 'clip'): string {
  return p.id === 'tier' ? t(`webStudioTiers.provider.${kind}` as never) : p.label;
}

/** A model's name in the person's language: a tier id gets its translated tier name. */
export function modelName(providerId: string | null | undefined, m: { id: string; label: string }, t: AppT): string {
  if (providerId !== 'tier') return m.label;
  if (isClipTierId(m.id)) return t(clipTierKey(m.id) as never);
  if ((STUDIO_VOICE_TIERS as readonly string[]).includes(m.id)) return t(voiceTierKey(m.id as StudioVoiceTierId) as never);
  return m.label;
}

/** The tiers this org can pick, with their price in credits per 5-second clip. */
export function useStudioTiers(enabled = true) {
  return useQuery({
    queryKey: ['video-studio', 'tiers'],
    queryFn: () => api.get<StudioTier[]>('/video-studio/tiers'),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Super Admin module `studioV2` (organizations.settings.enabledModules.studioV2): the older
 * non-wizard Studio screens show quality tiers instead of provider pickers. The wizard does not
 * depend on it. False while loading and on an older server.
 */
export function useStudioV2(): boolean {
  const { data } = useQuery({
    queryKey: ['video-studio', 'config'],
    queryFn: () => videoStudioService.config(),
    staleTime: 60_000,
    retry: false,
  });
  return (data as { studioV2?: boolean } | undefined)?.studioV2 === true;
}
