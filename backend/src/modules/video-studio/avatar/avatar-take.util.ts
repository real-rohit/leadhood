/**
 * Avatar takes: checks on an uploaded clip and its Timeline v1 A-roll entry. Pure functions.
 */

export const AVATAR_ASPECTS = ['9:16', '1:1', '16:9'] as const;
export type AvatarAspect = (typeof AVATAR_ASPECTS)[number];

export const TAKE_MIME_TYPES = ['video/webm', 'video/mp4'] as const;
export type TakeMimeType = (typeof TAKE_MIME_TYPES)[number];

/** 3 minutes is far above a reel script; it keeps a runaway recording out of storage. */
export const MAX_TAKE_MS = 180_000;
export const MAX_TAKE_BYTES = 120 * 1024 * 1024;
const FPS = 30;

export interface FaceBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ArollEntry {
  id: string;
  takeKey: string;
  srcInMs: number;
  srcOutMs: number;
  atMs: number;
  faceBox?: FaceBox;
}

export function snapToFrame(ms: number): number {
  const frame = 1000 / FPS;
  return Math.round(Math.round(ms / frame) * frame);
}

export interface TakeMeta {
  aspect: AvatarAspect;
  durationMs: number;
  mimeType: TakeMimeType;
  avatar: string;
}

const str = (v: unknown, fallback: string): string =>
  typeof v === 'string' ? v : fallback;

/** Validates the query of POST /takes. Returns an English error text, or the clean values. */
export function parseTakeMeta(
  q: Record<string, unknown>,
): { ok: true; meta: TakeMeta } | { ok: false; error: string } {
  const aspect = str(q.aspect, '');
  if (!(AVATAR_ASPECTS as readonly string[]).includes(aspect))
    return { ok: false, error: 'Aspect must be 9:16, 1:1 or 16:9.' };
  const durationMs = Number(q.durationMs);
  if (
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    durationMs > MAX_TAKE_MS
  ) {
    return {
      ok: false,
      error: 'The clip must be between 0 and 3 minutes long.',
    };
  }
  const mimeType = str(q.mimeType, 'video/webm').split(';')[0].trim();
  if (!(TAKE_MIME_TYPES as readonly string[]).includes(mimeType))
    return { ok: false, error: 'The clip must be WebM or MP4.' };
  const avatar =
    str(q.avatar, 'stock')
      .replace(/[^a-z0-9_-]/gi, '')
      .slice(0, 40) || 'stock';
  return {
    ok: true,
    meta: {
      aspect: aspect as AvatarAspect,
      durationMs: Math.round(durationMs),
      mimeType: mimeType as TakeMimeType,
      avatar,
    },
  };
}

/** First bytes of a WebM (EBML) or MP4 (`ftyp` box) file. */
export function looksLikeVideo(buf: Buffer, mimeType: TakeMimeType): boolean {
  if (buf.length < 12) return false;
  if (mimeType === 'video/webm') return buf.readUInt32BE(0) === 0x1a45dfa3;
  return buf.toString('latin1', 4, 8) === 'ftyp';
}

export function arollEntryForTake(
  takeKey: string,
  durationMs: number,
  opts: { id?: string; atMs?: number; faceBox?: FaceBox } = {},
): ArollEntry {
  return {
    id: opts.id ?? 'avatar-1',
    takeKey,
    srcInMs: 0,
    srcOutMs: snapToFrame(durationMs),
    atMs: snapToFrame(opts.atMs ?? 0),
    ...(opts.faceBox ? { faceBox: opts.faceBox } : {}),
  };
}

/** Stock presenters and background presets the server renderer has (same ids as the web picker). */
export const STOCK_AVATAR_IDS = [
  'aarav',
  'priya',
  'rohan',
  'meera',
  'kabir',
  'vikram',
] as const;
export const BACKGROUND_IDS = [
  'studio',
  'marble-white',
  'marble-dark',
  'warm',
  'navy',
  'green',
] as const;

export interface CaptionWord {
  text: string;
  startMs: number;
  endMs: number;
}

/** Timeline v1 with one avatar take as the A-roll and its words as captions (30 fps grid). */
export function timelineForTake(input: {
  takeKey: string;
  durationMs: number;
  aspect: AvatarAspect;
  words: CaptionWord[];
  faceBox?: FaceBox;
}) {
  const words = input.words
    .filter((w) => w.text.trim() && w.startMs < input.durationMs)
    .map((w) => ({
      text: w.text.trim(),
      startMs: snapToFrame(w.startMs),
      endMs: snapToFrame(Math.min(w.endMs, input.durationMs)),
    }))
    .filter((w) => w.endMs > w.startMs);
  return {
    version: 1 as const,
    aspect: input.aspect,
    fps: FPS,
    look: 'default',
    audio: {},
    aroll: [
      arollEntryForTake(input.takeKey, input.durationMs, {
        faceBox: input.faceBox,
      }),
    ],
    broll: [],
    ...(words.length ? { captions: { styleId: 'default', words } } : {}),
    overlays: [],
  };
}
