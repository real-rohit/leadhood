/**
 * The AI model per Studio job (owner request 2026-11-18): Settings → Studio → "AI models" lets the
 * owner pick the model of each job, or leave it on Automatic (null, recommended): the built-in
 * model with the retired-model fallback (ai/utils/gemini-model-fallback.util). A picked model
 * that Google retires still falls back, so a pick never breaks a video either.
 *
 * Saved in organizations.settings.videoStudio.models. The narration voice keeps its own setting
 * (videoStudio.faceless.ttsModel); the picker only shows it next to the others with its price.
 */
import { textCallCostUsd } from '../ai/utils/ai-call-cost.util.js';
import { geminiCallCostUsd } from '../ai/utils/gemini-pricing.util.js';
import { geminiImageEstimateUsd } from '../ai/utils/ai-studio-media.util.js';
import { STUDIO_OPS } from './studio.types.js';

export const STUDIO_MODEL_JOBS = ['script', 'planning', 'timings', 'image'] as const;
export type StudioModelJob = (typeof STUDIO_MODEL_JOBS)[number];
export type StudioAiModels = Record<StudioModelJob, string | null>;

export const STUDIO_DEFAULT_MODELS: StudioAiModels = {
  script: null,
  planning: null,
  timings: null,
  image: null,
};

/** Studio operation → the job whose pick it uses. Ops not here always run on the built-in model. */
const JOB_OPERATIONS: Record<StudioModelJob, string[]> = {
  script: [STUDIO_OPS.script, STUDIO_OPS.caption, STUDIO_OPS.brainstorm, STUDIO_OPS.agentEdit, STUDIO_OPS.skillDraft],
  planning: [STUDIO_OPS.broll, STUDIO_OPS.pick, STUDIO_OPS.revisionPlan, STUDIO_OPS.assetPlace, STUDIO_OPS.qa],
  timings: [STUDIO_OPS.transcribe],
  image: [STUDIO_OPS.image],
};

export function studioModelJobForOperation(operationType: string | null | undefined): StudioModelJob | null {
  const op = String(operationType || '');
  if (!op) return null;
  return STUDIO_MODEL_JOBS.find((job) => JOB_OPERATIONS[job].includes(op)) ?? null;
}

/** The provider a model id belongs to (text jobs can run on Claude, Gemini or OpenAI). */
export function providerOfModel(model: string): 'claude' | 'gemini' | 'openai' | null {
  const m = String(model || '').trim().toLowerCase();
  if (m.startsWith('claude-')) return 'claude';
  if (m.startsWith('gemini-')) return 'gemini';
  if (/^(gpt-|o\d)/.test(m)) return 'openai';
  return null;
}

/** Can this id be saved for this job? (Only the shape: the list of live models is checked in the UI.) */
export function isModelForJob(job: StudioModelJob, model: unknown): boolean {
  if (typeof model !== 'string') return false;
  const m = model.trim().toLowerCase();
  if (!/^[a-z0-9._:/-]{3,80}$/.test(m)) return false;
  switch (job) {
    case 'script':
    case 'planning':
      return !!providerOfModel(m) && !/image|tts|embedding|veo|imagen/.test(m);
    case 'timings':
      return m.startsWith('gemini-') && !/image|tts|embedding|live|native-audio/.test(m);
    case 'image':
      return /^gemini-.*image/.test(m);
  }
}

/** The owner's pick for a job, read from organizations.settings (null = Automatic). */
export function studioModelPick(orgSettings: Record<string, any> | null | undefined, job: StudioModelJob): string | null {
  const v = orgSettings?.videoStudio?.models?.[job];
  return isModelForJob(job, v) ? String(v).trim() : null;
}

// ---------------------------------------------------------------- prices of a typical job

/** What one "typical job" is, per job (shown next to each model as "about N credits per …"). */
export const STUDIO_MODEL_JOB_UNITS: Record<StudioModelJob | 'voice', 'script' | 'video' | 'minute' | 'image'> = {
  script: 'script',
  planning: 'video',
  timings: 'minute',
  image: 'image',
  voice: 'minute',
};

/** A script: ~4k tokens of brief + product facts in, ~1.5k out (+ some thinking). */
const SCRIPT_USAGE = { promptTokens: 4000, completionTokens: 2000 };
/** Planning one video (take pick + B-roll plan + QA): ~12k tokens in, ~3k out. */
const PLANNING_USAGE = { promptTokens: 12000, completionTokens: 3000 };

/**
 * Word timings of one minute of recording: 32 audio tokens a second, the prompt + script hint
 * (~600 tokens), ~150 words back as JSON (~2.5k tokens) and thinking on Pro / Gemini 3 models.
 */
export function timingsMinuteUsage(model: string) {
  const thinks = /pro|gemini-3/i.test(model);
  return {
    promptTokens: 1920 + 600,
    audioPromptTokens: 1920,
    completionTokens: 2500 + (thinks ? 2000 : 0),
  };
}

/** USD of one typical job on this model (the UI turns it into credits). 0 = unknown. */
export function studioModelJobUsd(job: StudioModelJob, model: string): number {
  const provider = providerOfModel(model);
  if (!provider) return 0;
  switch (job) {
    case 'script':
      return textCallCostUsd(provider, model, SCRIPT_USAGE);
    case 'planning':
      return textCallCostUsd(provider, model, PLANNING_USAGE);
    case 'timings':
      return geminiCallCostUsd(model, timingsMinuteUsage(model));
    case 'image':
      return geminiImageEstimateUsd(model);
  }
}
