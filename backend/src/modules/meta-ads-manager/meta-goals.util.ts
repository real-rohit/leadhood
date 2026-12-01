/**
 * Package M1 "aim the ads at buyers": which optimisation goal each ad type can use, whether the
 * business's data supports Meta's conversion-leads goal on a funnel stage, which stage to pick, what
 * running ad sets should move to, and the owner's money caps. Pure: the services feed it numbers.
 *
 * Meta facts this file relies on (developer docs, read 2026-11-24):
 * - Instant-form ad sets: `optimization_goal` LEAD_GENERATION or QUALITY_LEAD, `promoted_object` =
 *   the Page; with a CRM data source and QUALITY_LEAD "you may add the pixel_id to the
 *   promoted_object" (lead ads guide, META_GOAL_DOCS.leadAdsCreate).
 * - Conversion leads: at least 200 leads a month; the chosen stage converts for about 1 % to 40 % of
 *   leads and happens within 28 days of the lead; data sent at least daily, at least 7 days of it.
 *   The stage itself is picked in Events Manager ("select the earliest lead stage to optimize for"),
 *   not on the ad set (META_GOAL_DOCS.conversionLeads, .funnelSetup).
 * - Click-to-WhatsApp: OUTCOME_LEADS allows CONVERSATIONS only; no ad-set field that ties the
 *   business-messaging dataset (QualifiedLead / Purchase) to the ad set's optimisation is documented
 *   (META_GOAL_DOCS.ctwa). Messenger lead ads (QUALITY_LEAD in Messenger) are being removed from the
 *   API from v24.0 (META_GOAL_DOCS.ctm). Instagram: purchase optimisation "is not available for
 *   Instagram ad optimization at this time" (META_GOAL_DOCS.businessMessaging).
 * So M1 builds conversion leads for instant forms only, and says plainly for chat ads that Meta
 * offers no documented quality goal through the API.
 */
import type { CampaignObjective } from './meta-campaign.util.js';
import type { RecommendationDraft } from './meta-optimizer.util.js';

export const META_GOAL_DOCS = {
  conversionLeads:
    'https://developers.facebook.com/documentation/ads-commerce/conversions-api/conversion-leads-integration',
  funnelSetup:
    'https://developers.facebook.com/documentation/ads-commerce/conversions-api/conversion-leads-integration/crm-integration/5-configure-your-sales-funnel',
  leadAdsCreate:
    'https://developers.facebook.com/docs/marketing-api/guides/lead-ads/create',
  businessMessaging:
    'https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging',
  ctwa: 'https://developers.facebook.com/docs/marketing-api/ad-creative/messaging-ads/click-to-whatsapp',
  ctm: 'https://developers.facebook.com/documentation/ads-commerce/marketing-api/ad-creative/messaging-ads/click-to-messenger',
  promotedObject:
    'https://developers.facebook.com/docs/marketing-api/reference/ad-promoted-object',
} as const;

/** Funnel stages Leadhood reports for form leads (M0 event names on the lead-form channel). */
export const GOAL_STAGES = ['qualified', 'visit', 'purchase'] as const;
export type GoalStage = (typeof GOAL_STAGES)[number];
export const STAGE_EVENT_NAME: Record<GoalStage, string> = {
  qualified: 'Qualified',
  visit: 'Visit',
  purchase: 'Purchase',
};
/** Deepest first: the stage picker prefers the deepest stage that still meets Meta's guidance. */
const DEEPEST_FIRST: GoalStage[] = ['purchase', 'visit', 'qualified'];

export const CONVERSION_LEADS_RULES = {
  /** Meta: "Generate at least 200 leads per month." Counted over the last 28 days. */
  minFormLeads: 200,
  /** Meta: the stage converts for about 1 % to 40 % of leads. */
  minShare: 0.01,
  maxShare: 0.4,
  /** Meta: the stage happens within 28 days of the lead. */
  stageWindowDays: 28,
  /**
   * Leadhood's own floor (Meta names no number): fewer stage events than this in 28 days gives Meta
   * almost nothing to learn from.
   */
  minStageEvents: 10,
  /** Meta: upload at least once a day. Events must have reached Meta in the last 7 days. */
  flowingDays: 7,
} as const;

export const isGoalStage = (v: unknown): v is GoalStage =>
  (GOAL_STAGES as readonly string[]).includes(String(v));

