/**
 * AI employees' faces and personalities, kept inside the existing `ai_employees.avatar` jsonb
 * (no migration): avatar = { icon, color, face?, personality? }. Anything missing gets a default
 * from the employee's role words and a stable seed, so a face never changes between reads.
 */
import { EYE_STYLES, FACE_HUES, cleanPromptText, type EyeStyle, type FaceHue } from './agent-identity.util.js';

export const TRAITS = ['none', 'brows', 'glasses', 'freckle'] as const;
export const TONES = ['warm', 'crisp', 'cheerful', 'calm'] as const;
export const ENERGIES = ['low', 'medium', 'high'] as const;
export const EMOJI = ['none', 'light'] as const;

export interface EmployeeFace {
  eyes: EyeStyle;
  trait: (typeof TRAITS)[number];
  hue: FaceHue;
  seed: string;
}
export interface EmployeePersonality {
  tone: (typeof TONES)[number];
  energy: (typeof ENERGIES)[number];
  emoji: (typeof EMOJI)[number];
  /** A short description of how they talk (owner-editable). */
  style: string;
  /** Use it in messages to customers too (default off: customers get the business tone). */
  forCustomers: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const oneOf = <T extends readonly string[]>(list: T, v: unknown): T[number] | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T[number]) : undefined;

/** Small stable hash (FNV-1a) → index. */
export function seedIndex(seed: string, n: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h) % n;
}

export type RoleKind = 'sales' | 'support' | 'ops' | 'finance' | 'marketing' | 'general';
export function roleKind(text: string): RoleKind {
  const t = text.toLowerCase();
  if (/(sales|lead|follow|deal|quote|closer|calling)/.test(t)) return 'sales';
  if (/(support|service|complain|escalat|customer care)/.test(t)) return 'support';
  if (/(factory|production|dispatch|stock|operation|plant|store|purchase)/.test(t)) return 'ops';
  if (/(account|payment|invoice|finance|collection|proforma)/.test(t)) return 'finance';
  if (/(market|social|post|ads?\b|content|instagram)/.test(t)) return 'marketing';
  return 'general';
}

const ROLE_DEFAULTS: Record<RoleKind, { hue: FaceHue; eyes: EyeStyle; personality: Omit<EmployeePersonality, 'forCustomers'> }> = {
  sales: { hue: 'accent', eyes: 'wide', personality: { tone: 'cheerful', energy: 'high', emoji: 'light', style: 'Upbeat and quick, celebrates wins in a word, always names the next step.' } },
  support: { hue: 'success', eyes: 'soft', personality: { tone: 'warm', energy: 'medium', emoji: 'none', style: 'Patient and reassuring, says what was fixed and what is still open.' } },
  ops: { hue: 'warning', eyes: 'focused', personality: { tone: 'crisp', energy: 'medium', emoji: 'none', style: 'Short and exact: counts, times and who is late, no padding.' } },
  finance: { hue: 'primary', eyes: 'focused', personality: { tone: 'calm', energy: 'low', emoji: 'none', style: 'Careful and precise with amounts and dates, flags risk plainly.' } },
  marketing: { hue: 'highlight', eyes: 'wide', personality: { tone: 'cheerful', energy: 'high', emoji: 'light', style: 'Creative and positive, gives one clear idea at a time.' } },
  general: { hue: 'series5', eyes: 'round', personality: { tone: 'warm', energy: 'medium', emoji: 'none', style: 'Friendly and clear, short updates in first person.' } },
};

