/**
 * Pure helpers for the Studio review screens: comment threads and numbers, edit ops in plain
 * words, credit totals and which primary button shows now. No React; tests import these.
 */
import type {
  StudioComment,
  StudioPlanItem,
  StudioReviewOp,
  StudioReviewTrack,
  StudioVersion,
} from '../../../../services/video-studio-review.service';

/* ---------------------------------- threads --------------------------------- */

export interface CommentThread {
  root: StudioComment;
  replies: StudioComment[];
  /** 1, 2, 3 … in time order (what the marker and pin show). */
  number: number;
}

/** Top-level comments in time order, each with its replies (oldest first). Orphan replies become roots. */
export function threadsOf(comments: StudioComment[]): CommentThread[] {
  const ids = new Set(comments.map((c) => c.id));
  const roots = comments.filter((c) => !c.parentId || !ids.has(c.parentId));
  const byParent = new Map<string, StudioComment[]>();
  for (const c of comments) {
    if (!c.parentId || !ids.has(c.parentId)) continue;
    const list = byParent.get(c.parentId) ?? [];
    list.push(c);
    byParent.set(c.parentId, list);
  }
  const time = (c: StudioComment) => (c.createdAt ? Date.parse(c.createdAt) : 0) || 0;
  return roots
    .sort((a, b) => a.startMs - b.startMs || time(a) - time(b) || a.id.localeCompare(b.id))
    .map((root, i) => ({
      root,
      replies: (byParent.get(root.id) ?? []).sort((a, b) => time(a) - time(b)),
      number: i + 1,
    }));
}

export const openThreads = (threads: CommentThread[]) => threads.filter((th) => th.root.status === 'open');

/** "0:04" or "0:04–0:07" for a comment's time. */
export function commentTime(c: { startMs: number; endMs: number }): string {
  const f = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  return c.endMs > c.startMs + 999 ? `${f(c.startMs)}–${f(c.endMs)}` : f(c.startMs);
}

/** What the editor draws for each thread (marker + pin). */
export function editorCommentsOf(threads: CommentThread[]) {
  return threads.map((th) => ({
    id: th.root.id,
    startMs: th.root.startMs,
    endMs: th.root.endMs,
    x: th.root.x ?? null,
    y: th.root.y ?? null,
    status: th.root.status,
    label: String(th.number),
    title: `${th.number}. ${th.root.body}`,
  }));
}

/* ------------------------------- ops in words ------------------------------- */

/** Timeline parts the op descriptions look up (Timeline v1, loosely typed). */
export interface OpTimelineView {
  aroll: Array<{ id: string }>;
  broll: Array<{ id: string; atMs?: number }>;
}

export type OpTarget =
  | { kind: 'scene'; n: number }
  | { kind: 'clip'; n: number }
  | { kind: 'none' };

/** "scene 2" / "your clip 1" for a stable clip id (scenes counted in time order). */
export function opTarget(op: StudioReviewOp, timeline?: OpTimelineView | null): OpTarget {
  const targets = op.targetIds as unknown;
  const id = op.clipId ?? op.brollId ?? (Array.isArray(targets) ? (targets[0] as string | undefined) : undefined);
  if (!id || !timeline) return { kind: 'none' };
  const scenes = [...timeline.broll].sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0));
  const s = scenes.findIndex((c) => c.id === id);
  if (s >= 0) return { kind: 'scene', n: s + 1 };
  const a = timeline.aroll.findIndex((c) => c.id === id);
  if (a >= 0) return { kind: 'clip', n: a + 1 };
  return { kind: 'none' };
}

/** Op types we have words for; anything else shows as "Other change". */
export const KNOWN_OPS = [
  'trim',
  'split',
  'delete',
  'move',
  'reorder',
  'speed',
  'replaceScene',
  'regenerateScene',
  'captionText',
  'captionStyle',
  'overlayMove',
  'overlayRemove',
  'music',
  'grade',
  'note',
] as const;
export type KnownOp = (typeof KNOWN_OPS)[number];

/** The server's op names (studio-revision.util.ts) → the words we show. */
const SERVER_OPS: Record<string, KnownOp> = {
  trim_clip: 'trim',
  split_clip: 'split',
  remove_clip: 'delete',
  move_clip: 'move',
  reorder_scene: 'reorder',
  speed: 'speed',
  regenerate_scene: 'regenerateScene',
  replace_scene: 'replaceScene',
  caption_text: 'captionText',
  caption_style: 'captionStyle',
  move_overlay: 'overlayMove',
  remove_overlay: 'overlayRemove',
  music: 'music',
  look: 'grade',
  note: 'note',
};

