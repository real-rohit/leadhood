/**
 * Pure rules of the saved avatars (no React, no network): which avatar a video opens with, the
 * member's list order and the per-member limit. The server checks the same rules.
 */
import type {
  StudioAvatarKind,
  StudioAvatarLandmarks,
  StudioProjectAvatar,
  StudioSavedAvatar,
} from '@/services/video-studio.service';

export const STUDIO_AVATARS_KEY = ['video-studio', 'avatars'] as const;
/** The stock presenter a video opens with when nothing is picked and the member saved none. */
export const STUDIO_FALLBACK_STOCK_AVATAR = 'aarav';

export type StudioAvatarPick = { kind: 'stock'; stockId: string } | { kind: 'saved'; avatar: StudioSavedAvatar };

/**
 * The avatar a video opens with: the video's own pick when it is still there (a ready saved
 * avatar, or a stock presenter), else the member's default saved avatar, else the stock fallback.
 */
export function initialAvatarPick(
  projectAvatar: StudioProjectAvatar | null | undefined,
  saved: readonly StudioSavedAvatar[],
  myId: string | null | undefined,
): StudioAvatarPick {
  if (projectAvatar?.kind === 'stock' && projectAvatar.stockId) {
    return { kind: 'stock', stockId: projectAvatar.stockId };
  }
  if (projectAvatar?.kind === 'saved') {
    const found = saved.find((a) => a.id === projectAvatar.avatarId && a.ready);
    if (found) return { kind: 'saved', avatar: found };
  }
  const mine = saved.find((a) => a.userId === myId && a.isDefault && a.ready);
  if (mine) return { kind: 'saved', avatar: mine };
  return { kind: 'stock', stockId: STUDIO_FALLBACK_STOCK_AVATAR };
}

/** The member's own avatars, default first then newest first; the team's ready ones apart. */
export function splitAvatars(
  saved: readonly StudioSavedAvatar[],
  myId: string | null | undefined,
): { mine: StudioSavedAvatar[]; team: StudioSavedAvatar[] } {
  const mine = saved
    .filter((a) => a.userId === myId)
    .sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  const team = saved.filter((a) => a.userId !== myId && a.ready);
  return { mine, team };
}

// ---------------------------------------------------------------- "Add an avatar" checks

/** Same limits as the server (studio-avatar.util.ts). */
export const AVATAR_PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const AVATAR_VRM_MAX_BYTES = 40 * 1024 * 1024;
const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const TYPE_ALIASES: Record<string, string> = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/x-png': 'image/png' };
const PHOTO_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', webp: 'image/webp' };

/** What is still missing before an avatar can be saved, in the order the person fixes it. */
export type AvatarAddProblem = 'name' | 'file' | 'fileType' | 'fileSize' | 'face' | 'consent';

export interface AvatarAddFile {
  name: string;
  type: string;
  size: number;
}

/**
 * The photo's upload type: the browser's type (with the names some phones use), else the file's
 * extension; null when it is not a PNG, JPEG or WebP (e.g. an iPhone HEIC photo).
 */
export function avatarPhotoMime(file: Pick<AvatarAddFile, 'name' | 'type'>): string | null {
  const raw = (file.type || '').toLowerCase();
  const type = TYPE_ALIASES[raw] ?? raw;
  if (PHOTO_TYPES.includes(type)) return type;
  if (type && type !== 'application/octet-stream') return null;
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  return PHOTO_EXT[ext] ?? null;
}

/** Why this file cannot be a photo / VRM avatar, or null. */
export function avatarFileCheck(kind: StudioAvatarKind, file: AvatarAddFile): 'fileType' | 'fileSize' | null {
  if (kind === 'photo') {
    if (!avatarPhotoMime(file)) return 'fileType';
    return file.size > AVATAR_PHOTO_MAX_BYTES ? 'fileSize' : null;
  }
  if (kind === 'vrm') {
    if (!/\.(vrm|glb)$/i.test(file.name)) return 'fileType';
    return file.size > AVATAR_VRM_MAX_BYTES ? 'fileSize' : null;
  }
  return null;
}

/**
 * The first thing the "Add an avatar" dialog still needs, or null when Save may go ahead. The dialog
 * shows it next to the field instead of leaving the Save button greyed out without a reason.
 */
export function avatarAddProblem(v: {
  kind: StudioAvatarKind;
  name: string;
  file: AvatarAddFile | null;
  hasFace: boolean;
  consent: boolean;
}): AvatarAddProblem | null {
  if (!v.name.trim()) return 'name';
  if (v.kind === 'stock') return null;
  if (!v.file) return 'file';
  const fileProblem = avatarFileCheck(v.kind, v.file);
  if (fileProblem) return fileProblem;
  if (v.kind === 'photo' && !v.hasFace) return 'face';
  if (!v.consent) return 'consent';
  return null;
}

/**
 * Face points the server accepts: on the photo (a face at the edge, or a click beside the photo,
 * can land a little outside it) and a mouth wider than zero.
 */
export function clampLandmarks(
  lm: StudioAvatarLandmarks,
  size?: { width: number; height: number } | null,
): StudioAvatarLandmarks {
  const w = size && size.width > 0 ? size.width : Infinity;
  const h = size && size.height > 0 ? size.height : Infinity;
  const pt = (p: { x: number; y: number }) => ({
    x: Math.min(Math.max(0, Number(p.x) || 0), w),
    y: Math.min(Math.max(0, Number(p.y) || 0), h),
  });
  const leftEye = pt(lm.leftEye);
  const rightEye = pt(lm.rightEye);
  const eyeDist = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
  const mouthWidth = Number(lm.mouthWidth) > 0 ? Number(lm.mouthWidth) : Math.max(1, eyeDist * 0.8);
  return { leftEye, rightEye, mouth: pt(lm.mouth), mouthWidth: Math.max(1, mouthWidth) };
}

/** The body of PUT /projects/:id/avatar for a pick (a saved avatar wins over its stock id). */
export function projectAvatarBody(pick: { savedId?: string | null; stockId?: string | null }):
  | { avatarId: string }
  | { stockId: string }
  | null {
  if (pick.savedId) return { avatarId: pick.savedId };
  if (pick.stockId) return { stockId: pick.stockId };
  return null;
}
