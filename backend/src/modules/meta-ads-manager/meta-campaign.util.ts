/**
 * Meta 360 WS4, campaign builder: what the owner chose (CampaignSpec), the checks before anything
 * is sent, and the Marketing API calls it becomes. Pure, so the specs cover every objective without
 * a network call.
 */

import { isGoalStage, type GoalStage, type StageReadiness } from './meta-goals.util.js';

export const CAMPAIGN_OBJECTIVES = ['whatsapp', 'instant_form', 'messenger', 'instagram_dm', 'catalog'] as const;
export type CampaignObjective = (typeof CAMPAIGN_OBJECTIVES)[number];

export type CreativeSourceType = 'product' | 'material' | 'video' | 'url';

/**
 * Instant form ads only. quality = Meta's "Conversion leads" (QUALITY_LEAD): Meta looks for people
 * who become qualified leads and customers in the CRM, learning from the Conversions API events
 * (needs CAPI on with a dataset). volume = "Maximise leads" (LEAD_GENERATION): the cheapest form fills.
 */
export type LeadGoal = 'quality' | 'volume';

export interface CampaignAudience {
  /** ISO country codes; used when no region or city is picked. */
  countries: string[];
  regions: { key: string; name: string }[];
  cities: { key: string; name: string; radiusKm: number }[];
  ageMin: number;
  ageMax: number;
  gender: 'all' | 'male' | 'female';
  /** CRM audiences from Meta Ads → Audiences to show the ad to. Empty = everyone in the location. */
  include: Array<'seed' | 'lookalike'>;
  /** Skip customers, lost leads, vendors and people already chatting (the exclusion audience). */
  excludeCrm: boolean;
  /** Let Meta go beyond the age range and audiences when it finds better people. */
  advantageAudience: boolean;
  /**
   * Also show the ad on Audience Network (ads inside other apps and games). Off by default: it
   * brings many accidental and fake form fills. Off = Facebook + Instagram (+ Messenger for chat ads).
   */
  audienceNetwork: boolean;
}

export interface CampaignCreative {
  sourceType: CreativeSourceType | null;
  sourceId: string | null;
  mediaType: 'image' | 'video';
  mediaUrl: string | null;
  primaryText: string;
  headline: string;
  description: string;
  /** Where a catalog ad sends people (website or shared catalog link). */
  link: string | null;
}

export interface CampaignSpec {
  objective: CampaignObjective;
  pageId: string | null;
  instagramUserId: string | null;
  /** The org's WhatsApp number the chat opens with (digits with country code). */
  whatsappNumber: string | null;
  formId: string | null;
  /** Instant form ads: what Meta optimises for. */
  leadGoal: LeadGoal;
  /**
   * M1, Quality leads only: the funnel stage Leadhood recommends Meta optimises for (Qualified by
   * default). Meta takes the stage in Events Manager (the dataset's conversion-leads setup), not on
   * the ad set, so this drives the readiness check and the owner's set-up note, not the payload.
   */
  conversionStage: GoalStage;
  catalogId: string | null;
  productSetId: string | null;
  /** Per day, in the ad account's currency. */
  dailyBudget: number;
  startAt: string | null;
  endAt: string | null;
  audience: CampaignAudience;
  creative: CampaignCreative;
}

export const DEFAULT_CAMPAIGN_SPEC: CampaignSpec = {
  objective: 'whatsapp',
  pageId: null,
  instagramUserId: null,
  whatsappNumber: null,
  formId: null,
  leadGoal: 'volume',
  conversionStage: 'qualified',
  catalogId: null,
  productSetId: null,
  dailyBudget: 500,
  startAt: null,
  endAt: null,
  audience: {
    countries: ['IN'],
    regions: [],
    cities: [],
    ageMin: 25,
    ageMax: 60,
    gender: 'all',
    include: [],
    excludeCrm: true,
    advantageAudience: false,
    audienceNetwork: false,
  },
  creative: {
    sourceType: null,
    sourceId: null,
    mediaType: 'image',
    mediaUrl: null,
    primaryText: '',
    headline: '',
    description: '',
    link: null,
  },
};

