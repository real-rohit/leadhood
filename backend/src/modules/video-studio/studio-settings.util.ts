/**
 * Video Studio settings: reading the saved JSON safely, checking a change, and merging it.
 *
 * - Org defaults live in organizations.settings.videoStudio, project overrides in
 *   studio_projects.settings. Both are saved JSON, so nothing here trusts their shape: only known
 *   keys with valid values are taken.
 * - A change (web form, MCP args) is checked key by key and merged key by key, so a key that was
 *   not sent never wipes a saved value.
 * Plan: docs/video-studio/plan.md §4, §7.
 */
import {
  STUDIO_ASPECTS,
  STUDIO_CAPTION_FONTS,
  STUDIO_CAPTION_PRESETS,
  STUDIO_CAPTION_SCRIPTS,
  STUDIO_DEFAULT_FACELESS,
  STUDIO_DEFAULT_FLOW,
  STUDIO_DEFAULT_LIBRARY,
  STUDIO_DEFAULT_POLISH,
  STUDIO_DEFAULT_SETTINGS,
  TIMELINE_LOOK_PRESETS,
  type StudioFacelessSettings,
  type StudioFlowSettings,
  type StudioLibrarySettings,
  type StudioOrgSettings,
  type StudioPolishSettings,
} from './studio.types.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import {
  isModelForJob,
  STUDIO_DEFAULT_MODELS,
  STUDIO_MODEL_JOBS,
  type StudioAiModels,
} from './studio-models.util.js';

/** Everything saved under organizations.settings.videoStudio, with every default filled in. */
export type StudioResolvedSettings = StudioOrgSettings & {
  faceless: StudioFacelessSettings;
  polish: StudioPolishSettings;
  flow: StudioFlowSettings;
  library: StudioLibrarySettings;
  /** AI model per Studio job; null = Automatic (studio-models.util). */
  models: StudioAiModels;
};

export type DeepPartial<T> =
  T extends Array<infer U>
    ? U[]
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T;

export type StudioSettingsPatch = DeepPartial<StudioResolvedSettings>;

/** 'org' = organizations.settings.videoStudio; 'project' = studio_projects.settings. */
export type StudioSettingsScope = 'org' | 'project';

/** The provider list the settings are checked against (StudioVideoProviderRegistry.list). */
export interface StudioSettingsProvider {
  id: string;
  models: Array<{ id: string }>;
}

export const STUDIO_SETTINGS_ADMIN_ROLES = ['owner', 'admin', 'super_admin'];

/** Only an owner or admin changes the org's Studio settings. */
export function canEditStudioSettings(
  role: string | null | undefined,
): boolean {
  return STUDIO_SETTINGS_ADMIN_ROLES.includes(String(role ?? '').toLowerCase());
}

// ---------------------------------------------------------------- rules

type Rule =
  | { t: 'bool' }
  | { t: 'num'; min: number; max: number; int?: boolean }
  | { t: 'enum'; values: ReadonlyArray<string | number> }
  | { t: 'str'; max: number; pattern?: RegExp; nullable?: boolean }
  | { t: 'obj'; fields: Schema };
type Schema = Record<string, Rule>;

const bool: Rule = { t: 'bool' };
const num = (min: number, max: number): Rule => ({ t: 'num', min, max });
const int = (min: number, max: number): Rule => ({
  t: 'num',
  min,
  max,
  int: true,
});
const oneOf = (values: ReadonlyArray<string | number>): Rule => ({
  t: 'enum',
  values,
});

export const STUDIO_VIDEO_PROVIDER_IDS = [
  'veo',
  'fal',
  'replicate',
  'runway',
  'higgsfield',
  'heygen',
  'flow',
  // Quality tier (videoModel = smart_mix | budget | good | best).
  'tier',
  'mock',
] as const;