/** One funnel stage over the form leads from ads. */
export interface StageStat {
  stage: GoalStage;
  /** Form leads old enough (28 to 118 days) to have had their full 28 days. */
  cohortLeads: number;
  /** Of those, how many reached the stage within 28 days. */
  reachedIn28Days: number;
  /** reachedIn28Days / cohortLeads, null without a cohort. */
  share: number | null;
  /** Median days from the form fill to the stage (leads of the last 90 days that reached it). */
  medianDays: number | null;
  /** Form leads that reached the stage in the last 28 days (the events Meta could learn from now). */
  eventsLast28Days: number;
  /** Events with this stage's name actually sent to Meta on the lead-form channel in 28 days. */
  sentLast28Days: number;
  /**
   * Of reachedIn28Days, how many got there within an hour of the form fill (an automatic stage rule
   * at intake, not a person or the AI after a conversation). Meta learns little from those.
   */
  reachedWithinHour?: number;
}

/** What the readiness check reads (GoalSignalsReader on the database, M0's event log). */
export interface GoalSignals {
  capiEnabled: boolean;
  datasetId: string | null;
  /** Form leads from ads created in the last 28 days. */
  formLeadsLast28Days: number;
  /** Lead-form events Meta accepted in the last 7 days (any stage). */
  leadAdsSentLast7Days: number;
  /** Newest failed / blocked lead-form event in 7 days, if any. */
  lastLeadAdsError: string | null;
  stages: StageStat[];
}

export type ReadinessCheckKey =
  | 'dataset'
  | 'flowing'
  | 'formLeads'
  | 'stageEvents'
  | 'stageSent'
  | 'share'
  | 'instant';
export interface ReadinessCheck {
  key: ReadinessCheckKey;
  ok: boolean;
  /** block = the goal cannot be chosen; warn = it can, Meta will learn slower or worse. */
  level: 'block' | 'warn';
  /** Plain English for people and AI clients (translated on the web by the exact text). */
  text: string;
}

export interface StageReadiness {
  stage: GoalStage;
  eventName: string;
  ready: boolean;
  checks: ReadinessCheck[];
  /** The failed checks' text, blocking ones first. */
  reasons: string[];
  stat: StageStat | null;
}

const pct = (x: number | null) =>
  x == null ? '-' : `${Math.round(x * 1000) / 10}%`;

export function stageReadiness(
  signals: GoalSignals,
  stage: GoalStage,
): StageReadiness {
  const r = CONVERSION_LEADS_RULES;
  const stat = signals.stages.find((s) => s.stage === stage) ?? null;
  const name = STAGE_EVENT_NAME[stage];
  const checks: ReadinessCheck[] = [];
  const datasetOk = signals.capiEnabled && !!signals.datasetId;
  checks.push({
    key: 'dataset',
    ok: datasetOk,
    level: 'block',
    text: datasetOk
      ? 'The Conversions API is on with a dataset.'
      : 'Turn on the Conversions API with a dataset (Settings → Meta Ads → Conversions API), so Meta can see which leads move on.',
  });
  const flowing = signals.leadAdsSentLast7Days > 0;
  checks.push({
    key: 'flowing',
    ok: flowing,
    level: 'block',
    text: flowing
      ? `Meta received ${signals.leadAdsSentLast7Days} lead-form events in the last 7 days.`
      : signals.lastLeadAdsError
        ? `No lead-form events reached Meta in the last 7 days. Last error: ${signals.lastLeadAdsError}`.slice(
            0,
            300,
          )
        : 'No lead-form events reached Meta in the last 7 days. Meta needs them at least once a day.',
  });
  const leadsOk = signals.formLeadsLast28Days >= r.minFormLeads;
  checks.push({
    key: 'formLeads',
    ok: leadsOk,
    level: 'warn',
    text: leadsOk
      ? `${signals.formLeadsLast28Days} form leads from ads in the last 28 days.`
      : `Only ${signals.formLeadsLast28Days} form leads from ads in the last 28 days; Meta asks for at least ${r.minFormLeads} a month.`,
  });
  const events = stat?.eventsLast28Days ?? 0;
  const eventsOk = events >= r.minStageEvents;
  checks.push({
    key: 'stageEvents',
    ok: eventsOk,
    level: 'block',
    text: eventsOk
      ? `${events} form leads reached ${name} in the last 28 days.`
      : `Only ${events} form leads reached ${name} in the last 28 days; at least ${r.minStageEvents} are needed for Meta to learn.`,
  });
  const sent = stat?.sentLast28Days ?? 0;
  checks.push({
    key: 'stageSent',
    ok: sent > 0,
    level: 'block',
    text:
      sent > 0
        ? `Meta received ${sent} ${name} events in the last 28 days.`
        : `Meta has not received a ${name} event in the last 28 days, so it cannot offer this stage yet.`,
  });
  const share = stat?.share ?? null;
  const shareOk = share != null && share >= r.minShare && share <= r.maxShare;
  checks.push({
    key: 'share',
    ok: shareOk,
    level: 'warn',
    text:
      share == null
        ? 'Not enough older form leads yet to measure how many reach this stage.'
        : shareOk
          ? `${pct(share)} of form leads reach ${name} within 28 days (Meta's range is 1% to 40%).`
          : share < r.minShare
            ? `Only ${pct(share)} of form leads reach ${name} within 28 days; Meta's range is 1% to 40%. Pick an earlier stage.`
            : `${pct(share)} of form leads reach ${name} within 28 days, above Meta's 40%: it says little about quality. Pick a later stage.`,
  });
  const reached = stat?.reachedIn28Days ?? 0;
  const instant = stat?.reachedWithinHour ?? 0;
  const instantOk = reached === 0 || instant / reached <= 0.5;
  checks.push({
    key: 'instant',
    ok: instantOk,
    level: 'warn',
    text: instantOk
      ? `Most leads reach ${name} after a real conversation, not at the form fill.`
      : `${instant} of the ${reached} form leads that reach ${name} get there within an hour of the form fill (an automatic stage rule), so Meta learns little from it. Let a person or the AI move leads to ${name} after the conversation.`,
  });
  const failed = checks.filter((c) => !c.ok);
  return {
    stage,
    eventName: name,
    ready: !failed.some((c) => c.level === 'block'),
    checks,
    reasons: [
      ...failed.filter((c) => c.level === 'block'),
      ...failed.filter((c) => c.level === 'warn'),
    ].map((c) => c.text),
    stat,
  };
}

