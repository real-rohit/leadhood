import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';

/** Decode prompt for Hinglish Roman output (on-device STT). */
export const HINGLISH_STT_PROMPT =
  'Transcribe in Hinglish using Roman script. Keep English words in English.';

export type SttEngine = 'local' | 'unavailable';
export type SttProviderId =
  | 'whisper_local'
  | 'shunya_local'
  | 'hinglish_prime_local'
  | 'deepgram';

/** whisper_ggml enum slot → file name ggml-{slot}.bin */
export type WhisperGgmlSlot = 'base' | 'medium' | 'large-v3';

export type SttModelCatalogEntry = {
  id: string;
  name: string;
  engine: SttEngine;
  provider: SttProviderId;
  version: string;
  language: string;
  prompt?: string;
  sizeBytes: number;
  downloadPath?: string;
  /** Absolute HTTPS URL for ggml weights (HF / CDN). */
  defaultDownloadUrl?: string;
  envDownloadUrlKey?: string;
  whisperSlot?: WhisperGgmlSlot;
  description: string;
  /** Shown when engine === 'unavailable' */
  unavailableReason?: string;
};

/** Approximate published size of ggml-base.bin (~141 MiB). */
export const WHISPER_BASE_SIZE_BYTES = 147_964_211;

/** Exact size after convert_shunya_stt_to_ggml.py (Whisper-medium F16 ggml). */
export const WHISPER_MEDIUM_GGML_SIZE_BYTES = 1_533_763_076;

/** curiophile Q5_1 hindi2hinglish prime (~1.10 GiB). */
export const HINGLISH_PRIME_GGML_SIZE_BYTES = 1_177_039_883;

const DEFAULT_WHISPER_BASE_GGML_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin';

/**
 * Converted Shunya Zero STT Hinglish (Whisper-medium fine-tune → ggml).
 * Prefer STT_SHUNYA_GGML_URL (public HF/CDN). Else server streams
 * STT_SHUNYA_GGML_PATH (or tmp/stt-convert/ggml-shunya-zero-stt-hinglish.bin).
 */
const DEFAULT_SHUNYA_GGML_URL = (process.env.STT_SHUNYA_GGML_URL || '').trim();

const DEFAULT_HINGLISH_PRIME_GGML_URL =
  'https://huggingface.co/curiophile/whisper-hindi2hinglish-ggml/resolve/main/ggml-hindi2hinglish-prime.bin';

export const STT_MODEL_CATALOG: SttModelCatalogEntry[] = [
  {
    id: 'whisper-base-hinglish',
    name: 'Local Whisper Base (Hinglish-biased)',
    engine: 'local',
    provider: 'whisper_local',
    version: 'ggml-base-v1',
    language: 'hinglish',
    prompt: HINGLISH_STT_PROMPT,
    sizeBytes: WHISPER_BASE_SIZE_BYTES,
    downloadPath: '/ai/stt-models/whisper-base-hinglish/download',
    defaultDownloadUrl: DEFAULT_WHISPER_BASE_GGML_URL,
    envDownloadUrlKey: 'STT_MODEL_URL',
    whisperSlot: 'base',
    description:
      'On-device Whisper base (~142 MB). Free HF download — no API key.',
  },
  {
    id: 'shunya-zero-stt-hinglish',
    name: 'Shunya Labs Zero STT Hinglish (local)',
    engine: 'local',
    provider: 'shunya_local',
    version: 'hf-whisper-medium-ggml',
    language: 'hi-en',
    prompt: HINGLISH_STT_PROMPT,
    sizeBytes: WHISPER_MEDIUM_GGML_SIZE_BYTES,
    downloadPath: '/ai/stt-models/shunya-zero-stt-hinglish/download',
    defaultDownloadUrl: DEFAULT_SHUNYA_GGML_URL || undefined,
    envDownloadUrlKey: 'STT_SHUNYA_GGML_URL',
    whisperSlot: 'medium',
    description:
      'Offline HF fine-tune (shunyalabs/zero-stt-hinglish) as ggml (~1.5 GB). Convert with scripts/dev/convert_shunya_stt_to_ggml.py, then set STT_SHUNYA_GGML_URL or STT_SHUNYA_GGML_PATH.',
  },
  {
    id: 'hinglish-prime-local',
    name: 'Hinglish Prime (local large)',
    engine: 'local',
    provider: 'hinglish_prime_local',
    version: 'ggml-q5_1',
    language: 'hi-en',
    prompt: HINGLISH_STT_PROMPT,
    sizeBytes: HINGLISH_PRIME_GGML_SIZE_BYTES,
    downloadPath: '/ai/stt-models/hinglish-prime-local/download',
    defaultDownloadUrl: DEFAULT_HINGLISH_PRIME_GGML_URL,
    whisperSlot: 'large-v3',
    description:
      'Offline Hinglish large-v3 ggml from Hugging Face (curiophile/whisper-hindi2hinglish-ggml). ~1.1 GB.',
  },
  {
    id: 'deepgram-nova-3',
    name: 'Deepgram Nova-3',
    engine: 'unavailable',
    provider: 'deepgram',
    version: 'nova-3',
    language: 'multi',
    sizeBytes: 0,
    description:
      'Deepgram Nova-3 is proprietary — not published on Hugging Face for on-device use.',
    unavailableReason:
      'Nova-3 weights are not open/downloadable. Deepgram only offers cloud API or paid self-hosted .dg containers — neither runs offline in the mobile app. Use Shunya / Hinglish Prime / Whisper Base for local offline STT.',
  },
];

