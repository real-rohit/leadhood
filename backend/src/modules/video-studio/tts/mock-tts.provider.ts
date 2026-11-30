import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { Injectable } from '@nestjs/common';
import {
  estimateWordTimings,
  MOCK_VOICES,
  synthBabbleWav,
} from '../avatar/avatar-speech.util.js';
import type { StudioTtsModel, StudioTtsVoice } from '../studio.types.js';
import {
  makeTtsTempDir,
  type StudioTtsCloneRequest,
  type StudioTtsProvider,
  type StudioTtsRequest,
  type StudioTtsResult,
} from './tts-provider.interface.js';
import { TTS_PROVIDER_LABELS, ttsModels } from './tts-price-table.js';

/** Prefix of every voice id a dry-run clone gets. */
export const DRY_RUN_VOICE_PREFIX = 'dry-run-voice-';

/**
 * Dry run and tests: no network, no cost. The audio is a hummed WAV made right here that follows
 * word timings guessed from the text (the same for the same text, voice and speed), so the
 * narration step, captions and the timeline can be tested end to end. In a dry run the registry
 * sends every TTS call here, whatever provider was picked.
 */
@Injectable()
export class MockTtsProvider implements StudioTtsProvider {
  readonly id = 'mock' as const;
  readonly label = TTS_PROVIDER_LABELS.mock;
  readonly canClone = true;

  models(): StudioTtsModel[] {
    return ttsModels('mock');
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async listVoices(): Promise<StudioTtsVoice[]> {
    return MOCK_VOICES.map((v) => ({
      id: v.id,
      name: v.label,
      kind: 'stock' as const,
      language: 'multi',
      previewUrl: null,
      studioVoiceId: null,
    }));
  }

  async synthesize(
    _orgId: string,
    req: StudioTtsRequest,
  ): Promise<StudioTtsResult> {
    const text = String(req?.text ?? '').trim();
    if (!text) throw new Error('There is no text to read out.');
    const voiceId = String(req?.voiceId ?? '');
    const speed =
      typeof req?.speed === 'number' && req.speed > 0
        ? Math.min(1.2, Math.max(0.7, req.speed))
        : 1;
    const wpm = Math.round((150 + ((voiceId.length * 7) % 21) - 10) * speed);
    const words = estimateWordTimings(text, { wpm });
    const durationMs = (words[words.length - 1]?.endMs ?? 0) + 400;
    const dir = await makeTtsTempDir();
    const audioPath = path.join(dir, 'narration.wav');
    await fsp.writeFile(audioPath, synthBabbleWav(words, durationMs));
    return {
      audioPath,
      mime: 'audio/wav',
      durationMs,
      chars: text.length,
      words,
      costUsd: 0,
      dryRun: true,
    };
  }

  async cloneVoice(
    _orgId: string,
    req: StudioTtsCloneRequest,
  ): Promise<{ providerVoiceId: string; dryRun: boolean }> {
    const ref =
      typeof req?.ref === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(req.ref)
        ? req.ref
        : createHash('sha1')
            .update(`${req?.name ?? ''}|${req?.samplePath ?? ''}`)
            .digest('hex')
            .slice(0, 16);
    return { providerVoiceId: `${DRY_RUN_VOICE_PREFIX}${ref}`, dryRun: true };
  }

  async deleteVoice(): Promise<void> {
    // Nothing was made anywhere.
  }
}
