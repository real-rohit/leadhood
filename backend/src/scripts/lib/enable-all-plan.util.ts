/**
 * F6 "switch everything on": the pure plan builder behind scripts/enable-all-modules.ts.
 *
 * Input: one snapshot per workspace (stored settings, owner, Meta connection, creative / pixel rows,
 * the server's env switches, rough volumes). Output: per area the patch for that module's own
 * settings service, before → after for every key, what then starts running, a rough daily AI cost,
 * and what is skipped and why. Nothing here reads or writes the database.
 *
 * Rules (owner, 2026-11-25): everything on unless it cannot work; Meta parts only with a connected
 * Meta account; paid runs need the workspace owner's user id; a spend cap / ceiling / run budget is
 * never raised, lowered or removed (FORBIDDEN_KEYS; a patch with one throws).
 */
import {
  isModuleOn,
  envAllows,
  orgModule,
} from '../../modules/admin/org-modules.registry.js';
import {
  LEARNING_MODULE_KEY,
  resolveLearningSettings,
} from '../../modules/learning/contracts.js';
import { resolveReflectorSettings } from '../../modules/learning/reflector/reflector.types.js';
import { resolveMoveChooserSettings } from '../../modules/learning/bandit/move-chooser.types.js';
import {
  DEFAULT_EPISODE_SETTINGS,
  EPISODES_FLAG,
  type EpisodeSettings,
} from '../../modules/episodes/contracts.js';
import {
  SALES_MODULE_KEY,
  resolveSalesSettings,
} from '../../modules/sales/contracts.js';
import { resolveLinkingSettings } from '../../modules/sales/linking/linking.contracts.js';
import {
  SALES_VALUE_SETTINGS_KEY,
  resolveSalesValueSettings,
} from '../../modules/sales/value/contracts.js';
import { resolveDqSettings } from '../../modules/data-quality/contracts.js';
import {
  DEFAULT_FOLLOWUPS_V3_SETTINGS,
  type FollowupsV3Settings,
} from '../../modules/followups/context-v3/contracts.js';
import { readEngineSettings } from '../../modules/meta-engine/meta-engine.rules.js';
import { readCreativeSettings } from '../../modules/meta-ads/creative-learning/creative-settings.util.js';
import { readAudienceSettings } from '../../modules/meta-ads/meta-audiences.rules.js';
import { readPixelSettings } from '../../modules/sites/pixel/site-pixel.util.js';
import { readCapiSettings } from '../../modules/meta-ads/meta-capi.util.js';
import { readOptimizerSettings } from '../../modules/meta-ads-manager/meta-optimizer.util.js';
import { resolveLedgerSettings } from '../../modules/ledger/contracts.js';
import { resolveMemorySettings } from '../../modules/memory/contracts.js';
import { resolveDiscoveryV2Settings } from '../../modules/products/discovery-v2/discovery-v2-settings.util.js';
import { resolveDiscoveryMediaSettings } from '../../modules/products/discovery-v2/media/media-settings.util.js';
import { resolveFeedbackSettings } from '../../modules/products/discovery-v2/feedback/feedback-settings.util.js';
import { resolveTruthCardSettings } from '../../modules/products/truth-card/truth-card-settings.util.js';
import { resolveBrainV3Flag } from '../../modules/ai/brain-v3/brain-v3-flag.util.js';

// ───────────────────────────── types ─────────────────────────────

export type Area =
  | 'modules'
  | 'ledger'
  | 'customerFile'
  | 'reflector'
  | 'moveChooser'
  | 'episodes'
  | 'sales'
  | 'salesLinking'
  | 'salesValue'
  | 'dataQuality'
  | 'followupsV3'
  | 'truthCards'
  | 'discoveryV2'
  | 'discoveryMedia'
  | 'capiSignals'
  | 'metaEngine'
  | 'metaCreative'
  | 'metaAudiences'
  | 'metaGoals'
  | 'pixel';

/** Order the CLI applies them in (learning before the move chooser, sales before linking / value). */
export const AREA_ORDER: Area[] = [
  'modules',
  'ledger',
  'customerFile',
  'reflector',
  'moveChooser',
  'episodes',
  'sales',
  'salesLinking',
  'salesValue',
  'dataQuality',
  'followupsV3',
  'truthCards',
  'discoveryV2',
  'discoveryMedia',
  'capiSignals',
  'metaEngine',
  'metaCreative',
  'metaAudiences',
  'metaGoals',
  'pixel',
];

