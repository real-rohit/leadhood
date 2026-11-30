/**
 * Text-to-speech providers for the Video Studio (faceless narration, voice clones, avatar voices).
 * Contract: docs/video-studio/faceless-wave.md. Feature code talks to StudioTtsRegistry, never to
 * a provider class.
 *
 * Rules every provider follows:
 * - Keys come only from AiCoreService.getVideoProviderKey (ElevenLabs: 'elevenlabs').
 * - Providers do not check spend caps or log usage: the registry does that around each call.
 * - Dry run (studioAiDryRun()): the registry sends every call to the mock provider, so no
 *   provider reaches the network.
 * - synthesize() writes the audio to a temp file ({ audioPath }); the caller uploads or reads it
 *   and then calls discardTtsAudio().
 */

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  StudioTtsModel,
  StudioTtsProviderId,
  StudioTtsVoice,
} from '../studio.types.js';

export interface StudioTtsWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface StudioTtsRequest {
  text: string;
  voiceId: string;
  model: string;
  /** 0..1 */
  stability?: number;
  /** 0..1 */
  similarity?: number;
  /** 0.7..1.2 */
  speed?: number;
  language?: string;
}

export interface StudioTtsResult {
  /** Temp file with the audio (remove it with discardTtsAudio). */
  audioPath: string;
  mime: string;
  durationMs: number;
  chars: number;
  words: StudioTtsWord[];
  /** Estimated cost (0 in a dry run). */
  costUsd: number;
  dryRun: boolean;
}

export interface StudioTtsCloneRequest {
  name: string;
  /** The sample on disk. */
  samplePath: string;
  mime: string;
  /** studio_voices.id: names the dry-run clone (dry-run-voice-<ref>). */
  ref?: string;
}

export interface StudioTtsProvider {
  readonly id: StudioTtsProviderId;
  readonly label: string;
  readonly canClone: boolean;
  /** Models with their estimated price per 1k characters. */
  models(): StudioTtsModel[];
  /** Key saved for this org. */
  isAvailable(orgId: string): Promise<boolean>;
  /** The provider's stock voices (not the org's clones). */
  listVoices(orgId: string): Promise<StudioTtsVoice[]>;
  synthesize(orgId: string, req: StudioTtsRequest): Promise<StudioTtsResult>;
  cloneVoice(
    orgId: string,
    req: StudioTtsCloneRequest,
  ): Promise<{ providerVoiceId: string; dryRun: boolean }>;
  deleteVoice(orgId: string, providerVoiceId: string): Promise<void>;
}

/** Prefix of the private temp folder each synthesized audio file gets. */
export const TTS_TEMP_PREFIX = 'vs-tts-';

export async function makeTtsTempDir(): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), TTS_TEMP_PREFIX));
}

/** Removes a synthesized audio file and its private temp folder. Safe to call twice. */
export async function discardTtsAudio(
  audioPath: string | null | undefined,
): Promise<void> {
  if (!audioPath) return;
  const dir = path.dirname(audioPath);
  if (path.basename(dir).startsWith(TTS_TEMP_PREFIX)) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  } else {
    await fsp.rm(audioPath, { force: true }).catch(() => undefined);
  }
}
