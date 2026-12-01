import api from '@/utils/api';

/**
 * Video Studio review loop: comments on the video → planned edit ops → new version → approve.
 * Talks to backend/src/modules/video-studio/review/studio-review.controller.ts. The server's
 * answers are normalised here (see `normalize*`), so the review components stay simple.
 * Research: docs/video-studio/skills-references-review-research.md §4.
 */

export type StudioReviewTrack = 'aroll' | 'broll' | 'captions' | 'overlays' | 'voice' | 'music';
export const STUDIO_REVIEW_TRACKS: StudioReviewTrack[] = ['aroll', 'broll', 'captions', 'overlays', 'voice', 'music'];

export type StudioCommentStatus = 'open' | 'resolved';

export interface StudioComment {
  id: string;
  parentId: string | null;
  authorId: string | null;
  authorName?: string | null;
  body: string;
  startMs: number;
  endMs: number;
  /** Pin on the frame, 0..1 of the width / height. */
  x?: number | null;
  y?: number | null;
  track?: StudioReviewTrack | null;
  clipId?: string | null;
  status: StudioCommentStatus;
  versionNumber: number | null;
  appliedInVersion?: number | null;
  createdAt: string | null;
}

export interface StudioCommentInput {
  body: string;
  startMs: number;
  endMs: number;
  parentId?: string | null;
  x?: number | null;
  y?: number | null;
  track?: StudioReviewTrack | null;
  clipId?: string | null;
}

/**
 * One typed edit on the timeline, exactly as the server plans it (sent back unchanged to apply):
 * trim_clip, split_clip, remove_clip, move_clip, reorder_scene, speed, regenerate_scene,
 * replace_scene, caption_text, caption_style, move_overlay, remove_overlay, music, look, note.
 * Ops point at stable ids (clipId / brollId / overlayId), never array indexes.
 */
export interface StudioReviewOp {
  type: string;
  clipId?: string;
  brollId?: string;
  overlayId?: string;
  commentId?: string | null;
  reason?: string | null;
  [key: string]: unknown;
}

/** A planned op with what it costs (from the plan's scenes, matched by brollId). */
export interface StudioPlanItem {
  op: StudioReviewOp;
  credits: number;
  usd: number;
  /** Tool that makes the scene again, when the op makes one. */
  toolLabel: string | null;
  available: boolean;
  unavailableReason: string | null;
}

export interface StudioRevisionPlan {
  items: StudioPlanItem[];
  /** Notes from the planner and things it left out, in plain words. */
  notes: string[];
  warnings: string[];
  totalCredits: number;
  totalUsd: number;
  /** Send this as confirmCostUsd when applying (0 = free). */
  confirmCostUsd: number;
  /** Set when the AI budget would refuse the paid scenes now. */
  spendBlocked: string | null;
  commentIds: string[];
}

export interface StudioApplyResult {
  version: StudioVersion | null;
  /** Scenes being made again; 'generating' / 'planned' still run. */
  regenerated: Array<{ brollId: string; status: string; error?: string }>;
  notes: string[];
  warnings: string[];
  /** A preview render starts (or starts when the scenes are ready). */
  previewQueued: boolean;
  previewNote: string | null;
  /** True while new scenes or the preview are still being made. */
  working: boolean;
}

export type StudioVersionStatus = 'draft' | 'approved';

export interface StudioVersionCritic {
  /** commentId → did this version fix it, in the critic's view. */
  comments: Array<{ commentId: string; fixed: boolean; note?: string }>;
  checkedAt: string | null;
}

export interface StudioVersion {
  id: string;
  number: number;
  status: StudioVersionStatus;
  note?: string | null;
  ops: StudioReviewOp[];
  commentIds: string[];
  previewKey?: string | null;
  previewUrl?: string | null;
  createdAt: string | null;
  critic?: StudioVersionCritic | null;
}

export interface StudioVersionList {
  versions: StudioVersion[];
  approvedVersion: number | null;
  /** The editor holds edits that are not saved as a version yet. */
  unsaved: boolean;
}

