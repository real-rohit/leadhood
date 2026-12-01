/** Truth-card settings: organizations.settings.truthCards, clamped. Pure. */
import { DEFAULT_TRUTH_CARD_SETTINGS, type TruthCardSettings } from './truth-card.types.js';

const num = (v: unknown, min: number, max: number, def: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def;

export const MAX_JOB_BUDGET_USD = 15;

export function resolveTruthCardSettings(raw: unknown): TruthCardSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_TRUTH_CARD_SETTINGS;
  const model = typeof s.extractionModel === 'string' ? s.extractionModel.trim() : '';
  return {
    enabled: s.enabled === true,
    // Only a Gemini photo reader; anything else falls back to the org's photo-reading model.
    extractionModel: /^gemini-/.test(model) && !/embedding|tts|image|transcribe/i.test(model) ? model : '',
    maxPhotosPerLot: Math.round(num(s.maxPhotosPerLot, 1, 10, d.maxPhotosPerLot)),
    reviewBelow: num(s.reviewBelow, 0.3, 0.95, d.reviewBelow),
    useInSearchText: s.useInSearchText !== false,
    defaultBudgetUsd: num(s.defaultBudgetUsd, 0.5, MAX_JOB_BUDGET_USD, d.defaultBudgetUsd),
  };
}

/** Only the fields given (undefined = keep), validated by resolving the merge. */
export function mergeTruthCardSettings(
  saved: unknown,
  patch: Partial<Record<keyof TruthCardSettings, unknown>>,
): TruthCardSettings {
  const base = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch || {})) if (v !== undefined) clean[k] = v;
  return resolveTruthCardSettings({ ...base, ...clean });
}
