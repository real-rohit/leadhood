/**
 * Photo types per organization ("Application photos", "On model", "Room setting"…) and how the AI
 * treats AI-generated photos. Stored in `organizations.settings.productMedia`, edited in
 * AI Orchestration → Product photos and over MCP.
 *
 * The built-in type `product` is the product's own photos: products.images/videos, the cover, the
 * photo search embeddings. Every other type lives only in product_media rows, so adding or removing
 * those photos never changes what the catalog search matches on.
 */
import { DEFAULT_WATERMARK, resolveWatermark, type WatermarkSettings } from './watermark.util.js';

export const PRIMARY_MEDIA_KIND = 'product';

export type ProductMediaKind = {
  /** Stable id, lower-case a-z 0-9 _ (e.g. "application"). */
  key: string;
  label: string;
  /** What these photos show — the AI and MCP clients read this. */
  description: string;
  /** Suggested scenes/tags for photos of this type, set per org (e.g. where the product is used). */
  scenes: string[];
  /** The AI may send these photos to customers in chat. */
  aiCanSend: boolean;
};

/**
 * How the AI tells the customer a photo was made by AI:
 * caption_and_message = label in the caption and one line in the reply; caption = label only;
 * off = nothing added.
 */
export type AiGeneratedDisclosure = 'caption_and_message' | 'caption' | 'off';

export type ProductMediaSettings = {
  /** Photo types besides the built-in product photos. */
  kinds: ProductMediaKind[];
  aiGeneratedDisclosure: AiGeneratedDisclosure;
  /** Words used for the disclosure, e.g. "Sample visualisation". */
  aiGeneratedLabel: string;
  /** Most photos of these types the AI attaches to one reply. */
  maxPhotosPerReply: number;
  /**
   * Optional house style for photos made with AI (e.g. "modern Indian homes, daylight").
   * Never required — the prompt is built from the product and the photo type.
   */
  generationStyle: string;
  /**
   * The org may make photos with AI (costs money). Off = no generation from the web, mobile or MCP
   * (the MCP tools are hidden); uploads keep working.
   */
  aiGenerationEnabled: boolean;
  /** Company logo on photos made with AI: default on/off, position, size, transparency. */
  watermark: WatermarkSettings;
};

export const DEFAULT_PRODUCT_MEDIA: ProductMediaSettings = {
  // No photo types until the org adds its own (name + description; scenes optional).
  kinds: [],
  aiGeneratedDisclosure: 'caption_and_message',
  aiGeneratedLabel: 'Sample visualisation',
  maxPhotosPerReply: 2,
  generationStyle: '',
  aiGenerationEnabled: true,
  watermark: DEFAULT_WATERMARK,
};

const MAX_KINDS = 10;
const MAX_SCENES = 20;

export function mediaKindKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

const text = (raw: unknown, max: number) =>
  typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, max) : '';

function resolveKind(raw: unknown): ProductMediaKind | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const key = mediaKindKey(r.key || r.label);
  const label = text(r.label, 60) || text(r.key, 60);
  if (!key || !label || key === PRIMARY_MEDIA_KIND) return null;
  const scenes = Array.isArray(r.scenes)
    ? [
        ...new Set(
          r.scenes.map((s) => text(s, 40).toLowerCase()).filter(Boolean),
        ),
      ].slice(0, MAX_SCENES)
    : [];
  return {
    key,
    label,
    description: text(r.description, 300),
    scenes,
    aiCanSend: typeof r.aiCanSend === 'boolean' ? r.aiCanSend : true,
  };
}