/** The settings service method each area goes through (shown in the dry run). */
export const AREA_VIA: Record<Area, string> = {
  modules: 'OrgModulesService.update (learningV3, episodesV3)',
  ledger: 'LedgerSettingsService.update',
  customerFile: 'MemorySettingsService.update',
  truthCards: 'TruthCardService.updateSettings (as the owner)',
  discoveryV2: 'DiscoveryV2Service.updateSettings',
  discoveryMedia: 'DiscoveryMediaService.updateSettings (as the owner)',
  capiSignals: 'MetaCapiService.updateSettings',
  reflector: 'ReflectorSettingsService.update (as the owner)',
  moveChooser: 'MoveChooserSettingsService.update (as the owner)',
  episodes: 'EpisodeSettingsService.update',
  sales: 'SalesSettingsService.update (moduleOn = salesLedger)',
  salesLinking: 'SaleLinkingSettingsService.update',
  salesValue: 'SalesValueService.updateSettings',
  dataQuality: 'DqSettingsService.update',
  followupsV3: 'FollowupsV3SettingsService.update',
  metaEngine: 'MetaEngineService.updateSettings (as the owner)',
  metaCreative: 'CreativeLearningService.updateSettings (as the owner)',
  metaAudiences: 'MetaAudiencesService.updateSettings (as the owner)',
  metaGoals: 'MetaGoalsService.migration({ refresh: true }) once (read-only on Meta)',
  pixel: 'SitePixelService.updateSettings (as the owner)',
};

export interface OrgSnapshot {
  id: string;
  name: string;
  /** organizations.settings as stored. */
  settings: Record<string, unknown>;
  /** First member with role owner (null = none: paid runs cannot be switched on). */
  ownerUserId: string | null;
  /** meta_ads_connections row (null = none). */
  meta: {
    status: string | null;
    adAccountId: string | null;
    /** meta_ads_connections.page_id (used as the Page for hashed click-to-WhatsApp matching). */
    pageId?: string | null;
    hasToken: boolean;
    metadata: Record<string, any>;
  } | null;
  /** meta_creative_settings.settings (null = no row). */
  creativeSettings: Record<string, unknown> | null;
  /** site_pixel_settings.settings (null = no row). */
  pixelSettings: Record<string, unknown> | null;
  /** Rough daily volumes from the last 7 / 30 days (for the cost estimate only). */
  volume: Volume;
}

export interface Volume {
  /** Conversations with a customer message, per day. */
  chatsPerDay: number;
  /** Lead notes / activities per day (texts the structuring job reads). */
  textsPerDay: number;
  newLeadsPerDay: number;
  salesPerDay: number;
  /** Follow-ups due per day. */
  followupsPerDay: number;
  /** Ads the workspace has (creative learning, weekly). */
  ads: number;
  /** Customer photos, voice notes and videos per day (discovery media). */
  mediaPerDay?: number;
}

export interface Change {
  key: string;
  before: unknown;
  after: unknown;
}

export interface Step {
  area: Area;
  /** Exactly what is sent to the service (only keys that change). */
  patch: Record<string, unknown>;
  changes: Change[];
  via: string;
}

export interface Skip {
  area: Area;
  reason: string;
}

/** Shown, never changed (owner: list it). */
export interface Listed {
  item: string;
  state: string;
  why: string;
}

export interface CostLine {
  area: Area;
  usdPerDay: number;
  basis: string;
}

export interface OrgPlan {
  orgId: string;
  name: string;
  ownerUserId: string | null;
  metaConnected: boolean;
  steps: Step[];
  skips: Skip[];
  /** What starts running by itself once applied. */
  starts: string[];
  listed: Listed[];
  cost: CostLine[];
  usdPerDay: number;
  /** Caps as they are (read only; never changed). Credits first: the owner's number since 2026-11-25. */
  caps: {
    aiDailyCredits: number | null;
    aiMonthlyCredits: number | null;
    aiDailyUsd: number | null;
    aiMonthlyUsd: number | null;
    metaDailyBudgetCeiling: number | null;
  };
  notes: string[];
}

/**
 * Keys that are a spend cap, ceiling, run budget or per-run limit. A plan never sends one: the
 * workspace's own value (or the platform default) stays.
 */
export const FORBIDDEN_KEYS = new Set([
  'dailySpendCapUsd',
  'monthlySpendCapUsd',
  'dailySpendCapCredits',
  'monthlySpendCapCredits',
  'serviceDailyCapCredits',
  'serviceDailyCapUsd',
  'defaultBudgetUsd',
  'maxPercent',
  'retentionMonths',
  'retentionDays',
  'catalogIndexMaxTokens',
  'rerankCandidates',
  'maxPhotosPerLot',
  'winBackMinPriceDropPercent',
  'dailyBudgetCeiling',
  'accountDailyBudgetCeiling',
  'regressionBudgetUsd',
  'regressionScenarioLimit',
  'maxEpisodesPerNight',
  'structuringMaxItems',
  'winBackDailyCap',
  'maxVisionReads',
  'maxNewBriefs',
]);

/** Rough per-call costs (USD) on the workspace's text / photo models, for the estimate only. */
export const UNIT_COST = {
  episode: 0.003,
  quietPrep: 0.004,
  structuringText: 0.0005,
  resolverValue: 0.0003,
  linkTieBreak: 0.001,
  followupDraft: 0.002,
  creativeTextTag: 0.0005,
  creativeVisionRead: 0.002,
  creativeBriefCopy: 0.003,
  buyerMind: 0.002,
  mediaSearch: 0.002,
};

