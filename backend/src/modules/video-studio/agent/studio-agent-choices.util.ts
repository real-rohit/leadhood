/**
 * Choices in the Studio chat: when the AI Employee needs the person to pick (an avatar, a voice,
 * music, a caption style, a scene, how much to edit), it sends the options as cards with a
 * picture or a sound to try and one marked as its recommendation. A tap sends the option's reply
 * as the person's next message, so picking works the same as typing. Pure: no database.
 */

export interface StudioAgentChoice {
  id: string;
  label: string;
  detail?: string;
  /** A picture of the option (https). */
  imageUrl?: string;
  /** A short sound or clip to try (https; audio or video). */
  previewUrl?: string;
  /** What is sent as the person's message when they tap it. */
  reply: string;
  recommended?: boolean;
}

export interface StudioAgentChoices {
  question: string;
  kind: StudioAgentChoiceKind;
  options: StudioAgentChoice[];
  /** One line on why the recommended option fits. */
  why?: string;
}

export const STUDIO_AGENT_CHOICE_KINDS = ['avatar', 'presenter', 'voice', 'music', 'caption_style', 'scene', 'look', 'edit', 'other'] as const;
export type StudioAgentChoiceKind = (typeof STUDIO_AGENT_CHOICE_KINDS)[number];

const MAX_OPTIONS = 8;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const https = (v: unknown) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^https:\/\/[^\s"'<>]{4,2000}$/.test(s) ? s : '';
};

/** The model's agent_show_choices arguments, cleaned; null when nothing usable is left. */
export function cleanStudioAgentChoices(raw: unknown): StudioAgentChoices | null {
  if (!isObj(raw)) return null;
  const question = text(raw.question, 200);
  const kind = (STUDIO_AGENT_CHOICE_KINDS as readonly string[]).includes(String(raw.kind)) ? (raw.kind as StudioAgentChoiceKind) : 'other';
  const seen = new Set<string>();
  const options: StudioAgentChoice[] = [];
  let recommended = false;
  for (const o of Array.isArray(raw.options) ? raw.options : []) {
    if (options.length >= MAX_OPTIONS || !isObj(o)) continue;
    const label = text(o.label, 80);
    if (!label || seen.has(label.toLowerCase())) continue;
    seen.add(label.toLowerCase());
    const imageUrl = https(o.imageUrl);
    const previewUrl = https(o.previewUrl);
    const detail = text(o.detail, 160);
    const pick = o.recommended === true && !recommended;
    if (pick) recommended = true;
    options.push({
      id: `c${options.length + 1}`,
      label,
      ...(detail ? { detail } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      reply: text(o.reply, 300) || label,
      ...(pick ? { recommended: true } : {}),
    });
  }
  if (options.length < 2) return null;
  const why = text(raw.why, 200);
  return { question: question || 'Pick one', kind, options, ...(why && recommended ? { why } : {}) };
}

/**
 * Signed storage links (they expire and show as long gibberish) never go in the reply text: the
 * picture or clip is shown on a card instead. With `all`, every long link goes (the choices hold
 * them).
 */
export function stripLinks(reply: string, all = false): string {
  const link = all ? /https?:\/\/[^\s)\]]{20,}/g : /https?:\/\/[^\s)\]]*(?:X-Amz-|cloudflarestorage|Signature=|Key-Pair-Id=)[^\s)\]]*/g;
  return reply
    .replace(link, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\(\s*\)/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/ +([.,;:!?।])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
