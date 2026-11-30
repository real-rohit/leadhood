import path from 'node:path';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { geminiModelChain, geminiModelRegistry, runWithGeminiModelFallback } from '../../ai/utils/gemini-model-fallback.util.js';
import { probeMedia, ffmpegBin } from '../render/ffmpeg-runner.js';
import { spawn } from 'node:child_process';
import type { StudioTtsModel, StudioTtsVoice } from '../studio.types.js';
import type {
  StudioTtsCloneRequest,
  StudioTtsProvider,
  StudioTtsRequest,
  StudioTtsResult,
  StudioTtsWord,
} from './tts-provider.interface.js';
import { makeTtsTempDir } from './tts-provider.interface.js';
import { runFfmpegCapture } from '../references/studio-reference-stats.util.js';
import { parseSilences, pauseAlignedWordTimings } from './word-timing.util.js';
import {
  estimateTtsUsd,
  findTtsModel,
  TTS_MAX_CHARS,
  ttsModels,
} from './tts-price-table.js';

/** Gemini's prebuilt voices (they all speak Hindi, English and the other Gemini TTS languages). */
export const GEMINI_TTS_VOICES: Array<{ id: string; style: string }> = [
  { id: 'Kore', style: 'Firm' },
  { id: 'Puck', style: 'Upbeat' },
  { id: 'Charon', style: 'Informative' },
  { id: 'Zephyr', style: 'Bright' },
  { id: 'Fenrir', style: 'Excitable' },
  { id: 'Leda', style: 'Youthful' },
  { id: 'Orus', style: 'Firm' },
  { id: 'Aoede', style: 'Breezy' },
  { id: 'Callirrhoe', style: 'Easy-going' },
  { id: 'Autonoe', style: 'Bright' },
  { id: 'Enceladus', style: 'Breathy' },
  { id: 'Iapetus', style: 'Clear' },
  { id: 'Umbriel', style: 'Easy-going' },
  { id: 'Algieba', style: 'Smooth' },
  { id: 'Despina', style: 'Smooth' },
  { id: 'Erinome', style: 'Clear' },
  { id: 'Algenib', style: 'Gravelly' },
  { id: 'Rasalgethi', style: 'Informative' },
  { id: 'Laomedeia', style: 'Upbeat' },
  { id: 'Achernar', style: 'Soft' },
  { id: 'Alnilam', style: 'Firm' },
  { id: 'Schedar', style: 'Even' },
  { id: 'Gacrux', style: 'Mature' },
  { id: 'Pulcherrima', style: 'Forward' },
  { id: 'Achird', style: 'Friendly' },
  { id: 'Zubenelgenubi', style: 'Casual' },
  { id: 'Vindemiatrix', style: 'Gentle' },
  { id: 'Sadachbia', style: 'Lively' },
  { id: 'Sadaltager', style: 'Knowledgeable' },
  { id: 'Sulafat', style: 'Warm' },
];
const VOICE_IDS = new Set(GEMINI_TTS_VOICES.map((v) => v.id));
export const GEMINI_DEFAULT_VOICE = 'Kore';

/** PCM Gemini returns: 24 kHz, 16-bit, mono. */
const PCM_RATE = 24000;
const SPEECH_TIMEOUT_MS = 120_000;
/** Tries per narration and the wait before the next one (grows: 2 s, 4 s). */
export const GEMINI_TTS_ATTEMPTS = 3;
const GEMINI_TTS_BACKOFF_MS = Number(process.env.GEMINI_TTS_BACKOFF_MS ?? 2000);

/** 429 and 5xx are worth another try; a 400/403/404 (bad key, bad model) is not. */
export function geminiTtsRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

/**
 * The text Gemini reads. Speed and language go in a short spoken-style instruction, which Gemini
 * TTS follows ("Say ..."); the words themselves are never changed.
 */
export function geminiSpeechPrompt(req: Pick<StudioTtsRequest, 'text' | 'speed' | 'language'>): string {
  const speed = Number(req.speed);
  const pace =
    Number.isFinite(speed) && speed >= 1.08
      ? ' at a brisk pace'
      : Number.isFinite(speed) && speed <= 0.9
        ? ' slowly and clearly'
        : '';
  const lang = String(req.language ?? '').toLowerCase();
  const tone = lang.startsWith('hi')
    ? 'in natural, warm Hindi like a friendly product guide'
    : 'naturally, like a friendly product guide';
  return `Say ${tone}${pace}:\n${String(req.text ?? '').trim()}`;
}