// ───────────────────────────── helpers ─────────────────────────────

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Only the keys whose effective value differs. */
function diff(
  current: Record<string, unknown>,
  wanted: Record<string, unknown>,
): { patch: Record<string, unknown>; changes: Change[] } {
  const patch: Record<string, unknown> = {};
  const changes: Change[] = [];
  for (const [key, after] of Object.entries(wanted)) {
    const before = current[key];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    patch[key] = after;
    changes.push({ key, before: before ?? null, after });
  }
  return { patch, changes };
}

function assertNoCapKeys(patch: Record<string, unknown>) {
  for (const k of Object.keys(patch))
    if (FORBIDDEN_KEYS.has(k))
      throw new Error(`plan would change a cap (${k}); refused`);
}

export function metaConnectedOf(meta: OrgSnapshot['meta']): boolean {
  return (
    !!meta &&
    !!meta.adAccountId &&
    meta.hasToken &&
    String(meta.status || '').toLowerCase() === 'connected'
  );
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n > 0
    ? n
    : null;
};

// ───────────────────────────── the plan ─────────────────────────────

export function buildOrgPlan(
  s: OrgSnapshot,
  env: Record<string, string | undefined> = process.env,
): OrgPlan {
  const settings = s.settings ?? {};
  const steps: Step[] = [];
  const skips: Skip[] = [];
  const starts: string[] = [];
  const listed: Listed[] = [];
  const cost: CostLine[] = [];
  const notes: string[] = [];
  const owner = s.ownerUserId;
  const metaConnected = metaConnectedOf(s.meta);
  const metadata = s.meta?.metadata ?? {};
  const v = s.volume;

  const push = (area: Area, d: ReturnType<typeof diff>) => {
    assertNoCapKeys(d.patch);
    if (d.changes.length)
      steps.push({ area, patch: d.patch, changes: d.changes, via: AREA_VIA[area] });
  };
  const allowedByEnv = (key: string) => {
    const m = orgModule(key);
    return !m || envAllows(m.env, env);
  };

  // ── module switches (learningV3, episodesV3; salesLedger goes through the sales service) ──
  const modulePatch: Record<string, unknown> = {};
  const moduleChanges: Change[] = [];
  for (const key of [LEARNING_MODULE_KEY, EPISODES_FLAG]) {
    if (!allowedByEnv(key)) {
      skips.push({
        area: 'modules',
        reason: `${key}: the server switch ${orgModule(key)?.env}=false blocks it for every workspace`,
      });
      continue;
    }
    if (isModuleOn(settings, key)) continue;
    modulePatch[key] = true;
    moduleChanges.push({
      key: `enabledModules.${key}`,
      before: isModuleOn(settings, key),
      after: true,
    });
  }
  if (moduleChanges.length)
    steps.push({
      area: 'modules',
      patch: modulePatch,
      changes: moduleChanges,
      via: AREA_VIA.modules,
    });
  const learningOn =
    allowedByEnv(LEARNING_MODULE_KEY) &&
    (isModuleOn(settings, LEARNING_MODULE_KEY) || !!modulePatch[LEARNING_MODULE_KEY]);
  const episodesOn =
    allowedByEnv(EPISODES_FLAG) &&
    (isModuleOn(settings, EPISODES_FLAG) || !!modulePatch[EPISODES_FLAG]);
  if (learningOn) {
    const l = resolveLearningSettings(settings.learning);
    starts.push(
      `AI training: teachings become candidates for approval (tier 2 by ${l.tier2Approvers}); the old rule queue stops`,
    );
  }

  // ── experience ledger ──
  const ledger = resolveLedgerSettings(settings.ledger);
  push('ledger', diff({ enabled: ledger.enabled }, { enabled: true }));
  starts.push(
    'experience ledger: every reply, tool call, outcome, hand-over and offer is recorded (deal memory and the policy offer history fill from now on; no model calls, nothing sent)',
  );

  // ── customer file + buyer-mind state (needs agent memory v2 on and memory mode not off) ──
  const mem = resolveMemorySettings(settings.memory);
  if (!isModuleOn(settings, 'agentMemoryV2')) {
    skips.push({ area: 'customerFile', reason: 'agent memory v2 is switched off for this workspace (the customer file needs it)' });
  } else if (mem.mode === 'off') {
    skips.push({ area: 'customerFile', reason: 'AI memory mode is "off" (a person chose it; kept)' });
  } else {
    push('customerFile', diff({ customerFile: mem.customerFile }, { customerFile: true }));
    starts.push(
      'customer file + buyer-mind: after 15 min of quiet in a chat (last 3 days) one Haiku call updates what the buyer wants; the customer file feeds brain v3 replies and v3 follow-ups (nothing sent by itself)',
    );
    cost.push({
      area: 'customerFile',
      usdPerDay: round4(v.chatsPerDay * UNIT_COST.buyerMind),
      basis: `${v.chatsPerDay.toFixed(1)} quiet chats/day × $${UNIT_COST.buyerMind} (one call each)`,
    });
  }

  // ── weekly reflector (paid runs in the owner's name) ──
  const refl = resolveReflectorSettings(settings.learningReflector);
  if (!learningOn) {
    skips.push({ area: 'reflector', reason: 'needs learningV3, which cannot be switched on' });
  } else if (!owner) {
    skips.push({
      area: 'reflector',
      reason: 'no owner user in this workspace: the weekly job runs paid tests in the owner\'s name',
    });
  } else {
    push(
      'reflector',
      diff(refl as unknown as Record<string, unknown>, {
        enabled: true,
        briefingRunEnabled: true,
      }),
    );
    if (refl.enabled && refl.enabledById && refl.enabledById !== owner)
      notes.push(
        `reflector already switched on by user ${refl.enabledById}; paid runs stay in that person's name`,
      );
    starts.push(
      `weekly reflector: day ${refl.dayOfWeek} at ${refl.hour}:00 reads won / lost chats, proposes lessons, briefing-improvement run (budget $${refl.regressionBudgetUsd} per run, unchanged)`,
    );
    // Below its minimum sample the weekly job finds nothing to test (no paid run).
    const sample = v.chatsPerDay * refl.lookbackDays;
    cost.push(
      sample >= refl.minSample
        ? {
            area: 'reflector',
            usdPerDay: round4(refl.regressionBudgetUsd / 7),
            basis: `at most $${refl.regressionBudgetUsd} per weekly run (its own budget) ÷ 7`,
          }
        : {
            area: 'reflector',
            usdPerDay: 0,
            basis: `≈${Math.round(sample)} chats in ${refl.lookbackDays} days, below the minimum sample of ${refl.minSample}: no paid run yet`,
          },
    );
  }

  // ── move chooser ──
  const mc = resolveMoveChooserSettings(settings.moveChooser);
  if (!learningOn) {
    skips.push({ area: 'moveChooser', reason: 'needs learningV3, which cannot be switched on' });
  } else if (!owner) {
    skips.push({ area: 'moveChooser', reason: 'no owner user: the service records who switched it on' });
  } else {
    push('moveChooser', diff(mc as unknown as Record<string, unknown>, { enabled: true }));
    starts.push(
      `move chooser: tries approved alternatives on up to ${mc.explorationCapPercent}% of chats, pauses an approach after ${mc.pauseAfterHarms} harms (no AI calls)`,
    );
  }

  // ── episodes + quiet prep + morning list ──
  const ep: EpisodeSettings = { ...DEFAULT_EPISODE_SETTINGS };
  const epRaw = (settings.episodes ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(ep) as (keyof EpisodeSettings)[])
    if (typeof epRaw[k] === typeof ep[k]) (ep as any)[k] = epRaw[k];
  if (!episodesOn) {
    skips.push({ area: 'episodes', reason: 'needs episodesV3, which cannot be switched on' });
  } else {
    push(
      'episodes',
      diff(ep as unknown as Record<string, unknown>, {
        builderEnabled: true,
        quietPrepEnabled: true,
        morningListEnabled: true,
      }),
    );
    starts.push(
      `nightly episode builder at ${ep.builderHour}:00 (at most ${ep.maxEpisodesPerNight} per night)`,
      `quiet prep after ${ep.quietMinutes} min of customer silence (likely questions + best follow-up time; sends nothing)`,
      `morning list at ${ep.morningHour}:00 (who to nudge and why; sends nothing)`,
    );
    const eps = Math.min(v.chatsPerDay, ep.maxEpisodesPerNight);
    cost.push({
      area: 'episodes',
      usdPerDay: round4(eps * UNIT_COST.episode + v.chatsPerDay * UNIT_COST.quietPrep),
      basis: `${eps.toFixed(1)} episodes × $${UNIT_COST.episode} + ${v.chatsPerDay.toFixed(1)} quiet preps × $${UNIT_COST.quietPrep}`,
    });
  }

  // ── sales ledger (+ auto-Won) ──
  const salesAllowed = allowedByEnv(SALES_MODULE_KEY);
  const sales = resolveSalesSettings(settings.sales);
  if (!salesAllowed) {
    skips.push({
      area: 'sales',
      reason: `the server switch ${orgModule(SALES_MODULE_KEY)?.env}=false blocks the sales ledger`,
    });
  } else {
    const d = diff(
      { moduleOn: isModuleOn(settings, SALES_MODULE_KEY), autoMarkWon: sales.autoMarkWon },
      { moduleOn: true, autoMarkWon: true },
    );
    push('sales', d);
    notes.push(
      'auto-Won: there is no separate message to the owner when a sale marks a lead Won (gap; the lead activity and the sale-value reminder are what the owner sees)',
    );
    starts.push(
      'sales ledger: proformas, trade deals, "mark as customer" and sale forms write sales (from now on; no import of old records)',
      'a linked sale marks the lead Won by itself (activity "Sale recorded: marked Won" on the lead); sale amount goes to Meta for ad leads',
      'sale linking: matches sale entries in WhatsApp groups to leads, asks once in the group when unsure',
    );
  }
  const salesOn = salesAllowed;

  // ── sale linking from groups ──
  const link = resolveLinkingSettings(settings.salesLinking);
  if (salesOn) {
    push(
      'salesLinking',
      diff(link as unknown as Record<string, unknown>, { askInGroup: true, aiTieBreak: true }),
    );
    cost.push({
      area: 'salesLinking',
      usdPerDay: round4(v.salesPerDay * 0.3 * UNIT_COST.linkTieBreak),
      basis: `≈30% of ${v.salesPerDay.toFixed(1)} sales/day need one tie-break call`,
    });
  } else skips.push({ area: 'salesLinking', reason: 'needs the sales ledger' });

  // ── sale values ──
  const val = resolveSalesValueSettings(settings[SALES_VALUE_SETTINGS_KEY]);
  if (salesOn) {
    push(
      'salesValue',
      diff(val as unknown as Record<string, unknown>, {
        estimateMissing: true,
        askInGroup: true,
        digest: val.digest === 'off' ? 'daily' : val.digest,
        digestToOwner: true,
      }),
    );
    starts.push(
      'sale values: estimate missing amounts (quantity × price), group bot asks the salesperson once, reminder of estimated / missing values',
    );
  } else skips.push({ area: 'salesValue', reason: 'needs the sales ledger' });

  // ── clean data ──
  const dq = resolveDqSettings(settings.dataQuality);
  push(
    'dataQuality',
    diff(dq as unknown as Record<string, unknown>, {
      structuringJob: true,
      resolverNightly: true,
      resolverUseModel: true,
    }),
  );
  starts.push(
    `clean data: nightly structuring (02:00, last ${dq.structuringLookbackDays} days, at most ${dq.structuringMaxItems} texts) and resolver; proposals wait for a person`,
  );
  cost.push({
    area: 'dataQuality',
    usdPerDay: round4(
      Math.min(v.textsPerDay, dq.structuringMaxItems) * UNIT_COST.structuringText +
        v.newLeadsPerDay * UNIT_COST.resolverValue,
    ),
    basis: `${Math.min(v.textsPerDay, dq.structuringMaxItems).toFixed(1)} texts × $${UNIT_COST.structuringText} + ${v.newLeadsPerDay.toFixed(1)} new leads × $${UNIT_COST.resolverValue}`,
  });
  if (!dq.structuringSources.photos)
    notes.push('clean data: bill photos stay off (one photo-model call per photo; owner can switch it on)');

  // ── follow-ups from the customer file ──
  const fu: FollowupsV3Settings = { ...DEFAULT_FOLLOWUPS_V3_SETTINGS };
  const fuRaw = (settings.followupsV3 ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(fu) as (keyof FollowupsV3Settings)[])
    if (typeof fuRaw[k] === typeof fu[k]) (fu as any)[k] = fuRaw[k];
  push(
    'followupsV3',
    diff(fu as unknown as Record<string, unknown>, { enabled: true, winBack: true }),
  );
  starts.push(
    'follow-ups v3: follow-up text written from the customer file, true-only templates, promised times, hand-over context; win-back proposals wait for approval',
  );
  cost.push({
    area: 'followupsV3',
    usdPerDay: round4(v.followupsPerDay * UNIT_COST.followupDraft),
    basis: `${v.followupsPerDay.toFixed(1)} follow-ups/day × $${UNIT_COST.followupDraft}`,
  });

  // ── product truth cards (switch only: a run is started by a person, with its own budget) ──
  const tc = resolveTruthCardSettings(settings.truthCards);
  if (!owner) skips.push({ area: 'truthCards', reason: 'no owner user: the service checks the person' });
  else {
    push('truthCards', diff({ enabled: tc.enabled }, { enabled: true }));
    starts.push(
      `truth cards: extraction may now be started by the owner / admin (each run has its own budget, $${tc.defaultBudgetUsd} by default, unchanged); nothing runs by itself; search text uses the cards when they have enough facts`,
    );
  }

  // ── product search engine v2 + photo / voice / video ──
  const dv2 = resolveDiscoveryV2Settings(settings.discoveryV2);
  push('discoveryV2', diff({ enabled: dv2.enabled }, { enabled: true }));
  starts.push(
    `product search v2 for the AI's searches: stock check first, hard filters, checker "${dv2.reranker}"${dv2.reranker === 'rules' ? ' (no model call)' : ''}, old engine as fallback`,
  );
  if (!dv2.catalogIndexEnabled)
    notes.push('product search v2: catalog index in the prompt stays off (adds prompt size on every turn; for small catalogs, owner can switch it on)');
  const fb = resolveFeedbackSettings(settings.discoveryFeedback);
  listed.push({
    item: 'search teaching',
    state: fb.enabled ? 'on (default)' : 'off (a person switched it off; kept)',
    why: 'feedback buttons and corrections; works once search v2 is on',
  });
  const media = resolveDiscoveryMediaSettings(settings.discoveryMedia);
  if (!owner) skips.push({ area: 'discoveryMedia', reason: 'no owner user: the service checks the person' });
  else {
    push('discoveryMedia', diff({ enabled: media.enabled }, { enabled: true }));
    starts.push(
      `photo / voice / video search: customer photos get a photo-kind check + verdict, voice-note names are corrected${media.customerVideo ? ', customer videos read frame by frame' : ''}`,
    );
    cost.push({
      area: 'discoveryMedia',
      usdPerDay: round4((v.mediaPerDay ?? 0) * UNIT_COST.mediaSearch),
      basis: `${(v.mediaPerDay ?? 0).toFixed(1)} customer photos / voice / videos a day × $${UNIT_COST.mediaSearch}`,
    });
    const extra = (['cropToProduct', 'voiceAudioEmbedding', 'productVideoDirect'] as const).filter((k) => !media[k]);
    if (extra.length)
      notes.push(`photo / voice / video search: extra paid steps left at their default off (${extra.join(', ')})`);
  }

  // ── Meta family ──
  const ceiling = readOptimizerSettings(metadata.optimizer).accountDailyBudgetCeiling;
  const metaAreas: Area[] = ['metaEngine', 'metaCreative', 'metaAudiences', 'metaGoals', 'pixel'];
  if (!metaConnected) {
    const why = !s.meta
      ? 'no Meta Ads connection'
      : `Meta connection not usable (status ${s.meta.status ?? 'none'}${s.meta.adAccountId ? '' : ', no ad account'}${s.meta.hasToken ? '' : ', no token'})`;
    for (const a of metaAreas) skips.push({ area: a, reason: why });
  } else if (!owner) {
    for (const a of metaAreas)
      skips.push({ area: a, reason: 'no owner user: Meta settings are a person\'s decision' });
  } else {
    const capi = readCapiSettings(metadata);
    if (!capi.enabled || !capi.datasetId) {
      skips.push({ area: 'capiSignals', reason: 'Conversions API not connected (no dataset id, or switched off)' });
    } else {
      const wantedCapi: Record<string, unknown> = {
        salesLedgerPurchases: true,
        personAttribution: true,
        extraIdentifiers: true,
      };
      const page = capi.ctwaPageId || s.meta?.pageId || null;
      if (page) {
        wantedCapi.ctwaHashedFallback = true;
        if (!capi.ctwaPageId) wantedCapi.ctwaPageId = page;
      } else notes.push('Meta signals: hashed click-to-WhatsApp matching needs a Page id; none on the connection');
      push(
        'capiSignals',
        diff(
          {
            salesLedgerPurchases: capi.salesLedgerPurchases,
            personAttribution: capi.personAttribution,
            extraIdentifiers: capi.extraIdentifiers,
            ctwaHashedFallback: capi.ctwaHashedFallback,
            ctwaPageId: capi.ctwaPageId,
          },
          wantedCapi,
        ),
      );
      starts.push(
        `Meta signals: each sale of an ad lead goes to Meta as a Purchase with its value (${capi.saleValueMode}); leads without their own click report with their person's click; hashed email / name on form and website events`,
      );
      if (!capi.sendHighIntent)
        notes.push('Meta signals: HighIntent event stays off (M0 turned its default off; owner can switch it on)');
    }

    const eng = readEngineSettings(metadata.metaEngine);
    push('metaEngine', diff(eng as unknown as Record<string, unknown>, { mode: 'apply' }));
    if (eng.killSwitch) notes.push('Meta engine kill switch is ON: nothing automatic until the owner clears it');
    starts.push(
      ceiling
        ? `Meta engine daily at ${eng.runHour}:00: budget moves ≤20% and clear-rule pauses apply by themselves inside the ceiling ${ceiling}/day; the rest are proposals`
        : `Meta engine daily at ${eng.runHour}:00: PROPOSE ONLY — no daily budget ceiling set; it applies nothing until the owner sets one`,
    );
    if (!ceiling)
      notes.push('Meta engine stays propose-only until the owner sets a daily budget ceiling (Meta Ads → engine)');

    const cr = readCreativeSettings(s.creativeSettings);
    push(
      'metaCreative',
      diff(cr as unknown as Record<string, unknown>, {
        weeklyReport: true,
        aiTextTagging: true,
        visionTagging: true,
        aiProposalCopy: true,
      }),
    );
    starts.push(
      `creative learning weekly (day ${cr.weeklyDay} at ${cr.weeklyHour}:00): sync creatives, report, proposals (accepting one makes a draft, never live)`,
    );
    cost.push({
      area: 'metaCreative',
      usdPerDay: round4(
        (v.ads * UNIT_COST.creativeTextTag +
          Math.min(v.ads, cr.maxVisionReads) * UNIT_COST.creativeVisionRead +
          cr.maxNewBriefs * UNIT_COST.creativeBriefCopy) /
          7,
      ),
      basis: `weekly: ${v.ads} ads text tags + ≤${cr.maxVisionReads} vision reads + ≤${cr.maxNewBriefs} brief copies, ÷ 7`,
    });

    const au = readAudienceSettings(metadata.audiences);
    push('metaAudiences', diff({ enabled: au.enabled }, { enabled: true }));
    starts.push(
      'Meta audiences daily: uploads hashed buyer / qualified / visitor lists and the exclusion list to the ad account (opt-outs, vendors, own numbers never sent)',
    );

    steps.push({
      area: 'metaGoals',
      patch: { refresh: true },
      changes: [],
      via: AREA_VIA.metaGoals,
    });
    notes.push('Meta goals have no switch: proposals are made once now and whenever someone opens the guide; never applied by themselves');

    const px = readPixelSettings(s.pixelSettings);
    const dataset = px.datasetId || readCapiSettings(metadata).datasetId;
    if (!dataset) {
      skips.push({ area: 'pixel', reason: 'no Meta dataset (pixel) on the connection or in Conversions API settings' });
    } else {
      const wanted: Record<string, unknown> = { enabled: true };
      if (px.consentMode === 'ask' || !s.pixelSettings) wanted.consentMode = 'ask';
      else notes.push(`pixel consent mode "${px.consentMode}" was chosen by a person and is kept`);
      push('pixel', diff({ enabled: px.enabled, consentMode: px.consentMode }, wanted));
      starts.push(
        `Meta pixel on hosted site and catalog pages (dataset ${dataset}), banner asks the visitor first; server copies every 30 s`,
      );
    }
  }

  const v3 = resolveBrainV3Flag(settings.chatBrainV3);
  const brain = (settings.chatBrainV3Brain ?? {}) as Record<string, unknown>;
  const briefing = typeof brain.briefing === 'string' && brain.briefing.trim().length > 0;
  listed.push({
    item: 'chat brain v3',
    state: `${isModuleOn(settings, 'chatBrainV3') ? 'module on' : 'module off'}, mode ${v3.mode}, ${v3.rolloutPercent}%, briefing ${briefing ? 'yes' : 'none in settings'}`,
    why: 'not changed by F6 (live only with a briefing; the F5 session sets it up)',
  });
  listed.push({
    item: 'policy gate / negotiation / hand-over summary',
    state: 'always on in code (enforce inside brain v3 and follow-ups v3)',
    why: 'no switch; the discount limit stays at the owner\'s number (0 % if unset), nothing written',
  });
  listed.push({ item: 'catalog knowledge', state: 'no switch', why: 'drafts wait for a person to approve; F6 approves nothing' });
  listed.push({ item: 'Bot review', state: 'per WhatsApp group action', why: 'no workspace switch; set up per group by the owner' });
  listed.push({ item: 'voice-note replies', state: 'does not exist', why: 'no setting sends AI voice notes to customers' });

  const aiSettings = (settings.aiSettings ?? {}) as Record<string, unknown>;
  const usdPerDay = round4(cost.reduce((a, c) => a + c.usdPerDay, 0));
  return {
    orgId: s.id,
    name: s.name,
    ownerUserId: owner,
    metaConnected,
    steps: AREA_ORDER.flatMap((a) => steps.filter((x) => x.area === a)),
    skips,
    starts,
    listed,
    cost,
    usdPerDay,
    caps: {
      aiDailyCredits: num(aiSettings.dailySpendCapCredits),
      aiMonthlyCredits: num(aiSettings.monthlySpendCapCredits),
      aiDailyUsd: num(aiSettings.dailySpendCapUsd),
      aiMonthlyUsd: num(aiSettings.monthlySpendCapUsd),
      metaDailyBudgetCeiling: ceiling,
    },
    notes,
  };
}