export interface StagePick {
  /** The deepest stage that meets Meta's guidance, else null (keep Most leads for now). */
  recommended: GoalStage | null;
  why: string;
  stages: StageReadiness[];
}

/**
 * Stage picker: for each stage the share of form leads that reach it and the median days, and the
 * deepest stage whose share is inside Meta's 1 % to 40 % with enough events (and ready to choose).
 */
export function pickStage(signals: GoalSignals): StagePick {
  const r = CONVERSION_LEADS_RULES;
  const stages = GOAL_STAGES.map((s) => stageReadiness(signals, s));
  const fits = (sr: StageReadiness) => {
    const s = sr.stat;
    return (
      !!s &&
      s.share != null &&
      s.share >= r.minShare &&
      s.share <= r.maxShare &&
      s.eventsLast28Days >= r.minStageEvents &&
      sr.ready
    );
  };
  const best =
    DEEPEST_FIRST.map((s) => stages.find((x) => x.stage === s)!).find(fits) ??
    null;
  if (best) {
    return {
      recommended: best.stage,
      why: `${best.eventName} is the deepest stage that ${pct(best.stat!.share)} of form leads reach within 28 days, inside Meta's 1% to 40%, with ${best.stat!.eventsLast28Days} events in the last 28 days.`,
      stages,
    };
  }
  const q = stages.find((x) => x.stage === 'qualified')!;
  return {
    recommended: null,
    why: `No stage is ready yet. ${q.reasons[0] ?? 'Keep Most leads until Meta has enough stage events.'}`,
    stages,
  };
}

export interface GoalOption {
  /** quality = conversion leads (instant forms); volume = most leads; conversations = chat ads. */
  key: 'quality' | 'volume' | 'conversations' | 'link_clicks';
  optimizationGoal: string;
}

export interface ObjectiveGoals {
  objective: CampaignObjective;
  goals: GoalOption[];
  /** Is a quality (buyer) goal documented by Meta for this ad type? */
  qualityAvailable: boolean;
  /** Plain English when it is not, with the doc it rests on. */
  note: string | null;
  docs: string[];
}

const MESSAGING_NOTE: Record<
  'whatsapp' | 'messenger' | 'instagram_dm',
  string
