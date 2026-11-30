/**
 * AI provider / model / API key settings for MCP (owner request 2026-10-30: "set up the AI from
 * Claude"). Keys are write-only: nothing here ever returns a key, only whether one is saved.
 * Stored in organizations.settings.aiSettings, same fields the web page Settings → AI writes.
 */

import {
  AI_PROVIDERS,
  AI_SERVICES,
  DEFAULT_CLAUDE_EFFORT,
  VIDEO_KEY_PROVIDERS,
  isVideoKeyProvider,
  mergeServiceModels,
  providerApiKey,
  serviceOperations,
  type AiProvider,
  type VideoKeyProvider,
} from './ai-service-routing.util.js';

import { MEDIA_VENDORS, type MediaVendor } from './ai-platform.util.js';

export {
  AI_PROVIDERS,
  VIDEO_KEY_PROVIDERS,
  type AiProvider,
  type VideoKeyProvider,
};

/** Every company a key can be saved for: the AI providers plus the Video Studio clip makers. */
export type KeyProvider = AiProvider | VideoKeyProvider;
export const KEY_PROVIDERS: readonly KeyProvider[] = [
  ...AI_PROVIDERS,
  ...VIDEO_KEY_PROVIDERS,
];

/** Voice / video vendor keys saved (never the key), with the "••••x9Kq" hint. */
export function mediaKeyStatus(ai: Record<string, any> | null | undefined) {
  return Object.fromEntries(
    MEDIA_VENDORS.map((v) => {
      const key = ai?.mediaKeys?.[v];
      return [v, { saved: hasText(key), hint: apiKeyHint(key) }];
    }),
  ) as Record<MediaVendor, { saved: boolean; hint: string | null }>;
}

const isMediaVendor = (v: unknown): v is MediaVendor => (MEDIA_VENDORS as readonly string[]).includes(v as string);

/** New voice / video vendor keys in the args (tested before save where the vendor allows). */
export function buildMediaKeysToVerify(args: Record<string, unknown>): Array<{ vendor: MediaVendor; key: string }> {
  const input = parseJsonObject(args.mediaKeys);
  if (!input) return [];
  return Object.entries(input)
    .filter(([v, key]) => isMediaVendor(v) && typeof key === 'string' && key.trim())
    .map(([v, key]) => ({ vendor: v as MediaVendor, key: (key as string).trim() }));
}

function parseJsonObject(v: unknown): Record<string, unknown> | null {
  if (v === undefined || v === null) return null;
  let o = v;
  if (typeof v === 'string') {
    try {
      o = JSON.parse(v);
    } catch {
      return null;
    }
  }
  return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
}

/**
 * mediaKeys { elevenlabs: "…" | null } and mediaModels { tts?: "…", videoGen?: { provider, model } }
 * → patch, merged by key onto the saved ones. Throws an Error with a plain message on bad input.
 */
export function buildMediaPatch(args: Record<string, unknown>, current: Record<string, any> | null | undefined) {
  const cur = current || {};
  const patch: Record<string, unknown> = {};
  if (args.mediaKeys !== undefined) {
    const input = parseJsonObject(args.mediaKeys);
    if (!input) throw new Error('mediaKeys must be an object like { elevenlabs: "…" } (null removes a key)');
    const keys: Record<string, string> = { ...(cur.mediaKeys || {}) };
    for (const [vendor, value] of Object.entries(input)) {
      if (!isMediaVendor(vendor)) throw new Error(`mediaKeys: unknown vendor "${vendor}" (use ${MEDIA_VENDORS.join(', ')})`);
      if (value === null || value === '') delete keys[vendor];
      else if (typeof value !== 'string') throw new Error(`mediaKeys.${vendor} must be a key string or null`);
      else if (!/[…•*]/.test(value)) keys[vendor] = value.trim();
    }
    patch.mediaKeys = keys;
  }
  if (args.mediaModels !== undefined) {
    const input = parseJsonObject(args.mediaModels);
    if (!input) throw new Error('mediaModels must be an object like { tts: "eleven_multilingual_v2", videoGen: { provider: "kling", model: "…" } }');
    const models: Record<string, unknown> = { ...(cur.mediaModels || {}) };
    for (const [k, v] of Object.entries(input)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k)) throw new Error(`mediaModels: bad name "${k}"`);
      if (v === null || v === '') delete models[k];
      else if (typeof v === 'string') models[k] = v.trim().slice(0, 120);
      else if (typeof v === 'object' && !Array.isArray(v)) {
        const o = v as Record<string, unknown>;
        const provider = typeof o.provider === 'string' ? o.provider.trim() : '';
        const model = typeof o.model === 'string' ? o.model.trim() : '';
        if (provider && !isMediaVendor(provider) && provider !== 'gemini') {
          throw new Error(`mediaModels.${k}.provider must be gemini or one of ${MEDIA_VENDORS.join(', ')}`);
        }
        models[k] = { ...(provider ? { provider } : {}), ...(model ? { model: model.slice(0, 120) } : {}) };
      } else throw new Error(`mediaModels.${k} must be a model id or { provider, model }`);
    }
    patch.mediaModels = models;
  }
  return patch;
}