// ───────────────────────────── backup + undo ─────────────────────────────

/** Top-level organizations.settings keys this run may write (undo restores exactly these). */
export const ORG_SETTINGS_KEYS = [
  'ledger',
  'truthCards',
  'discoveryV2',
  'discoveryMedia',
  'learning',
  'learningReflector',
  'moveChooser',
  'episodes',
  'sales',
  'salesLinking',
  SALES_VALUE_SETTINGS_KEY,
  'dataQuality',
  'followupsV3',
] as const;
export const MODULE_KEYS = [LEARNING_MODULE_KEY, EPISODES_FLAG, SALES_MODULE_KEY] as const;
/** meta_ads_connections.metadata keys this run may write. */
export const META_KEYS = ['metaEngine', 'audiences'] as const;
/**
 * Shared settings objects this run writes through a service that saves the whole object
 * (`memory`, `capi`). Undo puts the whole object back as it was, except these fields, which other
 * code or a person may have changed since and which F6 never writes: they keep their current value.
 */
export const ORG_KEEP_NOW: Record<string, readonly string[]> = { memory: ['backfilledAt'] };
export const META_KEEP_NOW: Record<string, readonly string[]> = {
  capi: [
    'datasetId',
    'whatsappDatasetId',
    'messagingDatasetId',
    'wabaId',
    'testEventCode',
    'whatsappAccessToken',
  ],
};

