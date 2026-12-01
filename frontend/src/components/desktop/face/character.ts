/**
 * AI employee faces + personalities. The server sends `character` with every employee
 * (backend/src/modules/agent-identity/employee-character.util.ts); this mirror fills it in when an
 * older server does not, with the same role defaults and seed, so a face never changes.
 */
import type { FaceEyes, FaceMood, FaceTrait } from './AgentFace';

export interface EmployeeFace {
  eyes: FaceEyes;
  trait: FaceTrait;
  hue: string;
  seed: string;
}
export interface EmployeePersonality {
  tone: 'warm' | 'crisp' | 'cheerful' | 'calm';
  energy: 'low' | 'medium' | 'high';
  emoji: 'none' | 'light';
  style: string;
  forCustomers: boolean;
}
export interface EmployeeCharacter {
  face: EmployeeFace;
  personality: EmployeePersonality;
}

const TRAITS: FaceTrait[] = ['none', 'brows', 'glasses', 'freckle'];

export function seedIndex(seed: string, n: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return Math.abs(h) % n;
}

type RoleKind = 'sales' | 'support' | 'ops' | 'finance' | 'marketing' | 'general';
function roleKind(text: string): RoleKind {
  const t = text.toLowerCase();
  if (/(sales|lead|follow|deal|quote|closer|calling)/.test(t)) return 'sales';
  if (/(support|service|complain|escalat|customer care)/.test(t)) return 'support';
  if (/(factory|production|dispatch|stock|operation|plant|store|purchase)/.test(t)) return 'ops';
  if (/(account|payment|invoice|finance|collection|proforma)/.test(t)) return 'finance';
  if (/(market|social|post|ads?\b|content|instagram)/.test(t)) return 'marketing';
  return 'general';
}

const ROLE: Record<RoleKind, { hue: string; eyes: FaceEyes; tone: EmployeePersonality['tone']; energy: EmployeePersonality['energy']; emoji: EmployeePersonality['emoji'] }> = {
  sales: { hue: 'accent', eyes: 'wide', tone: 'cheerful', energy: 'high', emoji: 'light' },
  support: { hue: 'success', eyes: 'soft', tone: 'warm', energy: 'medium', emoji: 'none' },
  ops: { hue: 'warning', eyes: 'focused', tone: 'crisp', energy: 'medium', emoji: 'none' },
  finance: { hue: 'primary', eyes: 'focused', tone: 'calm', energy: 'low', emoji: 'none' },
  marketing: { hue: 'highlight', eyes: 'wide', tone: 'cheerful', energy: 'high', emoji: 'light' },
  general: { hue: 'series5', eyes: 'round', tone: 'warm', energy: 'medium', emoji: 'none' },
};

export function characterOf(e: { id: string; name: string; title?: string | null; job?: string | null; character?: EmployeeCharacter | null }): EmployeeCharacter {
  if (e.character?.face && e.character?.personality) return e.character;
  const d = ROLE[roleKind(`${e.title ?? ''} ${e.job ?? ''} ${e.name}`)];
  return {
    face: { eyes: d.eyes, trait: TRAITS[seedIndex(e.id, TRAITS.length)], hue: d.hue, seed: e.id },
    personality: { tone: d.tone, energy: d.energy, emoji: d.emoji, style: '', forCustomers: false },
  };
}

/** What an AI employee's face shows for its status: working = focused, waiting = looking at you… */
export function employeeMood(s: { status?: string | null; working?: boolean; waiting?: number; problems?: number; won?: boolean }): FaceMood {
  if (s.status === 'paused' || s.status === 'stopped') return 'sleep';
  if (s.problems) return 'alert';
  if (s.waiting) return 'listening';
  if (s.won) return 'success';
  if (s.working) return 'working';
  return 'idle';
}