export interface StudioVersionChange {
  kind?: 'added' | 'removed' | 'changed';
  part?: string;
  id?: string;
  text: string;
}

export interface StudioVersionCompare {
  a: StudioVersion | null;
  b: StudioVersion | null;
  changes: StudioVersionChange[];
}

export interface StudioQaItem {
  item: string;
  /** null: not checked (AI off). */
  pass: boolean | null;
  note?: string | null;
  source?: string | null;
}

export interface StudioQaResult {
  items: StudioQaItem[];
  fixOps: StudioReviewOp[];
  checkedAt?: string | null;
}

export interface StudioSkillSummary {
  id: string;
  name: string;
  description?: string;
  starter?: boolean;
}

export interface StudioTranslationSummary {
  id: string;
  targetName: string;
  status: string;
  statusText: string;
  progress: number;
  resultProjectId: string | null;
}

export const STUDIO_COST_CONFIRM_CODE = 'studio_cost_confirm_needed';
export const STUDIO_REVISION_REJECTED_CODE = 'studio_revision_rejected';

const B = '/video-studio';

/* -------------------------------- normalisers -------------------------------- */

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === 'object' ? (v as Loose) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** A list that may come bare or wrapped ({ comments: [...] }). */
const listOf = (body: unknown, key: string): unknown[] => (Array.isArray(body) ? body : arr(obj(body)[key]));

export function normalizeComment(raw: unknown): StudioComment {
  const c = obj(raw);
  const startMs = num(c.startMs);
  return {
    id: String(c.id ?? ''),
    parentId: str(c.parentId),
    authorId: str(c.authorId),
    authorName: str(c.authorName),
    body: String(c.body ?? ''),
    startMs,
    endMs: Math.max(startMs, num(c.endMs, startMs)),
    x: numOrNull(c.x),
    y: numOrNull(c.y),
    track: (str(c.track) as StudioReviewTrack | null) ?? null,
    clipId: str(c.clipId),
    status: c.status === 'resolved' ? 'resolved' : 'open',
    versionNumber: numOrNull(c.versionNumber),
    appliedInVersion: numOrNull(c.appliedInVersion),
    createdAt: str(c.createdAt),
  };
}

/** `{ comments: [{ …, replies: [...] }] }` → one flat list (threads are rebuilt from parentId). */
export function normalizeComments(body: unknown): StudioComment[] {
  const out: StudioComment[] = [];
  for (const raw of listOf(body, 'comments')) {
    const c = normalizeComment(raw);
    out.push(c);
    for (const r of arr(obj(raw).replies)) out.push({ ...normalizeComment(r), parentId: normalizeComment(r).parentId ?? c.id });
  }
  return out;
}

export function normalizeCritic(raw: unknown): StudioVersionCritic | null {
  const c = obj(raw);
  const verdicts = arr(c.verdicts ?? c.comments);
  if (!verdicts.length) return null;
  return {
    comments: verdicts.map((v) => {
      const x = obj(v);
      return { commentId: String(x.commentId ?? ''), fixed: x.done === true || x.fixed === true, note: str(x.note) ?? undefined };
    }),
    checkedAt: str(c.checkedAt),
  };
}

export function normalizeVersion(raw: unknown): StudioVersion {
  const v = obj(raw);
  return {
    id: String(v.id ?? ''),
    number: num(v.number),
    status: v.status === 'approved' ? 'approved' : 'draft',
    note: str(v.note),
    ops: arr(v.ops) as StudioReviewOp[],
    commentIds: arr(v.commentIds).filter((x): x is string => typeof x === 'string'),
    previewKey: str(v.previewKey),
    previewUrl: str(v.previewUrl),
    createdAt: str(v.createdAt),
    critic: normalizeCritic(v.critic ?? obj(v.timelineMeta).critic),
  };
}

export function normalizeVersions(body: unknown): StudioVersionList {
  const b = obj(body);
  const versions = listOf(body, 'versions').map(normalizeVersion);
  const approvedVersion = numOrNull(b.approvedVersion);
  return {
    // The project's approved number wins over the row status (an older approval may linger).
    versions: versions.map((v) => (approvedVersion === v.number ? { ...v, status: 'approved' } : v)),
    approvedVersion,
    unsaved: b.unsaved === true,
  };
}

