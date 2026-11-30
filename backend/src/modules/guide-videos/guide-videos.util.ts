import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  APP_LANGUAGES,
  isAppLanguage,
  type AppLanguage,
} from '../../shared/i18n/app-languages.js';

/** web = recorded on the web dashboard; app = recorded in the phone app. */
export const GUIDE_PLATFORMS = ['web', 'app'] as const;
export type GuidePlatform = (typeof GUIDE_PLATFORMS)[number];
export const isGuidePlatform = (v: unknown): v is GuidePlatform =>
  v === 'web' || v === 'app';

/** Suggested chapters (any lower-case slug is allowed); players show them in this order first. */
export const GUIDE_CHAPTERS = [
  'overview',
  'create',
  'edit',
  'delete',
  'share',
  'settings',
  'tips',
] as const;

/**
 * Web: the dashboard route as keyed in mcp-hints/hints.ts (`/dashboard/social/studio`,
 * `/dashboard/leads/[id]`). App: a screen key (`app.video-studio`).
 */
export const FEATURE_KEY_RE = /^\/?[a-z0-9][a-z0-9._/[\]-]{0,119}$/;
const CHAPTER_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const GUIDE_KEY_RE = /^guides\/(web|app)\/[a-z0-9._-]{1,120}$/;

export const VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};
export const POSTER_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
/** Direct-to-bucket uploads; the API fallback link is capped by the body limit (140 MB). */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
export const MAX_POSTER_BYTES = 5 * 1024 * 1024;

export type GuideUploadKind = 'video' | 'poster';

/**
 * Which language's videos to show for `wanted`: the exact one, then (for Hindi / Hinglish) the
 * other Indian one, then English, then Hinglish, then Hindi. Null when none has videos.
 */
export function pickGuideLanguage(
  available: Iterable<string>,
  wanted: unknown,
): AppLanguage | null {
  const have = new Set(available);
  const want: AppLanguage = isAppLanguage(wanted) ? wanted : 'english';
  const chain: AppLanguage[] = [want];
  if (want === 'hindi') chain.push('hinglish');
  if (want === 'hinglish') chain.push('hindi');
  chain.push('english', 'hinglish', 'hindi');
  for (const lang of chain) if (have.has(lang)) return lang;
  return null;
}

/** Players list chapters in GUIDE_CHAPTERS order, others after; then by sortOrder. */
export function sortGuideVideos<T extends { chapter: string; sortOrder: number; createdAt?: Date | string }>(
  rows: T[],
): T[] {
  const rank = (c: string) => {
    const i = (GUIDE_CHAPTERS as readonly string[]).indexOf(c);
    return i === -1 ? GUIDE_CHAPTERS.length : i;
  };
  return [...rows].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      rank(a.chapter) - rank(b.chapter) ||
      String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')),
  );
}