export const AD_TEXT_LIMITS = { primaryText: 2000, headline: 80, description: 120 } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOrNull = (v: unknown): string | null => {
  const s = v == null ? '' : String(v).trim();
  return /^\d{3,32}$/.test(s) ? s : null;
};
const textOf = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const urlOrNull = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^https:\/\/[^\s]{4,1000}$/i.test(s) ? s : null;
};
const isoOrNull = (v: unknown): string | null => {
  if (v == null || v === '') return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined;

/** Digits with the country code (10 digits = India), or null. */
export function whatsappDigits(raw: unknown): string | null {
  const d = String(raw ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

/**
 * A partial spec (web form, MCP args) laid over the saved one. Only keys that were given change
 * (owner rule: a partial update never wipes saved settings); every value is cleaned.
 */
export function mergeCampaignSpec(prev: CampaignSpec | null | undefined, patch: unknown): CampaignSpec {
  const base: CampaignSpec = prev
    ? { ...prev, audience: { ...prev.audience }, creative: { ...prev.creative } }
    : { ...DEFAULT_CAMPAIGN_SPEC, audience: { ...DEFAULT_CAMPAIGN_SPEC.audience }, creative: { ...DEFAULT_CAMPAIGN_SPEC.creative } };
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
  if (has(p, 'objective') && (CAMPAIGN_OBJECTIVES as readonly string[]).includes(String(p.objective))) {
    base.objective = p.objective as CampaignObjective;
  }
  if (has(p, 'pageId')) base.pageId = idOrNull(p.pageId);
  if (has(p, 'instagramUserId')) base.instagramUserId = idOrNull(p.instagramUserId);
  if (has(p, 'whatsappNumber')) base.whatsappNumber = whatsappDigits(p.whatsappNumber);
  if (has(p, 'formId')) base.formId = idOrNull(p.formId);
  if (has(p, 'leadGoal') && (p.leadGoal === 'quality' || p.leadGoal === 'volume')) base.leadGoal = p.leadGoal;
  if (has(p, 'conversionStage') && isGoalStage(p.conversionStage)) base.conversionStage = p.conversionStage;
  if (has(p, 'catalogId')) base.catalogId = idOrNull(p.catalogId);
  if (has(p, 'productSetId')) base.productSetId = idOrNull(p.productSetId);
  if (has(p, 'dailyBudget')) {
    const n = Number(p.dailyBudget);
    base.dailyBudget = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }
  if (has(p, 'startAt')) base.startAt = isoOrNull(p.startAt);
  if (has(p, 'endAt')) base.endAt = isoOrNull(p.endAt);

  const a = (p.audience && typeof p.audience === 'object' ? p.audience : {}) as Record<string, unknown>;
  if (has(a, 'countries') && Array.isArray(a.countries)) {
    base.audience.countries = [...new Set(a.countries.map((c) => String(c).trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))].slice(0, 25);
  }
  if (has(a, 'regions') && Array.isArray(a.regions)) {
    base.audience.regions = a.regions
      .map((r) => (r && typeof r === 'object' ? (r as Record<string, unknown>) : {}))
      .map((r) => ({ key: String(r.key ?? '').trim(), name: textOf(r.name, 120) }))
      .filter((r) => /^[\w-]{1,32}$/.test(r.key))
      .slice(0, 50);
  }
  if (has(a, 'cities') && Array.isArray(a.cities)) {
    base.audience.cities = a.cities
      .map((c) => (c && typeof c === 'object' ? (c as Record<string, unknown>) : {}))
      .map((c) => ({ key: String(c.key ?? '').trim(), name: textOf(c.name, 120), radiusKm: clampInt(c.radiusKm, 17, 80, 40) }))
      .filter((c) => /^[\w-]{1,32}$/.test(c.key))
      .slice(0, 50);
  }
  if (has(a, 'ageMin')) base.audience.ageMin = clampInt(a.ageMin, 18, 65, 25);
  if (has(a, 'ageMax')) base.audience.ageMax = clampInt(a.ageMax, 18, 65, 60);
  if (base.audience.ageMax < base.audience.ageMin) base.audience.ageMax = base.audience.ageMin;
  if (has(a, 'gender') && ['all', 'male', 'female'].includes(String(a.gender))) base.audience.gender = a.gender as CampaignAudience['gender'];
  if (has(a, 'include') && Array.isArray(a.include)) {
    base.audience.include = [...new Set(a.include.map(String).filter((x): x is 'seed' | 'lookalike' => x === 'seed' || x === 'lookalike'))];
  }
  if (has(a, 'excludeCrm')) base.audience.excludeCrm = a.excludeCrm === true;
  if (has(a, 'advantageAudience')) base.audience.advantageAudience = a.advantageAudience === true;
  if (has(a, 'audienceNetwork')) base.audience.audienceNetwork = a.audienceNetwork === true;

  const c = (p.creative && typeof p.creative === 'object' ? p.creative : {}) as Record<string, unknown>;
  if (has(c, 'sourceType')) {
    base.creative.sourceType = ['product', 'material', 'video', 'url'].includes(String(c.sourceType)) ? (c.sourceType as CreativeSourceType) : null;
  }
  if (has(c, 'sourceId')) base.creative.sourceId = UUID_RE.test(String(c.sourceId ?? '')) ? String(c.sourceId) : null;
  if (has(c, 'mediaType')) base.creative.mediaType = c.mediaType === 'video' ? 'video' : 'image';
  if (has(c, 'mediaUrl')) base.creative.mediaUrl = urlOrNull(c.mediaUrl);
  if (has(c, 'primaryText')) base.creative.primaryText = textOf(c.primaryText, AD_TEXT_LIMITS.primaryText);
  if (has(c, 'headline')) base.creative.headline = textOf(c.headline, AD_TEXT_LIMITS.headline);
  if (has(c, 'description')) base.creative.description = textOf(c.description, AD_TEXT_LIMITS.description);
  if (has(c, 'link')) base.creative.link = urlOrNull(c.link);
  return base;
}

/** Reads a saved jsonb spec (old or partial rows never break a reader). */
export const readCampaignSpec = (raw: unknown): CampaignSpec => mergeCampaignSpec(null, raw);

/** Meta sends budgets in the currency's smallest unit; these currencies have none. */
const ZERO_DECIMAL = new Set(['CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND']);
export const budgetMinorUnits = (amount: number, currency: string): number =>
  Math.round(amount * (ZERO_DECIMAL.has(String(currency || '').toUpperCase()) ? 1 : 100));
export const budgetFromMinorUnits = (minor: number, currency: string): number =>
  ZERO_DECIMAL.has(String(currency || '').toUpperCase()) ? minor : Math.round(minor) / 100;

export interface CampaignAudienceIds {
  seedId?: string | null;
  lookalikeId?: string | null;
  exclusionId?: string | null;
}

export interface CampaignIssue {
  field: string;
  message: string;
}

/** Everything that would make Meta refuse the campaign, in plain English. Empty = ready. */
export function campaignIssues(
  spec: CampaignSpec,
  ctx: {
    audiences: CampaignAudienceIds;
    now?: Date;
    capiReady?: boolean;
    /**
     * M1: readiness of the chosen stage (meta-goals.util stageReadiness). When given it replaces the
     * plain "CAPI on" check for Quality leads; when absent the old check holds.
     */
    quality?: Pick<StageReadiness, 'ready' | 'reasons'> | null;
  },
): CampaignIssue[] {
  const out: CampaignIssue[] = [];
  const add = (field: string, message: string) => out.push({ field, message });
  const now = ctx.now ?? new Date();
  if (!spec.pageId) add('pageId', 'Choose the Facebook Page the ad runs from.');
  if (spec.objective === 'whatsapp' && !spec.whatsappNumber) add('whatsappNumber', 'Choose the WhatsApp number the chat opens with.');
  if (spec.objective === 'instant_form' && !spec.formId) add('formId', 'Choose an instant form or make a new one.');
  if (spec.objective === 'instant_form' && spec.leadGoal === 'quality') {
    if (ctx.quality) {
      if (!ctx.quality.ready) {
        add('leadGoal', 'Quality leads is not ready yet for this stage: see the readiness check, or choose Most leads for now.');
      }
    } else if (!ctx.capiReady) {
      add(
        'leadGoal',
        'Quality leads needs the Conversions API on with a dataset (Meta Ads → Conversions API), so Meta can learn which leads became customers. Turn it on, or choose Most leads.',
      );
    }
  }
  if (spec.objective === 'instagram_dm' && !spec.instagramUserId) add('instagramUserId', 'Choose the Instagram account for the chat.');
  if (spec.objective === 'catalog') {
    if (!spec.catalogId) add('catalogId', 'Turn on the Meta product catalog first (Settings → Meta Ads → Catalog).');
    if (!spec.creative.link) add('creative.link', 'A catalog ad needs the link people open (your website or catalog link).');
  } else if (!spec.creative.mediaUrl) {
    add('creative.mediaUrl', 'Choose a photo or video for the ad.');
  }
  if (!spec.creative.primaryText) add('creative.primaryText', 'Write the main text of the ad.');
  if (spec.objective !== 'catalog' && !spec.creative.headline) add('creative.headline', 'Write a headline.');
  if (!(spec.dailyBudget >= 100)) add('dailyBudget', 'Daily budget must be at least 100.');
  if (spec.dailyBudget > 500000) add('dailyBudget', 'Daily budget cannot be more than 5,00,000.');
  const start = spec.startAt ? new Date(spec.startAt) : null;
  const end = spec.endAt ? new Date(spec.endAt) : null;
  if (end && end.getTime() <= now.getTime()) add('endAt', 'The end date is in the past.');
  if (end && end.getTime() - (start && start > now ? start : now).getTime() < 24 * 3600_000) {
    add('endAt', 'Run the ad for at least one day.');
  }
  const a = spec.audience;
  if (!a.countries.length && !a.regions.length && !a.cities.length) add('audience.countries', 'Choose at least one country, state or city.');
  if (a.include.includes('seed') && !ctx.audiences.seedId) add('audience.include', 'The customers + hot leads audience is not synced yet (Settings → Meta Ads → Audiences).');
  if (a.include.includes('lookalike') && !ctx.audiences.lookalikeId) add('audience.include', 'The lookalike audience is not ready yet (it needs at least 100 people in the seed).');
  return out;
}

/**
 * Advice that does not block publishing: settings known to bring poor leads. Shown on the review
 * step and returned to MCP with the draft.
 */
export function campaignTips(spec: CampaignSpec): CampaignIssue[] {
  const out: CampaignIssue[] = [];
  const a = spec.audience;
  if (spec.objective !== 'catalog' && !a.regions.length && !a.cities.length) {
    out.push({
      field: 'audience.countries',
      message: 'The ad runs in the whole country. If you serve only some cities or states, add them: leads from places you do not serve are wasted money.',
    });
  }
  if (spec.objective === 'instant_form' && spec.leadGoal === 'volume') {
    out.push({
      field: 'leadGoal',
      message: 'Most leads finds the people who fill forms most cheaply, not the ones who buy. Choose Quality leads once the Conversions API is on.',
    });
  }
  if (a.audienceNetwork && spec.objective !== 'instagram_dm') {
    out.push({
      field: 'audience.audienceNetwork',
      message: 'Audience Network (ads inside other apps and games) brings many accidental and fake form fills. Leave it off unless your reports show good leads from it.',
    });
  }
  return out;
}

/** Where the ad shows: Audience Network stays out unless the owner turned it on. null = all placements. */
export function campaignPlatforms(spec: CampaignSpec): string[] | null {
  if (spec.objective === 'instagram_dm') return ['instagram'];
  if (spec.audience.audienceNetwork) return null;
  return spec.objective === 'messenger' ? ['facebook', 'instagram', 'messenger'] : ['facebook', 'instagram'];
}

export interface CampaignPlanContext {
  /** Campaign name on Meta. */
  name: string;
  currency: string;
  audiences: CampaignAudienceIds;
  /** Conversions API dataset, for Quality leads (Meta learns from the CRM events sent there). */
  datasetId?: string | null;
  now?: Date;
}

export interface CampaignPlan {
  campaign: Record<string, unknown>;
  adset: Record<string, unknown>;
  /** The creative; for a video pass the uploaded video's id and thumbnail. */
  creative: (video?: { id: string; thumbnailUrl: string }) => Record<string, unknown>;
  ad: Record<string, unknown>;
  /** The targeting block alone (also used for the reach / preview calls). */
  targeting: Record<string, unknown>;
}

const OBJECTIVE_SETUP: Record<
  CampaignObjective,
  { objective: string; optimizationGoal: string; destinationType: string | null; label: string }
> = {
  whatsapp: { objective: 'OUTCOME_LEADS', optimizationGoal: 'CONVERSATIONS', destinationType: 'WHATSAPP', label: 'WhatsApp' },
  instant_form: { objective: 'OUTCOME_LEADS', optimizationGoal: 'LEAD_GENERATION', destinationType: 'ON_AD', label: 'Form' },
  messenger: { objective: 'OUTCOME_ENGAGEMENT', optimizationGoal: 'CONVERSATIONS', destinationType: 'MESSENGER', label: 'Messenger' },
  instagram_dm: { objective: 'OUTCOME_ENGAGEMENT', optimizationGoal: 'CONVERSATIONS', destinationType: 'INSTAGRAM_DIRECT', label: 'Instagram' },
  catalog: { objective: 'OUTCOME_SALES', optimizationGoal: 'LINK_CLICKS', destinationType: null, label: 'Catalog' },
};

export function campaignTargeting(spec: CampaignSpec, audiences: CampaignAudienceIds): Record<string, unknown> {
  const a = spec.audience;
  // People who live there: 'recent' would add travellers passing through, who cannot buy locally.
  const geo: Record<string, unknown> = { location_types: ['home'] };
  // Meta refuses a country together with a state or city inside it: the narrower pick wins.
  if (a.regions.length || a.cities.length) {
    if (a.regions.length) geo.regions = a.regions.map((r) => ({ key: r.key }));
    if (a.cities.length) geo.cities = a.cities.map((c) => ({ key: c.key, radius: c.radiusKm, distance_unit: 'kilometer' }));
  } else {
    geo.countries = a.countries;
  }
  const include = [
    a.include.includes('seed') ? audiences.seedId : null,
    a.include.includes('lookalike') ? audiences.lookalikeId : null,
  ].filter((x): x is string => Boolean(x));
  const platforms = campaignPlatforms(spec);
  return {
    geo_locations: geo,
    age_min: a.ageMin,
    age_max: a.ageMax,
    ...(a.gender === 'all' ? {} : { genders: [a.gender === 'male' ? 1 : 2] }),
    ...(include.length ? { custom_audiences: include.map((id) => ({ id })) } : {}),
    ...(a.excludeCrm && audiences.exclusionId ? { excluded_custom_audiences: [{ id: audiences.exclusionId }] } : {}),
    ...(platforms ? { publisher_platforms: platforms } : {}),
    // Advantage+ audience would widen the age range; off keeps the owner's range a hard limit.
    targeting_automation: { advantage_audience: a.advantageAudience ? 1 : 0 },
  };
}

function callToAction(spec: CampaignSpec): { cta: Record<string, unknown>; link: string } {
  switch (spec.objective) {
    case 'instant_form':
      return { cta: { type: 'SIGN_UP', value: { lead_gen_form_id: spec.formId } }, link: 'https://fb.me/' };
    case 'messenger':
      return { cta: { type: 'MESSAGE_PAGE', value: { app_destination: 'MESSENGER' } }, link: 'https://fb.com/messenger_doc/' };
    case 'instagram_dm':
      return { cta: { type: 'INSTAGRAM_MESSAGE', value: { app_destination: 'INSTAGRAM_DIRECT' } }, link: 'https://www.instagram.com/' };
    case 'catalog':
      return { cta: { type: 'SHOP_NOW' }, link: spec.creative.link || '' };
    default:
      return { cta: { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } }, link: 'https://api.whatsapp.com/send' };
  }
}

/**
 * The four Marketing API objects of one campaign. Everything is PAUSED: nothing spends until an
 * owner or admin publishes. Budget sits on the campaign (lowest cost), like the business's boosts.
 */
export function buildCampaignPlan(spec: CampaignSpec, ctx: CampaignPlanContext): CampaignPlan {
  const setup = OBJECTIVE_SETUP[spec.objective];
  const quality = spec.objective === 'instant_form' && spec.leadGoal === 'quality';
  const optimizationGoal = quality ? 'QUALITY_LEAD' : setup.optimizationGoal;
  const now = ctx.now ?? new Date();
  const targeting = campaignTargeting(spec, ctx.audiences);
  const start = spec.startAt && new Date(spec.startAt).getTime() > now.getTime() ? new Date(spec.startAt) : null;
  const promoted: Record<string, unknown> =
    spec.objective === 'catalog'
      ? { product_set_id: spec.productSetId }
      : {
          page_id: spec.pageId,
          ...(spec.objective === 'whatsapp' && spec.whatsappNumber ? { whatsapp_phone_number: spec.whatsappNumber } : {}),
          // Conversion leads: the dataset the CRM events (lead_id + stage) go to. Meta's lead ads guide:
          // with a CRM data source and QUALITY_LEAD "you may add the pixel_id to the promoted_object".
          ...(quality && ctx.datasetId ? { pixel_id: ctx.datasetId } : {}),
        };
  const { cta, link } = callToAction(spec);
  const c = spec.creative;
  const identity = {
    page_id: spec.pageId,
    ...(spec.instagramUserId ? { instagram_user_id: spec.instagramUserId } : {}),
  };
  return {
    targeting,
    campaign: {
      name: ctx.name,
      objective: setup.objective,
      status: 'PAUSED',
      special_ad_categories: [],
      daily_budget: budgetMinorUnits(spec.dailyBudget, ctx.currency),
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    },
    adset: {
      name: `${ctx.name} · ${setup.label}`,
      status: 'PAUSED',
      billing_event: 'IMPRESSIONS',
      optimization_goal: optimizationGoal,
      ...(setup.destinationType ? { destination_type: setup.destinationType } : {}),
      promoted_object: promoted,
      ...(start ? { start_time: Math.floor(start.getTime() / 1000) } : {}),
      ...(spec.endAt ? { end_time: Math.floor(new Date(spec.endAt).getTime() / 1000) } : {}),
      targeting,
    },
    creative: (video) => {
      if (spec.objective === 'catalog') {
        return {
          name: ctx.name,
          product_set_id: spec.productSetId,
          object_story_spec: {
            ...identity,
            template_data: {
              message: c.primaryText,
              name: c.headline || '{{product.name}}',
              description: c.description || '{{product.price}}',
              link,
              call_to_action: cta,
            },
          },
        };
      }
      const value = (cta.value ?? {}) as Record<string, unknown>;
      const story =
        c.mediaType === 'video'
          ? {
              video_data: {
                video_id: video?.id,
                image_url: video?.thumbnailUrl,
                message: c.primaryText,
                title: c.headline,
                ...(c.description ? { link_description: c.description } : {}),
                // A video's button carries its own link (WhatsApp needs none).
                call_to_action: { ...cta, value: spec.objective === 'whatsapp' ? value : { ...value, link } },
              },
            }
          : {
              link_data: {
                link,
                message: c.primaryText,
                name: c.headline,
                ...(c.description ? { description: c.description } : {}),
                picture: c.mediaUrl,
                call_to_action: cta,
              },
            };
      return { name: ctx.name, object_story_spec: { ...identity, ...story } };
    },
    ad: { name: ctx.name, status: 'PAUSED' },
  };
}

/** "Leadhood · <name> · 2026-11-11", the name the campaign carries in Ads Manager. */
export function metaCampaignName(draftName: string, now = new Date()): string {
  const clean = draftName.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Campaign';
  return `Leadhood · ${clean} · ${now.toISOString().slice(0, 10)}`;
}

/** Days the ad runs and what it can spend at most (null when it has no end date). */
export function campaignBudgetSummary(spec: CampaignSpec, now = new Date()): { days: number | null; totalBudget: number | null } {
  if (!spec.endAt) return { days: null, totalBudget: null };
  const start = spec.startAt && new Date(spec.startAt) > now ? new Date(spec.startAt) : now;
  const days = Math.max(1, Math.ceil((new Date(spec.endAt).getTime() - start.getTime()) / 86400_000));
  return { days, totalBudget: days * spec.dailyBudget };
}

export interface AdCopyVariant {
  primaryText: string;
  headline: string;
  description: string;
}

export const AD_COPY_SCHEMA = {
  type: 'object',
  properties: {
    variants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          primaryText: { type: 'string' },
          headline: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['primaryText', 'headline', 'description'],
      },
    },
  },
  required: ['variants'],
};

