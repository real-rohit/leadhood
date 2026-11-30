/** Speaking pace used for the length estimate (words per second, Hindi and English alike). */
export const WORDS_PER_SECOND = 2.5;
export const MAX_SCRIPT_CHARS = 5000;
export const HEYGEN_ASPECTS = ['9:16', '16:9', '1:1'] as const;
export type HeygenAspect = (typeof HEYGEN_ASPECTS)[number];

/** Rough spoken length of a script in seconds (at least 3). */
export function estimateSeconds(script: string): number {
  const words = script.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(3, Math.ceil(words / WORDS_PER_SECOND));
}

/**
 * Builds tool arguments that match the tool's own schema: for each wanted value, use the first
 * alias the schema lists (or the first alias when there is no schema), skip empty values, and
 * fill required single-value fields (e.g. `type: "avatar"`) the schema pins with const/enum.
 */
export function buildToolArgs(
  schema: Record<string, any> | null,
  wanted: Array<{ aliases: string[]; value: unknown }>,
): Record<string, unknown> {
  const props: Record<string, any> = { ...((schema?.properties as Record<string, any>) ?? {}) };
  // Schemas that wrap their fields in oneOf / anyOf / allOf still list them per variant.
  for (const key of ['oneOf', 'anyOf', 'allOf']) {
    for (const v of (schema?.[key] as any[] | undefined) ?? []) {
      for (const [k, p] of Object.entries((v?.properties as Record<string, any>) ?? {})) props[k] ??= p;
    }
  }
  const hasProps = Object.keys(props).length > 0;
  // avatar_id, avatarId and AvatarID are the same field to us.
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const propByNorm = new Map(Object.keys(props).map((k) => [norm(k), k]));
  const out: Record<string, unknown> = {};
  for (const { aliases, value } of wanted) {
    if (value === undefined || value === null || value === '') continue;
    let name: string | undefined;
    if (!hasProps) name = aliases[0];
    else {
      const hit = aliases.map((a) => propByNorm.get(norm(a))).find(Boolean);
      name = hit;
    }
    if (name) out[name] = value;
  }
  const pin = (req: string, p: any) => {
    if (req in out) return;
    if (p && 'const' in p) out[req] = p.const;
    else if (p && Array.isArray(p.enum) && p.enum.length === 1) out[req] = p.enum[0];
  };
  for (const req of (schema?.required as string[] | undefined) ?? []) pin(req, props[req]);
  // A oneOf variant (e.g. `type: "avatar"` for a custom avatar) that holds a field we filled
  // gets its pinned required fields too.
  for (const key of ['oneOf', 'anyOf']) {
    for (const v of (schema?.[key] as any[] | undefined) ?? []) {
      const vp = (v?.properties as Record<string, any>) ?? {};
      if (!Object.keys(vp).some((k) => k in out && !('const' in (vp[k] ?? {})))) continue;
      for (const req of (v?.required as string[] | undefined) ?? []) pin(req, vp[req]);
    }
  }
  return out;
}

/** First string found at any of these paths in a tool result. */
export function pickString(obj: any, paths: string[]): string | null {
  for (const path of paths) {
    let cur = obj;
    for (const key of path.split('.')) cur = cur && typeof cur === 'object' ? cur[key] : undefined;
    if (typeof cur === 'string' && cur) return cur;
  }
  return null;
}

/** The list inside a tool result, whether it is the result itself or under data/items/looks/voices. */
export function pickList(obj: any, keys: string[] = ['data', 'items', 'results']): any[] {
  if (Array.isArray(obj)) return obj;
  for (const k of keys) if (obj && Array.isArray(obj[k])) return obj[k];
  return [];
}

export type HeygenVideoState = 'pending' | 'processing' | 'completed' | 'failed' | 'unknown';

export function videoState(status: unknown): HeygenVideoState {
  const s = String(status || '').toLowerCase();
  if (s === 'completed' || s === 'done' || s === 'success') return 'completed';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'processing' || s === 'rendering') return 'processing';
  if (s === 'pending' || s === 'waiting' || s === 'queued') return 'pending';
  return 'unknown';
}

/** Remaining HeyGen credits from get_current_user, whatever the billing type. */
export function remainingCredits(user: any): { unit: 'credits' | 'usd'; value: number | null } | null {
  if (!user || typeof user !== 'object') return null;
  const type = user.billing_type;
  if (type === 'subscription') {
    const v = user.subscription?.credits?.premium_credits?.remaining;
    return { unit: 'credits', value: typeof v === 'number' ? v : null };
  }
  if (type === 'wallet') {
    const v = user.wallet?.remaining_balance;
    return { unit: user.wallet?.currency === 'usd' ? 'usd' : 'credits', value: typeof v === 'number' ? v : null };
  }
  if (type === 'usage_based') {
    const v = user.usage_based?.remaining_credits;
    return { unit: 'credits', value: typeof v === 'number' ? v : null };
  }
  return null;
}