> = {
  whatsapp:
    'Meta documents no purchase or qualified-lead goal for click-to-WhatsApp ad sets in the Marketing API (lead campaigns allow Conversations only). The ad keeps the Conversations goal; Leadhood still sends QualifiedLead and Purchase to Meta so its reports and audiences learn from real buyers.',
  messenger:
    'Meta documents no purchase or qualified-lead goal for Messenger chat ads that Leadhood can set through the Marketing API (Messenger lead ads are being removed from the API). The ad keeps the Conversations goal; Leadhood still sends QualifiedLead and Purchase to Meta.',
  instagram_dm:
    'Meta says purchase optimisation is not available for Instagram chat ads at this time; only conversations. The ad keeps the Conversations goal; Leadhood still sends QualifiedLead and Purchase to Meta.',
};

/** What each ad type can optimise for (shown on the goal step and over MCP). */
export function goalCatalog(): ObjectiveGoals[] {
  return [
    {
      objective: 'instant_form',
      goals: [
        { key: 'quality', optimizationGoal: 'QUALITY_LEAD' },
        { key: 'volume', optimizationGoal: 'LEAD_GENERATION' },
      ],
      qualityAvailable: true,
      note: null,
      docs: [META_GOAL_DOCS.leadAdsCreate, META_GOAL_DOCS.conversionLeads],
    },
    {
      objective: 'whatsapp',
      goals: [{ key: 'conversations', optimizationGoal: 'CONVERSATIONS' }],
      qualityAvailable: false,
      note: MESSAGING_NOTE.whatsapp,
      docs: [META_GOAL_DOCS.ctwa, META_GOAL_DOCS.businessMessaging],
    },
    {
      objective: 'messenger',
      goals: [{ key: 'conversations', optimizationGoal: 'CONVERSATIONS' }],
      qualityAvailable: false,
      note: MESSAGING_NOTE.messenger,
      docs: [META_GOAL_DOCS.ctm, META_GOAL_DOCS.businessMessaging],
    },
    {
      objective: 'instagram_dm',
      goals: [{ key: 'conversations', optimizationGoal: 'CONVERSATIONS' }],
      qualityAvailable: false,
      note: MESSAGING_NOTE.instagram_dm,
      docs: [META_GOAL_DOCS.businessMessaging],
    },
    {
      objective: 'catalog',
      goals: [{ key: 'link_clicks', optimizationGoal: 'LINK_CLICKS' }],
      qualityAvailable: false,
      note: 'Catalog ads send people to your website or catalog link; there is no lead stage to optimise for here.',
      docs: [],
    },
  ];
}

export const messagingGoalNote = (
  objective: CampaignObjective,
): string | null =>
  goalCatalog().find((g) => g.objective === objective)?.note ?? null;

// ------------------------------------------------------------------ migration guide (running ads)

/** A live ad set as the migration guide reads it from the ad account. */
export interface LiveGoalAdset {
  id: string;
  name: string;
  campaignId: string;
  campaignName: string;
  campaignObjective: string | null;
  effectiveStatus: string;
  optimizationGoal: string | null;
  destinationType: string | null;
  promotedObject: Record<string, any> | null;
}

export type MigrationVerdict =
  'move' | 'not_ready' | 'keep' | 'already' | 'not_available';

export interface MigrationRow {
  adsetId: string;
  adsetName: string;
  campaignId: string;
  campaignName: string;
  adType: CampaignObjective | 'other';
  currentGoal: string | null;
  suggestedGoal: string | null;
  verdict: MigrationVerdict;
  /** One plain line: why this verdict. */
  reason: string;
}

export function adTypeOf(
  a: Pick<LiveGoalAdset, 'destinationType' | 'optimizationGoal'>,
): MigrationRow['adType'] {
  const d = String(a.destinationType || '').toUpperCase();
  if (
    d === 'ON_AD' ||
    a.optimizationGoal === 'LEAD_GENERATION' ||
    a.optimizationGoal === 'QUALITY_LEAD'
  )
    return 'instant_form';
  if (d === 'WHATSAPP') return 'whatsapp';
  if (d === 'MESSENGER') return 'messenger';
  if (d === 'INSTAGRAM_DIRECT') return 'instagram_dm';
  return 'other';
}

/**
 * The migration guide: each active ad set, its goal now and what it should move to. Only "move"
 * rows become proposals; nothing here changes the ad account.
 */
