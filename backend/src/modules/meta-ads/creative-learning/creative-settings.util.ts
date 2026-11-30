/**
 * Creative learning settings (package M3). Everything that spends money or runs by itself is off
 * by default; reading the page and running a report by hand works without any switch.
 */
export interface CreativeLearningSettings {
  /** Weekly job: sync creatives, write the report and the proposals (off by default). */
  weeklyReport: boolean;
  /** Day of the week for the weekly job, 1 = Monday … 7 = Sunday (org time zone). */
  weeklyDay: number;
  /** Hour of the day for the weekly job (0–23, org time zone). */
  weeklyHour: number;
  /** Read hook, offer and product from the ad text with the org's text model (costs a little; off). */
  aiTextTagging: boolean;
  /** Read the product and format from the ad picture with the org's photo model (costs more; off). */
  visionTagging: boolean;
  /** Write the copy of new-creative briefs with the org's text model (off = a template from facts). */
  aiProposalCopy: boolean;
  /** Look-back window in days for outcomes (30–365). */
  lookbackDays: number;
  /** Fewest leads in a group before any comparison (5–500). */
  minLeads: number;
  /** Fewest outcomes (qualified, sales…) before a comparison (1–100). */
  minEvents: number;
  /** Frequency from which a creative counts as seen often (1.5–10). */
  fatigueFrequency: number;
  /** Most new-creative briefs per week (0–10). */
  maxNewBriefs: number;
  /** Most vision reads per run (cost guard, 0–200). */
  maxVisionReads: number;
}

export const DEFAULT_CREATIVE_SETTINGS: CreativeLearningSettings = {
  weeklyReport: false,
  weeklyDay: 1,
  weeklyHour: 8,
  aiTextTagging: false,
  visionTagging: false,
  aiProposalCopy: false,
  lookbackDays: 90,
  minLeads: 20,
  minEvents: 3,
  fatigueFrequency: 3,
  maxNewBriefs: 3,
  maxVisionReads: 20,
};

const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
};
const clampNum = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

export function readCreativeSettings(raw: unknown): CreativeLearningSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const d = DEFAULT_CREATIVE_SETTINGS;
  return {
    weeklyReport: s.weeklyReport === true,
    weeklyDay: clampInt(s.weeklyDay, 1, 7, d.weeklyDay),
    weeklyHour: clampInt(s.weeklyHour, 0, 23, d.weeklyHour),
    aiTextTagging: s.aiTextTagging === true,
    visionTagging: s.visionTagging === true,
    aiProposalCopy: s.aiProposalCopy === true,
    lookbackDays: clampInt(s.lookbackDays, 30, 365, d.lookbackDays),
    minLeads: clampInt(s.minLeads, 5, 500, d.minLeads),
    minEvents: clampInt(s.minEvents, 1, 100, d.minEvents),
    fatigueFrequency: clampNum(s.fatigueFrequency, 1.5, 10, d.fatigueFrequency),
    maxNewBriefs: clampInt(s.maxNewBriefs, 0, 10, d.maxNewBriefs),
    maxVisionReads: clampInt(s.maxVisionReads, 0, 200, d.maxVisionReads),
  };
}

/** Only the keys given change (never spread a partial patch over the saved JSON blindly). */
export function patchCreativeSettings(
  current: CreativeLearningSettings,
  patch: Record<string, unknown>,
): CreativeLearningSettings {
  const next: Record<string, unknown> = { ...current };
  for (const key of Object.keys(DEFAULT_CREATIVE_SETTINGS)) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  return readCreativeSettings(next);
}
