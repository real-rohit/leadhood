import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  alignmentToWords,
  cleanWordTimings,
  type CharacterAlignment,
} from '../avatar/avatar-speech.util.js';
import { probeMedia } from '../render/ffmpeg-runner.js';
import { providerErrorText } from '../providers/video-provider.util.js';
import type { StudioTtsModel, StudioTtsVoice } from '../studio.types.js';
import {
  makeTtsTempDir,
  type StudioTtsCloneRequest,
  type StudioTtsProvider,
  type StudioTtsRequest,
  type StudioTtsResult,
  type StudioTtsWord,
} from './tts-provider.interface.js';
import {
  estimateTtsUsd,
  findTtsModel,
  TTS_MAX_CHARS,
  TTS_PROVIDER_LABELS,
  ttsModels,
} from './tts-price-table.js';

const ELEVENLABS_API = 'https://api.elevenlabs.io';
const JSON_TIMEOUT_MS = 30_000;
const SPEECH_TIMEOUT_MS = 120_000;
const CLONE_TIMEOUT_MS = 180_000;
const VOICE_ID = /^[A-Za-z0-9]{8,64}$/;

/** An error answer of ElevenLabs, in its own words (never a header or key). */
export class ElevenLabsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ElevenLabsError';
  }
}

/** GET /v1/voices -> stock voices (the account's own clones are left out: the org lists those). */
export function parseElevenLabsVoices(body: unknown): StudioTtsVoice[] {
  const list = (body as { voices?: unknown })?.voices;
  if (!Array.isArray(list)) return [];
  const out: StudioTtsVoice[] = [];
  for (const raw of list) {
    const v = (raw ?? {}) as Record<string, unknown>;
    const id = typeof v.voice_id === 'string' ? v.voice_id : '';
    if (!id || v.category === 'cloned') continue;
    const labels = (v.labels ?? {}) as Record<string, unknown>;
    const language =
      typeof labels.language === 'string'
        ? labels.language
        : typeof labels.accent === 'string'
          ? labels.accent
          : undefined;
    out.push({
      id,
      name: typeof v.name === 'string' && v.name.trim() ? v.name.trim() : id,
      kind: 'stock',
      ...(language ? { language } : {}),
      previewUrl:
        typeof v.preview_url === 'string' && /^https:\/\//i.test(v.preview_url)
          ? v.preview_url
          : null,
      studioVoiceId: null,
    });
  }
  return out;
}

/** POST /v1/text-to-speech/{voice}/with-timestamps -> audio bytes + word timings. */
export function parseElevenLabsSpeech(body: unknown): {
  audio: Buffer;
  words: StudioTtsWord[];
  durationMs: number;
} {
  const b = (body ?? {}) as Record<string, unknown>;
  const base64 = typeof b.audio_base64 === 'string' ? b.audio_base64 : '';
  const audio = Buffer.from(base64, 'base64');
  if (!audio.length) throw new Error('ElevenLabs sent no audio');
  const alignment = (b.alignment ??
    b.normalized_alignment) as CharacterAlignment | null;
  const ok =
    alignment &&
    Array.isArray(alignment.characters) &&
    Array.isArray(alignment.character_start_times_seconds) &&
    Array.isArray(alignment.character_end_times_seconds);
  const words = ok ? cleanWordTimings(alignmentToWords(alignment)) : [];
  const ends = ok ? alignment.character_end_times_seconds : [];
  const lastEnd = ends.length
    ? Math.max(...ends.map(Number).filter(isFinite))
    : 0;
  return {
    audio,
    words,
    durationMs: Math.round(
      Math.max(lastEnd * 1000, words[words.length - 1]?.endMs ?? 0),
    ),
  };
}

/** The JSON body ElevenLabs gets for a speech request. */
export function elevenLabsSpeechBody(req: StudioTtsRequest) {
  const settings: Record<string, number> = {};
  if (typeof req.stability === 'number') settings.stability = req.stability;
  if (typeof req.similarity === 'number')
    settings.similarity_boost = req.similarity;
  if (typeof req.speed === 'number') settings.speed = req.speed;
  const language = String(req.language ?? '')
    .toLowerCase()
    .slice(0, 2);
  return {
    text: req.text,
    model_id: req.model,
    ...(Object.keys(settings).length ? { voice_settings: settings } : {}),
    // Flash / Turbo v2.5 take a language code; 'hinglish' and others are left to the model.
    ...(/^(en|hi)$/.test(language) && /v2_5/.test(req.model)
      ? { language_code: language }
      : {}),
  };
}

/**
 * ElevenLabs: text-to-speech with character timestamps, Instant Voice Clone, voice delete and the
 * stock voice list. The key (xi-api-key) goes only to api.elevenlabs.io and comes only from
 * AiCoreService.getVideoProviderKey(orgId, 'elevenlabs'). Never reached in a dry run.
 */
@Injectable()
export class ElevenLabsTtsProvider implements StudioTtsProvider {
  readonly id = 'elevenlabs' as const;
  readonly label = TTS_PROVIDER_LABELS.elevenlabs;
  readonly canClone = true;

  constructor(
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
  ) {}

  models(): StudioTtsModel[] {
    return ttsModels('elevenlabs');
  }

  async isAvailable(orgId: string): Promise<boolean> {
    return !!(await this.ai.getVideoProviderKey(orgId, 'elevenlabs'));
  }