export function migrationRows(
  adsets: LiveGoalAdset[],
  pick: StagePick,
  datasetId: string | null,
): MigrationRow[] {
  return adsets
    .filter((a) => a.effectiveStatus === 'ACTIVE')
    .map((a): MigrationRow => {
      const adType = adTypeOf(a);
      const base = {
        adsetId: a.id,
        adsetName: a.name,
        campaignId: a.campaignId,
        campaignName: a.campaignName,
        adType,
        currentGoal: a.optimizationGoal,
      };
      if (adType === 'instant_form') {
        if (a.optimizationGoal === 'QUALITY_LEAD') {
          const pixel = a.promotedObject?.pixel_id
            ? String(a.promotedObject.pixel_id)
            : null;
          return {
            ...base,
            suggestedGoal: null,
            verdict: 'already',
            reason:
              pixel && datasetId && pixel !== datasetId
                ? 'Already on Conversion leads, but with another dataset than the one Leadhood sends lead stages to. Check the dataset in Ads Manager.'
                : 'Already on Conversion leads.',
          };
        }
        if (a.campaignObjective && a.campaignObjective !== 'OUTCOME_LEADS') {
          return {
            ...base,
            suggestedGoal: null,
            verdict: 'keep',
            reason:
              'Not a Leads campaign, so Conversion leads cannot be used in it.',
          };
        }
        if (!pick.recommended) {
          return {
            ...base,
            suggestedGoal: 'QUALITY_LEAD',
            verdict: 'not_ready',
            reason: pick.why,
          };
        }
        return {
          ...base,
          suggestedGoal: 'QUALITY_LEAD',
          verdict: 'move',
          reason: `Move from Most leads to Conversion leads, optimising for ${STAGE_EVENT_NAME[pick.recommended]}: ${pick.why}`,
        };
      }
      if (
        adType === 'whatsapp' ||
        adType === 'messenger' ||
        adType === 'instagram_dm'
      ) {
        return {
          ...base,
          suggestedGoal: null,
          verdict: 'not_available',
          reason: MESSAGING_NOTE[adType],
        };
      }
      return {
        ...base,
        suggestedGoal: null,
        verdict: 'keep',
        reason: 'Not a form or chat ad: M1 has no goal to suggest for it.',
      };
    });
}

export const GOAL_PROPOSAL_KIND = 'switch_goal';

/** "move" rows → proposals saved with the optimiser's recommendations (never auto-applied). */
export function goalProposals(
  rows: MigrationRow[],
  pick: StagePick,
): RecommendationDraft[] {
  return rows
    .filter((r) => r.verdict === 'move' && pick.recommended)
    .map((r) => ({
      level: 'adset' as const,
      objectId: r.adsetId,
      objectName: r.adsetName,
      kind: 'switch_goal' as const,
      reason: 'conversion_leads',
      detail: `${r.reason} Applying makes a paused copy of this ad set with the new goal and the same ads; you then start the copy and pause the old one.`,
      metrics: {
        stage: pick.recommended,
        share:
          pick.stages.find((s) => s.stage === pick.recommended)?.stat?.share ??
          null,
        campaignId: r.campaignId,
      },
      proposed: {
        optimizationGoal: 'QUALITY_LEAD',
        stage: pick.recommended,
        from: r.currentGoal,
      },
    }));
}

/**
 * The new ad set a goal proposal makes: the old one's campaign, targeting, budget and schedule, with
 * Conversion leads (QUALITY_LEAD, promoted_object = the Page + the dataset as pixel_id, as Meta's lead
 * ads guide documents). Always PAUSED. A new ad set, because Meta says promoted_object is immutable
 * in most cases (META_GOAL_DOCS.promotedObject), so the running one is never edited.
 */
export function goalCopyPayload(
  old: Record<string, any>,
  datasetId: string,
  now = new Date(),
): Record<string, unknown> {
  const pageId = old.promoted_object?.page_id
    ? String(old.promoted_object.page_id)
    : null;
  if (!pageId)
    throw new Error('The ad set has no Facebook Page in its promoted object');
  const end = old.end_time ? new Date(old.end_time) : null;
  return {
    name: `${String(old.name ?? 'Ad set').slice(0, 150)} · Conversion leads`,
    campaign_id: String(old.campaign_id),
    status: 'PAUSED',
    billing_event: old.billing_event || 'IMPRESSIONS',
    optimization_goal: 'QUALITY_LEAD',
    destination_type: 'ON_AD',
    promoted_object: { page_id: pageId, pixel_id: datasetId },
    targeting: old.targeting ?? {},
    ...(Number(old.daily_budget) > 0
      ? { daily_budget: Number(old.daily_budget) }
      : {}),
    ...(Number(old.lifetime_budget) > 0 && end && end > now
      ? { lifetime_budget: Number(old.lifetime_budget) }
      : {}),
    ...(old.bid_strategy &&
    (Number(old.daily_budget) > 0 || Number(old.lifetime_budget) > 0)
      ? { bid_strategy: old.bid_strategy }
      : {}),
    ...(Number(old.bid_amount) > 0
      ? { bid_amount: Number(old.bid_amount) }
      : {}),
    ...(end && end > now ? { end_time: Math.floor(end.getTime() / 1000) } : {}),
  };
}