function restoreWhole(
  out: Record<string, unknown>,
  backup: Record<string, unknown>,
  keepNow: Record<string, readonly string[]>,
) {
  for (const [obj, keep] of Object.entries(keepNow)) {
    const now = (out[obj] ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> =
      obj in backup ? { ...((backup[obj] ?? {}) as Record<string, unknown>) } : {};
    for (const k of keep) {
      if (k in now) next[k] = now[k];
      else delete next[k];
    }
    if (obj in backup || Object.keys(next).length) out[obj] = next;
    else delete out[obj];
  }
}

export type BackupKind = 'org_settings' | 'meta_metadata' | 'creative_settings' | 'pixel_settings';

export interface BackupRow {
  organizationId: string;
  kind: BackupKind;
  /** The whole value before the run; null = no row existed. */
  data: Record<string, unknown> | null;
}

export function backupTableName(day: Date): string {
  const d = day.toISOString().slice(0, 10).replace(/-/g, '');
  return `org_settings_backup_enable_all_${d}`;
}

export function isBackupTableName(name: string): boolean {
  return /^org_settings_backup_enable_all_\d{8}(_\d+)?$/.test(name);
}

/**
 * organizations.settings after undo: the touched keys (and the three module switches) go back to
 * exactly what the backup holds; a key that was absent is removed. Everything else stays as it is
 * now (changes made by people since the run are kept).
 */
export function restoreOrgSettings(
  now: Record<string, unknown>,
  backup: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(now ?? {}) };
  for (const k of ORG_SETTINGS_KEYS) {
    if (k in backup) out[k] = backup[k];
    else delete out[k];
  }
  const was = (backup.enabledModules ?? {}) as Record<string, unknown>;
  const mods = { ...((out.enabledModules ?? {}) as Record<string, unknown>) };
  for (const k of MODULE_KEYS) {
    if (k in was) mods[k] = was[k];
    else delete mods[k];
  }
  if (Object.keys(mods).length || 'enabledModules' in backup) out.enabledModules = mods;
  else delete out.enabledModules;
  restoreWhole(out, backup, ORG_KEEP_NOW);
  return out;
}