/** The plan with each op's cost taken from the plan's scenes (matched by brollId). */
export function normalizePlan(body: unknown): StudioRevisionPlan {
  const b = obj(body);
  const scenes = arr(b.scenes).map(obj);
  const items: StudioPlanItem[] = arr(b.ops).map((raw) => {
    const op = obj(raw) as StudioReviewOp;
    const scene = op.brollId ? scenes.find((s) => s.brollId === op.brollId) : undefined;
    return {
      op,
      credits: scene ? Math.max(0, num(scene.credits)) : 0,
      usd: scene ? Math.max(0, num(scene.usd)) : 0,
      toolLabel: scene ? str(scene.toolLabel) : null,
      available: scene ? scene.available !== false : true,
      unavailableReason: scene ? str(scene.unavailableReason) : null,
    };
  });
  const notes = arr(b.notes)
    .map((n) => (typeof n === 'string' ? n : str(obj(n).text)))
    .filter((n): n is string => !!n);
  for (const d of arr(b.dropped)) {
    const reason = str(obj(d).reason);
    if (reason) notes.push(reason);
  }
  const totalUsd = Math.max(0, num(b.totalUsd));
  return {
    items,
    notes,
    warnings: arr(b.warnings).filter((w): w is string => typeof w === 'string'),
    totalCredits: Math.max(0, num(b.totalCredits, items.reduce((n, i) => n + i.credits, 0))),
    totalUsd,
    confirmCostUsd: Math.max(0, num(b.confirmCostUsd, totalUsd)),
    spendBlocked: str(b.spendBlocked),
    commentIds: arr(b.commentIds).filter((x): x is string => typeof x === 'string'),
  };
}

export function normalizeApply(body: unknown): StudioApplyResult {
  const b = obj(body);
  const regenerated = arr(b.regenerated).map((r) => {
    const x = obj(r);
    return { brollId: String(x.brollId ?? ''), status: String(x.status ?? ''), ...(str(x.error) ? { error: str(x.error)! } : {}) };
  });
  const previewQueued = b.previewQueued === true;
  return {
    version: b.version ? normalizeVersion(b.version) : null,
    regenerated,
    notes: arr(b.notes)
      .map((n) => (typeof n === 'string' ? n : str(obj(n).text)))
      .filter((n): n is string => !!n),
    warnings: arr(b.warnings).filter((w): w is string => typeof w === 'string'),
    previewQueued,
    previewNote: str(b.previewNote),
    working: previewQueued || regenerated.some((r) => r.status === 'generating' || r.status === 'planned'),
  };
}

export function normalizeQa(body: unknown): StudioQaResult {
  const b = obj(body);
  return {
    items: arr(b.results ?? b.items).map((r) => {
      const x = obj(r);
      return {
        item: String(x.item ?? ''),
        pass: x.pass === true ? true : x.pass === false ? false : null,
        note: str(x.note),
        source: str(x.source),
      };
    }),
    fixOps: arr(b.fixOps) as StudioReviewOp[],
    checkedAt: str(b.checkedAt),
  };
}

export function normalizeCompare(body: unknown): StudioVersionCompare {
  const b = obj(body);
  return {
    a: b.a ? normalizeVersion(b.a) : null,
    b: b.b ? normalizeVersion(b.b) : null,
    changes: arr(b.changes).map((c) => {
      const x = obj(c);
      return {
        kind: str(x.kind) as StudioVersionChange['kind'],
        part: str(x.part) ?? undefined,
        id: str(x.id) ?? undefined,
        text: str(x.what) ?? str(x.text) ?? '',
      };
    }),
  };
}

/* ----------------------------------- calls ----------------------------------- */

