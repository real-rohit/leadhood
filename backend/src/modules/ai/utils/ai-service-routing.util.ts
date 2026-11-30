import { STUDIO_OPS } from '../../video-studio/studio.types.js';

export const AI_PROVIDERS = [
  'openai',
  'gemini',
  'groq',
  'claude',
  'self_hosted',
] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/**
 * Companies that only make media for the Video Studio: AI video clips (B-roll) and, for
 * ElevenLabs, the faceless narration voice and voice clones. Their keys sit next to
 * the AI keys (aiSettings.providerKeys) and follow the same rules: write-only, tested before
 * save. They are not chat providers, so they never appear in AI_PROVIDERS or a service route.
 */
export const VIDEO_KEY_PROVIDERS = [
  'fal',
  'replicate',
  'runway',
  'elevenlabs',
  'higgsfield',
] as const;
export type VideoKeyProvider = (typeof VIDEO_KEY_PROVIDERS)[number];
export const isVideoKeyProvider = (v: unknown): v is VideoKeyProvider =>
  typeof v === 'string' &&
  (VIDEO_KEY_PROVIDERS as readonly string[]).includes(v);

/**
 * Per-service AI models (owner request 2026-11-02): each group of AI jobs can run on its own
 * provider + model, using that provider's saved key. Stored in aiSettings.serviceModels as
 * { [service]: { provider, model } }; a service left out uses the main provider and model.
 * Photos, audio, embeddings and AI photos are not here — they always run on Gemini.
 */
export const AI_SERVICES = [
  'replies',
  'checks',
  'decisions',
  'extraction',
  'tasks',
  'calls',
  'marketing',
  // Spoken scripts for HeyGen avatar videos. No saved route = the marketing route (then main).
  'video_scripts',
  // AI Agent (staff assistant): chat, drafts, autopilot, memory. No saved route = the Gemini
  // shim in AiCoreService.generateForService (assistantModel()), exactly as before 2026-11-03.
  'assistant',
  // Web capture: reading supplier / BuyLead pages from the Leadhood Capture extension and deciding
  // which IndiaMART BuyLeads to buy. Own route so the owner can pick its model and effort.
  'web_capture',
] as const;
export type AiService = (typeof AI_SERVICES)[number];

/**
 * Jobs that read photos stay on Gemini (generateStructuredFromMedia) whatever the service route
 * says: they match no service.
 */
const PHOTO_OPS = [
  'staff_assistant_photo',
  // Browser hands: the blurred screenshot of a step, read by the org Photo Reading Model (WS8).
  'browser_screenshot_read',
];

/** operation_type (ai_usage_logs) → service. Prefix rules after exact names. */
const SERVICE_OPERATIONS: Record<
  AiService,
  { exact: string[]; prefix?: string[] }
