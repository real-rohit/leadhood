import {
  addDaysToKey,
  zonedDateKey,
  zonedParts,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';

export const MAX_STATUS_TIMES = 12;
export const MIN_STATUS_GAP_MINUTES = 30;
/** Plan slots and hand-added statuses together, per number per day. */
export const MAX_STATUS_PER_DAY = 20;
/** A slot not posted within this long after its time is skipped (server was down). */
export const STATUS_GRACE_MINUTES = 30;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Checks and sorts 'HH:mm' times; throws a readable message on bad input. */
export function normalizeStatusTimes(times: unknown): string[] {
  if (!Array.isArray(times))
    throw new Error('times must be a list like ["10:00", "18:30"]');
  const clean = [...new Set(times.map((t) => String(t).trim()))];
  for (const t of clean) {
    if (!TIME_RE.test(t))
      throw new Error(`"${t}" is not a time — use HH:mm, e.g. 09:30`);
  }
  clean.sort();
  if (clean.length > MAX_STATUS_TIMES) {
    throw new Error(`At most ${MAX_STATUS_TIMES} statuses a day`);
  }
  const minutes = clean.map(
    (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)),
  );
  for (let i = 1; i < minutes.length; i++) {
    if (minutes[i] - minutes[i - 1] < MIN_STATUS_GAP_MINUTES) {
      throw new Error(
        `Keep at least ${MIN_STATUS_GAP_MINUTES} minutes between statuses (${clean[i - 1]} and ${clean[i]})`,
      );
    }
  }
  return clean;
}

export function normalizeStatusDays(days: unknown): number[] {
  if (!Array.isArray(days))
    throw new Error('days must be a list of 0 (Sunday) to 6 (Saturday)');
  const nums = days.map(Number);
  if (nums.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    throw new Error('days must be numbers from 0 (Sunday) to 6 (Saturday)');
  }
  return [...new Set(nums)].sort();
}

export interface PlanSlot {
  slotKey: string;
  at: Date;
}

/**
 * The plan's slots for today and tomorrow (plan wall time) that are still ahead of `now`.
 * slotKey = 'YYYY-MM-DD HH:mm', unique per plan, so re-running never doubles a slot.
 */
export function upcomingPlanSlots(
  plan: { times: string[]; days: number[] },
  timeZone: string,
  now = new Date(),
): PlanSlot[] {
  const today = zonedDateKey(now, timeZone);
  const out: PlanSlot[] = [];
  for (const key of [today, addDaysToKey(today, 1)]) {
    const [y, m, d] = key.split('-').map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (!plan.days.includes(weekday)) continue;
    for (const time of plan.times) {
      const [hh, mm] = time.split(':').map(Number);
      const at = zonedWallToUtc(y, m, d, hh, mm, timeZone);
      if (at.getTime() > now.getTime())
        out.push({ slotKey: `${key} ${time}`, at });
    }
  }
  return out;
}