/** meta_ads_connections.metadata after undo (same rule, the engine and audience keys). */
export function restoreMetaMetadata(
  now: Record<string, unknown>,
  backup: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(now ?? {}) };
  for (const k of META_KEYS) {
    if (k in backup) out[k] = backup[k];
    else delete out[k];
  }
  restoreWhole(out, backup, META_KEEP_NOW);
  return out;
}

// ───────────────────────────── printing ─────────────────────────────

const capText = (credits: number | null, usd: number | null, none: string) =>
  credits ? `${credits} credits` : usd ? `$${usd} (credits at today's rate)` : none;
const show = (x: unknown) => (x === undefined ? '—' : JSON.stringify(x));

export function formatPlan(p: OrgPlan): string {
  const lines: string[] = [];
  lines.push(`── ${p.name} (${p.orgId})`);
  lines.push(
    `   owner: ${p.ownerUserId ?? 'NONE'} · Meta: ${p.metaConnected ? 'connected' : 'not connected'} · caps (unchanged): AI/day ${capText(p.caps.aiDailyCredits, p.caps.aiDailyUsd, 'platform default')}, AI/month ${capText(p.caps.aiMonthlyCredits, p.caps.aiMonthlyUsd, 'none')}, Meta ceiling ${p.caps.metaDailyBudgetCeiling ?? 'none'}`,
  );
  if (!p.steps.length) lines.push('   nothing to change');
  for (const s of p.steps) {
    lines.push(`   [${s.area}] via ${s.via}`);
    if (!s.changes.length) lines.push(`      run once: ${JSON.stringify(s.patch)}`);
    for (const c of s.changes) lines.push(`      ${c.key}: ${show(c.before)} → ${show(c.after)}`);
  }
  for (const s of p.skips) lines.push(`   SKIP [${s.area}] ${s.reason}`);
  if (p.starts.length) {
    lines.push('   starts running:');
    for (const s of p.starts) lines.push(`      · ${s}`);
  }
  for (const l of p.listed) lines.push(`   listed (not changed): ${l.item}: ${l.state} — ${l.why}`);
  lines.push(`   est. AI cost ≈ $${p.usdPerDay.toFixed(2)}/day`);
  for (const c of p.cost) lines.push(`      ${c.area}: $${c.usdPerDay.toFixed(3)} (${c.basis})`);
  for (const n of p.notes) lines.push(`   note: ${n}`);
  return lines.join('\n');
}