export const DEFAULT_IMAGE_MODEL = 'gemini-2.5-flash-image';
/** Video Studio B-roll images (text-to-image, optional product photo as reference). */
export const DEFAULT_STUDIO_IMAGE_MODEL = 'gemini-2.5-flash-image';

/** A Gemini model that makes images through generateContent. */
export const isGeminiImageModelId = (m: unknown): m is string =>
  typeof m === 'string' && /^gemini-.*image/i.test(m.trim());

/** The model for Video Studio images: aiSettings.studioImageModel when valid, else the default. */
export function studioImageModel(
  ai: Record<string, any> | null | undefined,
): string {
  const m = ai?.studioImageModel;
  return isGeminiImageModelId(m) ? m.trim() : DEFAULT_STUDIO_IMAGE_MODEL;
}

/**
 * The saved key of a Video Studio clip maker (fal.ai, Replicate, Runway), or '' when none.
 * AiCoreService.getVideoProviderKey is the one caller: feature code never reads keys from here
 * or from organizations.settings directly.
 */
export function videoProviderApiKey(
  ai: Record<string, any> | null | undefined,
  provider: string,
): string {
  if (!isVideoKeyProvider(provider)) return '';
  return providerApiKey(ai, provider);
}
export const DEFAULT_PHOTO_READ_MODEL = 'gemini-3.1-flash-lite';

/** A Gemini model that can read photos (not an embedding / speech / photo-making one). */
export const isPhotoReader = (m: unknown): m is string =>
  typeof m === 'string' &&
  /^gemini-/.test(m) &&
  !/embedding|transcribe|tts|image/i.test(m);

/**
 * The model that reads photos (WhatsApp group photos, handwritten sheets, product photos, customer
 * photos in paused chats): an override (e.g. a group's own), else aiSettings.photoReadModel, else the
 * low-effort model, else the main model, else flash-lite.
 */
export function photoReadModel(
  ai: Record<string, any> | null | undefined,
  override?: string | null,
): string {
  const s = ai || {};
  return (
    [override, s.photoReadModel, s.lowEffortModel, s.model].find(
      isPhotoReader,
    ) || DEFAULT_PHOTO_READ_MODEL
  );
}

/** Model fields an MCP caller may set (empty string / null = back to the default). */
export const AI_MODEL_FIELDS = [
  'model',
  'lowEffortModel',
  'embeddingModel',
  'imageModel',
  'studioImageModel',
  'photoReadModel',
  'assistantModel',
  'transcriptionModel',
  'fallbackModel',
] as const;
type ModelField = (typeof AI_MODEL_FIELDS)[number];

const isProvider = (v: unknown): v is AiProvider =>
  typeof v === 'string' && (AI_PROVIDERS as readonly string[]).includes(v);

const hasText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

/**
 * The AI Agent (staff assistant) Gemini model: aiSettings.assistantModel when it is a gemini-* id,
 * else this default. Used only while the org has no serviceModels.assistant route (the Gemini shim
 * in AiCoreService.generateForService) and for the agent's photo reads. Gemini-only on purpose:
 * running the agent on Claude goes through the "assistant" service route, not this field.
 */
export const DEFAULT_ASSISTANT_MODEL = 'gemini-3.1-flash-lite';

export function assistantModel(
  ai: Record<string, any> | null | undefined,
): string {
  const m = ai?.assistantModel;
  return typeof m === 'string' && /^gemini-/i.test(m.trim())
    ? m.trim()
    : DEFAULT_ASSISTANT_MODEL;
}

