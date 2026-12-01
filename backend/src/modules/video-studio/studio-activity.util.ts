/**
 * "What the AI is doing" feed of a video (Ankit, 2026-11-20): after "Make my video" the app opens
 * a live page with every step of the edit and the render, the pictures / clips it made (small
 * thumbnails), the % and how long each step took.
 *
 * The steps are noted as they happen (Redis list per project, see VideoStudioService.emit); the
 * clips, the background and the music are read from the project itself, so the feed also works
 * for a run that started before this code.
 */

/** One noted change of a running video: its status + what it is doing now. */
export interface StudioActivityMark {
  at: string; // ISO time
  status: string; // processing | rendering | editing | rendered | failed …
  stage: string | null; // the edit step (narrate, cut, generate…) or the render phase
  pct: number;
}

export type StudioActivityKind = 'step' | 'background' | 'clip' | 'picture' | 'music' | 'done' | 'failed';

export interface StudioActivityItem {
  id: string;
  kind: StudioActivityKind;
  /** i18n key part: the step / render phase, the asset kind, or the final status. */
  key: string;
  at: string;
  /** Seconds this step took (running step: so far). Null when not known. */
  durationSec: number | null;
  state: 'done' | 'running' | 'failed';
  pct: number | null;
  thumbUrl: string | null;
  /** 'image' | 'video' for the thumbnail. */
  media: 'image' | 'video' | null;
  /** Short words for a clip (its prompt) or the error of a failed run. */
  note: string | null;
}

export interface StudioActivityAsset {
  id: string;
  kind: string;
  status: string;
  prompt: string | null;
  error: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  previewUrl: string | null;
}

/** Statuses that mean the run is still going. */
const RUNNING = new Set(['processing', 'rendering']);
/** A run's last mark. */
const ENDS = new Set(['editing', 'rendered', 'posted', 'failed']);

export const ACTIVITY_MAX_MARKS = 200;
export const ACTIVITY_TTL_SEC = 14 * 24 * 3600;

export function activityKey(projectId: string): string {
  return `studio:activity:${projectId}`;
}

/**
 * What to do with a new status/stage of the project: nothing (same as the last mark), add it, or
 * start a new feed (a fresh AI edit begins: the old run's lines go).
 */
export function nextActivityMark(
  last: StudioActivityMark | null,
  row: { status: string; stage: string | null; progress: number },
  now: Date,
): { mark: StudioActivityMark; reset: boolean } | null {
  const status = String(row.status);
  if (!RUNNING.has(status) && !ENDS.has(status)) return null;
  const stage = row.stage ?? null;
  const mark: StudioActivityMark = {
    at: now.toISOString(),
    status,
    stage,
    pct: Math.max(0, Math.min(100, Math.round(row.progress || 0))),
  };
  if (!last) return RUNNING.has(status) ? { mark, reset: false } : null;
  if (last.status === status && (last.stage ?? null) === stage) return null;
  // An end without a run before it (a plain timeline save) is not news.
  if (ENDS.has(status) && !RUNNING.has(last.status)) return null;
  // A new AI edit after the last one ended: a fresh feed. The render after the edit carries on.
  const reset = status === 'processing' && !RUNNING.has(last.status);
  return { mark, reset };
}

const ASSET_PICTURE = new Set(['ai_image', 'product_photo', 'own_photo', 'image', 'photo']);

function ms(v: Date | string): number {
  return v instanceof Date ? v.getTime() : Date.parse(v);
}

function secs(fromMs: number, toMs: number): number | null {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs < fromMs) return null;
  return Math.round((toMs - fromMs) / 1000);
}

