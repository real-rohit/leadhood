import {
  studioPipelineSteps,
  studioProjectPipeline,
  type StudioAspect,
  type StudioBuild,
  type StudioConfig,
  type StudioCostEstimate,
  type StudioProject,
  type StudioProjectMode,
  type StudioStep,
  type StudioTimeline,
  type StudioVideoModel,
} from '@/services/video-studio.service';

/**
 * Pure rules of the Studio "AI edit" and "Publish" steps (no React, no network). The numbers
 * mirror backend/src/modules/video-studio/studio-handoff.util.ts; the server checks them again.
 */

/** Steps of the AI edit of an on-camera video, in order ('render' belongs to the Publish step). */
export const STUDIO_AI_EDIT_STEPS: StudioStep[] = studioAiEditSteps('on_camera');

/** Steps of the AI edit for a project's mode (faceless starts with 'narrate'; synthetic A-roll skips proxy + transcribe). */
export function studioAiEditSteps(mode: StudioProjectMode | null | undefined): StudioStep[] {
  return studioPipelineSteps(mode).filter((s) => s !== 'render');
}

export const REEL_ASPECT: StudioAspect = '9:16';
export const REEL_MIN_SECONDS = 3;
export const REEL_MAX_SECONDS = 90;
export const STORY_MAX_SECONDS = 60;
export const HANDOFF_CAPTION_MAX = 2000;

export type StudioStepState = 'pending' | 'running' | 'done' | 'failed';

/** Where each AI-edit step stands, from the project's status and current step. */
export function aiEditStepStates(
  project: Pick<StudioProject, 'status' | 'step' | 'timeline'> & { mode?: StudioProjectMode | null; build?: StudioBuild | null },
): Record<string, StudioStepState> {
  const steps = studioAiEditSteps(studioProjectPipeline({ mode: project.mode ?? 'on_camera', build: project.build }));
  const out: Record<string, StudioStepState> = {};
  const fill = (upTo: number, at: StudioStepState | null) => {
    steps.forEach((step, i) => {
      out[step] = i < upTo ? 'done' : i === upTo && at ? at : 'pending';
    });
  };
  const index = project.step ? steps.indexOf(project.step) : -1;

  if (project.status === 'processing') {
    fill(Math.max(0, index), 'running');
  } else if (project.status === 'failed' && index >= 0) {
    fill(index, 'failed');
  } else if (project.timeline) {
    // The edit finished (review, render or a failed render): every step is done.
    fill(steps.length, null);
  } else {
    fill(0, null);
  }
  return out;
}

/** The AI-edit step a failed project stopped at; null when it did not fail inside the AI edit. */
export function failedAiEditStep(
  project: Pick<StudioProject, 'status' | 'step'> & { mode?: StudioProjectMode | null },
): StudioStep | null {
  if (project.status !== 'failed' || !project.step) return null;
  return studioAiEditSteps(project.mode).includes(project.step) ? project.step : null;
}

/** Length of a Timeline v1 in seconds (the later end of A-roll and B-roll); null when empty. */
export function timelineSeconds(timeline: StudioTimeline | null | undefined): number | null {
  if (!timeline) return null;
  let endMs = 0;
  for (const clip of timeline.aroll ?? []) {
    endMs = Math.max(endMs, (clip.atMs || 0) + Math.max(0, (clip.srcOutMs || 0) - (clip.srcInMs || 0)));
  }
  for (const clip of timeline.broll ?? []) {
    endMs = Math.max(endMs, (clip.atMs || 0) + Math.max(0, clip.durMs || 0));
  }
  return endMs > 0 ? endMs / 1000 : null;
}

export type PlacementBlock = 'aspect' | 'tooShort' | 'tooLong' | null;

/** Why this video cannot be a Reel (null = it can). An unknown length is left to the server. */
export function reelBlock(aspect: string | null | undefined, seconds: number | null | undefined): PlacementBlock {
  if (aspect !== REEL_ASPECT) return 'aspect';
  if (seconds == null || !Number.isFinite(seconds)) return null;
  if (seconds < REEL_MIN_SECONDS) return 'tooShort';
  if (seconds > REEL_MAX_SECONDS) return 'tooLong';
  return null;
}

/** Why this video cannot be a Story (null = it can). */
export function storyBlock(seconds: number | null | undefined): PlacementBlock {
  if (seconds != null && Number.isFinite(seconds) && seconds > STORY_MAX_SECONDS) return 'tooLong';
  return null;
}

/** The estimate inside the server's "confirm the cost" refusal; null for any other error. */
export function costToConfirm(err: unknown): number | null {
  const data = (err as { response?: { data?: unknown } } | null)?.response?.data;
  const body = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  const holder = [body, body?.error, body?.message].find(
    (part): part is Record<string, unknown> =>
      !!part && typeof part === 'object' && (part as Record<string, unknown>).code === 'studio_cost_confirm_needed',
  );
  if (!holder) return null;
  const usd = Number(holder.estimateUsd);
  return Number.isFinite(usd) && usd >= 0 ? usd : null;
}

/** Provider and model of an estimate (or an asset) as the Studio config describes them. */
export function findVideoModel(
  config: Pick<StudioConfig, 'videoProviders'> | null | undefined,
  provider: string | null | undefined,
  model: string | null | undefined,
): { providerLabel: string; modelLabel: string; model: StudioVideoModel | null; available: boolean | null } {
  const info = (config?.videoProviders ?? []).find((p) => p.id === provider) ?? null;
  const found = info?.models.find((m) => m.id === model) ?? null;
  return {
    providerLabel: info?.label || provider || '',
    modelLabel: found?.label || model || '',
    model: found,
    available: info ? info.available : null,
  };
}

/** The amount to send as `confirmCostUsd`: never below what the person saw. */
export function confirmAmount(estimate: Pick<StudioCostEstimate, 'totalUsd'> | null | undefined, asked?: number | null): number {
  return Math.max(Number(estimate?.totalUsd) || 0, Number(asked) || 0);
}

/** Seconds as "45 s" / "1 min 20 s" parts for the i18n strings. */
export function splitSeconds(seconds: number): { min: number; sec: number } {
  const whole = Math.max(0, Math.round(seconds));
  return { min: Math.floor(whole / 60), sec: whole % 60 };
}
