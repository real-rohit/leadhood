import api from '@/utils/api';
import type { StudioSkillAutoEdit } from '@/services/video-studio-library.service';

/**
 * "Auto edit with a skill" web client (backend video-studio/auto-edit/; change both together).
 * Upload a video, pick a skill, see the cost, approve, get the finished reel.
 */

export type StudioAutoEditStage = 'upload' | 'estimate' | 'edit' | 'background' | 'render' | 'needs_confirm' | 'done' | 'failed';

export interface StudioAutoEditOptions {
  skills: Array<{
    id: string;
    name: string;
    description: string;
    starter: boolean;
    hasAutoEdit: boolean;
    autoEdit: StudioSkillAutoEdit;
  }>;
  lastSkillId: string | null;
  brand: { id: string; name: string } | null;
  dryRun: boolean;
  creditsOn: boolean;
  creditsLeft: number | null;
  resetsAt: string | null;
}

export type StudioAutoEditCostItem =
  | 'background_pick'
  | 'background_cutout'
  | 'ai_background'
  | 'background_polish'
  | 'ai_images'
  | 'ai_video'
  | 'voice'
  | 'free_parts';

export interface StudioAutoEditEstimate {
  ready: true;
  projectId: string;
  skill: { id: string; name: string };
  cheaper: boolean;
  lines: Array<{ item: StudioAutoEditCostItem; usd: number; credits: number; count?: number }>;
  editUsd: number;
  backgroundUsd: number;
  totalUsd: number;
  totalCredits: number;
  capUsd: number;
  capCredits: number;
  withinCap: boolean;
  creditsOn: boolean;
  creditsLeft: number | null;
  creditsAfter: number | null;
  creditsPerUsd: number;
  resetsAt: string | null;
  upsell: 'none' | 'upgrade' | 'topup';
  enough: boolean;
  dryRun: boolean;
  background: { replace: boolean; removal: string; fill: string };
  brandMismatch: { id: string; name: string } | null;
  notes: string[];
}

export type StudioAutoEditNotReady = { ready: false; projectId: string; reason: 'upload' | 'listening' | 'busy' };

export interface StudioAutoEditSummaryItem {
  fromSec: number;
  toSec: number;
  kind: string;
  label?: string | null;
}

export interface StudioAutoEditStatus {
  projectId: string;
  title: string;
  status: string;
  step: string | null;
  progress: number;
  error: string | null;
  autoEdit: {
    skillId: string;
    stage: StudioAutoEditStage;
    note: string | null;
    cheaper: boolean;
    estimateUsd: number | null;
    confirmedUsd: number | null;
    notes: string[];
    doneAt: string | null;
  } | null;
  background: { status: string | null; kind: string | null; prompt: string | null } | null;
  costUsd: number;
  summary: StudioAutoEditSummaryItem[];
  videoId: string | null;
}

const B = '/video-studio/auto-edit';

export const studioAutoEditService = {
  options: () => api.get<StudioAutoEditOptions>(`${B}/options`),
  start: (body: { skillId: string; note?: string; title?: string; aspect?: string; language?: string }) =>
    api.post<StudioAutoEditStatus>(`${B}/start`, body),
  status: (id: string) => api.get<StudioAutoEditStatus>(`${B}/${id}`),
  estimate: (id: string, cheaper?: boolean) =>
    api.get<StudioAutoEditEstimate | StudioAutoEditNotReady>(`${B}/${id}/estimate${cheaper === undefined ? '' : `?cheaper=${cheaper ? 1 : 0}`}`),
  confirm: (id: string, confirmCostUsd: number, idempotencyKey: string) =>
    api.post<StudioAutoEditStatus>(`${B}/${id}/confirm`, { confirmCostUsd, idempotencyKey }),
};

/** Steps of the video, in order, with the friendly name key of each (webStudioAutoEdit.progress.*). */
export const AUTO_EDIT_PROGRESS = ['upload', 'listen', 'trim', 'photos', 'captions', 'background', 'render', 'done'] as const;
export type StudioAutoEditProgressStep = (typeof AUTO_EDIT_PROGRESS)[number];

/** Where the video is, as one of the friendly steps. */
export function autoEditProgressStep(s: Pick<StudioAutoEditStatus, 'status' | 'step' | 'autoEdit'>): StudioAutoEditProgressStep {
  const stage = s.autoEdit?.stage;
  if (stage === 'done') return 'done';
  if (stage === 'render') return 'render';
  if (stage === 'background') return 'background';
  if (stage === 'edit') {
    switch (s.step) {
      case 'proxy':
      case 'transcribe':
        return 'listen';
      case 'pick':
      case 'cut':
      case 'grade':
        return 'trim';
      case 'broll':
      case 'generate':
        return 'photos';
      case 'timeline':
        return 'captions';
      default:
        return 'trim';
    }
  }
  return s.status === 'processing' ? 'listen' : 'upload';
}