function short(text: string | null | undefined, max = 90): string | null {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * The feed, oldest first: one line per step (with how long it took), the pictures / clips made in
 * this run, the new background and the music, then "done" or "failed".
 */
export function buildActivityFeed(input: {
  marks: StudioActivityMark[];
  assets: StudioActivityAsset[];
  background?: { url: string | null; kind: 'image' | 'video'; at: Date | string | null } | null;
  music?: { name: string | null } | null;
  error?: string | null;
  now: Date;
}): StudioActivityItem[] {
  const marks = input.marks.filter((m) => m && m.at && m.status);
  const nowMs = input.now.getTime();
  const items: StudioActivityItem[] = [];
  const startMs = marks.length ? ms(marks[0].at) : Number.NaN;
  marks.forEach((m, i) => {
    const next = marks[i + 1];
    const atMs = ms(m.at);
    if (RUNNING.has(m.status)) {
      const key = m.stage ?? (m.status === 'rendering' ? 'rendering' : 'preparing');
      items.push({
        id: `step-${i}`,
        kind: 'step',
        key,
        at: m.at,
        durationSec: secs(atMs, next ? ms(next.at) : nowMs),
        state: next ? 'done' : 'running',
        pct: m.pct,
        thumbUrl: null,
        media: null,
        note: null,
      });
    } else if (m.status === 'failed') {
      items.push({
        id: `end-${i}`, kind: 'failed', key: 'failed', at: m.at,
        durationSec: secs(startMs, atMs), state: 'failed', pct: m.pct,
        thumbUrl: null, media: null, note: short(input.error, 160),
      });
    } else if (!next) {
      // The last end of the feed: edit ready (editing) or the final video made.
      items.push({
        id: `end-${i}`, kind: 'done', key: m.status, at: m.at,
        durationSec: secs(startMs, atMs), state: 'done', pct: 100,
        thumbUrl: null, media: null, note: null,
      });
    }
  });
  // Clips and pictures of this run (made or picked after the feed started).
  const since = Number.isFinite(startMs) ? startMs - 5_000 : Number.NEGATIVE_INFINITY;
  for (const a of input.assets) {
    if (a.status === 'skipped' || a.status === 'planned') continue;
    const updated = ms(a.updatedAt);
    if (!(updated >= since)) continue;
    const picture = ASSET_PICTURE.has(a.kind);
    const failed = a.status === 'failed';
    const ready = a.status === 'ready';
    items.push({
      id: `asset-${a.id}`,
      kind: picture ? 'picture' : 'clip',
      key: a.kind,
      at: new Date(ready || failed ? updated : ms(a.createdAt)).toISOString(),
      durationSec: ready || failed ? secs(ms(a.createdAt), updated) : secs(ms(a.createdAt), nowMs),
      state: failed ? 'failed' : ready ? 'done' : 'running',
      pct: null,
      thumbUrl: ready ? a.previewUrl : null,
      media: picture ? 'image' : 'video',
      note: failed ? short(a.error) : short(a.prompt),
    });
  }
  const bg = input.background;
  if (bg && bg.url) {
    const at = bg.at ? ms(bg.at) : Number.isFinite(startMs) ? startMs : nowMs;
    items.push({
      id: 'background', kind: 'background', key: 'background',
      at: new Date(at).toISOString(), durationSec: null, state: 'done', pct: null,
      thumbUrl: bg.url, media: bg.kind, note: null,
    });
  }
  if (input.music && marks.length) {
    // The music is picked while the edit is put together.
    const tl = marks.find((m) => m.stage === 'timeline');
    items.push({
      id: 'music', kind: 'music', key: 'music',
      at: tl?.at ?? marks[marks.length - 1].at, durationSec: null, state: 'done', pct: null,
      thumbUrl: null, media: null, note: short(input.music.name),
    });
  }
  // Oldest first; at the same moment a step comes before what it made, the end goes last.
  const order: Record<StudioActivityKind, number> = {
    step: 0, background: 1, picture: 2, clip: 2, music: 3, done: 9, failed: 9,
  };
  return items.sort((a, b) => ms(a.at) - ms(b.at) || order[a.kind] - order[b.kind]);
}

/** "calm-piano-01.mp3" → "calm piano 01" (the music line of the feed). */
export function musicName(key: string): string | null {
  const file = key.split('/').pop() ?? '';
  const name = file.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim();
  return name || null;
}
