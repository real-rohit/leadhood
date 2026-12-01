/**
 * Agent-led onboarding: the step graph (docs/agent-memory/PLAN.md §4, CONTRACT "Onboarding agent").
 * One node per step that OnboardingService.getStatus returns, with the fields the agent may write
 * (code applies them, never the model), how each field is checked, which steps to review when it
 * changes, and the MCP tool that writes it. Pure: no Nest, no DB.
 */
import { ONBOARDING_SECTIONS } from '../onboarding-sections.js';

export type OnboardingFieldDef = {
  key: string;
  /** English label (UI shows it; the model reads it). */
  label: string;
  maxLen: number;
  /** A change shows a confirm card even when nothing was saved before. */
  sensitive?: boolean;
  /** Returns an English error, or null when the value is fine. */
  validate?: (value: string) => string | null;
  /** Steps worth a look after this field changes (e.g. pipeline after industry). */
  affects?: string[];
  /** How the value is written: an MCP tool called as the person, or the onboarding service. */
  write:
    | { tool: 'update_business_identity'; arg: string }
    | { service: 'company_profile'; arg: 'companyName' | 'timezone' };
};

export type OnboardingNode = {
  id: string;
  /** Owner/admin checklist or a member's own tour. */
  audience: 'org' | 'user';
  fields: OnboardingFieldDef[];
  /** Steps that should be done first (the agent suggests them, never blocks). */
  dependsOn: string[];
  /** The agent never opens these in chat: the person types the value on the page (keys, QR). */
  pageOnly?: boolean;
};

/** A valid IANA zone name (Asia/Kolkata), checked with Intl. */
export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const text = (min: number) => (v: string) =>
  v.trim().length < min ? `Please give at least ${min} characters` : null;

const COMPANY_FIELDS: OnboardingFieldDef[] = [
  {
    key: 'companyName',
    label: 'Company name',
    maxLen: 120,
    validate: text(2),
    affects: ['business_identity'],
    write: { tool: 'update_business_identity', arg: 'companyName' },
  },
  {
    key: 'timezone',
    label: 'Timezone',
    maxLen: 64,
    validate: (v) =>
      isTimeZone(v.trim()) ? null : 'Use a timezone name like Asia/Kolkata',
    write: { service: 'company_profile', arg: 'timezone' },
  },
];

const IDENTITY_FIELDS: OnboardingFieldDef[] = [
  {
    key: 'industry',
    label: 'Industry',
    maxLen: 120,
    validate: text(2),
    affects: ['pipeline', 'products'],
    write: { tool: 'update_business_identity', arg: 'industry' },
  },
  {
    key: 'description',
    label: 'What you sell',
    maxLen: 1000,
    validate: text(10),
    affects: ['products'],
    write: { tool: 'update_business_identity', arg: 'description' },
  },
  {
    key: 'targetAudience',
    label: 'Who your customers are',
    maxLen: 600,
    validate: text(3),
    affects: ['pipeline'],
    write: { tool: 'update_business_identity', arg: 'targetAudience' },
  },
  {
    key: 'toneOfVoice',
    label: 'Tone of voice on chat',
    maxLen: 100,
    validate: text(3),
    write: { tool: 'update_business_identity', arg: 'toneOfVoice' },
  },
  {
    key: 'agentIdentityName',
    label: 'Name the AI uses',
    maxLen: 60,
    validate: text(2),
    write: { tool: 'update_business_identity', arg: 'agentIdentityName' },
  },
  {
    key: 'agentPersona',
    label: 'Who the AI is',
    maxLen: 800,
    validate: text(10),
    write: { tool: 'update_business_identity', arg: 'agentPersona' },
  },
];

const SECTION_DEPS: Record<string, string[]> = {
  business_identity: ['company_profile'],
  invite_team: ['whatsapp_connected'],
  products: ['business_identity'],
  pipeline: ['business_identity'],
  ai_salesperson: ['business_identity', 'ai_key'],
  followups: ['pipeline'],
  escalations: ['invite_team'],
  ai_training: ['business_identity'],
  lead_sources: ['whatsapp_connected'],
  import_leads: ['pipeline'],
  operations: [],
};

export const ONBOARDING_GRAPH: OnboardingNode[] = [
  { id: 'mcp_connected', audience: 'org', fields: [], dependsOn: [] },
  {
    id: 'company_profile',
    audience: 'org',
    fields: COMPANY_FIELDS,
    dependsOn: [],
  },
  {
    id: 'whatsapp_connected',
    audience: 'org',
    fields: [],
    dependsOn: ['company_profile'],
    pageOnly: true,
  },
  { id: 'ai_key', audience: 'org', fields: [], dependsOn: [], pageOnly: true },
  ...ONBOARDING_SECTIONS.map((s): OnboardingNode => ({
    id: s.id,
    audience: 'org',
    fields: s.id === 'business_identity' ? IDENTITY_FIELDS : [],
    dependsOn: SECTION_DEPS[s.id] ?? [],
  })),
  {
    id: 'social_media',
    audience: 'org',
    fields: [],
    dependsOn: ['business_identity'],
    pageOnly: true,
  },
  { id: 'welcome', audience: 'user', fields: [], dependsOn: [] },
  { id: 'notifications', audience: 'user', fields: [], dependsOn: [] },
  { id: 'call_recordings', audience: 'user', fields: [], dependsOn: [] },
  { id: 'inbox_tour', audience: 'user', fields: [], dependsOn: [] },
  { id: 'daily_target', audience: 'user', fields: [], dependsOn: [] },
  { id: 'agent_profile', audience: 'user', fields: [], dependsOn: [] },
];

const BY_ID = new Map(ONBOARDING_GRAPH.map((n) => [n.id, n]));

export function nodeFor(
  step: string | null | undefined,
): OnboardingNode | null {
  return step ? (BY_ID.get(step) ?? null) : null;
}

export function fieldFor(
  step: string,
  field: string,
): OnboardingFieldDef | null {
  return nodeFor(step)?.fields.find((f) => f.key === field) ?? null;
}

/** Every editable `step.field` (the model is told only these). */
export function editableFields(): {
  step: string;
  field: OnboardingFieldDef;
}[] {
  return ONBOARDING_GRAPH.flatMap((n) =>
    n.fields.map((field) => ({ step: n.id, field })),
  );
}

/** Memory slot of a confirmed answer (CONTRACT: onboarding.<step>.<field>). */
export function onboardingSlotKey(step: string, field: string): string {
  return `onboarding.${step}.${field}`;
}

/**
 * Text that looks like an API key or a password: never sent to the model, never kept in the
 * transcript (CONTRACT: "API keys are never read from chat").
 */
const SECRET_PATTERNS = [
  /\bAIza[0-9A-Za-z_-]{20,}/, // Google / Gemini
  /\bsk-(ant-)?[0-9A-Za-z_-]{16,}/, // Anthropic / OpenAI
  /\b(ghp|gho|github_pat)_[0-9A-Za-z_]{20,}/,
  /\bEAA[0-9A-Za-z]{30,}/, // Meta access token
  /\bxox[abp]-[0-9A-Za-z-]{10,}/,
  /\b(api[_ -]?key|secret|password|passwd|token)\b\s*[:=]\s*\S{6,}/i,
];

export function looksLikeSecret(value: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(value));
}

export function redactSecrets(value: string): string {
  let out = value;
  for (const re of SECRET_PATTERNS)
    out = out.replace(
      new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`),
      '[hidden]',
    );
  return out;
}
