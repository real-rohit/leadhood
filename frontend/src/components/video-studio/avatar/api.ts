/**
 * Real providers for Avatar mode, backed by the API (`backend/src/modules/video-studio/avatar`).
 * The Studio shell passes these to <AvatarStudio>; the demo page passes the mocks instead.
 */
import api from '@/utils/api';
import type { SpeechProvider, SpeechResult, VisemeKey, WordTiming } from './core/types';
import type { UploadTake } from './AvatarStudio';

interface SpeechResponse {
  provider: string;
  durationMs: number;
  words: WordTiming[];
  visemes?: VisemeKey[];
  audioBase64: string | null;
  mimeType: string | null;
}

function base64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** The server's 400 for a paid voice that needs the cost confirmed first. */
export interface SpeechCostConfirm {
  estimateUsd: number;
  message: string;
}

/** Reads a `studio_cost_confirm_needed` answer from an API error, else null. */
export function speechCostConfirmFromError(err: unknown): SpeechCostConfirm | null {
  const data = (err as { response?: { data?: unknown } } | null)?.response?.data as
    | { code?: unknown; estimateUsd?: unknown; message?: unknown }
    | undefined;
  if (!data || data.code !== 'studio_cost_confirm_needed') return null;
  const estimateUsd = Number(data.estimateUsd);
  if (!Number.isFinite(estimateUsd)) return null;
  return { estimateUsd, message: typeof data.message === 'string' ? data.message : '' };
}

/**
 * `getSpeech` through the backend (ElevenLabs with a saved key, the free mock for sample voices).
 * A paid voice answers 400 `studio_cost_confirm_needed` first: `confirmCost` is asked (show the cost,
 * resolve true to pay) and the request is sent again with `confirmCostUsd`. Without it, or when the
 * person says no, the server's message is thrown.
 */
export class ApiSpeechProvider implements SpeechProvider {
  readonly id = 'api';
  constructor(private readonly confirmCost?: (c: SpeechCostConfirm) => Promise<boolean>) {}

  async getSpeech(text: string, voiceId: string): Promise<SpeechResult> {
    let data: SpeechResponse;
    try {
      data = await api.post<SpeechResponse>('/video-studio/avatar/speech', { text, voiceId });
    } catch (e) {
      const confirm = speechCostConfirmFromError(e);
      if (!confirm || !this.confirmCost) throw e;
      if (!(await this.confirmCost(confirm))) throw new Error(confirm.message || 'The voice was not made.');
      data = await api.post<SpeechResponse>('/video-studio/avatar/speech', {
        text,
        voiceId,
        confirmCostUsd: confirm.estimateUsd,
      });
    }
    return {
      provider: data.provider,
      durationMs: data.durationMs,
      words: data.words,
      visemes: data.visemes,
      audio: data.audioBase64 ? base64ToBlob(data.audioBase64, data.mimeType ?? 'audio/wav') : null,
    };
  }
}

/** Sends the recorded clip as raw bytes; the backend stores it and returns its storage key. */
export const apiUploadTake: UploadTake = async (take, meta) => {
  const data = await api.post<{ takeKey: string }>('/video-studio/avatar/takes', take.blob, {
    headers: { 'Content-Type': 'application/octet-stream' },
    params: { aspect: meta.aspect, avatar: meta.avatar, durationMs: Math.round(take.durationMs), mimeType: take.mimeType.split(';')[0] },
  });
  return data;
};

/** Whether the module is on for the org, and the voices of the bound speech provider. */
export async function fetchAvatarOptions(): Promise<{ enabled: boolean; voices: { id: string; label: string }[] }> {
  return api.get<{ enabled: boolean; voices: { id: string; label: string }[] }>('/video-studio/avatar/options');
}

export interface ServerAvatarRender {
  id: string;
  status: 'queued' | 'rendering' | 'done' | 'failed';
  url?: string;
  takeKey?: string;
  error?: string;
  timeline?: unknown;
}

/** Renders a stock-avatar video on the server (same renderer, headless): no tab needs to stay open. */
export function createServerRender(input: {
  script: string;
  avatarId?: string;
  backgroundId?: string;
  aspect?: string;
  quality?: 'hd' | 'fullhd';
  voiceId?: string;
}): Promise<{ id: string; status: string }> {
  return api.post('/video-studio/avatar/renders', input);
}

export function getServerRender(id: string): Promise<ServerAvatarRender> {
  return api.get(`/video-studio/avatar/renders/${id}`);
}