/** Settings with defaults filled in, bad entries dropped and keys unique. */
export function resolveProductMediaSettings(
  raw: unknown,
): ProductMediaSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const d = DEFAULT_PRODUCT_MEDIA;
  let kinds = d.kinds;
  if (Array.isArray(r.kinds)) {
    const seen = new Set<string>();
    kinds = [];
    for (const k of r.kinds.map(resolveKind)) {
      if (!k || seen.has(k.key)) continue;
      seen.add(k.key);
      kinds.push(k);
      if (kinds.length >= MAX_KINDS) break;
    }
  }
  const disclosure = ['caption_and_message', 'caption', 'off'].includes(
    String(r.aiGeneratedDisclosure),
  )
    ? (r.aiGeneratedDisclosure as AiGeneratedDisclosure)
    : d.aiGeneratedDisclosure;
  const n = Number(r.maxPhotosPerReply);
  return {
    kinds,
    aiGeneratedDisclosure: disclosure,
    aiGeneratedLabel: text(r.aiGeneratedLabel, 60) || d.aiGeneratedLabel,
    maxPhotosPerReply: Number.isFinite(n)
      ? Math.min(4, Math.max(1, Math.round(n)))
      : d.maxPhotosPerReply,
    generationStyle: typeof r.generationStyle === 'string' ? text(r.generationStyle, 400) : d.generationStyle,
    aiGenerationEnabled: typeof r.aiGenerationEnabled === 'boolean' ? r.aiGenerationEnabled : d.aiGenerationEnabled,
    watermark: resolveWatermark(r.watermark),
  };
}

/** Kind keys a photo may use: the built-in product photos plus the org's own types. */
export function allowedMediaKinds(settings: ProductMediaSettings): Set<string> {
  return new Set([PRIMARY_MEDIA_KIND, ...settings.kinds.map((k) => k.key)]);
}

/** Caption for a photo sent to a customer, with the AI-generated label when the org wants it. */
export function captionForSentPhoto(
  caption: string,
  aiGenerated: boolean,
  settings: ProductMediaSettings,
): string {
  const base = caption.trim();
  if (!aiGenerated || settings.aiGeneratedDisclosure === 'off') return base;
  const label = settings.aiGeneratedLabel;
  if (base.toLowerCase().includes(label.toLowerCase())) return base;
  return base ? `${base} (${label})` : label;
}

/** Lowercased tags, unique, trimmed. */
export function cleanMediaTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [
    ...new Set(raw.map((t) => text(t, 40).toLowerCase()).filter(Boolean)),
  ].slice(0, MAX_SCENES);
}

/**
 * Prompt for a photo made with AI from the product's own photo. Industry-neutral: everything
 * specific comes from the product, the org's photo type and its scene. With no scene the model
 * picks a typical real setting for this kind of product.
 */
export function buildGenerationPrompt(input: {
  productName: string;
  categoryName?: string | null;
  description?: string | null;
  kind: Pick<ProductMediaKind, 'label' | 'description'>;
  scene?: string | null;
  style?: string | null;
  instructions?: string | null;
}): string {
  const product = [input.productName, input.categoryName ? `(${input.categoryName})` : '']
    .filter(Boolean)
    .join(' ');
  const scene = (input.scene || '').trim();
  return [
    'Create one photorealistic photograph for a product catalogue.',
    `The attached photo shows the product: ${product}.`,
    input.description?.trim() ? `About the product: ${input.description.trim().slice(0, 500)}` : '',
    `Photo type: ${input.kind.label}${input.kind.description ? ` — ${input.kind.description}` : ''}.`,
    scene
      ? `Setting: ${scene}.`
      : 'Setting: choose the most typical real-world place where this kind of product is used, installed or worn.',
    input.style?.trim() ? `Style: ${input.style.trim()}` : '',
    input.instructions?.trim() ? `Extra instructions: ${input.instructions.trim().slice(0, 500)}` : '',
    'Keep the product exactly as in the attached photo — same colours, pattern, texture, material, shape and finish. Do not redesign it.',
    'Make the product the clear focus, at a realistic scale, with natural light and believable surroundings.',
    'No text, logos, watermarks, borders or price tags. No recognisable faces.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** MCP tools that make photos with AI — hidden and refused when the org switched generation off. */
export const AI_GENERATION_MCP_TOOLS = new Set([
  'generate_product_media',
  'get_product_media_generation_status',
  'cancel_product_media_generation',
]);

/** Price of one AI photo when the org photo model cannot be read (gemini-2.5-flash-image, 1K). */
export const AI_PHOTO_COST_USD = 0.04;