  async listVoices(orgId: string): Promise<StudioTtsVoice[]> {
    const key = await this.requireKey(orgId);
    const data = await this.call(key, '/v1/voices', { method: 'GET' });
    return parseElevenLabsVoices(data);
  }

  async synthesize(
    orgId: string,
    req: StudioTtsRequest,
  ): Promise<StudioTtsResult> {
    const text = String(req?.text ?? '').trim();
    if (!text) throw new Error('There is no text to read out.');
    if (text.length > TTS_MAX_CHARS) {
      throw new Error(
        `The narration can be at most ${TTS_MAX_CHARS} characters.`,
      );
    }
    if (!VOICE_ID.test(String(req?.voiceId ?? ''))) {
      throw new Error('Pick an ElevenLabs voice for the narration.');
    }
    if (!findTtsModel(this.id, req.model)) {
      throw new Error(`"${req.model}" is not an ElevenLabs model.`);
    }
    const key = await this.requireKey(orgId);
    const data = await this.call(
      key,
      `/v1/text-to-speech/${req.voiceId}/with-timestamps?output_format=mp3_44100_128`,
      {
        method: 'POST',
        json: elevenLabsSpeechBody({ ...req, text }),
        timeoutMs: SPEECH_TIMEOUT_MS,
      },
    );
    // ElevenLabs answered, so the characters are billed even if the rest fails here.
    const billedUsd = estimateTtsUsd(this.id, req.model, text.length);
    let speech: ReturnType<typeof parseElevenLabsSpeech>;
    let audioPath: string;
    try {
      speech = parseElevenLabsSpeech(data);
      const dir = await makeTtsTempDir();
      audioPath = path.join(dir, 'narration.mp3');
      await fsp.writeFile(audioPath, speech.audio);
    } catch (err) {
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
        billedUsd,
      });
    }
    const probed = await probeMedia(audioPath).catch(() => null);
    return {
      audioPath,
      mime: 'audio/mpeg',
      durationMs: Math.max(speech.durationMs, probed?.durationMs ?? 0),
      chars: text.length,
      words: speech.words,
      costUsd: billedUsd,
      dryRun: false,
    };
  }

  async cloneVoice(
    orgId: string,
    req: StudioTtsCloneRequest,
  ): Promise<{ providerVoiceId: string; dryRun: boolean }> {
    const key = await this.requireKey(orgId);
    const bytes = await fsp.readFile(req.samplePath);
    const form = new FormData();
    form.append('name', String(req.name || 'Studio voice').slice(0, 100));
    form.append(
      'files',
      new Blob([new Uint8Array(bytes)], { type: req.mime || 'audio/mpeg' }),
      `sample${extensionFor(req.mime)}`,
    );
    form.append('remove_background_noise', 'true');
    const data = await this.call(key, '/v1/voices/add', {
      method: 'POST',
      form,
      timeoutMs: CLONE_TIMEOUT_MS,
    });
    const raw = (data as { voice_id?: unknown })?.voice_id;
    const id = typeof raw === 'string' ? raw : '';
    if (!VOICE_ID.test(id)) {
      throw new Error('ElevenLabs did not return a voice. Try again later.');
    }
    return { providerVoiceId: id, dryRun: false };
  }

  async deleteVoice(orgId: string, providerVoiceId: string): Promise<void> {
    if (!VOICE_ID.test(String(providerVoiceId ?? ''))) return;
    const key = await this.requireKey(orgId);
    try {
      await this.call(key, `/v1/voices/${providerVoiceId}`, {
        method: 'DELETE',
      });
    } catch (err) {
      // Already gone at ElevenLabs: nothing left to delete.
      if (err instanceof ElevenLabsError && err.status === 404) return;
      throw err;
    }
  }

  private async requireKey(orgId: string): Promise<string> {
    const key = await this.ai.getVideoProviderKey(orgId, 'elevenlabs');
    if (!key) {
      throw new Error(
        'An ElevenLabs API key is needed for this voice (Settings → AI).',
      );
    }
    return key;
  }

  private async call(
    key: string,
    pathAndQuery: string,
    init: {
      method: 'GET' | 'POST' | 'DELETE';
      json?: unknown;
      form?: FormData;
      timeoutMs?: number;
    },
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      'xi-api-key': key,
      Accept: 'application/json',
    };
    if (init.json !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${ELEVENLABS_API}${pathAndQuery}`, {
      method: init.method,
      headers,
      body:
        init.form ??
        (init.json !== undefined ? JSON.stringify(init.json) : undefined),
      redirect: 'error',
      signal: AbortSignal.timeout(init.timeoutMs ?? JSON_TIMEOUT_MS),
    });
    const raw = await res.text();
    let data: unknown = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const why = providerErrorText(data, raw.slice(0, 200) || res.statusText);
      throw new ElevenLabsError(
        `ElevenLabs answered ${res.status}: ${why}`.slice(0, 400),
        res.status,
      );
    }
    return data ?? {};
  }
}

function extensionFor(mime: string): string {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webm')) return '.webm';
  if (m.includes('ogg')) return '.ogg';
  if (m.includes('wav') || m.includes('wave')) return '.wav';
  if (m.includes('mp4') || m.includes('m4a')) return '.m4a';
  return '.mp3';
}