const SHARED_SCHEMA: Schema = {
  defaultAspect: oneOf(STUDIO_ASPECTS),
  defaultLook: oneOf(TIMELINE_LOOK_PRESETS),
  lookIntensity: num(0, 1),
  targetSeconds: int(15, 120),
  // 'en', 'hi', 'en-IN', 'hinglish' (the script writer knows these by name).
  language: {
    t: 'str',
    max: 10,
    pattern: /^[A-Za-z]{2,10}([-_][A-Za-z]{2,4})?$/,
  },
  maxTakes: oneOf([1, 2, 3]),
  teleprompter: {
    t: 'obj',
    fields: {
      speed: num(0.25, 3),
      fontSize: int(16, 96),
      mirror: bool,
      voiceFollow: bool,
      countdown: int(0, 10),
    },
  },
  autoCut: {
    t: 'obj',
    fields: {
      fillers: bool,
      silences: bool,
      maxSilenceSec: num(0.2, 3),
      aggressiveness: oneOf(['gentle', 'normal', 'tight']),
    },
  },
  broll: {
    t: 'obj',
    fields: {
      productMedia: bool,
      showcase: bool,
      aiImages: bool,
      aiVideo: bool,
      videoProvider: oneOf(STUDIO_VIDEO_PROVIDER_IDS),
      videoModel: { t: 'str', max: 120, pattern: /^[A-Za-z0-9._:/-]+$/ },
      // "Generate with" default: 'auto' (the planner suggests per slot) or a tool id.
      defaultTool: { t: 'str', max: 160, pattern: /^[A-Za-z0-9._:/-]+$/ },
      maxAiVideoClips: int(0, 6),
      maxAiVideoUsdPerVideo: num(0, 50),
      defaultTransition: oneOf(['cut', 'fade', 'slide', 'zoom']),
    },
  },
  captions: bool,
  captionStyleId: { t: 'str', max: 40, pattern: /^[a-z0-9_-]+$/ },
  captionScript: oneOf(STUDIO_CAPTION_SCRIPTS),
  music: bool,
  endCard: bool,
  logo: bool,
  autoDraftPost: bool,
  polish: {
    t: 'obj',
    fields: {
      animatedCaptions: bool,
      captionPreset: oneOf(STUDIO_CAPTION_PRESETS),
      captionFont: oneOf(STUDIO_CAPTION_FONTS),
      captionSize: num(0.6, 1.6),
      captionPosition: oneOf(['bottom', 'middle', 'top']),
      captionSpeed: num(0.5, 2),
      uppercase: bool,
      aiKeywordEmphasis: bool,
      autoEmphasis: bool,
      punchIns: bool,
      lowerThirds: bool,
      ctaCard: bool,
      sfx: bool,
    },
  },
};

const ORG_SCHEMA: Schema = {
  ...SHARED_SCHEMA,
  keepRawTakesDays: int(1, 365),
  // null = Automatic. The id's kind is checked per job in validateSettingsPatch.
  models: {
    t: 'obj',
    fields: Object.fromEntries(
      STUDIO_MODEL_JOBS.map((job): [string, Rule] => [
        job,
        { t: 'str', max: 80, pattern: /^[A-Za-z0-9._:/-]+$/, nullable: true },
      ]),
    ),
  },
  faceless: {
    t: 'obj',
    fields: {
      enabled: bool,
      ttsProvider: oneOf(['tier', 'gemini', 'elevenlabs', 'mock']),
      ttsModel: { t: 'str', max: 80, pattern: /^[A-Za-z0-9._:/-]+$/ },
      stockVoiceId: {
        t: 'str',
        max: 120,
        pattern: /^[A-Za-z0-9._:-]+$/,
        nullable: true,
      },
      preferClonedVoice: bool,
      aiVideo: bool,
      voiceSampleMinSeconds: int(30, 300),
      voiceSampleMaxSeconds: int(30, 600),
    },
  },
  flow: {
    t: 'obj',
    fields: {
      enabled: bool,
      dailyCap: int(1, 100),
      preferWhenOnline: bool,
      fallbackToVeo: bool,
      thumbnails: bool,
    },
  },
  library: {
    t: 'obj',
    fields: {
      maxSkills: int(1, 100),
      maxSkillZipMb: int(1, 25),
      maxReferences: int(1, 60),
      maxReferenceMb: int(5, 140),
      maxReferenceSeconds: int(10, 180),
    },
  },
};

const schemaOf = (scope: StudioSettingsScope): Schema =>
  scope === 'project' ? SHARED_SCHEMA : ORG_SCHEMA;

const isPlain = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function ruleProblem(rule: Rule, value: unknown): string | null {
  switch (rule.t) {
    case 'bool':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'num': {
      const kind = rule.int ? 'a whole number' : 'a number';
      if (typeof value !== 'number' || !Number.isFinite(value))
        return `must be ${kind}`;
      if (rule.int && !Number.isInteger(value)) return `must be ${kind}`;
      if (value < rule.min || value > rule.max)
        return `must be ${kind} from ${rule.min} to ${rule.max}`;
      return null;
    }
    case 'enum':
      return rule.values.includes(value as string | number)
        ? null
        : `must be one of: ${rule.values.join(', ')}`;
    case 'str': {
      if (value === null) return rule.nullable ? null : 'cannot be empty';
      if (typeof value !== 'string') return 'must be text';
      const s = value.trim();
      if (!s) return 'cannot be empty';
      if (s.length > rule.max) return `can be up to ${rule.max} characters`;
      if (rule.pattern && !rule.pattern.test(s))
        return 'has characters that are not allowed';
      return null;
    }
    default:
      return 'is not a setting';
  }
}

