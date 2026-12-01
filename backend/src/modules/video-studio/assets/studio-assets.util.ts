import type {
  StudioBrollSlot,
  StudioExtraAssetInfo,
  StudioFocusBox,
  StudioPoint,
  StudioScript,
} from '../studio.types.js';

/**
 * The person's own pictures and clips in a video (brief "extra assets"): what files are allowed,
 * how the AI's placement (which line, which part to show, where to click) is cleaned, and how
 * it becomes B-roll slots. Pure helpers; the service stores files and calls the AI.
 */

/** MP4 / MOV / WebM by their first bytes. */
export function videoMimeOf(buf: Buffer): 'video/mp4' | 'video/quicktime' | 'video/webm' | null {
  if (buf.length >= 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('latin1');
    return brand.startsWith('qt') ? 'video/quicktime' : 'video/mp4';
  }
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return 'video/webm';
  return null;
}

/** Most own files one video can have. */
/** Own pictures / clips one video may have (a long explainer needs many screens). */
export const MAX_PROJECT_ASSETS = 40;
export const ASSET_PHOTO_MAX_BYTES = 15 * 1024 * 1024;
export const ASSET_VIDEO_MAX_BYTES = 140 * 1024 * 1024;
export const MAX_ASSET_NOTE_CHARS = 300;
/** Smallest focus box (share of the side), so a zoom never turns into a few blurry pixels. */
export const MIN_FOCUS_SIDE = 0.12;

const KEY = /^(studio|products)\/[0-9a-f-]{36}\/[A-Za-z0-9._\/-]{1,400}$/;

/** A storage key that can be an own asset (ownership is checked again where it is used). */
export function isAssetKeyLike(v: unknown): v is string {
  return typeof v === 'string' && KEY.test(v) && !v.includes('..') && !v.includes('//');
}

/** Storage key for a new own file of a project. */
export function assetStorageKey(orgId: string, projectId: string, id: string, ext: string): string {
  return `studio/${orgId}/assets/${projectId}/${id}.${ext}`;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/**
 * A focus box from the AI or a person: {x,y,w,h} or [x,y,w,h], shares 0..1 (percent 0..100 is
 * read as shares too). Clipped to the picture, at least MIN_FOCUS_SIDE on each side; the whole
 * picture (or nonsense) is null.
 */
export function cleanFocus(raw: unknown): StudioFocusBox | null {
  const arr = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [
    (raw as any).x, (raw as any).y, (raw as any).w ?? (raw as any).width, (raw as any).h ?? (raw as any).height,
  ] : null;
  if (!arr || arr.length < 4) return null;
  let [x, y, w, h] = arr.slice(0, 4).map(num);
  if (x === null || y === null || w === null || h === null) return null;
  if (Math.max(x, y, w, h) > 1.0001) [x, y, w, h] = [x / 100, y / 100, w / 100, h / 100];
  if (w <= 0 || h <= 0) return null;
  x = clamp01(x);
  y = clamp01(y);
  w = Math.max(MIN_FOCUS_SIDE, Math.min(1, w));
  h = Math.max(MIN_FOCUS_SIDE, Math.min(1, h));
  if (x + w > 1) x = Math.max(0, 1 - w);
  if (y + h > 1) y = Math.max(0, 1 - h);
  if (w > 0.97 && h > 0.97) return null;
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}

/** A click point {x,y} / [x,y], shares 0..1 (or percent); null when missing. */
export function cleanPoint(raw: unknown): StudioPoint | null {
  const arr = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [(raw as any).x, (raw as any).y] : null;
  if (!arr || arr.length < 2) return null;
  let [x, y] = arr.slice(0, 2).map(num);
  if (x === null || y === null) return null;
  if (Math.max(x, y) > 1.0001) [x, y] = [x / 100, y / 100];
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { x: r(x), y: r(y) };
}

/** A click point only counts inside the shown part (else the cursor would point off screen). */
export function pointInFocus(point: StudioPoint | null, focus: StudioFocusBox | null): StudioPoint | null {
  if (!point) return null;
  if (!focus) return point;
  const inside =
    point.x >= focus.x && point.x <= focus.x + focus.w && point.y >= focus.y && point.y <= focus.y + focus.h;
  return inside ? point : null;
}

export function cleanAssetNote(v: unknown): string | null {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_ASSET_NOTE_CHARS) : '';
  return t || null;
}

/** The kind of B-roll an own file becomes. */
export function ownAssetKind(info: Pick<StudioExtraAssetInfo, 'kind'> | null | undefined, key: string) {
  const video = info ? info.kind === 'video' : /\.(mp4|mov|webm|m4v)$/i.test(key);
  return video ? ('product_video' as const) : ('product_photo' as const);
}

