/**
 * Saved avatars and the "several voices / several avatars" rules of the Video Studio: request
 * checks, file signatures, the per-video avatar choice and which row becomes the default. Pure: no I/O.
 */
import { STOCK_AVATAR_IDS } from './avatar/avatar-take.util.js';
import { isUuid } from './studio-upload.util.js';
import { AVATAR_ERRORS } from './studio-avatar.messages.js';

export const STUDIO_AVATAR_KINDS = ['stock', 'photo', 'vrm'] as const;
export type StudioAvatarKind = (typeof STUDIO_AVATAR_KINDS)[number];

/** Live voices a member may keep (each is a clone at the voice provider, whose plans cap clones). */
export const MAX_VOICES_PER_MEMBER = 10;
/** Saved avatars a member may keep. */
export const MAX_AVATARS_PER_MEMBER = 20;
export const AVATAR_NAME_MAX = 120;

export const STUDIO_AVATAR_PHOTO_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;
export const STUDIO_AVATAR_VRM_MIME_TYPES = [
  'model/gltf-binary',
  'model/vrm',
  'application/octet-stream',
] as const;
/** Names some phones and browsers give the same image types. */
const MIME_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
};

export const STUDIO_AVATAR_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const STUDIO_AVATAR_VRM_MAX_BYTES = 40 * 1024 * 1024;

export interface StudioAvatarPoint {
  x: number;
  y: number;
}

/** Eye and mouth points on the photo, in the photo's own pixels (same shape as the web renderer). */
export interface StudioAvatarLandmarks {
  leftEye: StudioAvatarPoint;
  rightEye: StudioAvatarPoint;
  mouth: StudioAvatarPoint;
  mouthWidth: number;
}

export interface StudioCreateAvatarInput {
  name?: unknown;
  kind?: unknown;
  stockId?: unknown;
  landmarks?: unknown;
  consent?: unknown;
  /** FR-29: the consent record (studio_consents.id); required for photo / VRM avatars. */
  consentId?: unknown;
}

export interface CleanAvatarRequest {
  name: string;
  kind: StudioAvatarKind;
  stockId: string | null;
  landmarks: StudioAvatarLandmarks | null;
  /** photo / vrm: the person confirmed they may use this likeness. */
  consent: boolean;
}

/** The avatar a video's presenter uses (studio_projects.avatar). */
export type StudioProjectAvatar =
  | { kind: 'stock'; stockId: string }
  | { kind: 'saved'; avatarId: string };

/** A name: single spaces, trimmed, at most AVATAR_NAME_MAX characters; '' when none. */
export function cleanName(raw: unknown, max = AVATAR_NAME_MAX): string {
  return typeof raw === 'string'
    ? raw.replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
}

export function isStockAvatarId(v: unknown): v is string {
  return (
    typeof v === 'string' && (STOCK_AVATAR_IDS as readonly string[]).includes(v)
  );
}

function point(raw: unknown): StudioAvatarPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y } = raw as { x?: unknown; y?: unknown };
  const nx = Number(x);
  const ny = Number(y);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
  if (Math.abs(nx) > 20000 || Math.abs(ny) > 20000) return null;
  // A face at the photo's edge can put a point a little outside it: keep it on the photo.
  return {
    x: Math.round(Math.max(0, nx) * 10) / 10,
    y: Math.round(Math.max(0, ny) * 10) / 10,
  };
}

/** The photo's eye / mouth points, or null when they are missing or not numbers in range. */
export function cleanLandmarks(raw: unknown): StudioAvatarLandmarks | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const leftEye = point(src.leftEye);
  const rightEye = point(src.rightEye);
  const mouth = point(src.mouth);
  const mouthWidth = Number(src.mouthWidth);
  if (!leftEye || !rightEye || !mouth) return null;
  if (!Number.isFinite(mouthWidth) || mouthWidth <= 0 || mouthWidth > 20000)
    return null;
  return {
    leftEye,
    rightEye,
    mouth,
    mouthWidth: Math.round(mouthWidth * 10) / 10,
  };
}

/** Checks a new-avatar request. Errors are English and readable. */
export function cleanAvatarRequest(
  input: StudioCreateAvatarInput | null | undefined,
): { value: CleanAvatarRequest | null; error: string | null } {
  const src: StudioCreateAvatarInput = input ?? {};
  const kind = (src.kind ?? 'stock') as StudioAvatarKind;
  if (!(STUDIO_AVATAR_KINDS as readonly string[]).includes(kind)) {
    return {
      value: null,
      error: AVATAR_ERRORS.kind,
    };
  }
  const name = cleanName(src.name);
  if (!name) return { value: null, error: AVATAR_ERRORS.name };
  if (kind === 'stock') {
    if (!isStockAvatarId(src.stockId)) {
      return { value: null, error: AVATAR_ERRORS.stockId };
    }
    return {
      value: { name, kind, stockId: src.stockId, landmarks: null, consent: false },
      error: null,
    };
  }
  if (src.consent !== true) {
    return {
      value: null,
      error: AVATAR_ERRORS.consent,
    };
  }
  let landmarks: StudioAvatarLandmarks | null = null;
  if (kind === 'photo') {
    landmarks = cleanLandmarks(src.landmarks);
    if (!landmarks) {
      return {
        value: null,
        error: AVATAR_ERRORS.face,
      };
    }
  }
  return {
    value: { name, kind, stockId: null, landmarks, consent: true },
    error: null,
  };
}