export const videoStudioReviewService = {
  listComments: (projectId: string) =>
    api.get<unknown>(`${B}/projects/${projectId}/comments`).then(normalizeComments),
  createComment: (projectId: string, input: StudioCommentInput) =>
    api.post<unknown>(`${B}/projects/${projectId}/comments`, input).then(normalizeComment),
  updateComment: (commentId: string, patch: { body?: string; status?: StudioCommentStatus }) =>
    api.patch<unknown>(`${B}/comments/${commentId}`, patch).then(normalizeComment),
  deleteComment: (commentId: string): Promise<unknown> => api.delete(`${B}/comments/${commentId}`),

  /**
   * Dry run with prices and checks: the ops the AI would make for these open comments (all open
   * ones when empty), or — with `ops` — the given changes (QA "Fix all").
   */
  planRevision: (projectId: string, input: { commentIds?: string[]; ops?: StudioReviewOp[] } = {}) =>
    api
      .post<unknown>(
        `${B}/projects/${projectId}/revisions/plan`,
        input.ops?.length ? { ops: input.ops } : input.commentIds?.length ? { commentIds: input.commentIds } : {},
        { timeout: 120000 },
      )
      .then(normalizePlan),
  /** Applies the ops as one batch (refusals: studio_revision_rejected, studio_cost_confirm_needed). */
  applyRevision: (projectId: string, input: { ops: StudioReviewOp[]; confirmCostUsd?: number; commentIds?: string[] }) =>
    api.post<unknown>(`${B}/projects/${projectId}/revisions/apply`, input, { timeout: 120000 }).then(normalizeApply),

  listVersions: (projectId: string) => api.get<unknown>(`${B}/projects/${projectId}/versions`).then(normalizeVersions),
  saveVersion: (projectId: string, input: { note?: string } = {}) =>
    api.post<unknown>(`${B}/projects/${projectId}/versions`, input).then(normalizeVersion),
  /** Version NUMBERS (a=1, b=2). */
  compareVersions: (projectId: string, a: number, b: number) =>
    api.get<unknown>(`${B}/projects/${projectId}/versions/compare`, { a, b }).then(normalizeCompare),
  restoreVersion: (versionId: string) =>
    api.post<unknown>(`${B}/versions/${versionId}/restore`, {}).then((r) => normalizeVersion(obj(r).version ?? r)),
  approveVersion: (versionId: string) =>
    api.post<unknown>(`${B}/versions/${versionId}/approve`, {}).then((r) => normalizeVersion(obj(r).version ?? r)),

  runQa: (projectId: string) => api.post<unknown>(`${B}/projects/${projectId}/qa`, {}, { timeout: 180000 }).then(normalizeQa),
  /** "Check my fixes": the AI watches the newest preview and marks each answered comment done or not. */
  runCritic: (projectId: string) =>
    api
      .post<unknown>(`${B}/projects/${projectId}/critic`, {}, { timeout: 180000 })
      .then((r) => ({ version: obj(r).version ? normalizeVersion(obj(r).version) : null, critic: normalizeCritic(obj(r).critic) })),

  listSkills: () =>
    api.get<unknown>(`${B}/skills`).then((b) =>
      listOf(b, 'skills').map((s) => {
        const x = obj(s);
        return { id: String(x.id ?? ''), name: String(x.name ?? x.id ?? ''), description: str(x.description) ?? undefined, starter: x.starter === true };
      }),
    ),
  addSkillRule: (skillId: string, input: { text: string; commentId: string }) =>
    api.post<unknown>(`${B}/skills/${encodeURIComponent(skillId)}/rules`, input),

  /** Translated copies of this video (translate/). */
  listTranslations: (projectId: string) =>
    api.get<unknown>(`${B}/projects/${projectId}/translations`).then((b) =>
      listOf(b, 'translations').map((t) => {
        const x = obj(t);
        return {
          id: String(x.id ?? ''),
          targetName: String(x.targetName ?? x.targetLanguage ?? ''),
          status: String(x.status ?? ''),
          statusText: String(x.statusText ?? ''),
          progress: num(x.progress),
          resultProjectId: str(x.resultProjectId),
        };
      }),
    ),
};

/** The API the review screens use. The real one is the service above; the demo page passes a fake. */
export type StudioReviewApi = typeof videoStudioReviewService;