> = {
  replies: {
    // validate_correction rewrites the reply the customer gets, so it runs on the reply model.
    exact: [
      'general_chat',
      // Chat brain v3 (P4): the one reply loop (live) and its shadow drafts.
      'brain_v3_reply',
      'brain_v3_shadow',
      // AI test results (P0): eval drafts are reply drafts, so they run and are counted as replies.
      'ai_eval_draft',
      'followup_generation',
      'session_keeper_cta',
      'broadcast_variants',
      'validate_correction',
      'rule_replay_draft',
      'social_comment_reply',
      'social_whatsapp_opener',
    ],
  },
  checks: {
    exact: [
      'validate_reply',
      'escalation_arbiter',
      'followup_context_evaluation',
      'rule_conflict_check',
      // Vendor suite: is this contact really a vendor (vendor-verdict.service.ts).
      'vendor_verdict',
    ],
    prefix: ['rule_replay_'],
  },
  decisions: {
    exact: [
      'lead_nurture_classification',
      'message_context_analysis',
      'rule_tagging',
      'segment_criteria_suggest',
      'segment_replay_classify',
      'lead_filter_parse',
      'generate_intent',
      'test-custom-intent',
      // Agent-led onboarding: one structured parse per typed message (onboarding/agent).
      'onboarding_agent_turn',
    ],
  },
  extraction: {
    exact: [
      'product_search_spelling',
      'deterministic_extraction',
      'goal_union_extraction',
      'sales_memory_extraction',
      'semantic_memory_mapping',
      'group_action_extract',
      'group_task_capture',
      'lead_insight_field_cluster',
      'product_profile',
      'category_definition',
      'task_engine_delegation_parse',
      // Vendor suite: what a vendor sells, from chat / calls / photos (vendor-profiler.service.ts).
      'vendor_profile',
    ],
  },
  tasks: {
    exact: ['task_agent_brief', 'agent_guidance', 'followup_rule_rewrite'],
  },
  calls: { exact: ['transcript_speaker_roles'] },
  marketing: { exact: [], prefix: ['marketing_'] },
  // Exact name wins over the marketing_ prefix above. The Video Studio jobs (script, take pick,
  // B-roll plan, post caption, and the media jobs: word timings, images, AI video clips) sit here
  // too, so they share this service's model and daily cap. The media jobs always run on Gemini /
  // the chosen video provider whatever the route says; the service only counts their spend.
  video_scripts: {
    exact: [
      'marketing_video_script',
      'marketing_video_captions',
      ...Object.values(STUDIO_OPS),
    ],
  },
  // staff_assistant (chat), _draft, _autopilot, _memory, _restate and later staff_assistant_* jobs.
  assistant: { exact: [], prefix: ['staff_assistant'] },
  // IndiaMART BuyLead buy / skip (indiamart/buylead.service.ts).
  web_capture: {
    exact: [
      'indiamart_buylead_decision',
      'indiamart_buylead_autopilot',
      'capture_page_extract',
      'capture_recipe_repair',
      'capture_recipe_propose',
      // The agent panel chat of the Leadhood Capture extension (capture-agent-chat.service.ts).
      'capture_agent_chat',
    ],
  },
};

export function serviceForOperation(
  operationType: string | null | undefined,
): AiService | null {
  const op = String(operationType || '');
  if (!op || PHOTO_OPS.includes(op)) return null;
  for (const service of AI_SERVICES) {
    if (SERVICE_OPERATIONS[service].exact.includes(op)) return service;
  }
  for (const service of AI_SERVICES) {
    if (SERVICE_OPERATIONS[service].prefix?.some((p) => op.startsWith(p)))
      return service;
  }
  return null;
}

/** The jobs in one service, for the settings page and MCP. */
export function serviceOperations(service: AiService): string[] {
  const s = SERVICE_OPERATIONS[service];
  return [...s.exact, ...(s.prefix || []).map((p) => `${p}*`)];
}

/** Claude's thinking depth. Low by default: medium cost ~4x more on the 2026-11-02 chat test. */
export const CLAUDE_EFFORTS = ['low', 'medium', 'high'] as const;
export type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];
export const DEFAULT_CLAUDE_EFFORT: ClaudeEffort = 'low';

const isEffort = (v: unknown): v is ClaudeEffort =>
  typeof v === 'string' && (CLAUDE_EFFORTS as readonly string[]).includes(v);

const isProvider = (v: unknown): v is AiProvider =>
  typeof v === 'string' && (AI_PROVIDERS as readonly string[]).includes(v);

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * The saved key for a provider: aiSettings.providerKeys[provider], else the old single-key fields
 * when that provider is the main or fallback one (orgs saved before 2026-11-02).
 */
export function providerApiKey(
  ai: Record<string, any> | null | undefined,
  provider: string,
): string {
  const s = ai || {};
  const own = text(s.providerKeys?.[provider]);
  if (own) return own;
  if (s.provider === provider && text(s.apiKey)) return text(s.apiKey);
  if (s.fallbackProvider === provider && text(s.fallbackApiKey))
    return text(s.fallbackApiKey);
  return '';
}

/** A sensible model when a provider is used as the fallback without its own model set. */
export const PROVIDER_DEFAULT_MODEL: Record<AiProvider, string> = {
  gemini: 'gemini-3.1-flash-lite',
  claude: 'claude-haiku-5-5',
  openai: 'gpt-4o-mini',
  groq: 'llama-3.3-70b-versatile',
  self_hosted: '',
};