/** The AI's answer for placing own files (see ASSET_PLACE_SCHEMA). */
export interface RawAssetPlacement {
  lineId?: unknown;
  asset?: unknown;
  focus?: unknown;
  pointer?: unknown;
  description?: unknown;
}

export interface AssetPlacement {
  lineId: string;
  assetKey: string;
  focus: StudioFocusBox | null;
  pointer: StudioPoint | null;
  description: string;
}

export const ASSET_PLACE_SCHEMA = {
  type: 'object',
  properties: {
    placements: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          lineId: { type: 'string', description: 'The script line this file is shown over, e.g. "l3".' },
          asset: { type: 'string', description: 'The file label, e.g. "A2".' },
          focus: {
            type: 'array',
            items: { type: 'number' },
            description:
              'The part to show large: [x, y, width, height] as shares 0..1 of the picture. Leave out to show all of it.',
          },
          pointer: {
            type: 'array',
            items: { type: 'number' },
            description:
              'Optional: the button or field a cursor should click, [x, y] shares 0..1 of the whole picture. Only for app / screen pictures, and only inside the focus.',
          },
          description: { type: 'string', description: 'What the viewer sees, in a few words.' },
        },
        required: ['lineId', 'asset'],
      },
    },
  },
  required: ['placements'],
} as const;

/**
 * The AI's placements, cleaned: real lines and files only, one file per line, each file used at
 * most `maxUsesPerAsset` times (a file can carry two lines with two different focus boxes).
 */
export function cleanPlacements(
  raw: unknown,
  lineIds: string[],
  refs: Record<string, string>,
  maxUsesPerAsset = 3,
): AssetPlacement[] {
  const list = Array.isArray((raw as any)?.placements) ? (raw as any).placements : Array.isArray(raw) ? raw : [];
  const lines = new Set(lineIds);
  const used = new Map<string, number>();
  const taken = new Set<string>();
  const out: AssetPlacement[] = [];
  for (const p of list as RawAssetPlacement[]) {
    if (!p || typeof p !== 'object') continue;
    const lineId = typeof p.lineId === 'string' ? p.lineId.trim() : '';
    const ref = typeof p.asset === 'string' ? p.asset.trim().toUpperCase() : '';
    const assetKey = refs[ref];
    if (!lines.has(lineId) || taken.has(lineId) || !assetKey) continue;
    if ((used.get(assetKey) ?? 0) >= maxUsesPerAsset) continue;
    const focus = cleanFocus(p.focus);
    out.push({
      lineId,
      assetKey,
      focus,
      pointer: pointInFocus(cleanPoint(p.pointer), focus),
      description:
        typeof p.description === 'string' ? p.description.replace(/\s+/g, ' ').trim().slice(0, 300) : '',
    });
    taken.add(lineId);
    used.set(assetKey, (used.get(assetKey) ?? 0) + 1);
  }
  const order = new Map(lineIds.map((id, i) => [id, i]));
  return out.sort((a, b) => order.get(a.lineId)! - order.get(b.lineId)!);
}

/**
 * Without the AI (dry run, or the AI did not answer): files in the order given, over the body
 * lines spread evenly (never the hook or the call to action when there are enough lines).
 */
export function evenPlacements(script: Pick<StudioScript, 'lines'>, keys: string[]): AssetPlacement[] {
  const lines = script.lines ?? [];
  if (!lines.length || !keys.length) return [];
  const body = lines.length > 2 ? lines.slice(1, -1) : lines;
  const n = Math.min(keys.length, body.length);
  const out: AssetPlacement[] = [];
  for (let i = 0; i < n; i++) {
    const line = body[Math.floor((i * body.length) / n)];
    out.push({ lineId: line.id, assetKey: keys[i], focus: null, pointer: null, description: line.text.slice(0, 300) });
  }
  return out;
}

/**
 * The script with own files put on their lines: a placed line's slot becomes the own file
 * (keeping its id, so made clips elsewhere stay), a line without a slot gets one `a_<lineId>`.
 * Slots of own files no longer placed are taken off.
 */
export function applyPlacements(
  script: StudioScript,
  placements: AssetPlacement[],
  info: Record<string, StudioExtraAssetInfo> = {},
): StudioScript {
  const byLine = new Map(placements.map((p) => [p.lineId, p]));
  const slots: StudioBrollSlot[] = [];
  const done = new Set<string>();
  for (const s of script.brollSlots ?? []) {
    const p = byLine.get(s.lineId);
    if (p && !done.has(s.lineId)) {
      slots.push(ownSlot(s.id, p, info, s));
      done.add(s.lineId);
    } else if (!s.assetKey) {
      slots.push(s);
    }
  }
  for (const p of placements) {
    if (done.has(p.lineId)) continue;
    slots.push(ownSlot(`a_${p.lineId}`.slice(0, 60), p, info));
    done.add(p.lineId);
  }
  const order = new Map((script.lines ?? []).map((l, i) => [l.id, i]));
  slots.sort((a, b) => (order.get(a.lineId) ?? 1e9) - (order.get(b.lineId) ?? 1e9));
  return { ...script, brollSlots: slots };
}