// ---------------------------------------------------------------- photo avatars

/** HeyGen photo avatars take a PNG or JPEG portrait. */
export const PHOTO_AVATAR_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };
export const MAX_PHOTO_AVATAR_BYTES = 10 * 1024 * 1024;
/**
 * HeyGen wants a shorter side of at least this. A smaller photo (a WhatsApp-forwarded portrait is
 * often about 360 × 640) is enlarged to it on upload instead of refused. 1000 px and up is sharp.
 */
export const PHOTO_AVATAR_MIN_PX = 512;
/** Below this there is too little face to enlarge: refused. */
export const PHOTO_AVATAR_FLOOR_PX = 256;
export const PHOTO_AVATAR_GOOD_PX = 1000;

/** Width and height read from a PNG or JPEG header (null when the bytes are not one). */
export function imageSize(buf: Buffer): { mime: 'image/png' | 'image/jpeg'; width: number; height: number } | null {
  if (!buf || buf.length < 24) return null;
  // PNG: signature, then the IHDR chunk holds width and height.
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    return { mime: 'image/png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: walk the segments to the first start-of-frame marker.
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (sof) return { mime: 'image/jpeg', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      if (len < 2) return null;
      i += 2 + len;
    }
  }
  return null;
}

/**
 * Checks a photo for a HeyGen photo avatar. Returns the error to show (fixed English sentences),
 * or the image type and size.
 */
export function checkPhotoAvatar(
  buf: Buffer | null,
):
  | { error: string }
  | { mime: 'image/png' | 'image/jpeg'; ext: string; width: number; height: number; sharp: boolean; enlarge: boolean } {
  if (!buf?.length) return { error: 'Upload the photo first' };
  if (buf.length > MAX_PHOTO_AVATAR_BYTES) return { error: 'The photo must be under 10 MB' };
  const size = imageSize(buf);
  if (!size) return { error: 'Upload a JPEG or PNG photo' };
  const short = Math.min(size.width, size.height);
  if (short < PHOTO_AVATAR_FLOOR_PX) {
    return { error: 'The photo is too small. Use a photo at least 256 pixels on the shorter side' };
  }
  return {
    ...size,
    ext: PHOTO_AVATAR_TYPES[size.mime],
    sharp: short >= PHOTO_AVATAR_GOOD_PX,
    enlarge: short < PHOTO_AVATAR_MIN_PX,
  };
}

export type AvatarTrainingState = 'processing' | 'pending_consent' | 'completed' | 'failed';

/** HeyGen avatar look/group status → ours (processing, pending_consent, completed, failed). */
export function avatarTrainingState(status: unknown): AvatarTrainingState {
  const s = String(status || '').toLowerCase();
  if (['completed', 'complete', 'ready', 'done', 'success'].includes(s)) return 'completed';
  if (['failed', 'error', 'training_failed', 'moderation_failed'].includes(s)) return 'failed';
  if (s === 'pending_consent') return 'pending_consent';
  return 'processing';
}

/** Look id and group id from a create_photo_avatar answer (v3 shape or older ones). */
export function photoAvatarIds(created: any): { lookId: string | null; groupId: string | null } {
  const lookId =
    pickString(created, [
      'data.avatar_item.id', 'avatar_item.id', 'data.look_id', 'look_id', 'data.avatar_id', 'avatar_id',
      'data.looks.0.id', 'looks.0.id', 'data.look_ids.0', 'look_ids.0',
    ]) ?? null;
  const groupId =
    pickString(created, [
      'data.avatar_group.id', 'avatar_group.id', 'data.avatar_group_id', 'avatar_group_id', 'data.group_id', 'group_id',
      'data.avatar_item.group_id', 'avatar_item.group_id',
    ]) ?? null;
  return { lookId, groupId };
}

/**
 * Same avatar name, ignoring case, spaces and HeyGen's look suffix (" -- 1", "-2"): a twin made by
 * hand in the HeyGen app under the name shown in Leadhood.
 */
export function sameTwinName(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) =>
    String(v ?? '')
      .toLowerCase()
      .replace(/\s*-+\s*\d+\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  const x = norm(a);
  return !!x && x === norm(b);
}
