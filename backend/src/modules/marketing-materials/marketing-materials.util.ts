import { mediaMatchKey } from '../products/product-share.util.js';

/** What the AI sees for one library item. */
export interface MarketingMaterialCandidate {
  id: string;
  name: string;
  description: string;
  mediaType: 'image' | 'video';
  url: string;
  storageKey: string | null;
  tags: string[];
}

export const MARKETING_PROMPT_MAX = 5;
const VIDEO_EXT_BY_MIME: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-m4v': 'm4v',
};
const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)$/i;

/**
 * Outbound sends decide image vs video from the URL extension, so a video
 * must end in .mp4/.mov/.webm/.m4v. Fix the name before building the key.
 */
export function marketingUploadFileName(
  fileName: string,
  mimeType: string,
  kind: 'image' | 'video',
): string {
  const name = (fileName || 'file').trim();
  if (kind !== 'video' || VIDEO_EXT_RE.test(name)) return name;
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = VIDEO_EXT_BY_MIME[mime] || 'mp4';
  return `${name.replace(/\.[^.]*$/, '')}.${ext}`;
}

/** Trim, dedupe (case-insensitive) and cap tags. */
export function normalizeMarketingTags(tags?: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().slice(0, 60);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
    if (out.length >= 20) break;
  }
  return out;
}

export function marketingEmbeddingText(m: {
  name: string;
  description?: string | null;
  tags?: string[] | null;
  mediaType: string;
}): string {
  return [
    `Name: ${m.name}`,
    `Type: ${m.mediaType}`,
    m.description ? `Description: ${m.description}` : '',
    m.tags?.length ? `Tags: ${m.tags.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Drop items this chat already received (by stored key or URL). */
export function excludeSentMaterials<T extends { url: string; storageKey: string | null }>(
  items: T[],
  sent: Set<string>,
): T[] {
  if (!sent.size) return items;
  return items.filter(
    (m) =>
      !sent.has(mediaMatchKey(m.url)) &&
      !(m.storageKey && sent.has(mediaMatchKey(m.storageKey))),
  );
}

/** Prompt block listing library items the AI may choose from. */
export function buildMarketingPromptBlock(
  candidates: MarketingMaterialCandidate[],
): string {
  if (!candidates.length) return '';
  const lines = candidates.slice(0, MARKETING_PROMPT_MAX).map((m) => {
    const tags = m.tags.length ? ` [tags: ${m.tags.join(', ')}]` : '';
    const desc = m.description ? ` — ${m.description.slice(0, 300)}` : '';
    return `- id=${m.id} (${m.mediaType}) "${m.name}"${desc}${tags}`;
  });
  return [
    'MARKETING MATERIALS (optional: you may attach at most ONE if it clearly fits this customer and message; the file is sent separately, never mention ids or say "[Image]"):',
    ...lines,
  ].join('\n');
}

/**
 * Reply-loop tool (roadmap R1): the tool definition never changes between turns, so the cached
 * prompt prefix (tools → system) stays byte-identical; the per-turn candidates go into the
 * [MARKETING MATERIALS] block after the cache break, named by short stable aliases (M1..M8).
 */
export const MARKETING_ALIAS_MAX = 8;
export const SHARE_MARKETING_TOOL_DESCRIPTION =
  "Attach ONE photo/video from the business's marketing library to this reply (showroom, factory, installations, brand video, offers…) when it clearly helps — e.g. the customer asks to see the showroom/work/quality, or trust needs building. NOT for catalog products (use search_products). Max one per reply; the file is sent automatically after your message — never paste links or ids. The items available this turn are listed under [MARKETING MATERIALS] in the dynamic context, each with an alias like M1; pass that alias as materialId. When that block says none are available, do not call this tool.";

export function marketingAlias(index: number): string {
  return `M${index + 1}`;
}

/** The per-turn candidate list for the dynamic part of the prompt (empty list → an explicit "none"). */
export function buildMarketingAliasBlock(candidates: MarketingMaterialCandidate[]): string {
  if (!candidates.length) {
    return '[MARKETING MATERIALS]\nNone available this turn — do not call share_marketing_material.';
  }
  const lines = candidates.slice(0, MARKETING_ALIAS_MAX).map((m, i) => {
    const desc = m.description ? ` — ${m.description.slice(0, 160)}` : '';
    const tags = m.tags.length ? ` [${m.tags.join(', ')}]` : '';
    return `${marketingAlias(i)}: (${m.mediaType}) ${m.name}${desc}${tags}`;
  });
  return ['[MARKETING MATERIALS] (share_marketing_material takes the alias as materialId; at most one per reply)', ...lines].join('\n');
}

/**
 * Resolve the AI's pick to a real candidate; anything else means "none". Accepts the alias the
 * prompt showed (M1..M8, any case, optional "material " prefix) or the raw id (older prompts).
 */
export function pickChosenMaterial<T extends { id: string }>(
  candidates: T[],
  chosenId: unknown,
): T | null {
  if (typeof chosenId !== 'string') return null;
  const id = chosenId.trim();
  if (!id || id.toLowerCase() === 'none') return null;
  const alias = /^(?:material\s*)?m\s*(\d{1,2})$/i.exec(id);
  if (alias) {
    const index = Number(alias[1]) - 1;
    return index >= 0 && index < Math.min(candidates.length, MARKETING_ALIAS_MAX) ? candidates[index] : null;
  }
  return candidates.find((c) => c.id === id) || null;
}

/** Caption that goes with the file; customer-facing so keep it short. */
export function marketingCaption(m: { name: string }): string {
  return m.name.slice(0, 200);
}