/** 'YYYY-MM-DD' day of an instant in a zone (used for the per-day cap). */
export function statusDayKey(at: Date, timeZone: string): string {
  const p = zonedParts(at, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Caption for a library item according to the plan's caption mode. */
export function captionFor(
  mode: 'none' | 'name' | 'description',
  material: { name?: string | null; description?: string | null },
): string | undefined {
  if (mode === 'none') return undefined;
  const text =
    mode === 'name'
      ? material.name
      : material.description?.trim() || material.name;
  // A captioned HeyGen copy is named "<title> (captions)" and a studio video "<title> (9:16)" in
  // the library; viewers see the title.
  const t = (text || '')
    .trim()
    .replace(/\s*\(captions\)$/i, '')
    .replace(/\s*\((?:9:16|1:1|16:9)\)$/, '');
  return t ? t.slice(0, 700) : undefined;
}

/**
 * Library tags of videos where someone speaks a script: HeyGen avatar videos ('heygen') and
 * AI + Human Video Studio videos ('studio'). Status treats both the same way: a fresh one takes
 * the next slot, and it is captioned with its title, because its description is not a caption
 * (a HeyGen description is the whole script).
 */
export const SPOKEN_VIDEO_TAGS: readonly string[] = ['heygen', 'studio'];

export function isSpokenVideo(
  tags: readonly string[] | null | undefined,
): boolean {
  return (tags ?? []).some((t) => SPOKEN_VIDEO_TAGS.includes(t));
}

/** The caption mode to use for one library item: a spoken video never uses its description. */
export function captionModeFor<M extends 'none' | 'name' | 'description'>(
  mode: M | null | undefined,
  tags: readonly string[] | null | undefined,
): M | 'name' | null | undefined {
  return mode === 'description' && isSpokenVideo(tags) ? 'name' : mode;
}

// ---------------------------------------------------------------- new stock

/** Tag on the auto-made video of a newly added product. */
export const NEW_STOCK_TAG = 'new-stock';
/** A product counts as new stock for this long after it was added (and its video is fresh as long). */
export const NEW_STOCK_WINDOW_HOURS = 48;

/** Tag that ties a new-stock video to its product's category (plans can limit categories). */
export function newStockCategoryTag(categoryId: string): string {
  return `category:${categoryId}`;
}

/** "Statuario (Italian Marble - Block 8/1677)" → "Statuario": the block part is stock-keeping detail. */
export function cleanProductName(name: string): string {
  const cleaned = name.replace(/\s*\([^()]*\bblock\b[^()]*\)\s*$/i, '').trim();
  return cleaned || name.trim();
}

/**
 * Short spec line from a product description written as "Key: value" lines, e.g.
 * "Thickness: 18 mm\nTotal Slabs: 56" → "18 mm | 56 slabs". Empty when nothing is known.
 */
export function newStockDetails(
  description: string | null | undefined,
): string {
  const values = new Map<string, string>();
  for (const line of (description || '').split(/\r?\n/)) {
    const m = line.match(/^\s*([^:]{2,40}):\s*(.+?)\s*$/);
    if (m) values.set(m[1].trim().toLowerCase(), m[2]);
  }
  const find = (re: RegExp) =>
    [...values.entries()].find(
      ([k, v]) => re.test(k) && !/^n\/?a$/i.test(v),
    )?.[1];
  const parts: string[] = [];
  const thickness = find(/^thickness$/);
  if (thickness)
    parts.push(/^\d+$/.test(thickness) ? `${thickness} mm` : thickness);
  const slabs = find(/^total slabs\b/);
  if (slabs && /^\d+$/.test(slabs)) parts.push(`${slabs} slabs`);
  return parts.join(' | ');
}

/**
 * Status caption (the video's library name) for a new-stock video. The owner's own wording may
 * use {name}, {category} and {details}; without it a plain English caption is used.
 */
export function newStockCaption(
  template: string | null | undefined,
  product: { name: string; category?: string | null; details?: string },
): string {
  const name = cleanProductName(product.name);
  const category = product.category?.trim() || '';
  const details = product.details?.trim() || '';
  let text: string;
  if (template?.trim()) {
    text = template
      .replace(/\{name\}/g, name)
      .replace(/\{category\}/g, category)
      .replace(/\{details\}/g, details);
  } else {
    text = `New stock: ${name}${category ? ` – ${category}` : ''}${details ? ` | ${details}` : ''} | Reply "RATE" for the price`;
  }
  // Placeholders with no value leave stray separators behind.
  text = text
    .replace(/\s*\|\s*(?=\||$)/g, ' ')
    .replace(/\s+–\s*(?=\||$)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return text.slice(0, 255);
}

// ---------------------------------------------------------------- HeyGen video + captioned copy

export interface HeygenCandidate {
  id: string;
  createdAt: Date;
}

/** A caption job (marketing_videos, template heygen_captions) as the Status pick needs it. */
export interface CaptionCopy {
  /** The copy's own Marketing Material (set when done). */
  materialId: string | null;
  /** The HeyGen video's Marketing Material the copy was made from. */
  sourceMaterialId: string;
  status: 'queued' | 'rendering' | 'done' | 'failed';
  createdAt: Date;
}

/** An original younger than this, with a caption job still running, waits for its copy. */
export const CAPTION_WAIT_MS = 15 * 60 * 1000;

/**
 * Which fresh HeyGen video a Status slot posts. An original and its captioned copy count as ONE
 * video: the copy is preferred, the original is never posted next to it, and once either was
 * posted on this number the pair is done. A young original whose copy is still being made is
 * skipped for now (the slot falls back to photos); a failed or missing copy posts the original.
 * `candidates` are the recent heygen-tagged materials, oldest first.
 */
export function pickHeygenVideo(
  candidates: HeygenCandidate[],
  copies: CaptionCopy[],
  postedMaterialIds: Set<string>,
  now: Date = new Date(),
): string | null {
  const copyRoot = new Map<string, string>(); // copy material → source material
  for (const c of copies)
    if (c.materialId) copyRoot.set(c.materialId, c.sourceMaterialId);
  const groups = new Map<string, HeygenCandidate[]>();
  for (const m of candidates) {
    const root = copyRoot.get(m.id) ?? m.id;
    groups.set(root, [...(groups.get(root) ?? []), m]);
  }
  for (const [root, members] of groups) {
    const family = new Set<string>([root]);
    for (const c of copies)
      if (c.sourceMaterialId === root && c.materialId) family.add(c.materialId);
    if ([...family].some((id) => postedMaterialIds.has(id))) continue;
    const memberCopies = members
      .filter((m) => m.id !== root)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    if (memberCopies.length) return memberCopies[0].id;
    const original = members.find((m) => m.id === root);
    if (!original) continue;
    const making = copies.some(
      (c) =>
        c.sourceMaterialId === root &&
        (c.status === 'queued' || c.status === 'rendering'),
    );
    if (
      making &&
      now.getTime() - original.createdAt.getTime() < CAPTION_WAIT_MS
    )
      continue;
    return original.id;
  }
  return null;
}