/** The main (reply) model for a provider with nothing saved. openai keeps gpt-4o. */
export function defaultMainModel(provider: string): string {
  if (provider === 'openai') return 'gpt-4o';
  return (
    PROVIDER_DEFAULT_MODEL[provider as AiProvider] ||
    PROVIDER_DEFAULT_MODEL.openai
  );
}

/** The cheap (low-effort) model for a provider with nothing saved. */
export function defaultLowEffortModel(provider: string): string {
  return PROVIDER_DEFAULT_MODEL[provider as AiProvider] || 'gpt-4o-mini';
}

/** Server URL for the self_hosted (OpenAI-compatible) provider. */
export function selfHostedBaseUrl(
  ai: Record<string, any> | null | undefined,
): string | null {
  const s = ai || {};
  return text(s.baseUrl) || text(s.fallbackBaseUrl) || null;
}

/**
 * Owner rule (2026-11-10): all text work runs on Claude; Gemini only reads photos and audio (and
 * makes embeddings). So a service with no saved route uses Claude Haiku when the org has a Claude
 * key, instead of falling back to the main (Gemini) provider. Judgement jobs think a bit more.
 */
export const DEFAULT_TEXT_MODEL = 'claude-haiku-5-5';
const DEFAULT_SERVICE_EFFORT: Record<AiService, ClaudeEffort> = {
  replies: 'low',
  checks: 'medium',
  decisions: 'medium',
  extraction: 'medium',
  tasks: 'low',
  calls: 'low',
  marketing: 'low',
  video_scripts: 'low',
  assistant: 'low',
  web_capture: 'medium',
};

/** The provider + model chosen for this job's service, or null to use the main one. */
export function serviceRoute(
  ai: Record<string, any> | null | undefined,
  operationType: string | null | undefined,
): {
  service: AiService;
  provider: AiProvider;
  model: string;
  effort?: ClaudeEffort;
} | null {
  const service = serviceForOperation(operationType);
  if (!service) return null;
  let route = ai?.serviceModels?.[service];
  // Video scripts follow the marketing model until the owner picks one for them.
  if ((!route || !text(route.model)) && service === 'video_scripts')
    route = ai?.serviceModels?.marketing;
  if (!route || !isProvider(route.provider) || !text(route.model)) {
    if (!providerApiKey(ai, 'claude')) return null;
    return {
      service,
      provider: 'claude',
      model: DEFAULT_TEXT_MODEL,
      effort: DEFAULT_SERVICE_EFFORT[service],
    };
  }
  return {
    service,
    provider: route.provider,
    model: text(route.model),
    ...(isEffort(route.effort) ? { effort: route.effort } : {}),
  };
}

/**
 * MCP / web input for serviceModels → the value to save. Merges by service onto the saved map
 * (owner rule: lists merge by key); `null` or an empty model clears a service back to the main one.
 */
export function mergeServiceModels(
  input: unknown,
  current: Record<string, any> | null | undefined,
): Record<
  string,
  { provider: AiProvider; model: string; effort?: ClaudeEffort }
> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(
      'serviceModels must be an object like { replies: { provider, model } }',
    );
  }
  const out: Record<
    string,
    { provider: AiProvider; model: string; effort?: ClaudeEffort }
  > = {
    ...(current || {}),
  };
  for (const [service, route] of Object.entries(input as Record<string, any>)) {
    if (!(AI_SERVICES as readonly string[]).includes(service)) {
      throw new Error(
        `Unknown service "${service}". Services: ${AI_SERVICES.join(', ')}`,
      );
    }
    if (route === null || !text(route?.model)) {
      delete out[service];
      continue;
    }
    if (!isProvider(route.provider)) {
      throw new Error(
        `serviceModels.${service}.provider must be one of: ${AI_PROVIDERS.join(', ')}`,
      );
    }
    if (
      route.effort != null &&
      route.effort !== '' &&
      !isEffort(route.effort)
    ) {
      throw new Error(
        `serviceModels.${service}.effort must be one of: ${CLAUDE_EFFORTS.join(', ')}`,
      );
    }
    out[service] = {
      provider: route.provider,
      model: text(route.model),
      ...(isEffort(route.effort) ? { effort: route.effort } : {}),
    };
  }
  return out;
}