const OBJECTIVE_BRIEF: Record<CampaignObjective, string> = {
  whatsapp: 'The ad button opens a WhatsApp chat with the business. End the main text by inviting people to message on WhatsApp.',
  instant_form: 'The ad button opens a short form on Facebook / Instagram. End the main text by inviting the people it is for to fill the form for a quote or call back.',
  messenger: 'The ad button opens a Messenger chat with the business.',
  instagram_dm: 'The ad button opens an Instagram direct message with the business.',
  catalog: 'The ad shows products from the catalog; each card already shows the product name and price.',
};

export const AD_COPY_LANGUAGES = ['english', 'hindi'] as const;
export type AdCopyLanguage = (typeof AD_COPY_LANGUAGES)[number];

const LANGUAGE_RULE: Record<AdCopyLanguage, string> = {
  english: 'Write in plain, simple English.',
  hindi: 'Write in simple, everyday Hindi in Devanagari script. Keep product names, sizes, units and prices exactly as given.',
};

/**
 * Prompt for the org's text model: three ad copies (English, or Hindi when asked) from CRM facts
 * only. The copy is written to filter as well as attract: a cheap form fill from someone who will
 * never buy costs the same as a real lead, so the text says who the offer is for.
 */
export function adCopyPrompt(input: {
  businessName: string;
  objective: CampaignObjective;
  subject: { name: string; description?: string | null; price?: string | null } | null;
  notes?: string | null;
  winners?: string[];
  language?: AdCopyLanguage;
}): { system: string; prompt: string } {
  const language = input.language && AD_COPY_LANGUAGES.includes(input.language) ? input.language : 'english';
  const facts = input.subject
    ? [`Name: ${input.subject.name}`, input.subject.description ? `About: ${input.subject.description.slice(0, 1200)}` : '', input.subject.price ? `Price: ${input.subject.price}` : '']
        .filter(Boolean)
        .join('\n')
    : 'No single product: write for the business as a whole.';
  return {
    system:
      `You write Meta (Facebook / Instagram) ad copy for a small business. ${LANGUAGE_RULE[language]} ` +
      'Use only the facts given: no invented prices, discounts, delivery times, guarantees or awards. ' +
      'No ALL CAPS words, at most one emoji per text, no hashtags. Never address personal attributes ("Are you…"). ' +
      'Write for buyers, not browsers: when the facts or the owner\'s note give a price, a minimum order, who the product is for, ' +
      'or the area served, put it plainly in the main text so people who do not fit skip the ad. ' +
      'Never use "free", "win", "lucky" or giveaway wording: it brings people who will not buy.',
    prompt: [
      `Business: ${input.businessName}`,
      `Ad type: ${OBJECTIVE_BRIEF[input.objective]}`,
      `FACTS\n${facts}`,
      input.notes ? `Owner's note: ${input.notes.slice(0, 500)}` : '',
      input.winners?.length ? `Names of this business's best ads so far (for the angle only): ${input.winners.slice(0, 5).join('; ')}` : '',
      `Write 3 different variants. primaryText: 2 to 4 short lines, under 400 characters, the first line is the hook. ` +
        `headline: under ${40} characters. description: under ${60} characters. Each variant takes a different angle: (1) who it is for and what it costs or needs, (2) use or project, (3) trust and service.`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}

/** Cleans the model's variants to Meta's limits; drops empty ones. */
export function cleanAdCopy(raw: unknown): AdCopyVariant[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { variants?: unknown }).variants) ? (raw as { variants: unknown[] }).variants : [];
  return list
    .map((v) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {}))
    .map((v) => ({
      primaryText: textOf(v.primaryText, AD_TEXT_LIMITS.primaryText),
      headline: textOf(v.headline, AD_TEXT_LIMITS.headline),
      description: textOf(v.description, AD_TEXT_LIMITS.description),
    }))
    .filter((v) => v.primaryText && v.headline)
    .slice(0, 5);
}