export function publicAiModelSettings(
  ai: Record<string, any> | null | undefined,
) {
  const s = ai || {};
  return {
    provider: s.provider ?? 'openai',
    model: s.model ?? null,
    lowEffortModel: s.lowEffortModel || null,
    embeddingModel: s.embeddingModel || null,
    imageModel: s.imageModel || null,
    imageModelInUse:
      (typeof s.imageModel === 'string' && /^gemini-.*image/i.test(s.imageModel)
        ? s.imageModel
        : null) || DEFAULT_IMAGE_MODEL,
    /** Video Studio image model: org override or the default. */
    studioImageModel: s.studioImageModel || null,
    studioImageModelInUse: studioImageModel(s),
    photoReadModel: s.photoReadModel || null,
    photoReadModelInUse: photoReadModel(s),
    /** AI Agent (staff assistant) model: org override or the fixed default. */
    assistantModel: s.assistantModel || null,
    assistantModelInUse: assistantModel(s),
    transcriptionEnabled: s.transcriptionEnabled === true,
    transcriptionModel: s.transcriptionModel || null,
    baseUrl: s.baseUrl || null,
    hasApiKey: hasText(s.apiKey),
    fallbackEnabled: s.fallbackEnabled === true,
    fallbackProvider: s.fallbackProvider || null,
    fallbackModel: s.fallbackModel || null,
    fallbackBaseUrl: s.fallbackBaseUrl || null,
    hasFallbackApiKey: hasText(s.fallbackApiKey),
    providerKeys: providerKeyStatus(s),
    serviceModels: serviceModelsView(s),
    mediaKeys: mediaKeyStatus(s),
    mediaModels: s.mediaModels || {},
  };
}

/** Which providers have a saved key (never the key itself), with its "••••x9Kq" hint. */
export function providerKeyStatus(ai: Record<string, any> | null | undefined) {
  return Object.fromEntries(
    KEY_PROVIDERS.map((p) => {
      const key = providerApiKey(ai, p);
      return [p, { saved: !!key, hint: apiKeyHint(key) }];
    }),
  ) as Record<KeyProvider, { saved: boolean; hint: string | null }>;
}

/** Each service, its jobs, and the provider + model it runs on (null = the main one). */
export function serviceModelsView(ai: Record<string, any> | null | undefined) {
  return AI_SERVICES.map((service) => {
    const route = ai?.serviceModels?.[service];
    return {
      service,
      provider: route?.provider || null,
      model: route?.model || null,
      effort:
        route?.provider === 'claude'
          ? route?.effort || DEFAULT_CLAUDE_EFFORT
          : null,
      operations: serviceOperations(service),
    };
  });
}

/** Org AI settings fields that hold secrets: never sent to the browser. */
export const AI_SECRET_FIELDS = ['apiKey', 'fallbackApiKey'] as const;

/** Per-provider keys (aiSettings.providerKeys): saved only through buildAiModelPatch, after a key test. */
const PROVIDER_KEYS_FIELD = 'providerKeys';

/** "••••x9Kq" (same mask as channel secrets): enough to recognise a saved key, not to use it. */
export function apiKeyHint(key: unknown): string | null {
  const k = typeof key === 'string' ? key.trim() : '';
  if (!k) return null;
  return k.length > 12 ? `••••${k.slice(-4)}` : '••••';
}

/**
 * GET / PUT /ai/settings for the web app: all AI settings except key values, plus
 * hasApiKey / apiKeyHint (and the fallback pair). Keys are write-only, as over MCP.
 */
export function publicAiSettings(ai: Record<string, any> | null | undefined) {
  const out: Record<string, any> = { ...(ai || {}) };
  for (const f of AI_SECRET_FIELDS) delete out[f];
  delete out[PROVIDER_KEYS_FIELD];
  delete out.mediaKeys;
  return {
    ...out,
    providerKeyStatus: providerKeyStatus(ai),
    mediaKeyStatus: mediaKeyStatus(ai),
    hasApiKey: hasText(ai?.apiKey),
    apiKeyHint: apiKeyHint(ai?.apiKey),
    hasFallbackApiKey: hasText(ai?.fallbackApiKey),
    fallbackApiKeyHint: apiKeyHint(ai?.fallbackApiKey),
  };
}

/**
 * A web save: a key is changed only when a new one is typed. Empty, a hint ("…x9Kq") or a
 * masked value never overwrites the saved key; the view-only fields are dropped.
 */
