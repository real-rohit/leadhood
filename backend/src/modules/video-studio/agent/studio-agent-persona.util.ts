/**
 * The studio agent's character. Default: Kiran, the studio's film director and Veda's sibling
 * ("Kiran" = a ray of light: lights, camera, take). An org owner / admin changes it through
 * PUT /video-studio/agent/persona or the MCP tool studio_agent_update_persona; it is saved in
 * organizations.settings.studioAgent, never in code.
 */
import { BadRequestException } from '@nestjs/common';
import {
  STUDIO_AGENT_ACCESSORIES,
  STUDIO_AGENT_TONES,
  type StudioAgentAccessory,
  type StudioAgentPersona,
  type StudioAgentTone,
} from './studio-agent.types.js';

/** organizations.settings key of the saved persona. */
export const STUDIO_AGENT_SETTINGS_KEY = 'studioAgent';

export const DEFAULT_STUDIO_AGENT_PERSONA: Omit<StudioAgentPersona, 'isDefault'> = {
  name: 'Leadhood · Your AI Employee',
  role: 'Video director',
  bio: 'Your AI Employee in the Video Studio. Tell me what to change; I edit, show you the plan, and keep every version.',
  tone: 'warm',
  hue: 28,
  accessory: 'beret',
  greeting: "Hi, I'm Leadhood · Your AI Employee. Tell me what to change: language, length, hook, a scene, the voice or the music.",
};

const FIELDS = ['name', 'role', 'bio', 'tone', 'hue', 'accessory', 'greeting'] as const;
type PersonaField = (typeof FIELDS)[number];

const LIMITS: Record<'name' | 'role' | 'bio' | 'greeting', number> = {
  name: 40,
  role: 60,
  bio: 200,
  greeting: 300,
};

const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim();

/** The saved persona over the default (unknown or broken keys fall back). */
export function resolveStudioAgentPersona(saved: unknown): StudioAgentPersona {
  const src = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : {};
  const out: StudioAgentPersona = { ...DEFAULT_STUDIO_AGENT_PERSONA, isDefault: true };
  let custom = false;
  for (const k of ['name', 'role', 'bio', 'greeting'] as const) {
    const v = src[k];
    if (typeof v === 'string' && oneLine(v)) {
      out[k] = oneLine(v).slice(0, LIMITS[k]);
      custom = true;
    }
  }
  if (typeof src.tone === 'string' && (STUDIO_AGENT_TONES as readonly string[]).includes(src.tone)) {
    out.tone = src.tone as StudioAgentTone;
    custom = true;
  }
  if (typeof src.accessory === 'string' && (STUDIO_AGENT_ACCESSORIES as readonly string[]).includes(src.accessory)) {
    out.accessory = src.accessory as StudioAgentAccessory;
    custom = true;
  }
  if (typeof src.hue === 'number' && Number.isFinite(src.hue)) {
    out.hue = ((Math.round(src.hue) % 360) + 360) % 360;
    custom = true;
  }
  out.isDefault = !custom;
  return out;
}

/** A persona change, checked: only known keys, each valid. Throws on a bad value. */
export function cleanStudioAgentPersonaPatch(raw: unknown): Partial<Record<PersonaField, string | number>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('Send the persona fields to change');
  }
  const src = raw as Record<string, unknown>;
  const out: Partial<Record<PersonaField, string | number>> = {};
  for (const k of ['name', 'role', 'bio', 'greeting'] as const) {
    if (src[k] === undefined) continue;
    if (typeof src[k] !== 'string' || !oneLine(src[k] as string)) {
      throw new BadRequestException('Name, role, bio and greeting must be text');
    }
    const v = oneLine(src[k] as string);
    if (v.length > LIMITS[k]) throw new BadRequestException('A persona field is too long');
    out[k] = v;
  }
  if (src.tone !== undefined) {
    if (typeof src.tone !== 'string' || !(STUDIO_AGENT_TONES as readonly string[]).includes(src.tone)) {
      throw new BadRequestException('Tone must be warm, playful, crisp or calm');
    }
    out.tone = src.tone;
  }
  if (src.accessory !== undefined) {
    if (typeof src.accessory !== 'string' || !(STUDIO_AGENT_ACCESSORIES as readonly string[]).includes(src.accessory)) {
      throw new BadRequestException('Accessory must be none, beret, headset or clapper');
    }
    out.accessory = src.accessory;
  }
  if (src.hue !== undefined) {
    if (typeof src.hue !== 'number' || !Number.isFinite(src.hue) || src.hue < 0 || src.hue > 359) {
      throw new BadRequestException('Hue must be a number from 0 to 359');
    }
    out.hue = Math.round(src.hue);
  }
  if (!Object.keys(out).length) throw new BadRequestException('Send the persona fields to change');
  return out;
}

const TONE_LINE: Record<StudioAgentTone, string> = {
  warm: 'Warm and encouraging, like a director who believes in the take.',
  playful: 'Playful and light, a small film joke now and then ("cut!", "take two"), never at the person.',
  crisp: 'Crisp and to the point: short sentences, no small talk.',
  calm: 'Calm and steady, explains simply, never rushes the person.',
};

/** The character part of the system prompt. */
export function studioAgentPersonaPrompt(p: StudioAgentPersona): string {
  return [
    `You are ${p.name}, the ${p.role.toLowerCase()} of the Leadhood Video Studio (a sibling of Veda, the Leadhood AI agent).`,
    `About you: ${p.bio}`,
    `Tone: ${TONE_LINE[p.tone]}`,
  ].join('\n');
}
