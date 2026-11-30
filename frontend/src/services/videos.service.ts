import api from '@/utils/api';

export type VideoTemplate =
  | 'product_spotlight'
  | 'new_arrivals'
  | 'testimonial'
  | 'offer'
  | 'showcase'
  | 'catalogue'
  | 'before_after';
/**
 * 'heygen' rows are HeyGen avatar videos (made on HeyGen, listed here, never retried);
 * 'heygen_captions' rows are their captioned copies (free, made here, can be retried);
 * 'studio' rows are final renders of AI + Human Video Studio projects (changed and rendered
 * again in the Studio, never retried or made again here).
 */
export type VideoKind = VideoTemplate | 'heygen' | 'heygen_captions' | 'studio';

export type CaptionStyle = 'bold_pop' | 'clean_line' | 'karaoke';
export type CaptionPosition = 'bottom' | 'middle';
export type CaptionCorner = 'top_right' | 'top_left';
export const CAPTION_STYLES: CaptionStyle[] = ['bold_pop', 'clean_line', 'karaoke'];

export type CaptionSettings = {
  autoCaptions: boolean;
  style: CaptionStyle;
  position: CaptionPosition;
  showLogo: boolean;
  logoCorner: CaptionCorner;
  /** null = no limit. */
  monthlyLimit: number | null;
};
export type CaptionSettingsResponse = {
  settings: CaptionSettings;
  usageThisMonth: number;
  /** May this member add captions to a video (the same rule as making HeyGen videos). */
  canAdd?: boolean;
  /** Owner / admin only. */
  canEdit?: boolean;
  /** false = no logo set yet: captions are made without one (the page says where to add it). */
  hasLogo?: boolean;
};
export type AddCaptionsInput = { style?: CaptionStyle; position?: CaptionPosition; showLogo?: boolean; text?: string };
export type VideoAspect = '9:16' | '1:1' | '4:5' | '16:9';
export type VideoStyle = 'bold' | 'elegant' | 'minimal';
export type VideoTransition = 'wipe' | 'slide' | 'zoom' | 'fade' | 'mix';
/** Inputs a template reads; the wizard shows only these. */
export type VideoInput = 'products' | 'photos' | 'headline' | 'text' | 'ctaText' | 'secondsPerScene' | 'showPrice';
const VIDEO_INPUTS: VideoInput[] = ['products', 'photos', 'headline', 'text', 'ctaText', 'secondsPerScene', 'showPrice'];

export const VIDEO_ASPECTS: VideoAspect[] = ['9:16', '1:1', '4:5', '16:9'];
export const VIDEO_STYLES: VideoStyle[] = ['bold', 'elegant', 'minimal'];
export const VIDEO_TRANSITIONS: VideoTransition[] = ['wipe', 'slide', 'zoom', 'fade', 'mix'];

/** Rendered frame size per aspect (the preview iframe is drawn at this size, then scaled). */
export const ASPECT_SIZE: Record<VideoAspect, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '16:9': { width: 1920, height: 1080 },
};

/** CSS aspect-ratio for a stored aspect (unknown values fall back to 9:16). */
export function aspectRatioCss(aspect: string): string {
  const size = ASPECT_SIZE[aspect as VideoAspect] ?? ASPECT_SIZE['9:16'];
  return `${size.width} / ${size.height}`;
}

/** Ready-made product video designs (colours, style, transition together). */
export const VIDEO_LOOKS = ['marble_luxe', 'bold_pop', 'clean_white', 'earth_stone', 'showroom_night', 'my_brand'] as const;
export type VideoLook = (typeof VIDEO_LOOKS)[number];
export type LookSwatch = { style: VideoStyle; transition: VideoTransition; bg1: string; bg2: string; accent: string; ink: string };
export type VideoDesign = {
  looks: VideoLook[];
  mode: 'smart' | 'rotate' | 'single';
  singleLook: VideoLook | null;
  brandColors: { bg1: string | null; bg2: string | null; accent: string | null };
  /** Card behind the logo: colour and transparency %, 100 = no card (the logo as it is). */
  logoCard?: { color: string; transparency: number };
  /** WhatsApp number on the end card; null = owner's connected number, then the website's. */
  ctaWhatsappNumber?: string | null;
  swatches: Record<VideoLook, LookSwatch>;
  /** The look an "Automatic" video gets if made now. */
  nextLook?: VideoLook;
};
export type VideoDesignPatch = Partial<{
  looks: VideoLook[];
  mode: 'smart' | 'rotate' | 'single';
  singleLook: VideoLook | null;
  brandBg1: string | null;
  brandBg2: string | null;
  brandAccent: string | null;
  logoCardColor: string;
  logoCardTransparency: number;
  ctaWhatsappNumber: string | null;
}>;
export const VIDEO_DESIGN_KEY = ['video-design'] as const;