/** The file's mime type without parameters, when it is one this kind of avatar may use. */
export function avatarFileMime(
  kind: StudioAvatarKind,
  raw: unknown,
): string | null {
  const plain = (typeof raw === 'string' ? raw : '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const m = MIME_ALIASES[plain] ?? plain;
  const allowed: readonly string[] =
    kind === 'photo'
      ? STUDIO_AVATAR_PHOTO_MIME_TYPES
      : kind === 'vrm'
        ? STUDIO_AVATAR_VRM_MIME_TYPES
        : [];
  return allowed.includes(m) ? m : null;
}

/** The bytes start like the file type: PNG, JPEG, WebP for a photo; binary glTF (VRM) for a model. */
export function looksLikeAvatarFile(
  kind: StudioAvatarKind,
  buf: Buffer,
): boolean {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  if (kind === 'vrm') return buf.subarray(0, 4).toString('latin1') === 'glTF';
  if (kind !== 'photo') return false;
  if (buf.subarray(0, 4).toString('hex') === '89504e47') return true; // PNG
  if (buf.subarray(0, 3).toString('hex') === 'ffd8ff') return true; // JPEG
  return (
    buf.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buf.subarray(8, 12).toString('latin1') === 'WEBP'
  );
}

/**
 * The file's real type from its first bytes (PNG, JPEG, WebP; binary glTF for a VRM), or null.
 * The bytes win over the type the browser or phone named: a photo saved as "download.jpg" may be
 * sent as image/jpg, application/octet-stream or with no type at all.
 */
export function sniffAvatarMime(kind: StudioAvatarKind, body: unknown): string | null {
  if (!Buffer.isBuffer(body) || body.length < 12) return null;
  if (kind === 'vrm') return looksLikeAvatarFile('vrm', body) ? 'model/gltf-binary' : null;
  if (kind !== 'photo') return null;
  if (body.subarray(0, 4).toString('hex') === '89504e47') return 'image/png';
  if (body.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (
    body.subarray(0, 4).toString('latin1') === 'RIFF' &&
    body.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** Why the avatar file cannot be stored, or null when it can. */
export function avatarFileProblem(
  kind: StudioAvatarKind,
  body: unknown,
  mime: string | null,
): string | null {
  if (kind === 'stock') return AVATAR_ERRORS.stockFile;
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return AVATAR_ERRORS.noFile;
  }
  if (!mime) {
    return kind === 'photo'
      ? AVATAR_ERRORS.photoType
      : AVATAR_ERRORS.vrmType;
  }
  if (kind === 'photo' && body.length > STUDIO_AVATAR_PHOTO_MAX_BYTES) {
    return AVATAR_ERRORS.photoSize;
  }
  if (kind === 'vrm' && body.length > STUDIO_AVATAR_VRM_MAX_BYTES) {
    return AVATAR_ERRORS.vrmSize;
  }
  if (!looksLikeAvatarFile(kind, body)) {
    return kind === 'photo'
      ? AVATAR_ERRORS.notPhoto
      : AVATAR_ERRORS.notVrm;
  }
  return null;
}

export function avatarFileExtension(kind: StudioAvatarKind, mime: string): string {
  if (kind === 'vrm') return 'vrm';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  return 'jpg';
}

/**
 * The avatar a video picks: a stock presenter id or a saved avatar id. null clears the choice (the
 * member's default avatar is used). Errors are English.
 */
export function cleanProjectAvatar(
  input: unknown,
): { value: StudioProjectAvatar | null; error: string | null } {
  if (input === null) return { value: null, error: null };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { value: null, error: AVATAR_ERRORS.projectNone };
  }
  const src = input as { stockId?: unknown; avatarId?: unknown };
  const hasStock = src.stockId !== undefined && src.stockId !== null;
  const hasSaved = src.avatarId !== undefined && src.avatarId !== null;
  if (hasStock && hasSaved) return { value: null, error: AVATAR_ERRORS.projectBoth };
  if (!hasStock && !hasSaved) return { value: null, error: AVATAR_ERRORS.projectNone };
  if (hasStock) {
    return isStockAvatarId(src.stockId)
      ? { value: { kind: 'stock', stockId: src.stockId }, error: null }
      : { value: null, error: AVATAR_ERRORS.stockId };
  }
  return isUuid(src.avatarId)
    ? { value: { kind: 'saved', avatarId: src.avatarId }, error: null }
    : { value: null, error: AVATAR_ERRORS.projectId };
}

/** A rename / set-default request for a voice or an avatar. `isDefault: false` is not a request. */
export function cleanItemPatch(input: unknown): {
  value: { name?: string; isDefault?: true } | null;
  error: string | null;
} {
  const src =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as { name?: unknown; isDefault?: unknown })
      : {};
  const out: { name?: string; isDefault?: true } = {};
  if (src.name !== undefined) {
    const name = cleanName(src.name);
    if (!name) return { value: null, error: AVATAR_ERRORS.nameEmpty };
    out.name = name;
  }
  if (src.isDefault !== undefined) {
    if (src.isDefault !== true) {
      return {
        value: null,
        error: AVATAR_ERRORS.defaultFalse,
      };
    }
    out.isDefault = true;
  }
  if (out.name === undefined && out.isDefault === undefined) {
    return { value: null, error: AVATAR_ERRORS.patchEmpty };
  }
  return { value: out, error: null };
}

/**
 * The row that becomes a member's default after `removedId` goes (or when none is marked): the
 * marked default if one is left, else the newest usable row, else null.
 */
export function nextDefaultId<
  T extends { id: string; isDefault: boolean; createdAt: Date | string; usable: boolean },
>(rows: readonly T[], removedId: string | null = null): string | null {
  const left = rows.filter((r) => r.id !== removedId && r.usable);
  const marked = left.find((r) => r.isDefault);
  if (marked) return marked.id;
  const newest = [...left].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )[0];
  return newest?.id ?? null;
}

/** Orders a member's list: the default first, then newest first. */
export function defaultFirst<
  T extends { isDefault: boolean; createdAt: Date | string },
>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}