/**
 * The known, valid keys of `raw`. With `errors` every problem is listed (a change to check);
 * without it bad or unknown keys are dropped in silence (saved JSON to read).
 */
function clean(
  raw: unknown,
  schema: Schema,
  path: string,
  errors: string[] | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (raw === undefined || raw === null) return out;
  if (!isPlain(raw)) {
    errors?.push(`${path || 'The settings'} must be an object.`);
    return out;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue; // not sent
    const name = path ? `${path}.${key}` : key;
    const rule = Object.prototype.hasOwnProperty.call(schema, key)
      ? schema[key]
      : undefined;
    if (!rule) {
      errors?.push(`${name} is not a Studio setting.`);
      continue;
    }
    if (rule.t === 'obj') {
      if (!isPlain(value)) {
        errors?.push(`${name} must be an object.`);
        continue;
      }
      const inner = clean(value, rule.fields, name, errors);
      if (Object.keys(inner).length) out[key] = inner;
      continue;
    }
    const problem = ruleProblem(rule, value);
    if (problem) {
      errors?.push(`${name} ${problem}.`);
      continue;
    }
    out[key] = typeof value === 'string' ? value.trim() : value;
  }
  return out;
}

/** `patch` laid over `base`, object by object. Keys that are not in the patch stay as they are. */
function deepMerge(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    out[key] =
      isPlain(value) && isPlain(out[key])
        ? deepMerge(out[key], value)
        : isPlain(value)
          ? deepMerge({}, value)
          : value;
  }
  return out;
}

function defaults(): StudioResolvedSettings {
  return structuredClone({
    ...STUDIO_DEFAULT_SETTINGS,
    faceless: STUDIO_DEFAULT_FACELESS,
    polish: STUDIO_DEFAULT_POLISH,
    flow: STUDIO_DEFAULT_FLOW,
    library: STUDIO_DEFAULT_LIBRARY,
    models: STUDIO_DEFAULT_MODELS,
  });
}

// ---------------------------------------------------------------- read

/**
 * The settings for one video: the defaults, then the org's saved settings, then the project's own
 * overrides. Pass only the first argument for the org defaults.
 */
export function resolveSettings(
  orgVideoStudio: unknown,
  projectSettings?: unknown,
): StudioResolvedSettings {
  let merged = deepMerge(
    defaults() as unknown as Record<string, unknown>,
    clean(orgVideoStudio, ORG_SCHEMA, '', null),
  );
  if (projectSettings !== undefined && projectSettings !== null) {
    merged = deepMerge(merged, clean(projectSettings, SHARED_SCHEMA, '', null));
  }
  const out = merged as unknown as StudioResolvedSettings;
  if (out.faceless.voiceSampleMinSeconds > out.faceless.voiceSampleMaxSeconds) {
    out.faceless.voiceSampleMinSeconds =
      STUDIO_DEFAULT_FACELESS.voiceSampleMinSeconds;
    out.faceless.voiceSampleMaxSeconds =
      STUDIO_DEFAULT_FACELESS.voiceSampleMaxSeconds;
  }
  return out;
}

// ---------------------------------------------------------------- check a change

export interface ValidateSettingsOptions {
  scope?: StudioSettingsScope;
  /** From StudioVideoProviderRegistry.list: the provider and model must be in it. */
  providers?: StudioSettingsProvider[] | null;
  /** The settings in force now (resolveSettings), to check values that depend on each other. */
  current?: StudioResolvedSettings | null;
  /** From StudioTtsRegistry.list: faceless.ttsProvider and ttsModel must be in it. */
  ttsProviders?: StudioSettingsProvider[] | null;
}

export interface ValidatedSettingsPatch {
  /** Problems in plain English; empty = the change can be saved. */
  errors: string[];
  /** Only the keys that were sent, cleaned. Merge it with mergeSettingsPatch. */
  patch: StudioSettingsPatch;
}

/**
 * Checks a settings change: known keys only, values in range, and an AI video provider + model
 * (and a faceless TTS provider + model) that exist. When only the provider changes and the saved
 * model is not one of its models, the provider's first model is chosen.
 */