export function geminiSpeechBody(req: StudioTtsRequest) {
  return {
    contents: [{ parts: [{ text: geminiSpeechPrompt(req) }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: req.voiceId } },
      },
    },
  };
}

/** The base64 audio and its mime from a generateContent answer, or an error. */
export function parseGeminiSpeech(data: unknown): { pcm: Buffer; mime: string } {
  const parts = (data as any)?.candidates?.[0]?.content?.parts;
  const inline = Array.isArray(parts) ? parts.find((p: any) => p?.inlineData?.data)?.inlineData : null;
  if (!inline?.data) {
    const reason = (data as any)?.candidates?.[0]?.finishReason || (data as any)?.promptFeedback?.blockReason;
    throw new Error(`Gemini did not return audio${reason ? ` (${reason})` : ''}. Try again.`);
  }
  return { pcm: Buffer.from(String(inline.data), 'base64'), mime: String(inline.mimeType || 'audio/L16;rate=24000') };
}

/** The sample rate in a mime like "audio/L16;codec=pcm;rate=24000". */
export function pcmRateOf(mime: string): number {
  const m = /rate=(\d{4,6})/i.exec(mime);
  return m ? Number(m[1]) : PCM_RATE;
}

/**
 * Word times for captions. Gemini TTS gives none, so the spoken time is shared out by word length
 * (the same guess the silent narration uses); the transcribe step can refine them later.
 */
