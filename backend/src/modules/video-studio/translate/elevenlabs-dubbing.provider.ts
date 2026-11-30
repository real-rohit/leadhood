import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { forwardRef, Inject, Injectable, Optional } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { providerErrorText } from '../providers/video-provider.util.js';
import { makeTtsTempDir } from '../tts/tts-provider.interface.js';
import type {
  StudioTranslationProvider,
  TranslationPollResult,
  TranslationStartRequest,
  TranslationStartResult,
} from './translation-provider.port.js';

const API = 'https://api.elevenlabs.io';
const JOB_ID = /^[A-Za-z0-9_-]{6,80}$/;
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const JSON_TIMEOUT_MS = 60_000;
const FILE_TIMEOUT_MS = 10 * 60_000;

/**
 * ElevenLabs Dubbing: the voice in another language (the speaker's own voice cloned), the
 * picture as it was. No lip sync. Uses the org's (or the platform's) ElevenLabs key from
 * Settings → AI, like the studio narration.
 */
@Injectable()
export class ElevenLabsDubbingProvider implements StudioTranslationProvider {
  readonly id = 'elevenlabs' as const;
  readonly lipSync = false;

  constructor(
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai?: AiCoreService,
  ) {}

  private async key(orgId: string): Promise<string | null> {
    if (!this.ai) return null;
    return (await this.ai.getVideoProviderKey(orgId, 'elevenlabs')) || null;
  }

  /** The ElevenLabs key is one the org saved itself (not Leadhood's): the dub costs 0 credits. */
  async ownKey(orgId: string): Promise<boolean> {
    if (!this.ai) return false;
    return (await this.ai.videoProviderKeyInfo(orgId, 'elevenlabs'))?.ownKey === true;
  }

  async isAvailable(orgId: string): Promise<boolean> {
    return !!(await this.key(orgId));
  }

  async languages(): Promise<string[] | null> {
    return null;
  }

  private async call(key: string, path: string, init: { method: 'GET' | 'POST'; form?: FormData }) {
    const res = await fetch(`${API}${path}`, {
      method: init.method,
      headers: { 'xi-api-key': key, Accept: 'application/json' },
      body: init.form,
      redirect: 'error',
      signal: AbortSignal.timeout(JSON_TIMEOUT_MS),
    });
    const raw = await res.text();
    let data: any = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new Error(
        `ElevenLabs answered ${res.status}: ${providerErrorText(data, raw.slice(0, 200) || res.statusText)}`.slice(0, 400),
      );
    }
    return data ?? {};
  }

  async start(orgId: string, req: TranslationStartRequest): Promise<TranslationStartResult> {
    const key = await this.key(orgId);
    if (!key) throw new Error('An ElevenLabs API key is needed (Settings → AI).');
    if (!LANG.test(req.targetLanguage)) throw new Error('ElevenLabs cannot dub into this language.');
    const form = new FormData();
    form.set('source_url', req.videoUrl);
    form.set('target_lang', req.targetLanguage);
    if (req.sourceLanguage && LANG.test(req.sourceLanguage)) form.set('source_lang', req.sourceLanguage);
    else form.set('source_lang', 'auto');
    form.set('num_speakers', '1');
    form.set('watermark', 'false');
    form.set('name', req.title.slice(0, 100));
    // Never retried: a second call could bill a second dub.
    const created = await this.call(key, '/v1/dubbing', { method: 'POST', form });
    const id = typeof created?.dubbing_id === 'string' ? created.dubbing_id : '';
    if (!JOB_ID.test(id)) throw new Error('ElevenLabs did not return a dubbing id.');
    return { jobId: id };
  }

  async poll(orgId: string, jobId: string, targetLanguage: string): Promise<TranslationPollResult> {
    if (!JOB_ID.test(jobId)) return { done: true, error: 'Not an ElevenLabs dubbing id' };
    const key = await this.key(orgId);
    if (!key) return { done: true, error: 'The ElevenLabs key was removed (Settings → AI).' };
    const detail = await this.call(key, `/v1/dubbing/${jobId}`, { method: 'GET' });
    const status = String(detail?.status || '').toLowerCase();
    if (status === 'failed' || status === 'error') {
      return { done: true, error: String(detail?.error || 'ElevenLabs could not dub this video').slice(0, 300) };
    }
    if (status !== 'dubbed') return { done: false };
    // The dubbed video (same picture, new voice) for the target language.
    const res = await fetch(`${API}/v1/dubbing/${jobId}/audio/${encodeURIComponent(targetLanguage)}`, {
      headers: { 'xi-api-key': key },
      redirect: 'error',
      signal: AbortSignal.timeout(FILE_TIMEOUT_MS),
    });
    if (!res.ok) return { done: true, error: `ElevenLabs gave no dubbed file (${res.status}).` };
    const mime = (res.headers.get('content-type') || 'video/mp4').split(';')[0].trim();
    const dir = await makeTtsTempDir();
    const path = join(dir, mime.includes('audio') ? 'dub.mp3' : 'dub.mp4');
    await fsp.writeFile(path, Buffer.from(await res.arrayBuffer()));
    return { done: true, file: { path, mime } };
  }
}