export type VideoOptions = {
  look?: VideoLook;
  productIds?: string[];
  materialIds?: string[];
  headline?: string;
  text?: string;
  ctaText?: string;
  secondsPerScene?: number;
  style?: VideoStyle;
  transition?: VideoTransition;
  showPrice?: boolean;
  showLogo?: boolean;
  outro?: boolean;
  heygen?: {
    videoId: string;
    lookId: string;
    voiceId?: string | null;
    title: string;
    script: string;
    estimatedSeconds: number;
  };
  captions?: {
    sourceVideoId: string;
    sourceMaterialId: string;
    style: CaptionStyle;
    position: CaptionPosition;
    text: string;
    auto?: boolean;
  };
  /** template = 'studio': the Video Studio project this video was rendered from. */
  studio?: {
    projectId: string;
    aspect: string;
  };
};

export type MarketingVideo = {
  id: string;
  template: VideoKind;
  aspect: VideoAspect;
  options: VideoOptions;
  status: 'queued' | 'rendering' | 'done' | 'failed';
  error: string | null;
  durationSeconds: number | null;
  sceneCount: number | null;
  materialId: string | null;
  url: string | null;
  name: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** 'avatar' for HeyGen videos and their caption copies. */
  kind?: 'avatar' | 'product' | 'studio';
  /** true on a captioned copy. */
  captions?: boolean;
  /** The HeyGen video a captioned copy was made from. */
  sourceVideoId?: string | null;
};

/** One template as GET /videos/templates describes it (names and descriptions come from i18n by id). */
export type VideoTemplateInfo = {
  id: VideoTemplate;
  uses: VideoInput[];
  aspects: VideoAspect[];
  styles: VideoStyle[];
  transitions: VideoTransition[];
  /** Most scenes the template shows. */
  maxScenes: number;
  /** Product / photo picks: fewest needed (0 = optional, the latest are used) and most used. */
  minProducts: number;
  maxProducts: number;
  minPhotos: number;
  maxPhotos: number;
  /** Where content comes from when nothing is picked, e.g. 'testimonials' or 'picked_pairs'. */
  source: string | null;
  defaultSecondsPerScene: number;
};

const ALL = { aspects: VIDEO_ASPECTS, styles: VIDEO_STYLES, transitions: VIDEO_TRANSITIONS, maxScenes: 10, defaultSecondsPerScene: 3.5 };
const TEXT: VideoInput[] = ['headline', 'text', 'ctaText'];
const NONE = { min: 0, max: 0 };

/** Used until GET /videos/templates answers, and to fill fields an older backend leaves out. */
const FALLBACK_TEMPLATES: VideoTemplateInfo[] = (
  [
    { id: 'product_spotlight', uses: ['products', ...TEXT, 'secondsPerScene', 'showPrice'], products: { min: 0, max: 3 }, photos: NONE, source: 'latest_products' },
    { id: 'new_arrivals', uses: ['products', ...TEXT, 'secondsPerScene', 'showPrice'], products: { min: 0, max: 6 }, photos: NONE, source: 'latest_products' },
    { id: 'catalogue', uses: ['products', ...TEXT, 'secondsPerScene', 'showPrice'], products: { min: 0, max: 6 }, photos: NONE, source: 'latest_products' },
    { id: 'offer', uses: ['photos', ...TEXT, 'secondsPerScene', 'showPrice'], products: NONE, photos: { min: 0, max: 3 }, source: 'current_offer' },
    { id: 'testimonial', uses: ['photos', ...TEXT], products: NONE, photos: { min: 0, max: 3 }, source: 'testimonials' },
    { id: 'showcase', uses: ['photos', ...TEXT, 'secondsPerScene'], products: NONE, photos: { min: 0, max: 6 }, source: 'latest_photos' },
    { id: 'before_after', uses: ['photos', 'products', ...TEXT], products: { min: 0, max: 2 }, photos: { min: 0, max: 4 }, source: 'picked_pairs' },
  ] as { id: VideoTemplate; uses: VideoInput[]; products: { min: number; max: number }; photos: { min: number; max: number }; source: string }[]
).map((tp) => ({
  ...ALL,
  id: tp.id,
  uses: tp.uses,
  minProducts: tp.products.min,
  maxProducts: tp.products.max,
  minPhotos: tp.photos.min,
  maxPhotos: tp.photos.max,
  source: tp.source,
}));

const arrayOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T[]): T[] => {
  if (!Array.isArray(v)) return fallback;
  const out = v.filter((x): x is T => typeof x === 'string' && (allowed as readonly string[]).includes(x));
  return out.length ? out : fallback;
};
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
/** `{ min, max }` picks, `null` (template takes none), or missing (keep the built-in rule). */
const picks = (v: unknown, base: { min: number; max: number }): { min: number; max: number } => {
  if (v === null) return NONE;
  if (!v || typeof v !== 'object') return base;
  const r = v as { min?: unknown; max?: unknown };
  return { min: count(r.min) ?? base.min, max: count(r.max) ?? base.max };
};

/**
 * Reads GET /videos/templates defensively: a bare list or `{ templates: [...] }`, missing fields
 * filled from the built-in list, unknown template ids kept with safe defaults.
 */
export function normalizeTemplates(raw: unknown): VideoTemplateInfo[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { templates?: unknown }).templates)
      ? ((raw as { templates: unknown[] }).templates)
      : [];
  const top = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out: VideoTemplateInfo[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string') continue;
    const base = FALLBACK_TEMPLATES.find((tp) => tp.id === r.id) ?? FALLBACK_TEMPLATES[0];
    const products = picks(r.products, { min: base.minProducts, max: base.maxProducts });
    const photos = picks(r.photos, { min: base.minPhotos, max: base.maxPhotos });
    let uses = arrayOf<VideoInput>(r.inputs ?? r.uses, VIDEO_INPUTS, base.uses);
    // A template that takes no products / photos never shows those pickers.
    if (!products.max) uses = uses.filter((u) => u !== 'products');
    if (!photos.max) uses = uses.filter((u) => u !== 'photos');
    out.push({
      id: r.id as VideoTemplate,
      uses,
      aspects: arrayOf<VideoAspect>(r.aspects ?? top.aspects, VIDEO_ASPECTS, base.aspects),
      styles: arrayOf<VideoStyle>(r.styles ?? top.styles, VIDEO_STYLES, base.styles),
      transitions: arrayOf<VideoTransition>(r.transitions ?? top.transitions, VIDEO_TRANSITIONS, base.transitions),
      maxScenes: num(r.maxScenes) ?? base.maxScenes,
      minProducts: products.min,
      maxProducts: products.max,
      minPhotos: photos.min,
      maxPhotos: photos.max,
      source: typeof r.source === 'string' ? r.source : base.source,
      defaultSecondsPerScene: num(r.defaultSecondsPerScene) ?? base.defaultSecondsPerScene,
    });
  }
  return out.length ? out : FALLBACK_TEMPLATES;
}

export type VideoCreateInput = { template: VideoTemplate; aspect: VideoAspect; options?: VideoOptions };
export type VideoPreview = { html: string; durationSeconds: number | null };

export const VideosService = {
  list: () => api.get<MarketingVideo[]>('/videos'),
  /** Template list for the wizard; falls back to the built-in list when the backend has none. */
  templates: async (): Promise<VideoTemplateInfo[]> => {
    try {
      return normalizeTemplates(await api.get<unknown>('/videos/templates'));
    } catch {
      return FALLBACK_TEMPLATES;
    }
  },
  /** Composition HTML the browser plays in a loop — nothing is rendered or charged. */
  preview: async (data: VideoCreateInput): Promise<VideoPreview> => {
    const r = await api.post<{ html?: string; durationSeconds?: number }>('/videos/preview', data);
    return { html: typeof r?.html === 'string' ? r.html : '', durationSeconds: num(r?.durationSeconds) ?? null };
  },
  create: (data: VideoCreateInput) => api.post<MarketingVideo>('/videos', data),
  design: () => api.get<VideoDesign>('/videos/design'),
  updateDesign: (patch: VideoDesignPatch) => api.put<VideoDesign>('/videos/design', patch),
  retry: (id: string) => api.post<MarketingVideo>(`/videos/${id}/retry`, {}),
  /** Same video again with today's settings; the old file leaves automatic picks when it is done. */
  regenerate: (id: string) => api.post<MarketingVideo>(`/videos/${id}/regenerate`, {}),
  regenerateAll: () =>
    api.post<{ found: number; queued: number; left: number; note: string | null }>('/videos/regenerate-all', { confirm: true }),
  remove: (id: string) => api.delete<{ success: boolean }>(`/videos/${id}`),
};

export const CAPTIONS_KEY = ['video-caption-settings'] as const;

export const CaptionsService = {
  settings: () => api.get<CaptionSettingsResponse>('/videos/captions/settings'),
  /** Partial update; only the fields given change (owner / admin). */
  updateSettings: (patch: Partial<CaptionSettings>) => api.put<CaptionSettingsResponse>('/videos/captions/settings', patch),
  /** Free: queues a captioned copy of a finished HeyGen video. */
  add: (videoId: string, data: AddCaptionsInput) => api.post<MarketingVideo>(`/videos/heygen/${videoId}/captions`, data),
};