function ownSlot(
  id: string,
  p: AssetPlacement,
  info: Record<string, StudioExtraAssetInfo>,
  was?: StudioBrollSlot,
): StudioBrollSlot {
  return {
    id,
    lineId: p.lineId,
    kind: ownAssetKind(info[p.assetKey], p.assetKey),
    description: p.description || was?.description || '',
    productId: null,
    startPct: 0,
    endPct: 1,
    assetKey: p.assetKey,
    ...(p.focus ? { focus: p.focus } : {}),
    ...(p.pointer ? { pointer: p.pointer } : {}),
  };
}

/** The prompt that asks Claude to place the files (it sees the pictures, in label order). */
export function assetPlacePrompt(input: {
  lines: Array<{ id: string; text: string; role?: string }>;
  assets: Array<{ ref: string; kind: 'image' | 'video'; note?: string | null; width?: number | null; height?: number | null }>;
  language?: string;
}): { system: string; prompt: string } {
  const system = [
    'You are a video editor. The person gave their own pictures and clips (app screens, product shots, photos) for a short social video.',
    'You see each file (a clip as one frame), in the order of the labels below.',
    'Put each file on the script line it explains best. A file can carry up to 3 lines when it shows several things (give each its own focus). Do not force a file onto a line it does not fit.',
    'focus: the part to show large so it can be read on a phone, [x, y, width, height] as shares 0..1. For an app or web screen, frame the exact panel, button or field the line talks about, not the whole screen; keep text readable (not smaller than about a quarter of the screen width). For a photo, leave focus out unless one part matters.',
    'pointer: only for app / screen pictures when the line says to tap, click, type or pick something: the centre of that control, [x, y] shares of the whole picture, inside the focus. Otherwise leave it out.',
    'Never invent a file label or a line id.',
  ].join('\n');
  const files = input.assets
    .map(
      (a) =>
        `${a.ref}: ${a.kind === 'video' ? 'video clip' : 'picture'}${a.width && a.height ? ` ${a.width}x${a.height}` : ''}${a.note ? ` - ${a.note}` : ''}`,
    )
    .join('\n');
  const lines = input.lines.map((l) => `${l.id}${l.role ? ` (${l.role})` : ''}: ${l.text}`).join('\n');
  const prompt = `Files:\n${files}\n\nScript lines:\n${lines}\n\nReturn the placements.`;
  return { system, prompt };
}

/** Scene kinds an AI makes (not the person's own files). */
const AI_SCENE_KINDS = new Set(['ai_image', 'ai_video', 'stock']);

/**
 * "Scenes: upload" means the person's own pictures and clips only. The AI script writer is told
 * so, but may still plan an AI picture for a line: such a slot shows the nearest own file instead
 * (the one before, else the one after; shown whole, no click), or is dropped when there is none.
 */
export function onlyOwnScenes(script: StudioScript, info: Record<string, StudioExtraAssetInfo> = {}): StudioScript {
  const slots = script.brollSlots ?? [];
  if (!slots.some((s) => AI_SCENE_KINDS.has(s.kind) && !s.assetKey)) return script;
  const order = new Map((script.lines ?? []).map((l, i) => [l.id, i]));
  const own = slots
    .filter((s) => s.assetKey)
    .sort((a, b) => (order.get(a.lineId) ?? 0) - (order.get(b.lineId) ?? 0));
  const out: StudioBrollSlot[] = [];
  for (const s of slots) {
    if (!AI_SCENE_KINDS.has(s.kind) || s.assetKey) {
      out.push(s);
      continue;
    }
    const at = order.get(s.lineId) ?? 0;
    const before = [...own].reverse().find((o) => (order.get(o.lineId) ?? 0) < at);
    const after = own.find((o) => (order.get(o.lineId) ?? 0) > at);
    const pick = before ?? after;
    if (!pick?.assetKey) continue;
    out.push({
      id: s.id,
      lineId: s.lineId,
      kind: ownAssetKind(info[pick.assetKey], pick.assetKey),
      description: pick.description || s.description,
      productId: null,
      startPct: 0,
      endPct: 1,
      assetKey: pick.assetKey,
    });
  }
  return { ...script, brollSlots: out };
}