export function employeeCharacter(e: { id: string; name: string; title?: string | null; job?: string | null; avatar?: unknown }): {
  face: EmployeeFace;
  personality: EmployeePersonality;
} {
  const kind = roleKind(`${e.title ?? ''} ${e.job ?? ''} ${e.name}`);
  const d = ROLE_DEFAULTS[kind];
  const avatar = isObj(e.avatar) ? e.avatar : {};
  const f = isObj(avatar.face) ? avatar.face : {};
  const p = isObj(avatar.personality) ? avatar.personality : {};
  const seed = typeof f.seed === 'string' && f.seed ? f.seed.slice(0, 40) : e.id;
  return {
    face: {
      eyes: oneOf(EYE_STYLES, f.eyes) ?? d.eyes,
      trait: oneOf(TRAITS, f.trait) ?? TRAITS[seedIndex(seed, TRAITS.length)],
      hue: oneOf(FACE_HUES, f.hue) ?? d.hue,
      seed,
    },
    personality: {
      tone: oneOf(TONES, p.tone) ?? d.personality.tone,
      energy: oneOf(ENERGIES, p.energy) ?? d.personality.energy,
      emoji: oneOf(EMOJI, p.emoji) ?? d.personality.emoji,
      style: cleanPromptText(p.style, 300) ?? d.personality.style,
      forCustomers: p.forCustomers === true,
    },
  };
}

/** Cleans what an owner (or MCP) sends for a face; only known keys survive. */
export function cleanFacePatch(v: unknown): Partial<EmployeeFace> | null {
  if (!isObj(v)) return null;
  const out: Partial<EmployeeFace> = {};
  const eyes = oneOf(EYE_STYLES, v.eyes);
  const trait = oneOf(TRAITS, v.trait);
  const hue = oneOf(FACE_HUES, v.hue);
  if (eyes) out.eyes = eyes;
  if (trait) out.trait = trait;
  if (hue) out.hue = hue;
  if (typeof v.seed === 'string' && v.seed.trim()) out.seed = v.seed.trim().slice(0, 40);
  return Object.keys(out).length ? out : null;
}

/** Cleans a personality patch; only known keys survive. */
export function cleanPersonalityPatch(v: unknown): Partial<EmployeePersonality> | null {
  if (!isObj(v)) return null;
  const out: Partial<EmployeePersonality> = {};
  const tone = oneOf(TONES, v.tone);
  const energy = oneOf(ENERGIES, v.energy);
  const emoji = oneOf(EMOJI, v.emoji);
  const style = cleanPromptText(v.style, 300);
  if (tone) out.tone = tone;
  if (energy) out.energy = energy;
  if (emoji) out.emoji = emoji;
  if (style) out.style = style;
  if (typeof v.forCustomers === 'boolean') out.forCustomers = v.forCustomers;
  return Object.keys(out).length ? out : null;
}

/** Merges a face / personality patch into a stored avatar (other avatar keys stay). */
export function withCharacter(avatar: unknown, face: unknown, personality: unknown): Record<string, unknown> {
  const base: Record<string, unknown> = isObj(avatar) ? { ...avatar } : { icon: 'robot', color: 'primary' };
  const f = cleanFacePatch(face);
  const p = cleanPersonalityPatch(personality);
  if (f) base.face = { ...(isObj(base.face) ? base.face : {}), ...f };
  if (p) base.personality = { ...(isObj(base.personality) ? base.personality : {}), ...p };
  return base;
}

/**
 * The prompt lines for an employee's personality. Team chats (boss, thread, status, "while you
 * were away") always get it; text for customers keeps the business's own tone unless the owner
 * switched `forCustomers` on.
 */
export function personaPromptLines(name: string, p: EmployeePersonality): string[] {
  const energy = p.energy === 'high' ? 'lively' : p.energy === 'low' ? 'unhurried' : 'steady';
  const emoji = p.emoji === 'light' ? 'At most one fitting emoji now and then.' : 'No emoji.';
  return [
    `Your personality (${name}): ${p.tone}, ${energy}. ${p.style} ${emoji} Talk in first person, short.`,
    p.forCustomers
      ? 'Use this personality with customers too, staying polite and professional.'
      : "This personality is for your team only. Anything written to customers or leads (WhatsApp, Instagram, email) keeps the business's own configured tone, with no emoji and no personal style.",
  ];
}