export function cleanAiSettingsSave(
  body: Record<string, any> | null | undefined,
): Record<string, any> {
  const out: Record<string, any> = { ...(body || {}) };
  for (const f of ['hasApiKey', 'apiKeyHint', 'hasFallbackApiKey', 'fallbackApiKeyHint', 'providerKeyStatus', 'mediaKeyStatus', 'mediaKeys', 'mediaModels']) {
    delete out[f];
  }
  // Keys per provider and models per service go through buildAiModelPatch (key test, merge by key).
  delete out[PROVIDER_KEYS_FIELD];
  delete out.serviceModels;
  for (const f of AI_SECRET_FIELDS) {
    const v = out[f];
    if (typeof v !== 'string' || !v.trim() || /[…•*]/.test(v)) delete out[f];
    else out[f] = v.trim();
  }
  // Video Studio image model: a Gemini image model, or null = the default. Anything else is dropped.
  if ('studioImageModel' in out) {
    const v = out.studioImageModel;
    if (v === null || v === '') out.studioImageModel = null;
    else if (isGeminiImageModelId(v)) out.studioImageModel = v.trim();
    else delete out.studioImageModel;
  }
  return out;
}

export interface AiModelPatchResult {
  patch: Record<string, unknown>;
  /** New keys to check with their provider before saving. */
  keysToVerify: Array<{ field: string; provider: KeyProvider; key: string }>;
  embeddingChanged: boolean;
}