export function validateSettingsPatch(
  raw: unknown,
  opts: ValidateSettingsOptions = {},
): ValidatedSettingsPatch {
  const errors: string[] = [];
  const scope = opts.scope ?? 'org';
  if (!isPlain(raw)) {
    return { errors: ['Send the settings to change as an object.'], patch: {} };
  }
  let input: Record<string, unknown> = raw;
  if (scope === 'org' && raw.briefPlans !== undefined) {
    // Plans have their own permissions (a member manages their own): only the brief plan routes.
    errors.push(
      'briefPlans are changed with the morning brief plans (Studio → Morning briefs), not here.',
    );
    input = Object.fromEntries(
      Object.entries(raw).filter(([key]) => key !== 'briefPlans'),
    );
  }
  const patch = clean(input, schemaOf(scope), '', errors);
  const current = opts.current ?? resolveSettings(null);

  const broll = patch.broll as Record<string, unknown> | undefined;
  if (broll && ('videoProvider' in broll || 'videoModel' in broll)) {
    const providerId = textOf(
      broll.videoProvider ?? current.broll.videoProvider,
    );
    const providers = opts.providers ?? null;
    if (providers) {
      const provider = providers.find((p) => p.id === providerId);
      if (!provider) {
        errors.push(
          `broll.videoProvider must be one of: ${providers.map((p) => p.id).join(', ')}.`,
        );
      } else if ('videoModel' in broll) {
        if (!provider.models.some((m) => m.id === broll.videoModel)) {
          errors.push(
            `broll.videoModel "${String(broll.videoModel)}" is not a model of ${providerId}. Use one of: ${provider.models.map((m) => m.id).join(', ')}.`,
          );
        }
      } else if (
        !provider.models.some((m) => m.id === current.broll.videoModel) &&
        provider.models[0]
      ) {
        broll.videoModel = provider.models[0].id;
      }
    }
  }

  const models = patch.models as Record<string, unknown> | undefined;
  if (models) {
    for (const job of STUDIO_MODEL_JOBS) {
      const v = models[job];
      if (v === undefined || v === null) continue;
      if (!isModelForJob(job, v)) {
        errors.push(
          `models.${job} "${String(v)}" is not a model for this job. Use null for Automatic, or a model from studio_list_ai_models.`,
        );
        delete models[job];
      }
    }
    if (!Object.keys(models).length) delete patch.models;
  }

  const faceless = patch.faceless as Record<string, unknown> | undefined;
  const ttsProviders = opts.ttsProviders ?? null;
  if (
    faceless &&
    ttsProviders &&
    ('ttsProvider' in faceless || 'ttsModel' in faceless)
  ) {
    const providerId = textOf(
      faceless.ttsProvider ?? current.faceless.ttsProvider,
    );
    const provider = ttsProviders.find((p) => p.id === providerId);
    if (!provider) {
      errors.push(
        `faceless.ttsProvider must be one of: ${ttsProviders.map((p) => p.id).join(', ')}.`,
      );
    } else if ('ttsModel' in faceless) {
      if (!provider.models.some((m) => m.id === faceless.ttsModel)) {
        errors.push(
          `faceless.ttsModel "${String(faceless.ttsModel)}" is not a model of ${providerId}. Use one of: ${provider.models.map((m) => m.id).join(', ')}.`,
        );
      }
    } else if (
      !provider.models.some((m) => m.id === current.faceless.ttsModel) &&
      provider.models[0]
    ) {
      faceless.ttsModel = provider.models[0].id;
    }
  }
  if (faceless) {
    const min = Number(
      faceless.voiceSampleMinSeconds ?? current.faceless.voiceSampleMinSeconds,
    );
    const max = Number(
      faceless.voiceSampleMaxSeconds ?? current.faceless.voiceSampleMaxSeconds,
    );
    if (min > max) {
      errors.push(
        'faceless.voiceSampleMinSeconds cannot be more than faceless.voiceSampleMaxSeconds.',
      );
    }
  }

  return { errors, patch: patch };
}

// ---------------------------------------------------------------- merge + save

/**
 * The saved settings JSON with a checked change laid over it. Only the keys of the change move;
 * everything else that was saved (also keys this version does not know) stays.
 */
export function mergeSettingsPatch(
  saved: unknown,
  patch: StudioSettingsPatch | null | undefined,
): Record<string, unknown> {
  return deepMerge(isPlain(saved) ? saved : {}, isPlain(patch) ? patch : {});
}

/** True when a checked change has nothing in it. */
export function isEmptySettingsPatch(
  patch: StudioSettingsPatch | null | undefined,
): boolean {
  return !isPlain(patch) || Object.keys(patch).length === 0;
}
