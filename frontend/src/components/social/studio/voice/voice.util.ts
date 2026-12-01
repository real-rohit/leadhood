import type { StudioScript, StudioTtsVoice } from '@/services/video-studio.service';
import { HINT_LIMITS } from '@/components/video-studio/recorder/logic';

/**
 * Pure rules of the faceless Voice step and the "My voice" sampler (no React, no network).
 * The server checks the sample length, size and type again.
 */

export const STUDIO_VOICES_KEY = ['video-studio', 'voices'] as const;

/** Narration defaults when the project has no voice settings yet (ElevenLabs' own defaults). */
export const STUDIO_VOICE_DEFAULTS = { stability: 0.5, similarity: 0.75, speed: 1 } as const;

/** The server takes a sample of at most this many bytes. */
export const STUDIO_VOICE_SAMPLE_MAX_BYTES = 25 * 1024 * 1024;

/** How long the room is measured (quiet) before the reading starts. */
export const STUDIO_NOISE_CHECK_MS = 3000;

/** Background noise above this (dBFS) makes a poor clone. Same limit as the recorder's noise hint. */
export const STUDIO_VOICE_NOISY_DB = HINT_LIMITS.noisyDb;
/** A recording whose loudest moment stays under this (dBFS) did not catch the voice. */
export const STUDIO_VOICE_SILENT_DB = HINT_LIMITS.silentDb;

/** Recorder types in order of preference; the server takes webm, ogg, mp4/m4a, mpeg and wav. */
export const STUDIO_VOICE_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
] as const;

/** First recorder type the browser supports; '' lets the browser choose. */
export function pickVoiceMimeType(isTypeSupported: ((type: string) => boolean) | undefined): string {
  if (!isTypeSupported) return '';
  for (const type of STUDIO_VOICE_MIME_CANDIDATES) {
    try {
      if (isTypeSupported(type)) return type;
    } catch {
      // Some browsers throw on unknown codec strings.
    }
  }
  return '';
}

/** The `?mimeType=` the server wants: the bare type without codecs (audio/webm). */
export function sampleMimeParam(mimeType: string | null | undefined): string {
  const bare = (mimeType || '').split(';')[0].trim().toLowerCase();
  return bare || 'audio/webm';
}

/** Min / max reading length from the org's faceless settings (server limits: min 30..300 s, max ≤ 600 s, min ≤ max). */
export function sampleSecondsRange(min: number | undefined, max: number | undefined): { min: number; max: number } {
  const lo = Math.round(Math.min(300, Math.max(30, Number(min) || 60)));
  const hi = Math.round(Math.min(600, Math.max(lo, Number(max) || 120)));
  return { min: lo, max: hi };
}

/** Mic level (dBFS) as 0..100 for a meter: −60 dB and below is empty, 0 dB is full. */
export function levelPercent(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.round(Math.min(100, Math.max(0, ((db + 60) / 60) * 100)));
}

export type NoiseVerdict = 'quiet' | 'noisy';
export function noiseVerdict(noiseDb: number): NoiseVerdict {
  return noiseDb > STUDIO_VOICE_NOISY_DB ? 'noisy' : 'quiet';
}

/** Characters the narration speaks: every script line (the hook and CTA are lines too). */
export function scriptCharacters(script: Pick<StudioScript, 'lines'> | null | undefined): number {
  return (script?.lines ?? []).reduce((n, line) => n + (line.text || '').trim().length, 0);
}

/** Local TTS estimate: characters × price per 1 000 characters. */
export function ttsEstimateUsd(chars: number, usdPer1kChars: number | null | undefined): number {
  const price = Number(usdPer1kChars) || 0;
  return chars > 0 && price > 0 ? (chars / 1000) * price : 0;
}

/**
 * Voice list order: my default clone first, then my other clones, then the team's clones, then
 * stock voices (by name within each group).
 */
export function sortTtsVoices(voices: StudioTtsVoice[], myStudioVoiceIds: Set<string>): StudioTtsVoice[] {
  const rank = (v: StudioTtsVoice) => {
    const mine = !!v.studioVoiceId && myStudioVoiceIds.has(v.studioVoiceId);
    if (mine) return v.isDefault ? 0 : 1;
    return v.kind === 'cloned' ? 2 : 3;
  };
  return [...voices].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** A member keeps at most this many voices (the server checks it too). */
export const STUDIO_MAX_VOICES_PER_MEMBER = 10;
/** A member keeps at most this many saved avatars (the server checks it too). */
export const STUDIO_MAX_AVATARS_PER_MEMBER = 20;

/** The member's voices for "My voices": the default first, then newest first; deleted ones left out. */
export function myVoicesInOrder<T extends { userId: string; status: string; isDefault?: boolean; createdAt: string }>(
  voices: readonly T[],
  myId: string | null | undefined,
): T[] {
  return voices
    .filter((v) => v.userId === myId && v.status !== 'deleted')
    .sort((a, b) => {
      if (!!a.isDefault !== !!b.isDefault) return a.isDefault ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
}

/** Voices that count toward the per-member limit (ready, or still being made). */
export function countedVoices<T extends { status: string }>(voices: readonly T[]): number {
  return voices.filter((v) => v.status === 'ready' || v.status === 'cloning').length;
}