export function opKind(op: StudioReviewOp): KnownOp | 'other' {
  if (SERVER_OPS[op.type]) return SERVER_OPS[op.type];
  return (KNOWN_OPS as readonly string[]).includes(op.type) ? (op.type as KnownOp) : 'other';
}

/** Comments an op answers (the server gives one commentId; older shapes a list). */
export function opCommentIds(op: StudioReviewOp): string[] {
  const list = op.commentIds as unknown;
  if (Array.isArray(list)) return list.filter((x): x is string => typeof x === 'string');
  return typeof op.commentId === 'string' && op.commentId ? [op.commentId] : [];
}

/** Total credits / USD of the plan items that are switched on. */
export function planTotals(items: Pick<StudioPlanItem, 'credits' | 'usd'>[], on?: boolean[]) {
  let credits = 0;
  let usd = 0;
  let paid = 0;
  items.forEach((it, i) => {
    if (on && !on[i]) return;
    credits += Math.max(0, it.credits || 0);
    usd += Math.max(0, it.usd || 0);
    if (it.credits > 0 || it.usd > 0) paid += 1;
  });
  return { credits: Math.round(credits * 100) / 100, usd: Math.round(usd * 10000) / 10000, paid };
}

/** The op's text field for captionText / note (whatever the planner named it). */
export function opText(op: StudioReviewOp): string {
  for (const k of ['text', 'newText', 'caption', 'prompt']) {
    const v = op[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/* ------------------------------- primary button ----------------------------- */

export type ReviewMoment = 'apply' | 'approve' | 'post';

/**
 * One primary button per moment: open comments → "Apply comments"; else the latest version
 * still a draft (or no version yet) → "Approve"; approved → "Post".
 */
export function reviewMoment(openCount: number, versions: StudioVersion[], unsaved = false): ReviewMoment {
  if (openCount > 0) return 'apply';
  const latest = latestVersion(versions);
  if (!latest || latest.status !== 'approved' || unsaved) return 'approve';
  return 'post';
}

export function latestVersion(versions: StudioVersion[]): StudioVersion | null {
  return versions.reduce<StudioVersion | null>((best, v) => (!best || v.number > best.number ? v : best), null);
}

/* --------------------------------- tracks ----------------------------------- */

export const TRACK_KEYS: Record<StudioReviewTrack, string> = {
  aroll: 'webStudioReview.track.aroll',
  broll: 'webStudioReview.track.broll',
  captions: 'webStudioReview.track.captions',
  overlays: 'webStudioReview.track.overlays',
  voice: 'webStudioReview.track.voice',
  music: 'webStudioReview.track.music',
};

/** Which track a timeline clip id sits on (to fill a comment's track when a clip is selected). */
export function trackOfClip(clipId: string, timeline: OpTimelineView): StudioReviewTrack | null {
  if (timeline.broll.some((c) => c.id === clipId)) return 'broll';
  if (timeline.aroll.some((c) => c.id === clipId)) return 'aroll';
  return null;
}

/* ------------------------------- cost refusal ------------------------------- */

const COST_CONFIRM_CODE = 'studio_cost_confirm_needed';

/** The estimate inside the server's "confirm the cost" refusal (`studio_cost_confirm_needed`); null for any other error. */
export function studioCostToConfirm(err: unknown): number | null {
  const data = (err as { response?: { data?: unknown } } | null)?.response?.data;
  const body = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  const holder = [body, body?.error, body?.message].find(
    (part): part is Record<string, unknown> =>
      !!part && typeof part === 'object' && (part as Record<string, unknown>).code === COST_CONFIRM_CODE,
  );
  if (!holder) return null;
  const usd = Number(holder.estimateUsd);
  return Number.isFinite(usd) && usd >= 0 ? usd : null;
}

/** A readable message from an API error. */
export function errorText(err: unknown): string {
  const e = err as { response?: { data?: { message?: unknown } }; message?: unknown } | null;
  const m = e?.response?.data?.message ?? e?.message;
  return typeof m === 'string' ? m : Array.isArray(m) ? m.join(', ') : '';
}