// ---------------------------------------------------------------- instant forms

export const LEAD_FORM_FIELD_TYPES = { full_name: 'FULL_NAME', phone: 'PHONE', email: 'EMAIL', city: 'CITY' } as const;
export type LeadFormFieldName = keyof typeof LEAD_FORM_FIELD_TYPES;

/** An own question: free text, or multiple choice when options are given (2–6 answers). */
export interface LeadFormQuestion {
  label: string;
  options?: string[];
}

export interface LeadFormInput {
  name: string;
  privacyPolicyUrl: string;
  fields?: string[];
  /** Plain strings are short-answer questions. */
  questions?: Array<string | LeadFormQuestion>;
  /** Where the thank-you button goes when there is no WhatsApp number. */
  thankYouUrl?: string | null;
  /** The org WhatsApp number (digits): the thank-you button opens a chat with it. */
  whatsappNumber?: string | null;
  /**
   * Meta's "Higher intent" form: people see their answers on a review screen before they send.
   * Fewer accidental fills. Default true.
   */
  higherIntent?: boolean;
  /** Intro screen: what the offer is and who it is for (price, minimum order, area). */
  introTitle?: string | null;
  introText?: string | null;
  /** Meta checks the phone with an SMS code before the form is sent. Default false. */
  verifyPhone?: boolean;
  /** Language of Meta's own field labels (name, phone, city). */
  language?: 'english' | 'hindi';
}