// ------------------------------------------------------------------ owner money caps

export interface BudgetCaps {
  /** Total daily budget of everything running may never go above this. Required for any increase. */
  accountDailyBudgetCeiling: number | null;
  /** A proposed or automatic change moves a budget at most this much, in percent (default 20). */
  maxChangePct: number;
  /** Proposed or automatic budget changes per campaign / ad set per day (default 1). */
  maxBudgetChangesPerDay: number;
}

export const DEFAULT_BUDGET_CAPS: BudgetCaps = {
  accountDailyBudgetCeiling: null,
  maxChangePct: 20,
  maxBudgetChangesPerDay: 1,
};

export function readBudgetCaps(raw: unknown): BudgetCaps {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const ceiling = Number(r.accountDailyBudgetCeiling);
  const pctN = Math.round(Number(r.maxChangePct));
  const perDay = Math.round(Number(r.maxBudgetChangesPerDay));
  return {
    accountDailyBudgetCeiling:
      Number.isFinite(ceiling) && ceiling >= 100 ? Math.round(ceiling) : null,
    maxChangePct: Number.isFinite(pctN) && pctN >= 1 && pctN <= 100 ? pctN : 20,
    maxBudgetChangesPerDay:
      Number.isFinite(perDay) && perDay >= 1 && perDay <= 10 ? perDay : 1,
  };
}

export interface BudgetGuardInput {
  caps: BudgetCaps;
  /** The budget now and the one asked for, in the account currency. */
  before: number;
  next: number;
  /** A proposal, the daily run or an AI client (not a person typing a number on the web). */
  automated: boolean;
  /** Daily budgets of everything running now, this object included at its current budget. */
  totalActiveDaily: number;
  /** Is this object running (counts toward the total)? */
  objectActive: boolean;
  /** Budget changes of this object already made today (not undone). */
  changesToday: number;
  currency: string;
}

/**
 * null = allowed; else the reason the change is refused. Fixed sentences (they become server errors,
 * translated on the web by their exact text); the numbers are on the page.
 */
export function budgetGuard(i: BudgetGuardInput): string | null {
  if (i.next > i.before) {
    if (i.caps.accountDailyBudgetCeiling == null) {
      return 'Set the total daily budget ceiling first (Ads → Ads manager → Optimiser settings): no budget goes up without it.';
    }
    const after = i.totalActiveDaily - (i.objectActive ? i.before : 0) + i.next;
    if (after > i.caps.accountDailyBudgetCeiling)
      return 'This would take the total daily budget of your running ads above your ceiling.';
  }
  if (i.automated) {
    const changePct =
      i.before > 0 ? (Math.abs(i.next - i.before) / i.before) * 100 : 100;
    if (changePct > i.caps.maxChangePct + 0.5) {
      return 'A proposed, automatic or AI-made change may move a budget only by the step limit in your optimiser settings (20% unless you changed it).';
    }
    if (i.changesToday >= i.caps.maxBudgetChangesPerDay) {
      return 'This budget already had as many proposed, automatic or AI-made changes today as your optimiser settings allow.';
    }
  }
  return null;
}

/** Resuming something with its own daily budget adds to the total: refused above the ceiling. */
export function resumeGuard(i: {
  caps: BudgetCaps;
  dailyBudget: number | null;
  totalActiveDaily: number;
  automated: boolean;
  currency: string;
}): string | null {
  if (i.dailyBudget == null || i.dailyBudget <= 0) return null;
  const ceiling = i.caps.accountDailyBudgetCeiling;
  if (ceiling == null)
    return i.automated
      ? 'Set the total daily budget ceiling first: nothing is started automatically without it.'
      : null;
  if (i.totalActiveDaily + i.dailyBudget > ceiling)
    return 'Starting it would take the total daily budget of your running ads above your ceiling.';
  return null;
}