export function guideObjectKey(platform: GuidePlatform, kind: GuideUploadKind, ext: string): string {
  return `guides/${platform}/${kind}-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;
}

export interface GuideUploadRequest {
  kind: GuideUploadKind;
  platform: GuidePlatform;
  contentType: string;
  ext: string;
  sizeBytes?: number;
}

export function parseUploadRequest(body: unknown): GuideUploadRequest {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const kind = b.kind === 'poster' ? 'poster' : b.kind === 'video' || b.kind === undefined ? 'video' : null;
  if (!kind) throw new BadRequestException('kind must be video or poster');
  if (!isGuidePlatform(b.platform)) throw new BadRequestException('platform must be web or app');
  const types = kind === 'video' ? VIDEO_TYPES : POSTER_TYPES;
  const contentType = String(b.contentType || (kind === 'video' ? 'video/mp4' : 'image/jpeg')).toLowerCase();
  const ext = types[contentType];
  if (!ext) {
    throw new BadRequestException(
      kind === 'video'
        ? 'A guide video must be MP4, WebM or MOV'
        : 'A poster must be a JPG, PNG or WebP image',
    );
  }
  const size = b.sizeBytes === undefined ? undefined : Number(b.sizeBytes);
  if (size !== undefined && (!Number.isFinite(size) || size < 0)) {
    throw new BadRequestException('sizeBytes must be a number');
  }
  if (size !== undefined && size > (kind === 'video' ? MAX_VIDEO_BYTES : MAX_POSTER_BYTES)) {
    throw new BadRequestException('The file is too large');
  }
  return { kind, platform: b.platform, contentType, ext, sizeBytes: size };
}

export interface GuideVideoInput {
  featureKey: string;
  platform: GuidePlatform;
  language: AppLanguage;
  title: string;
  description: string | null;
  chapter: string;
  sortOrder: number;
  videoKey?: string;
  videoUrl?: string;
  posterKey?: string | null;
  posterUrl?: string;
  durationSeconds: number | null;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function cleanCommon(b: Record<string, unknown>, partial: boolean): Partial<GuideVideoInput> {
  const out: Partial<GuideVideoInput> = {};
  if (b.featureKey !== undefined || !partial) {
    const v = str(b.featureKey).toLowerCase();
    if (!FEATURE_KEY_RE.test(v)) throw new BadRequestException('featureKey is not a valid page or screen key');
    out.featureKey = v;
  }
  if (b.platform !== undefined || !partial) {
    if (!isGuidePlatform(b.platform)) throw new BadRequestException('platform must be web or app');
    out.platform = b.platform;
  }
  if (b.language !== undefined || !partial) {
    if (!isAppLanguage(b.language)) throw new BadRequestException('language must be one of the app languages');
    out.language = b.language;
  }
  if (b.title !== undefined || !partial) {
    const v = str(b.title);
    if (!v || v.length > 160) throw new BadRequestException('title is required (up to 160 characters)');
    out.title = v;
  }
  if (b.description !== undefined) {
    const v = str(b.description);
    if (v.length > 2000) throw new BadRequestException('description is too long (up to 2000 characters)');
    out.description = v || null;
  }
  if (b.chapter !== undefined) {
    const v = str(b.chapter).toLowerCase() || 'overview';
    if (!CHAPTER_RE.test(v)) throw new BadRequestException('chapter must be a short lower-case word');
    out.chapter = v;
  }
  if (b.sortOrder !== undefined) {
    const v = Math.round(Number(b.sortOrder));
    if (!Number.isFinite(v) || Math.abs(v) > 100_000) throw new BadRequestException('sortOrder must be a number');
    out.sortOrder = v;
  }
  if (b.durationSeconds !== undefined) {
    const raw = b.durationSeconds;
    const v = raw === null || raw === '' ? null : Math.round(Number(raw));
    if (v !== null && (!Number.isFinite(v) || v < 0 || v > 4 * 3600)) {
      throw new BadRequestException('durationSeconds must be a number');
    }
    out.durationSeconds = v;
  }
  for (const [field, urlField] of [
    ['videoKey', 'videoUrl'],
    ['posterKey', 'posterUrl'],
  ] as const) {
    if (b[field] !== undefined && b[field] !== null) {
      const v = str(b[field]);
      if (!GUIDE_KEY_RE.test(v)) throw new BadRequestException('Use the storageKey returned by the guide upload link');
      out[field] = v;
    } else if (b[field] === null && field === 'posterKey') {
      out.posterKey = null;
    }
    if (b[urlField] !== undefined) {
      const v = str(b[urlField]);
      if (!/^https:\/\/\S+$/i.test(v)) throw new BadRequestException('The file link must be an https link');
      out[urlField] = v;
    }
  }
  return out;
}

export function parseGuideVideoCreate(body: unknown): GuideVideoInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const v = cleanCommon(b, false);
  if (!v.videoKey && !v.videoUrl) {
    throw new BadRequestException('Give the video as videoKey (from the upload link) or videoUrl');
  }
  return {
    description: null,
    chapter: 'overview',
    sortOrder: 0,
    durationSeconds: null,
    ...v,
  } as GuideVideoInput;
}

export function parseGuideVideoUpdate(body: unknown): Partial<GuideVideoInput> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const v = cleanCommon(b, true);
  if (!Object.keys(v).length) throw new BadRequestException('Nothing to change');
  return v;
}

export function parseReorder(body: unknown): { id: string; sortOrder: number }[] {
  const items = (body as { items?: unknown })?.items;
  if (!Array.isArray(items) || !items.length || items.length > 200) {
    throw new BadRequestException('items must list the videos in their new order');
  }
  return items.map((it, i) => {
    const id = typeof it === 'string' ? it : str((it as { id?: unknown })?.id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException('items must list the videos in their new order');
    const raw = typeof it === 'object' ? (it as { sortOrder?: unknown }).sortOrder : undefined;
    const sortOrder = raw === undefined ? (i + 1) * 10 : Math.round(Number(raw));
    return { id, sortOrder: Number.isFinite(sortOrder) ? sortOrder : (i + 1) * 10 };
  });
}

export const ALL_GUIDE_LANGUAGES = APP_LANGUAGES;