export function findSttModel(id: string): SttModelCatalogEntry | undefined {
  return STT_MODEL_CATALOG.find((m) => m.id === id);
}

export function resolveDownloadUrl(model: SttModelCatalogEntry): string | null {
  if (model.engine !== 'local') return null;
  if (model.envDownloadUrlKey) {
    const fromEnv = (process.env[model.envDownloadUrlKey] || '').trim();
    if (fromEnv) return fromEnv;
  }
  return model.defaultDownloadUrl || null;
}

/** On-disk ggml for models we converted locally (Shunya). */
export function resolveLocalGgmlPath(
  model: SttModelCatalogEntry,
): string | null {
  if (model.id !== 'shunya-zero-stt-hinglish') return null;
  const fromEnv = (process.env.STT_SHUNYA_GGML_PATH || '').trim();
  const candidates = [
    fromEnv,
    path.resolve(
      process.cwd(),
      'tmp/stt-convert/ggml-shunya-zero-stt-hinglish.bin',
    ),
    path.resolve(
      process.cwd(),
      '../tmp/stt-convert/ggml-shunya-zero-stt-hinglish.bin',
    ),
  ].filter(Boolean);
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

export function localGgmlStat(model: SttModelCatalogEntry): {
  path: string;
  sizeBytes: number;
} | null {
  const p = resolveLocalGgmlPath(model);
  if (!p) return null;
  try {
    return { path: p, sizeBytes: statSync(p).size };
  } catch {
    return null;
  }
}

export function openLocalGgmlStream(model: SttModelCatalogEntry) {
  const stat = localGgmlStat(model);
  if (!stat) return null;
  return {
    ...stat,
    stream: createReadStream(stat.path),
  };
}

@Injectable()
export class SttProvidersService {
  private readonly logger = new Logger(SttProvidersService.name);

  listPublicModels() {
    return STT_MODEL_CATALOG.map((m) => {
      const publicUrl = resolveDownloadUrl(m);
      const local = localGgmlStat(m);
      const sizeBytes = local?.sizeBytes || m.sizeBytes;
      const canDownload =
        m.engine === 'local' && Boolean(publicUrl || local);

      return {
        id: m.id,
        name: m.name,
        engine: m.engine,
        provider: m.provider,
        version: m.version,
        language: m.language,
        prompt: m.prompt,
        description: m.description,
        sizeBytes,
        downloadPath: m.downloadPath,
        downloadUrl: publicUrl ?? undefined,
        whisperSlot: m.whisperSlot,
        requiresDownload: m.engine === 'local',
        requiresApiKey: false,
        configured: canDownload,
        offline: m.engine === 'local',
        available: m.engine === 'unavailable' ? false : canDownload,
        usingLocalServerFile: Boolean(local) || undefined,
        unavailableReason:
          m.unavailableReason ||
          (m.engine === 'local' && !canDownload
            ? 'Converted ggml missing — run scripts/dev/convert_shunya_stt_to_ggml.py and set STT_SHUNYA_GGML_URL or STT_SHUNYA_GGML_PATH'
            : undefined),
      };
    });
  }

  /**
   * Cloud vendor STT removed from Call Report path — kept only so older
   * clients calling POST /ai/stt/transcribe with modelId get a clear error.
   */
  async transcribeWithModel(
    modelId: string,
    _audio: Buffer,
    _fileName: string,
    _mimeType: string,
  ): Promise<{ text: string; source: string; model: string; provider: string }> {
    const model = findSttModel(modelId);
    if (!model) {
      throw new BadRequestException(`Unknown STT model: ${modelId}`);
    }
    if (model.engine === 'unavailable') {
      throw new BadRequestException(
        model.unavailableReason ||
          `${model.name} is not available for offline/on-device STT`,
      );
    }
    this.logger.warn(
      `Rejected server transcribe for local model ${modelId} — client must run on-device`,
    );
    throw new BadRequestException(
      `Model ${modelId} is local-only — download the ggml weights and transcribe on device/browser`,
    );
  }
}

/**
 * Pick the STT engine for a recording: a cloud catalog model (Deepgram / Shunya…), or the org's
 * OpenAI / Groq Whisper when modelId is empty / `server-whisper`. Used by POST /ai/stt/transcribe
 * and the MCP transcribe_call_recording tool.
 */
export async function transcribeWithSttChoice(
  deps: {
    stt: SttProvidersService;
    aiCore: {
      transcribeAudio(
        orgId: string,
        audio: Buffer,
        fileName: string,
        mimeType?: string,
        options?: { prompt?: string },
      ): Promise<{ text: string; provider: string; model: string }>;
    };
  },
  organizationId: string,
  audio: { buffer: Buffer; fileName: string; mimeType: string },
  modelId?: string | null,
): Promise<{ text: string; source: string; model?: string; provider?: string }> {
  const id = (modelId || '').trim();
  if (id && id !== 'server-whisper') {
    const catalog = findSttModel(id);
    if (!catalog) throw new BadRequestException(`Unknown STT model: ${id}`);
    if (catalog.engine === 'local') {
      throw new BadRequestException(
        'Local Whisper must run on the device/browser — pick a cloud model or use Download + local Transcribe',
      );
    }
    return deps.stt.transcribeWithModel(id, audio.buffer, audio.fileName, audio.mimeType);
  }
  // Legacy: org OpenAI / Groq Whisper (optional fallback for comparisons).
  const result = await deps.aiCore.transcribeAudio(
    organizationId,
    audio.buffer,
    audio.fileName,
    audio.mimeType,
    { prompt: HINGLISH_STT_PROMPT },
  );
  return { text: result.text, source: 'server', model: result.model, provider: result.provider };
}