/** Own questions, cleaned: at most 5, labels up to 80 characters, 2–6 unique options when given. */
export function cleanLeadFormQuestions(raw: LeadFormInput['questions']): LeadFormQuestion[] {
  return (raw ?? [])
    .map((q) => (typeof q === 'string' ? { label: q } : q && typeof q === 'object' ? q : { label: '' }))
    .map((q) => {
      const label = String(q.label ?? '').trim().slice(0, 80);
      const opts = [...new Set((Array.isArray(q.options) ? q.options : []).map((o) => String(o ?? '').trim().slice(0, 100)).filter(Boolean))].slice(0, 6);
      return opts.length >= 2 ? { label, options: opts } : { label };
    })
    .filter((q) => q.label)
    .slice(0, 5);
}

/**
 * The POST /{page-id}/leadgen_forms body. Built for quality: Higher intent review screen, the form
 * never shows to people outside the ad's audience (a shared form link brings strangers), an intro
 * that says who the offer is for, and a thank-you button that opens the WhatsApp chat.
 */
export function leadFormPayload(input: LeadFormInput): Record<string, unknown> {
  const fields = [...new Set(['full_name', 'phone', ...(input.fields ?? [])])].filter((f): f is LeadFormFieldName => f in LEAD_FORM_FIELD_TYPES);
  const questions = cleanLeadFormQuestions(input.questions);
  const wa = whatsappDigits(input.whatsappNumber);
  const waLink = wa ? `https://wa.me/${wa}` : null;
  const ownLink = input.thankYouUrl && /^https:\/\/\S+$/i.test(input.thankYouUrl) ? input.thankYouUrl : null;
  const buttonLink = waLink ?? ownLink;
  const introText = String(input.introText ?? '').trim().slice(0, 600);
  const introTitle = String(input.introTitle ?? '').trim().slice(0, 60);
  return {
    name: input.name,
    locale: input.language === 'hindi' ? 'hi_IN' : 'en_US',
    questions: [
      ...fields.map((f) => ({ type: LEAD_FORM_FIELD_TYPES[f] })),
      ...questions.map((q, i) => ({
        type: 'CUSTOM',
        key: `question_${i + 1}`,
        label: q.label,
        ...(q.options ? { options: q.options.map((value, j) => ({ key: `q${i + 1}_option_${j + 1}`, value })) } : {}),
      })),
    ],
    privacy_policy: { url: input.privacyPolicyUrl, link_text: 'Privacy policy' },
    is_optimized_for_quality: input.higherIntent !== false,
    block_display_for_non_targeted_viewer: true,
    ...(input.verifyPhone ? { is_phone_sms_verify_enabled: true } : {}),
    ...(introText
      ? { context_card: { title: introTitle || input.name.slice(0, 60), style: 'PARAGRAPH_STYLE', content: [introText] } }
      : {}),
    thank_you_page: buttonLink
      ? {
          title: 'Thank you!',
          body: waLink ? 'We will message you on WhatsApp soon. Tap below to chat with us now.' : 'We will contact you soon.',
          button_type: 'VIEW_WEBSITE',
          button_text: waLink ? 'Chat on WhatsApp' : 'Visit our website',
          website_url: buttonLink,
        }
      : { title: 'Thank you!', body: 'We will contact you soon.', button_type: 'NONE' },
    // Meta wants a link for the end of the form; the privacy page is only the last resort.
    follow_up_action_url: buttonLink ?? input.privacyPolicyUrl,
  };
}

/** The optional lead form settings from a web or MCP request body, loosely typed → LeadFormInput. */
export function leadFormExtras(body: Record<string, any> | null | undefined): Omit<LeadFormInput, 'name' | 'privacyPolicyUrl'> {
  const b = body ?? {};
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return {
    fields: Array.isArray(b.fields) ? b.fields.map(String) : undefined,
    questions: Array.isArray(b.questions)
      ? b.questions.map((q: unknown) =>
          q && typeof q === 'object'
            ? { label: String((q as any).label ?? ''), options: Array.isArray((q as any).options) ? (q as any).options.map(String) : undefined }
            : String(q ?? ''),
        )
      : undefined,
    thankYouUrl: str(b.thankYouUrl),
    whatsappNumber: str(b.whatsappNumber),
    higherIntent: b.higherIntent === false ? false : true,
    introTitle: str(b.introTitle),
    introText: str(b.introText),
    verifyPhone: b.verifyPhone === true,
    language: b.language === 'hindi' ? 'hindi' : 'english',
  };
}
