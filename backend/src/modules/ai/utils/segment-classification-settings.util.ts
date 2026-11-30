import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import {
  AI_PROVIDERS,
  defaultLowEffortModel,
  serviceRoute,
  type AiProvider,
} from './ai-service-routing.util.js';

/**
 * Customer type classification settings (organizations.settings.aiSettings.segmentClassification).
 * Pure helpers; thresholds fall back to per-provider defaults because each model family answers
 * confidence differently (Gemini Flash habitually says ~0.9, Haiku spreads 0.3–0.9). OD-1.
 */

export const CLASSIFIER_OPERATION = 'lead_nurture_classification';

export const PROVIDER_THRESHOLD_DEFAULTS: Record<AiProvider, { autoApply: number; provisional: number }> = {
  gemini: { autoApply: 0.85, provisional: 0.6 },
  claude: { autoApply: 0.75, provisional: 0.5 },
  openai: { autoApply: 0.8, provisional: 0.5 },
  groq: { autoApply: 0.8, provisional: 0.55 },
  self_hosted: { autoApply: 0.8, provisional: 0.55 },
};

export type SegmentClassificationMode = 'auto' | 'review';

export interface SegmentClassificationSettings {
  /** review = nothing auto-applies; every accepted guess is provisional. */
  mode: SegmentClassificationMode;
  /** null = provider default. */
  autoApplyThreshold: number | null;
  provisionalThreshold: number | null;
  /** 0.05–0.3, default 0.15. */
  switchMargin: number;
  /** K, 2–20, default 5. */
  recheckEveryMessages: number;
  /** N, 1–10, default 3. */
  firstMessages: number;
  /** Evidence gate: a type is applied only when the model quotes a customer line that exists. */
  requireEvidence: boolean;
}

export type SegmentClassificationPatch = Partial<SegmentClassificationSettings>;

export const SEGMENT_CLASSIFICATION_DEFAULTS: SegmentClassificationSettings = {
  mode: 'auto',
  autoApplyThreshold: null,
  provisionalThreshold: null,
  switchMargin: 0.15,
  recheckEveryMessages: 5,
  firstMessages: 3,
  requireEvidence: true,
};

export const THRESHOLD_MIN = 0.3;
export const THRESHOLD_MAX = 0.99;

const isProvider = (v: unknown): v is AiProvider =>
  typeof v === 'string' && (AI_PROVIDERS as readonly string[]).includes(v);

const clampNum = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const clampThreshold = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(THRESHOLD_MAX, Math.max(THRESHOLD_MIN, n)) * 100) / 100;
};

type Ai = Record<string, any> | null | undefined;

/** The provider the classifier runs on: the decisions service route, else the main provider. */
export function classifierProvider(ai: Ai): AiProvider {
  const route = serviceRoute(ai, CLASSIFIER_OPERATION);
  if (route?.provider) return route.provider;
  return isProvider(ai?.provider) ? ai!.provider : 'openai';
}

/** The model the classifier runs on (for the settings card and the per-run stamp). */
export function classifierModel(ai: Ai): string | null {
  const route = serviceRoute(ai, CLASSIFIER_OPERATION);
  if (route?.model) return route.model;
  const own = typeof ai?.lowEffortModel === 'string' && ai.lowEffortModel.trim();
  if (own) return own;
  const main = typeof ai?.model === 'string' && ai.model.trim();
  if (main) return main;
  return defaultLowEffortModel(classifierProvider(ai)) || null;
}

/** Stored aiSettings → settings with defaults filled in and every value clamped. */
export function resolveSegmentClassificationSettings(ai: Ai): SegmentClassificationSettings {
  const raw = (ai?.segmentClassification as Record<string, unknown> | null | undefined) ?? {};
  const d = SEGMENT_CLASSIFICATION_DEFAULTS;
  return {
    mode: raw.mode === 'review' ? 'review' : 'auto',
    autoApplyThreshold: clampThreshold(raw.autoApplyThreshold),
    provisionalThreshold: clampThreshold(raw.provisionalThreshold),
    switchMargin: Math.round(clampNum(raw.switchMargin, 0.05, 0.3, d.switchMargin) * 100) / 100,
    recheckEveryMessages: Math.round(clampNum(raw.recheckEveryMessages, 2, 20, d.recheckEveryMessages)),
    firstMessages: Math.round(clampNum(raw.firstMessages, 1, 10, d.firstMessages)),
    requireEvidence: typeof raw.requireEvidence === 'boolean' ? raw.requireEvidence : d.requireEvidence,
  };
}

export interface EffectiveThresholds {
  autoApply: number;
  provisional: number;
  provider: AiProvider;
  model: string | null;
  source: 'org' | 'provider_default';
  providerDefaults: { autoApply: number; provisional: number };
}

/**
 * The numbers the classifier uses: org values when set, else the provider defaults. provisional is
 * always kept below autoApply. Review mode does not change the numbers (the classifier passes
 * autoApply = 1.01 itself).
 */
export function effectiveThresholds(ai: Ai): EffectiveThresholds {
  const settings = resolveSegmentClassificationSettings(ai);
  const provider = classifierProvider(ai);
  const providerDefaults = PROVIDER_THRESHOLD_DEFAULTS[provider] ?? PROVIDER_THRESHOLD_DEFAULTS.openai;
  const autoApply = settings.autoApplyThreshold ?? providerDefaults.autoApply;
  const rawProvisional = settings.provisionalThreshold ?? providerDefaults.provisional;
  const provisional = Math.round(Math.min(rawProvisional, autoApply - 0.05) * 100) / 100;
  return {
    autoApply,
    provisional,
    provider,
    model: classifierModel(ai),
    source:
      settings.autoApplyThreshold !== null || settings.provisionalThreshold !== null
        ? 'org'
        : 'provider_default',
    providerDefaults,
  };
}

/**
 * Only the fields sent change (definedOnly); an explicit null threshold clears it back to the
 * provider default; unknown keys are never written.
 */
export function mergeSegmentClassificationSettings(
  current: Record<string, unknown> | null | undefined,
  patch: SegmentClassificationPatch,
): SegmentClassificationSettings {
  const base = resolveSegmentClassificationSettings({ segmentClassification: current ?? {} });
  const p = definedOnly(patch ?? {});
  const next: Record<string, unknown> = { ...base };
  for (const key of Object.keys(SEGMENT_CLASSIFICATION_DEFAULTS) as (keyof SegmentClassificationSettings)[]) {
    if (key in p) next[key] = p[key];
  }
  return resolveSegmentClassificationSettings({ segmentClassification: next });
}
