import api from '@/utils/api';
import { studioIntentKey } from '@/components/social/studio/credits/studio-idempotency';
import {
  STUDIO_UPLOAD_PART_BYTES,
  type StudioAspect,
  type StudioProject,
  videoStudioService,
} from '@/services/video-studio.service';

/**
 * "Edit my video" (import a finished video) and "Translate" (another language, with lip sync).
 * Mirrors backend/src/modules/video-studio/translate/ (change both together).
 * Docs: docs/video-studio/translate.md
 */

export type StudioTranslationProviderId = 'heygen' | 'elevenlabs' | 'mock';
export type StudioTranslationStatus = 'queued' | 'submitting' | 'translating' | 'importing' | 'done' | 'failed';
export type StudioTranslateSource = 'final' | 'take';

export interface StudioLibraryVideo {
  id: string;
  title: string;
  template: string;
  aspect: string;
  durationSec: number | null;
  studioProjectId: string | null;
  url: string;
  createdAt: string;
}

export interface StudioImportResult {
  project: StudioProject;
  next: 'upload' | 'processing';
}

export interface StudioTranslateLanguage {
  /** What to send in `targets` ("en", or a HeyGen name like "Hindi (India)"). */
  id: string;
  code: string;
  name: string;
  lipSync: boolean;
  voiceOnly: boolean;
}

export interface StudioTranslateLanguages {
  languages: StudioTranslateLanguage[];
  providers: { heygen: boolean; elevenlabs: boolean };
  dryRun: boolean;
}

export interface StudioTranslateQuoteCost {
  provider: StudioTranslationProviderId;
  costKind: 'own_plan' | 'paid' | 'free';
  minutes: number;
  totalUsd: number;
  perLanguageUsd: number;
  planMinutes: number;
  dryRun: boolean;
  note: string;
}

export interface StudioTranslateQuote {
  projectId: string;
  source: { kind: StudioTranslateSource; seconds: number };
  provider: StudioTranslationProviderId;
  lipSync: boolean;
  keepCaptions: boolean;
  targets: Array<{ id: string; code: string; name: string }>;
  quote: StudioTranslateQuoteCost;
  credits: number;
  canStart: boolean;
  why: string | null;
}

export interface StudioTranslation {
  id: string;
  sourceProjectId: string | null;
  source: StudioTranslateSource;
  targetLanguage: string;
  targetName: string;
  targetCode: string;
  provider: StudioTranslationProviderId;
  lipSync: boolean;
  keepCaptions: boolean;
  status: StudioTranslationStatus;
  statusText: string;
  progress: number;
  resultProjectId: string | null;
  estimatedUsd: number;
  costUsd: number;
  dryRun: boolean;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface StudioTranslateInput {
  targets: string[];
  lipSync?: boolean;
  keepCaptions?: boolean;
  source?: StudioTranslateSource;
  provider?: StudioTranslationProviderId;
}

export const STUDIO_TRANSLATION_SOCKET_EVENT = 'studio:translation:updated';

/** True for an "Edit my video" project (the person's own edit, kept as it is). */
export function isKeepEditProject(project: Pick<StudioProject, 'mode' | 'settings'> | null | undefined): boolean {
  const build = (project?.settings as { build?: { keepEdit?: boolean; presenter?: string } } | undefined)?.build;
  return project?.mode === 'custom' && build?.keepEdit === true && build?.presenter === 'camera';
}

/** The project this one was translated from, if any. */
export function translatedFrom(project: Pick<StudioProject, 'settings'> | null | undefined) {
  const tr = (project?.settings as { translation?: { fromProjectId?: string | null; language?: string; lipSync?: boolean } } | undefined)
    ?.translation;
  return tr ? { fromProjectId: tr.fromProjectId ?? null, language: tr.language ?? '', lipSync: tr.lipSync !== false } : null;
}

const B = '/video-studio';

export const videoStudioTranslateService = {
  library: () => api.get<{ videos: StudioLibraryVideo[] }>(`${B}/import/library`),
  importVideo: (input: { libraryVideoId?: string; projectId?: string; title?: string; language?: string; aspect?: StudioAspect }) =>
    api.post<StudioImportResult>(`${B}/projects/import`, input, { timeout: 180000 }),
  languages: () => api.get<StudioTranslateLanguages>(`${B}/translate/languages`),
  quote: (projectId: string, input: StudioTranslateInput) =>
    api.post<StudioTranslateQuote>(`${B}/projects/${projectId}/translate/quote`, input),
  start: (projectId: string, input: StudioTranslateInput & { confirm: true; confirmCostUsd?: number }) =>
    api.post<{ translations: StudioTranslation[]; quote: StudioTranslateQuoteCost }>(`${B}/projects/${projectId}/translate`, {
      ...input,
      // One key per confirmed start: a double click translates (and charges) each language once.
      idempotencyKey: studioIntentKey(`translate:${projectId}:${[...(input.targets ?? [])].sort().join(',')}:${input.confirmCostUsd ?? 0}`),
    }),
  list: (projectId: string) => api.get<{ translations: StudioTranslation[] }>(`${B}/projects/${projectId}/translations`),
  get: (id: string) => api.get<StudioTranslation>(`${B}/translations/${id}`),

  /**
   * Uploads a finished video file as the project's one take (the take upload in parts), then
   * starts its edit. `onProgress` gets 0..1.
   */
  async uploadAndStart(projectId: string, file: File, onProgress?: (fraction: number) => void): Promise<StudioImportResult> {
    const mimeType = file.type || 'video/mp4';
    const started = await videoStudioService.startTake(projectId, {
      mimeType,
      totalBytes: file.size,
      device: 'web',
      checks: {},
    });
    const part = started.partBytes || STUDIO_UPLOAD_PART_BYTES;
    const parts = Math.max(1, Math.ceil(file.size / part));
    try {
      for (let i = 0; i < parts; i++) {
        const chunk = file.slice(i * part, Math.min(file.size, (i + 1) * part));
        await videoStudioService.uploadPart(started.uploadId, i + 1, chunk, (loaded) =>
          onProgress?.(Math.min(0.99, (i * part + loaded) / file.size)),
        );
      }
      await videoStudioService.completeUpload(started.uploadId);
    } catch (err) {
      void videoStudioService.abortUpload(started.uploadId).catch(() => undefined);
      throw err;
    }
    onProgress?.(1);
    return videoStudioTranslateService.importVideo({ projectId });
  },
};