export function estimateWordTimings(text: string, durationMs: number): StudioTtsWord[] {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  if (!words.length || durationMs <= 0) return [];
  const weights = words.map((w) => Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length) + (/[.!?।,]$/.test(w) ? 3 : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const out: StudioTtsWord[] = [];
  let at = 0;
  for (let i = 0; i < words.length; i++) {
    const len = Math.round((weights[i] / total) * durationMs);
    const end = i === words.length - 1 ? durationMs : Math.min(durationMs, at + len);
    out.push({ text: words[i], startMs: at, endMs: Math.max(at + 1, end) });
    at = end;
  }
  return out;
}

function pcmToMp3(pcm: Buffer, rate: number, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegBin(),
      ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '96k', '-y', outPath],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let err = '';
    child.stderr.on('data', (c: Buffer) => (err += c.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg could not encode the voice: ${err.slice(-300)}`))));
    child.stdin.end(pcm);
  });
}

/**
 * Gemini text-to-speech (the cheap voice: about a quarter of ElevenLabs per character). Uses the
 * org's own Gemini key (Settings → AI), the same one the studio uses for Veo and video reading.
 * Prebuilt voices only (no cloning). Never reached in a dry run (the registry sends it to the mock).
 */
@Injectable()
export class GeminiTtsProvider implements StudioTtsProvider {
  readonly id = 'gemini' as const;
  readonly label = 'Gemini voice (cheaper)';
  readonly canClone = false;

  constructor(
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
  ) {}

  models(): StudioTtsModel[] {
    return ttsModels('gemini');
  }

  async isAvailable(orgId: string): Promise<boolean> {
    return !!(await this.ai.getGeminiKey(orgId));
  }

  async listVoices(): Promise<StudioTtsVoice[]> {
    return GEMINI_TTS_VOICES.map((v) => ({
      id: v.id,
      name: `${v.id} (${v.style})`,
      kind: 'stock' as const,
      language: 'multi',
      previewUrl: null,
    }));
  }

  async synthesize(orgId: string, req: StudioTtsRequest): Promise<StudioTtsResult> {
    const text = String(req?.text ?? '').trim();
    if (!text) throw new Error('There is no text to read out.');
    if (text.length > TTS_MAX_CHARS) throw new Error(`The narration can be at most ${TTS_MAX_CHARS} characters.`);
    const voiceId = VOICE_IDS.has(String(req?.voiceId)) ? String(req.voiceId) : GEMINI_DEFAULT_VOICE;
    if (!findTtsModel(this.id, req.model)) throw new Error(`"${req.model}" is not a Gemini voice model.`);
    const key = await this.ai.getGeminiKey(orgId);
    if (!key) throw new Error('A Gemini API key is needed for this voice (Settings → AI).');
    // Gemini TTS (preview) now and then answers 429/5xx, times out, or sends text instead of
    // audio: up to GEMINI_TTS_ATTEMPTS tries before the narration step gives up.
    const speak = async (model: string): Promise<any> => {
      let lastErr: Error | null = null;
      for (let attempt = 1; attempt <= GEMINI_TTS_ATTEMPTS; attempt++) {
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
              body: JSON.stringify(geminiSpeechBody({ ...req, text, voiceId })),
              signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
            },
          );
          if (!res.ok) {
            const body = await res.text().catch(() => '');
            const err = Object.assign(new Error(`Gemini voice failed (${res.status}): ${body.slice(0, 300)}`), {
              retryable: geminiTtsRetryableStatus(res.status),
            });
            throw err;
          }
          const answer = await res.json();
          parseGeminiSpeech(answer); // throws when there is no audio (retryable)
          return answer;
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
          const retryable = (lastErr as { retryable?: boolean }).retryable !== false;
          if (!retryable || attempt === GEMINI_TTS_ATTEMPTS) throw lastErr;
          await new Promise((r) => setTimeout(r, GEMINI_TTS_BACKOFF_MS * attempt));
        }
      }
      throw lastErr ?? new Error('Gemini did not return audio. Try again.');
    };
    // A retired voice model (404 "no longer available") falls back to the next Gemini voice model.
    const { value: json, model } = await runWithGeminiModelFallback(
      geminiModelChain(req.model, { listed: await geminiModelRegistry.listed(key), kind: 'tts' }),
      speak,
      { label: 'Gemini voice' },
    );
    let billedUsd = estimateTtsUsd(this.id, findTtsModel(this.id, model) ? model : req.model, text.length);
    try {
      // Gemini bills the real tokens (text in, audio out): use them when the answer has them.
      const fromTokens = geminiTtsCostUsd(model, json?.usageMetadata);
      if (fromTokens > 0) billedUsd = fromTokens;
      const { pcm, mime } = parseGeminiSpeech(json);
      const dir = await makeTtsTempDir();
      const audioPath = path.join(dir, 'narration.mp3');
      await pcmToMp3(pcm, pcmRateOf(mime), audioPath);
      const probed = await probeMedia(audioPath).catch(() => null);
      const durationMs = probed?.durationMs ?? Math.round((pcm.length / 2 / pcmRateOf(mime)) * 1000);
      return {
        audioPath,
        mime: 'audio/mpeg',
        durationMs,
        chars: text.length,
        // Gemini sends no word times: the audio's own pauses place the phrases (free).
        words: await this.pauseWords(audioPath, text, durationMs),
        costUsd: billedUsd,
        dryRun: false,
      };
    } catch (err) {
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), { billedUsd });
    }
  }

  private async pauseWords(audioPath: string, text: string, durationMs: number) {
    try {
      const log = await runFfmpegCapture(
        ['-hide_banner', '-i', audioPath, '-af', 'silencedetect=noise=-38dB:d=0.12', '-f', 'null', '-'],
        60_000,
      );
      return pauseAlignedWordTimings(text, durationMs, parseSilences(log, durationMs));
    } catch {
      return estimateWordTimings(text, durationMs);
    }
  }

  async cloneVoice(_orgId: string, _req: StudioTtsCloneRequest): Promise<{ providerVoiceId: string; dryRun: boolean }> {
    throw new Error('Gemini voices cannot be cloned. Use ElevenLabs for a member\'s own voice.');
  }

  async deleteVoice(): Promise<void> {
    /* nothing to delete: Gemini voices are prebuilt */
  }
}


/**
 * Real cost of one Gemini voice call from its usageMetadata (Gemini API list prices, 2026-11):
 * Flash TTS $0.50 per 1M text tokens in and $10 per 1M audio tokens out, Pro TTS $1 and $20.
 * 0 when the answer has no token counts (the caller then uses the price-table estimate).
 */
export function geminiTtsCostUsd(model: string, usage: unknown): number {
  const u = (usage && typeof usage === 'object' ? usage : {}) as Record<string, unknown>;
  const input = Number(u.promptTokenCount) || 0;
  const output = (Number(u.candidatesTokenCount) || 0) + (Number(u.thoughtsTokenCount) || 0);
  if (!(input + output > 0)) return 0;
  const pro = /pro/i.test(String(model || ''));
  const usd = (input * (pro ? 1 : 0.5) + output * (pro ? 20 : 10)) / 1_000_000;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
