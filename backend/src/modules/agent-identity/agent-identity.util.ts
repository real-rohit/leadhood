/**
 * The platform's agent: ONE name and character for every workspace ("Veda" by default), set only by
 * a Leadhood super admin (platform_settings key `agentIdentity`). Orgs and members cannot rename it;
 * AI employees keep their own names and faces (employee-character.util.ts).
 */

export const AGENT_IDENTITY_KEY = 'agentIdentity';

/** Mantine palette names the face may glow in (frontend reads `--mantine-color-<hue>-*`). */
export const FACE_HUES = ['primary', 'accent', 'success', 'warning', 'danger', 'info', 'highlight', 'series5', 'caution'] as const;
export const EYE_STYLES = ['round', 'soft', 'focused', 'wide'] as const;
export const GLOWS = ['soft', 'bright'] as const;
export const GREETINGS = ['warm', 'brief', 'formal'] as const;

export type FaceHue = (typeof FACE_HUES)[number];
export type EyeStyle = (typeof EYE_STYLES)[number];

export interface AgentIdentity {
  name: string;
  hue: FaceHue;
  glow: (typeof GLOWS)[number];
  eyes: EyeStyle;
  /** How the agent talks (goes into its system prompt). */
  persona: string;
  greeting: (typeof GREETINGS)[number];
}

export const DEFAULT_AGENT_IDENTITY: AgentIdentity = {
  name: 'Veda',
  hue: 'primary',
  glow: 'soft',
  eyes: 'soft',
  persona: 'Warm, calm and confident, like a sharp senior colleague. Short sentences. Speaks in first person ("I followed up with 4 leads"). Never childish, never over-excited, no emoji.',
  greeting: 'warm',
};

const oneOf = <T extends readonly string[]>(list: T, v: unknown, d: T[number]): T[number] =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T[number]) : d;

/** A safe name: letters (any script), spaces, dot, hyphen, apostrophe; 1–24 chars. */
export function cleanAgentName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  if (!s || s.length > 24) return null;
  return /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(s) ? s : null;
}

/** Text that goes into a prompt: one paragraph, no control characters, capped. */
export function cleanPromptText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

export function parseAgentIdentity(raw: unknown, base: AgentIdentity = DEFAULT_AGENT_IDENTITY): AgentIdentity {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    name: cleanAgentName(o.name) ?? base.name,
    hue: oneOf(FACE_HUES, o.hue, base.hue),
    glow: oneOf(GLOWS, o.glow, base.glow),
    eyes: oneOf(EYE_STYLES, o.eyes, base.eyes),
    persona: cleanPromptText(o.persona, 600) ?? base.persona,
    greeting: oneOf(GREETINGS, o.greeting, base.greeting),
  };
}

/** The lines the agent's system prompt gets about who it is. */
export function agentIdentityPromptLines(id: AgentIdentity): string[] {
  const greet = id.greeting === 'formal' ? 'Greet politely and formally.' : id.greeting === 'brief' ? 'Keep greetings to a few words.' : 'Greet warmly by first name.';
  return [
    `Your name is ${id.name}. Use it when you introduce yourself (never "the AI Agent"). Talk in first person about what you did ("I followed up with 4 leads").`,
    `Your character: ${id.persona} ${greet}`,
  ];
}