/** MCP args → aiSettings patch. Throws an Error with a plain message on bad input. */
export function buildAiModelPatch(
  args: Record<string, unknown>,
  current: Record<string, any> | null | undefined,
  /** The caller adds more fields (mediaKeys / mediaModels): an empty patch here is fine. */
  opts: { allowEmpty?: boolean } = {},
): AiModelPatchResult {
  const cur = current || {};
  const patch: Record<string, unknown> = {};

  for (const field of ['provider', 'fallbackProvider'] as const) {
    if (args[field] === undefined) continue;
    if (!isProvider(args[field])) {
      throw new Error(`${field} must be one of: ${AI_PROVIDERS.join(', ')}`);
    }
    patch[field] = args[field];
  }
  for (const field of AI_MODEL_FIELDS) {
    if (args[field] === undefined) continue;
    const v = args[field];
    if (v !== null && typeof v !== 'string')
      throw new Error(`${field} must be a model id`);
    patch[field] = typeof v === 'string' && v.trim() ? v.trim() : null;
  }
  if (
    typeof patch.imageModel === 'string' &&
    !/^gemini-.*image/i.test(patch.imageModel)
  ) {
    throw new Error(
      'imageModel must be a Gemini image model (gemini-…image…); see list_ai_models purpose=image',
    );
  }
  if (
    typeof patch.studioImageModel === 'string' &&
    !isGeminiImageModelId(patch.studioImageModel)
  ) {
    throw new Error(
      'studioImageModel must be a Gemini image model (gemini-…image…); see list_ai_models purpose=image',
    );
  }
  if (
    typeof patch.assistantModel === 'string' &&
    patch.assistantModel.trim() &&
    !isPhotoReader(patch.assistantModel)
  ) {
    throw new Error(
      'assistantModel must be a Gemini chat model (gemini-…); see list_ai_models',
    );
  }
  if (
    typeof patch.photoReadModel === 'string' &&
    !isPhotoReader(patch.photoReadModel)
  ) {
    throw new Error(
      'photoReadModel must be a Gemini chat model (gemini-…, not an image / embedding one); see list_ai_models',
    );
  }
  for (const field of ['fallbackEnabled', 'transcriptionEnabled'] as const) {
    if (args[field] === undefined) continue;
    if (typeof args[field] !== 'boolean')
      throw new Error(`${field} must be true or false`);
    patch[field] = args[field];
  }
  for (const field of ['baseUrl', 'fallbackBaseUrl'] as const) {
    if (args[field] === undefined) continue;
    const v = typeof args[field] === 'string' ? args[field].trim() : '';
    if (v && !/^https?:\/\//i.test(v))
      throw new Error(`${field} must start with http:// or https://`);
    patch[field] = v || null;
  }

  const keysToVerify: AiModelPatchResult['keysToVerify'] = [];
  const keyFor = {
    apiKey: 'provider',
    fallbackApiKey: 'fallbackProvider',
  } as const;
  for (const field of ['apiKey', 'fallbackApiKey'] as const) {
    if (args[field] === undefined) continue;
    const key = typeof args[field] === 'string' ? args[field].trim() : '';
    if (!key)
      throw new Error(
        `${field} is empty; to keep the saved key, leave ${field} out`,
      );
    const provider = (patch[keyFor[field]] ??
      cur[keyFor[field]] ??
      (field === 'apiKey' ? 'openai' : null)) as unknown;
    if (!isProvider(provider))
      throw new Error(`Set fallbackProvider before fallbackApiKey`);
    patch[field] = key;
    keysToVerify.push({ field, provider, key });
  }

  // An MCP client with an older tool schema sends these objects as JSON strings.
  const parseObjectArg = (v: unknown, name: string): unknown => {
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      throw new Error(`${name} must be a JSON object`);
    }
  };
  if (args.providerKeys !== undefined) {
    const input = parseObjectArg(args.providerKeys, 'providerKeys');
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error(
        'providerKeys must be an object like { claude: "sk-…" } (null removes a key)',
      );
    }
    const keys: Record<string, string> = { ...(cur.providerKeys || {}) };
    for (const [provider, value] of Object.entries(
      input as Record<string, unknown>,
    )) {
      if (!isProvider(provider) && !isVideoKeyProvider(provider)) {
        throw new Error(
          `providerKeys: unknown provider "${provider}". Providers: ${KEY_PROVIDERS.join(', ')}`,
        );
      }
      if (provider === 'higgsfield' && value !== null && value !== '') {
        throw new Error(
          'providerKeys: Higgsfield runs only on the Leadhood platform key (Super Admin → AI platform, mediaKeys.higgsfield)',
        );
      }
      if (value === null || value === '') {
        delete keys[provider];
        // An old single-key field holding this provider's key goes too, or it would still be used.
        if (cur.provider === provider && hasText(cur.apiKey))
          patch.apiKey = null;
        if (cur.fallbackProvider === provider && hasText(cur.fallbackApiKey))
          patch.fallbackApiKey = null;
        continue;
      }
      if (typeof value !== 'string')
        throw new Error(
          `providerKeys.${provider} must be a key string or null`,
        );
      if (!value.trim()) {
        throw new Error(
          `providerKeys.${provider} is empty; send null to remove the saved key`,
        );
      }
      keys[provider] = value.trim();
      keysToVerify.push({
        field: `providerKeys.${provider}`,
        provider,
        key: value.trim(),
      });
    }
    patch.providerKeys = keys;
  }
  if (args.serviceModels !== undefined) {
    patch.serviceModels = mergeServiceModels(
      parseObjectArg(args.serviceModels, 'serviceModels'),
      cur.serviceModels,
    );
  }
  // A service may only use a provider that has a saved key (an OpenAI-compatible server may run
  // without one); removing a key would otherwise leave routes that fail with 401 on every call.
  if (patch.serviceModels !== undefined || patch.providerKeys !== undefined) {
    const after = { ...cur, ...patch };
    for (const [service, route] of Object.entries(
      (after.serviceModels || {}) as Record<string, any>,
    )) {
      if (
        route?.provider &&
        route.provider !== 'self_hosted' &&
        !providerApiKey(after, route.provider)
      ) {
        throw new Error(
          `"${service}" runs on ${route.provider}, which has no saved key. Save a ${route.provider} key first, or move "${service}" to another provider.`,
        );
      }
    }
  }

  if (!Object.keys(patch).length && !opts.allowEmpty) throw new Error('Nothing to change');

  const embeddingChanged =
    'embeddingModel' in patch &&
    (patch.embeddingModel || null) !== (cur.embeddingModel || null);
  return { patch, keysToVerify, embeddingChanged };
}

/** MCP audit log copy of the arguments with key / secret / token / password values hidden. */
export function redactSecretArgs<T extends Record<string, unknown>>(
  args: T,
): T {
  const out: Record<string, unknown> = { ...args };
  for (const k of Object.keys(out)) {
    if (
      /api_?key|^mediaKeys$|secret|token|password/i.test(k) &&
      out[k] != null &&
      out[k] !== ''
    )
      out[k] = '[hidden]';
  }
  // providerKeys carries one key per provider ({ claude: "sk-…", fal: "…" }): keep which providers
  // were touched (null = removed), never a value.
  const keys = out[PROVIDER_KEYS_FIELD];
  if (keys != null && keys !== '') {
    out[PROVIDER_KEYS_FIELD] =
      typeof keys === 'object' && !Array.isArray(keys)
        ? Object.fromEntries(
            Object.entries(keys as Record<string, unknown>).map(([p, v]) => [
              p,
              v === null || v === '' ? null : '[hidden]',
            ]),
          )
        : '[hidden]';
  }
  return out as T;
}
