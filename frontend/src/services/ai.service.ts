import api from '@/utils/api';
import { env } from '@/config/env.config';

export type SttModel = {
  id: string;
  name: string;
  sizeBytes: number;
  version: string;
  checksumSha256?: string;
  downloadPath?: string;
  /** Absolute CDN/HF URL when provided by API */
  downloadUrl?: string;
  language?: string;
  prompt?: string;
  engine?: 'local' | 'cloud' | 'unavailable';
  provider?: string;
  description?: string;
  requiresDownload?: boolean;
  requiresApiKey?: boolean;
  /** Server has the vendor API key configured */
  configured?: boolean;
  available?: boolean;
  offline?: boolean;
  unavailableReason?: string;
  whisperSlot?: string;
};

export type SttModelDownloadInfo = {
  url: string;
  fileName?: string;
  sizeBytes?: number;
  version?: string;
  id?: string;
};

export const aiService = {
  getMonitoringStats: async () => {
    return api.get<any>('/ai/monitoring');
  },
  getSettings: async () => {
    return api.get<any>('/ai/settings');
  },
  saveSettings: async (settings: any) => {
    return api.put<any>('/ai/settings', settings);
  },

  listSttModels: () => api.get<SttModel[]>('/ai/stt-models'),

  /** Resolves CDN URL via authenticated API (does not stream the binary). */
  resolveSttModelDownload: (modelId: string) =>
    api.get<SttModelDownloadInfo>(
      `/ai/stt-models/${encodeURIComponent(modelId)}/download`,
    ),

  /** @deprecated Prefer resolveSttModelDownload — redirect path 500'd on Fastify. */
  sttModelDownloadUrl: (modelId: string) => {
    const base = (env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api').replace(
      /\/$/,
      '',
    );
    return `${base}/ai/stt-models/${encodeURIComponent(modelId)}/download`;
  },

  transcribe: (body: {
    noteId?: string;
    storageKey?: string;
    mediaUrl?: string;
    audioBase64?: string;
    fileName?: string;
    mimeType?: string;
    /** Catalog id: deepgram-nova-3 | shunya-zero-stt-hinglish | omit for server Whisper */
    modelId?: string;
  }) =>
    api.post<{ text: string; source: string; model?: string; provider?: string }>(
      '/ai/stt/transcribe',
      body,
    ),
};
